"""Convierte las capas de Overture en los tres ficheros que usa la app.

Uso:  python build_data.py RAW_DIR APP_DATA_DIR [--catastro CONSTRU.shp]

Cómo se detecta un soportal: un volumen de edificio que empieza en la primera
planta o más arriba (min_floor >= 1) y no tiene nada construido debajo. Si es
profundo (>= 1,7 m) es un soportal; si es más estrecho es un voladizo o galería.
Con --catastro se añaden además los recintos rotulados SOP (soportal) o PJE
(pasaje) de la cartografía oficial del Catastro.

Lo que OpenStreetMap no tiene y se ha comprobado en una foto va en
comprobado.json: "add" es un soportal por el que se pasa (crea camino), "techo"
uno que solo tapa y "vuelo" un primer piso que sobresale (tapa a medias, ancho 1 m).
desde/hasta son [lat, lng] por el centro de lo cubierto, como
en las correcciones que copia la app; "fondo" es el ancho en metros (3 si falta). Una fachada curva
o en esquina va con "puntos": la lista de [lat, lng] que la recorre.
"""
import argparse
import json
import math
import os
import re
import unicodedata
from collections import defaultdict
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import shapely
from PIL import Image, ImageDraw
from shapely import from_wkb
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import substring, unary_union
from skimage.morphology import skeletonize

LON0, LAT0 = -8.41, 43.36
MX = 111320 * math.cos(math.radians(LAT0))
MY = 111132.0

CHECKED = Path(__file__).with_name("comprobado.json")

ARCADE_MIN_DEPTH = 1.7  # m
OVERHANG_MIN_DEPTH = 0.5  # m
CONNECT_MAX = 14.0  # m entre un soportal y la red de calles
SHADOW_REACH = 45.0  # m que miramos a barlovento
SHADOW_THRESHOLDS = (0.5, 1.0, 1.7)  # distancia/altura


# ---------------------------------------------------------------- utilidades
def to_local(geom):
    return shapely.transform(geom, lambda c: np.column_stack(((c[:, 0] - LON0) * MX, (c[:, 1] - LAT0) * MY)))


def load(raw, name, columns=None):
    rows = pq.read_table(f"{raw}/{name}.parquet", columns=columns).to_pylist()
    for row in rows:
        row["geom"] = to_local(from_wkb(row["geometry"]))
    return rows


def polygons(geom):
    if geom is None or geom.is_empty:
        return []
    if geom.geom_type == "Polygon":
        return [geom]
    return [p for g in getattr(geom, "geoms", []) for p in polygons(g)]


def dm(value):
    """metros -> decímetros enteros (la unidad de los ficheros)."""
    return int(round(value * 10))


def flat(coords):
    out = []
    for x, y in coords:
        out += [dm(x), dm(y)]
    return out


def primary_name(row):
    names = row.get("names") or {}
    return names.get("primary")


def fold(text):
    text = unicodedata.normalize("NFD", text or "")
    return "".join(c for c in text if unicodedata.category(c) != "Mn").lower()


# ---------------------------------------------------------------- edificios
def building_layers(raw):
    """Huella en planta baja (con altura), volúmenes volados y marquesinas abiertas."""
    buildings = load(raw, "building", ["geometry", "has_parts", "class", "height", "num_floors", "min_floor"])
    parts = load(raw, "building_part", ["geometry", "height", "num_floors", "min_floor", "min_height"])
    ground, heights, over, shelters = [], [], [], []

    def height_of(row):
        if row.get("height"):
            return float(row["height"])
        floors = row.get("num_floors")
        return floors * 3.1 + 1 if floors else 10.0

    def raised(row):
        return (row.get("min_floor") or 0) >= 1 or (row.get("min_height") or 0) >= 2

    for row in buildings:
        if row["class"] == "roof":
            over.extend(polygons(row["geom"]))
        elif row["class"] == "shelter":
            shelters.extend(polygons(row["geom"]))
        elif not row["has_parts"]:
            if raised(row):
                over.extend(polygons(row["geom"]))
            else:
                for poly in polygons(row["geom"]):
                    ground.append(poly)
                    heights.append(height_of(row))
    for row in parts:
        if raised(row):
            over.extend(polygons(row["geom"]))
        elif row.get("num_floors") != 0:
            for poly in polygons(row["geom"]):
                ground.append(poly)
                heights.append(height_of(row))
    return ground, heights, over, shelters


def cover_classes(outlines, arcades, overhangs):
    """2 = edificio con soportal, 1 = con voladizos o galerías, 0 = no tapa."""
    arcade_tree, over_tree = shapely.STRtree(arcades), shapely.STRtree(overhangs)
    # Primero, lo que cada edificio tiene encima de su huella: ese soportal ya tiene dueño.
    covered, owned = [], set()
    for poly in outlines:
        under = {int(i): poly.intersection(arcades[i]).area for i in arcade_tree.query(poly, predicate="intersects")}
        covered.append(sum(under.values()) >= 4)
        owned.update(i for i, area in under.items() if area >= 4)
    classes = []
    for poly, has_arcade in zip(outlines, covered):
        reach = poly.buffer(0.8)
        # Un techo que sobresale de la fachada (una marquesina en la entrada) no está en la huella.
        attached = sum(reach.intersection(arcades[i]).area
                       for i in arcade_tree.query(reach, predicate="intersects") if int(i) not in owned)
        if has_arcade or attached >= 4:
            classes.append(2)
            continue
        jut = sum(reach.intersection(overhangs[i]).area for i in over_tree.query(reach, predicate="intersects"))
        classes.append(1 if jut >= 1 else 0)
    return classes


def building_outlines(raw):
    """Contorno de cada edificio completo y su altura, para pintarlo en el mapa."""
    tallest = defaultdict(float)
    for row in load(raw, "building_part", ["geometry", "building_id", "height", "num_floors"]):
        floors = row.get("num_floors")
        height = row.get("height") or (floors * 3.1 + 1 if floors else 0)
        tallest[row["building_id"]] = max(tallest[row["building_id"]], height)
    outlines, heights = [], []
    for row in load(raw, "building", ["id", "geometry", "class", "height", "num_floors"]):
        if row["class"] in ("roof", "shelter"):
            continue
        floors = row.get("num_floors")
        height = tallest.get(row["id"]) or row.get("height") or (floors * 3.1 + 1 if floors else 10.0)
        for poly in polygons(row["geom"]):
            outlines.append(poly)
            heights.append(height)
    return outlines, heights


def catastro_arcades(path):
    """Recintos SOP / PJE del shapefile CONSTRU del Catastro (ETRS89 / UTM 29N)."""
    import shapefile  # pyshp
    from pyproj import Transformer

    project = Transformer.from_crs(25829, 4326, always_xy=True)
    reader = shapefile.Reader(path, encoding="latin-1")
    names = [f[0] for f in reader.fields[1:]]
    column = names.index("CONSTRU")
    found = []
    for item in reader.iterShapeRecords():
        label = str(item.record[column]).upper().split("+")
        if not ({"SOP", "PJE"} & set(label)):
            continue
        geom = shapely.geometry.shape(item.shape.__geo_interface__)
        geom = shapely.transform(geom, lambda c: np.column_stack(project.transform(c[:, 0], c[:, 1])))
        found.extend(polygons(to_local(geom)))
    return found


def checked(path):
    """Lo comprobado en fotos: soportales por los que se pasa, techos que solo tapan y
    primeros pisos que sobresalen (tapan a medias)."""
    walkways, roofs, juts = [], [], []
    for entry in json.loads(Path(path).read_text(encoding="utf-8")):
        points = entry.get("puntos") or (entry["desde"], entry["hasta"])
        line = to_local(LineString([(lng, lat) for lat, lng in points]))
        strip = line.buffer(entry.get("fondo", 3) / 2, cap_style="flat", join_style="mitre")
        {"add": walkways, "techo": roofs, "vuelo": juts}[entry["tipo"]].append(strip)
    return walkways, roofs, juts


def add_juts(overhangs, juts, ground):
    """Suma los primeros pisos vistos en fotos a los volados que ya traía el mapa, sin repetirlos."""
    return polygons(unary_union(overhangs + open_overhangs(juts, ground))) if juts else overhangs


def carve(ground, heights, walkways):
    """Quita la planta baja que ocupa un soportal comprobado: por ahí se pasa."""
    hole = unary_union(walkways)
    pieces, tall = [], []
    for poly, height in zip(ground, heights):
        for piece in polygons(poly.difference(hole)) if poly.intersects(hole) else [poly]:
            pieces.append(piece)
            tall.append(height)
    return pieces, tall


def open_overhangs(over, ground):
    """Deja solo la parte de cada volado que no tiene obra debajo."""
    tree = shapely.STRtree(ground)
    opened = []
    for poly in over:
        below = [ground[i] for i in tree.query(poly, predicate="intersects")]
        rest = poly.difference(unary_union(below).buffer(0.05)) if below else poly
        opened.extend(p for p in polygons(rest) if p.area > 0.6)
    merged = unary_union([p.buffer(0.3, join_style="mitre") for p in opened]).buffer(-0.3, join_style="mitre")
    return polygons(merged)


def classify(pieces):
    arcades, overhangs = [], []
    for poly in pieces:
        depth = 2 * poly.area / poly.length if poly.length else 0
        if depth >= ARCADE_MIN_DEPTH and poly.area >= 12:
            arcades.append(poly)
        elif depth >= OVERHANG_MIN_DEPTH and poly.area >= 1.5:
            overhangs.append(poly)
    return arcades, overhangs


# ---------------------------------------------------------------- eje de cada soportal
def centerlines(poly, cell=0.5):
    """Esqueleto del polígono como lista de polilíneas en metros."""
    minx, miny, maxx, maxy = poly.bounds
    width, height = int((maxx - minx) / cell) + 3, int((maxy - miny) / cell) + 3
    image = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(image)

    def pixel(c):
        return [((x - minx) / cell + 1, (y - miny) / cell + 1) for x, y in c]

    draw.polygon(pixel(poly.exterior.coords), fill=1)
    for hole in poly.interiors:
        draw.polygon(pixel(hole.coords), fill=0)
    skeleton = skeletonize(np.array(image) > 0)  # máscara booleana limpia
    points = {(int(x), int(y)) for y, x in zip(*np.nonzero(skeleton))}

    def neighbours(p):
        x, y = p
        near = [(x + dx, y + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1) if (dx or dy) and (x + dx, y + dy) in points]
        # sin diagonales redundantes: evitan triángulos en las esquinas
        return [q for q in near if not (q[0] != x and q[1] != y and ((q[0], y) in points or (x, q[1]) in points))]

    links = {p: neighbours(p) for p in points}
    nodes = {p for p, n in links.items() if len(n) != 2}
    if points and not nodes:
        nodes = {next(iter(points))}
    seen, chains = set(), []
    for start in nodes:
        for nxt in links[start]:
            if (start, nxt) in seen:
                continue
            chain = [start, nxt]
            seen.add((start, nxt))
            seen.add((nxt, start))
            while chain[-1] not in nodes:
                prev, cur = chain[-2], chain[-1]
                following = [q for q in links[cur] if q != prev]
                if not following:
                    break
                seen.add((cur, following[0]))
                seen.add((following[0], cur))
                chain.append(following[0])
            chains.append(chain)

    depth = 2 * poly.area / poly.length
    degree = defaultdict(int)
    for c in chains:
        degree[c[0]] += 1
        degree[c[-1]] += 1
    lines = []
    for c in chains:
        length = sum(math.dist(a, b) for a, b in zip(c, c[1:])) * cell
        spur = min(degree[c[0]], degree[c[-1]]) == 1 and max(degree[c[0]], degree[c[-1]]) > 2
        if spur and length < max(depth * 1.2, 4):
            continue
        metres = [(minx + (x - 1) * cell, miny + (y - 1) * cell) for x, y in c]
        line = LineString(metres).simplify(0.8)
        if line.length > 1:
            lines.append(line)
    return lines


def open_bearing(line, depth, ground, tree):
    """Rumbo (0 = norte) hacia el que se abre un soportal: el lado sin edificio."""
    a, b = line.coords[0], line.coords[-1]
    if math.dist(a, b) < 1:
        return -1
    dx, dy = (b[0] - a[0]) / math.dist(a, b), (b[1] - a[1]) / math.dist(a, b)
    mid = line.interpolate(0.5, normalized=True)
    hits = []
    for nx, ny in ((-dy, dx), (dy, -dx)):
        probe = Point(mid.x + nx * (depth / 2 + 1.5), mid.y + ny * (depth / 2 + 1.5))
        hits.append((len(tree.query(probe, predicate="intersects")) > 0, nx, ny))
    free = [(nx, ny) for hit, nx, ny in hits if not hit]
    if len(free) != 1:
        return -1
    nx, ny = free[0]
    return int(round(math.degrees(math.atan2(nx, ny)))) % 360


# ---------------------------------------------------------------- red peatonal
NO_WALK = {"motorway", "trunk"}


def walkable(row):
    if row["subtype"] != "road" or row["class"] in NO_WALK or row["class"] is None:
        return False
    foot_allowed = general_denied = foot_denied = False
    for rule in row.get("access_restrictions") or []:
        if rule.get("between"):
            continue
        when = rule.get("when") or {}
        modes = when.get("mode")
        if rule["access_type"] == "allowed" and modes and "foot" in modes:
            foot_allowed = True
        if rule["access_type"] == "denied":
            if modes and "foot" in modes:
                foot_denied = True
            elif not modes and not any(when.get(k) for k in ("heading", "vehicle", "during", "using", "recognized")):
                general_denied = True
    if foot_denied:
        return False
    if row["class"] == "cycleway" and not foot_allowed:
        return False
    return foot_allowed or not general_denied


def flag_at(row, position, *flags):
    for rule in row.get("road_flags") or []:
        between = rule.get("between") or [0, 1]
        if between[0] - 1e-9 <= position <= between[1] + 1e-9 and set(flags) & set(rule["values"]):
            return True
    return False


KINDS = {"footway": 1, "pedestrian": 2, "steps": 3, "path": 1, "living_street": 2}


def street_lines(raw):
    """Un tramo por cada par de conectores de Overture."""
    out, everything = [], load(raw, "segment")
    for row in everything:
        if not walkable(row):
            continue
        line = row["geom"]
        stops = sorted({0.0, 1.0, *[c["at"] for c in row["connectors"] or []]})
        for a, b in zip(stops, stops[1:]):
            piece = substring(line, a, b, normalized=True)
            if piece.geom_type != "LineString" or piece.length < 0.2:
                continue
            middle = (a + b) / 2
            tunnel = flag_at(row, middle, "is_tunnel")
            walk_only = row["class"] in ("footway", "pedestrian", "steps", "path", "living_street")
            if tunnel and not walk_only and row["class"] != "service":
                continue  # túnel de coches
            covered = flag_at(row, middle, "is_covered", "is_indoor") or tunnel
            out.append(
                dict(
                    line=piece,
                    kind=KINDS.get(row["class"], 0),
                    name=primary_name(row),
                    fixed=covered,
                    level=tunnel or flag_at(row, middle, "is_bridge"),
                    arcade=False,
                    bearing=-1,
                )
            )
    return out, everything


def plaza_links(edges, raw, ground_tree):
    """Atajos en línea recta dentro de plazas peatonales."""
    plazas = [
        r for r in load(raw, "land_use", ["geometry", "class", "names"])
        if r["class"] in ("pedestrian", "plaza") and r["geom"].geom_type in ("Polygon", "MultiPolygon")
    ]
    nodes = {}
    for e in edges:
        for c in (e["line"].coords[0], e["line"].coords[-1]):
            nodes[(round(c[0], 1), round(c[1], 1))] = c
    points = [Point(c) for c in nodes.values()]
    tree = shapely.STRtree(points)
    added = []
    for plaza in plazas:
        for poly in polygons(plaza["geom"]):
            rim = [points[i] for i in tree.query(poly.buffer(1.5), predicate="intersects")]
            roomy = poly.buffer(1.0)
            for i, p in enumerate(rim[:40]):
                near = sorted(rim[i + 1 : 40], key=p.distance)[:6]
                for q in near:
                    if not 8 < p.distance(q) < 160:
                        continue
                    link = LineString([p, q])
                    if roomy.covers(link) and not len(ground_tree.query(link, predicate="crosses")):
                        added.append(dict(line=link, kind=2, name=primary_name(plaza), fixed=False,
                                          level=False, arcade=False, bearing=-1))
    return added, plazas


def join_arcades(edges, arcade_lines, ground, ground_tree):
    """Une los ejes de soportal con la calle y marca dónde cortar cada línea."""
    cuts = defaultdict(set)
    street_tree = shapely.STRtree([e["line"] for e in edges])
    solid = [g.buffer(-0.3) for g in ground]
    connectors = []
    for arc in arcade_lines:
        line = arc["line"]
        for i in street_tree.query(line, predicate="intersects"):
            if edges[i]["level"]:
                continue
            for point in [p for p in points_of(line.intersection(edges[i]["line"]))]:
                cuts[("e", int(i))].add(round(edges[i]["line"].project(point), 2))
                cuts[("a", arc["id"])].add(round(line.project(point), 2))
        count = max(1, int(line.length // 18))
        for step in range(count + 1):
            s = line.length * step / count
            start = line.interpolate(s)
            nearby = street_tree.query(start.buffer(CONNECT_MAX), predicate="intersects")
            options = sorted((edges[i]["line"].distance(start), int(i)) for i in nearby if not edges[i]["level"])
            for _, i in options[:4]:
                target = edges[i]["line"]
                at = target.project(start)
                end = target.interpolate(at)
                link = LineString([start, end])
                if link.length > CONNECT_MAX:
                    continue
                if any(not solid[g].is_empty and solid[g].intersects(link)
                       for g in ground_tree.query(link, predicate="intersects")):
                    continue
                cuts[("a", arc["id"])].add(round(s, 2))
                cuts[("e", i)].add(round(at, 2))
                if link.length > 0.3:
                    connectors.append(dict(line=link, kind=1, name=None, fixed=False,
                                           level=False, arcade=False, bearing=-1))
                break
    return cuts, connectors


def points_of(geom):
    if geom.is_empty:
        return []
    if geom.geom_type == "Point":
        return [geom]
    if geom.geom_type == "LineString":
        return [Point(geom.coords[0]), Point(geom.coords[-1])]
    return [p for g in geom.geoms for p in points_of(g)]


def split(edge, distances):
    line = edge["line"]
    stops = [0.0] + [d for d in sorted(distances) if 0.25 < d < line.length - 0.25] + [line.length]
    out = []
    for a, b in zip(stops, stops[1:]):
        piece = substring(line, a, b)
        if piece.geom_type == "LineString" and piece.length > 0.05:
            out.append({**edge, "line": piece})
    return out


# ---------------------------------------------------------------- medidas por tramo
def measure_cover(edges, arcades, overhangs):
    arcade_area = [a.buffer(0.6) for a in arcades]
    arcade_tree = shapely.STRtree(arcade_area)
    over_tree = shapely.STRtree(overhangs)
    for e in edges:
        line = e["line"]
        hit = [arcade_area[i] for i in arcade_tree.query(line, predicate="intersects")]
        under = min(1.0, line.intersection(unary_union(hit)).length / line.length) if hit else 0.0
        # Túneles y pasos cubiertos tapan la lluvia, pero solo son soportal si van bajo uno.
        e["passage"] = bool(e["fixed"] and not e["arcade"] and under < 0.6)
        if e["fixed"] or e["arcade"]:
            e["cover"], e["partial"] = 1.0, 0.0
            continue
        e["cover"] = under
        samples = [line.interpolate(d) for d in np.arange(1.5, line.length, 3.0)] or [line.interpolate(0.5, normalized=True)]
        near = sum(1 for p in samples if len(over_tree.query(p, predicate="dwithin", distance=6.0)))
        e["partial"] = 0.0 if e["kind"] == 3 else near / len(samples)


def measure_shadow(edges, ground, heights, tree):
    """Para 8 vientos, qué fracción del tramo queda a sotavento de un edificio."""
    owner, xs, ys = [], [], []
    for n, e in enumerate(edges):
        line = e["line"]
        count = max(1, int(line.length // 10))
        for k in range(count):
            p = line.interpolate((k + 0.5) / count, normalized=True)
            owner.append(n)
            xs.append(p.x)
            ys.append(p.y)
    owner, xs, ys = np.array(owner), np.array(xs), np.array(ys)
    samples = np.bincount(owner, minlength=len(edges))
    walls = np.array(ground, dtype=object)
    tall = np.array(heights)
    codes = [""] * len(edges)
    for bearing in range(0, 360, 45):
        ux, uy = math.sin(math.radians(bearing)), math.cos(math.radians(bearing))
        coords = np.stack(
            [np.column_stack((xs, ys)), np.column_stack((xs + ux * SHADOW_REACH, ys + uy * SHADOW_REACH))], axis=1
        )
        rays = shapely.linestrings(coords)
        ray_index, wall_index = tree.query(rays, predicate="intersects")
        best = np.full(len(rays), np.inf)
        if len(ray_index):
            crossing = shapely.intersection(rays[ray_index], walls[wall_index])
            starts = shapely.points(xs[ray_index], ys[ray_index])
            ratio = shapely.distance(starts, crossing) / tall[wall_index]
            np.minimum.at(best, ray_index, ratio)
        for limit in SHADOW_THRESHOLDS:
            counts = np.bincount(owner, weights=(best <= limit).astype(float), minlength=len(edges))
            for n, value in enumerate(counts / samples):
                codes[n] += str(int(round(value * 9)))
        print(f"  sombra de lluvia {bearing:3d}°", flush=True)
    for e, code in zip(edges, codes):
        e["shadow"] = code


def give_names(edges, plazas):
    """Las aceras sin nombre heredan el de la calle paralela más cercana."""
    named = [e for e in edges if e["name"]]
    tree = shapely.STRtree([e["line"] for e in named])
    plaza_polys, plaza_names = [], []
    for p in plazas:
        if primary_name(p):
            for poly in polygons(p["geom"]):
                plaza_polys.append(poly.buffer(4))
                plaza_names.append(primary_name(p))
    plaza_tree = shapely.STRtree(plaza_polys)

    def heading(line):
        a, b = line.coords[0], line.coords[-1]
        return math.atan2(b[1] - a[1], b[0] - a[0])

    for e in edges:
        if e["name"]:
            continue
        middle = e["line"].interpolate(0.5, normalized=True)
        inside = plaza_tree.query(middle, predicate="intersects")
        if len(inside):
            e["name"] = plaza_names[inside[0]]
            continue
        best = None
        for i in tree.query(middle, predicate="dwithin", distance=28):
            other = named[i]["line"]
            turn = abs(math.sin(heading(other) - heading(e["line"])))
            score = other.distance(middle) + 18 * turn
            if best is None or score < best[0]:
                best = (score, named[i]["name"])
        e["name"] = best[1] if best else None


# ---------------------------------------------------------------- salida
def write_graph(edges, path):
    node_ids, nodes, names, name_ids, out = {}, [], [], {}, []

    def node(c):
        key = (round(c[0] * 2), round(c[1] * 2))
        if key not in node_ids:
            node_ids[key] = len(nodes) // 2
            nodes.extend((dm(c[0]), dm(c[1])))
        return node_ids[key]

    def name(text):
        if not text:
            return -1
        if text not in name_ids:
            name_ids[text] = len(names)
            names.append(text)
        return name_ids[text]

    for e in edges:
        coords = list(e["line"].coords)
        a, b = node(coords[0]), node(coords[-1])
        if a == b:
            continue
        out.append([
            a, b, dm(e["line"].length), int(round(e["cover"] * 100)), int(round(e["partial"] * 100)),
            e["kind"], name(e["name"]), e["bearing"], e["shadow"], flat(coords[1:-1]),
            *([1] if e["passage"] else []),
        ])
    data = {"origin": [LON0, LAT0], "scale": [MX, MY], "nodes": nodes, "names": names, "edges": out}
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    return len(nodes) // 2, len(out)


def write_map(raw, path, arcades, overhangs, segments):
    def ring(poly, tolerance):
        simple = poly.simplify(tolerance)
        return [flat(p.exterior.coords) for p in polygons(simple) if p.area > 1]

    def rings(items, tolerance):
        return [r for poly in items for r in ring(poly, tolerance)]

    land = [p for r in load(raw, "land", ["geometry", "class"]) if r["class"] in ("land", "islet") for p in polygons(r["geom"])]
    green = [
        p for r in load(raw, "land_use", ["geometry", "class", "subtype"])
        if r["subtype"] in ("park", "horticulture", "recreation", "golf") or r["class"] in ("grass", "park", "garden")
        for p in polygons(r["geom"])
    ]
    beach = [p for r in load(raw, "land", ["geometry", "class"]) if r["class"] in ("beach", "sand") for p in polygons(r["geom"])]
    water = [p for r in load(raw, "water", ["geometry", "subtype"]) if r["subtype"] in ("water", "pond", "reservoir", "river")
             for p in polygons(r["geom"])]
    widths = {"motorway": 3, "trunk": 3, "primary": 3, "secondary": 2, "tertiary": 2, "residential": 1,
              "living_street": 1, "pedestrian": 1, "unclassified": 1, "service": 0, "unknown": 0}
    roads = []
    for r in segments:
        if r["subtype"] == "road" and r["class"] in widths and not flag_at(r, 0.5, "is_tunnel"):
            roads.append([widths[r["class"]], primary_name(r) or "", flat(r["geom"].simplify(1.0).coords)])
    shelters = []
    for r in load(raw, "infrastructure", ["geometry", "class", "source_tags"]):
        tags = dict(r["source_tags"] or [])
        if tags.get("shelter") == "yes" or r["class"] == "shelter":
            c = r["geom"].centroid
            shelters += [dm(c.x), dm(c.y)]
    outlines, heights = building_outlines(raw)
    buildings = [
        [cls, int(round(height)), shape]
        for poly, height, cls in zip(outlines, heights, cover_classes(outlines, arcades, overhangs))
        for shape in ring(poly, 0.9)
    ]
    counts = [sum(1 for b in buildings if b[0] == c) for c in (2, 1, 0)]
    print(f"  edificios: {counts[0]} con soportal, {counts[1]} con voladizos, {counts[2]} sin nada")

    data = {
        "land": rings(land, 2.0),
        "green": rings(green, 1.5),
        "beach": rings(beach, 1.0),
        "water": rings(water, 1.0),
        "buildings": buildings,
        "arcades": rings(arcades, 0.4),
        "overhangs": rings(overhangs, 0.3),
        "roads": roads,
        "shelters": shelters,
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))


PLACE_KINDS = {
    "hospital": "Hospital", "college_university": "Universidad", "library": "Biblioteca", "high_school": "Instituto",
    "elementary_school": "Colegio", "train_station": "Estación", "public_transit_facility_or_service": "Transporte",
    "public_plaza": "Plaza", "courthouse": "Juzgados", "police_station": "Policía", "government_office": "Administración",
    "community_center": "Centro cívico", "museum": "Museo", "theatre_venue": "Teatro", "movie_theater": "Cine",
    "stadium_arena": "Estadio", "historic_site": "Monumento", "monument": "Monumento", "park": "Parque",
    "cultural_center": "Centro cultural", "shopping": "Centro comercial", "swimming_pool": "Piscina",
    "shopping_mall": "Centro comercial", "department_store": "Grandes almacenes", "aquarium": "Acuario",
}


JUNK_PLACE = re.compile(r"\ben (la )?coruna\b|, ?a coruna|\bespana\b|\bspain\b")
GENERIC = {"praza", "plaza", "praia", "playa", "parque", "monumento", "de", "da", "do", "del", "la", "el", "o", "a"}
# Sitios muy buscados que solo vienen como puntos de interés.
PROMOTE = ["Torre de Hércules", "Estación de tren de A Coruña", "Estación de Autobuses de a Coruña",
           "Aquarium Finisterrae", "Mercado de San Agustín", "Obelisco", "El Corte Inglés",
           "Concello da Coruña", "Hospital Universitario A Coruña"]
BARRIOS = ["macrohood", "neighborhood", "microhood"]  # de mayor a menor
LAND_KINDS = {"plaza": "Plaza", "park": "Parque", "stadium": "Estadio", "university": "Campus", "retail": "Centro comercial"}


def merge_places(landmarks, places):
    """Los sitios principales primero, sin copias ni nombres basura que apunten a otro lado."""
    def core(name):
        return " ".join(w for w in fold(name).split() if w not in GENERIC)

    taken = {core(p[0]) for p in landmarks}
    rest = [p for p in places if not JUNK_PLACE.search(fold(p[0])) and core(p[0]) not in taken]
    return [[*p[:4], 1] for p in landmarks] + [[*p[:4], 0] for p in rest]


def landmarks_from(raw, places):
    found = {}
    for theme, wanted in (("land", {"beach": "Playa"}), ("land_use", LAND_KINDS)):
        for r in load(raw, theme, ["geometry", "names", "class"]):
            name, kind = primary_name(r), wanted.get(r["class"])
            if not name or not kind or (r["class"] == "retail" and not name.startswith("Centro Comercial")):
                continue
            point = r["geom"].representative_point()
            size = r["geom"].area
            if name not in found or size > found[name][0]:
                found[name] = (size, [name, kind, dm(point.x), dm(point.y)])
    areas = load(raw, "division", ["geometry", "names", "subtype"])
    for r in sorted((r for r in areas if r["subtype"] in BARRIOS), key=lambda r: BARRIOS.index(r["subtype"])):
        name = primary_name(r)
        # La ciudad llega hasta poco más abajo de Mesoiro; lo demás son otros concellos.
        if name and name not in found and name != "A Coruña" and r["geom"].y > (43.325 - LAT0) * MY:
            kind = "Plazuela" if name.startswith(("Praza", "Praciña")) else "Barrio"
            found[name] = (0, [name, kind, dm(r["geom"].x), dm(r["geom"].y)])
    for wanted in PROMOTE:
        match = next((p for p in places if fold(p[0]) == fold(wanted)), None)
        if match and wanted not in found:
            found[wanted] = (0, match)
    return [entry for _, entry in found.values()]


def write_search(raw, path, edges):
    streets = defaultdict(list)
    for e in edges:
        if e["name"] and not e["arcade"]:
            p = e["line"].interpolate(0.5, normalized=True)
            streets[e["name"]].append((p.x, p.y))
    street_list = []
    for street, pts in sorted(streets.items()):
        cx, cy = np.mean(pts, axis=0)
        best = min(pts, key=lambda p: (p[0] - cx) ** 2 + (p[1] - cy) ** 2)
        street_list.append([street, dm(best[0]), dm(best[1])])

    addresses = defaultdict(dict)
    for r in load(raw, "address", ["geometry", "street", "number", "address_levels"]):
        town = [level["value"] for level in r["address_levels"] or []]
        number = re.match(r"\d+", r["number"] or "")
        if town != ["A Coruña"] or not r["street"] or not number:
            continue
        addresses[r["street"]].setdefault(int(number.group()), [dm(r["geom"].x), dm(r["geom"].y)])

    places, seen = [], set()
    for r in load(raw, "place", ["geometry", "names", "basic_category", "confidence", "operating_status"]):
        kind = PLACE_KINDS.get(r["basic_category"])
        name = primary_name(r)
        if not kind or not name or (r["confidence"] or 0) < 0.77 or r.get("operating_status") == "permanently_closed":
            continue
        if fold(name) in seen:
            continue
        seen.add(fold(name))
        places.append([name, kind, dm(r["geom"].x), dm(r["geom"].y)])

    data = {
        "streets": street_list,
        "addresses": [[s, [[n, *xy] for n, xy in sorted(v.items())]] for s, v in sorted(addresses.items())],
        "places": merge_places(sorted(landmarks_from(raw, sorted(places))), sorted(places)),
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("raw")
    parser.add_argument("out")
    parser.add_argument("--catastro", help="CONSTRU.shp de la cartografía catastral de A Coruña")
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)

    print("edificios…", flush=True)
    ground, heights, over, shelters = building_layers(args.raw)
    walkways, roofs, juts = checked(CHECKED)
    ground, heights = carve(ground, heights, walkways)
    pieces = open_overhangs(over, ground)
    arcades, overhangs = classify(pieces)
    overhangs = add_juts(overhangs, juts, ground)
    if args.catastro:
        official = catastro_arcades(args.catastro)
        arcades = polygons(unary_union(arcades + official))
        print(f"  catastro: {len(official)} recintos SOP/PJE")
    arcades = polygons(unary_union(arcades + walkways))
    print(f"  comprobado en fotos: {len(walkways)} soportales, {len(roofs)} techos, {len(juts)} primeros pisos salientes")
    # Las marquesinas tapan y se pintan, pero no abren caminos nuevos: muchas están en recintos cerrados.
    canopies = classify(open_overhangs(shelters, ground))[0] + roofs
    roofed = polygons(unary_union(arcades + canopies))
    print(f"  soportales: {len(arcades)}   marquesinas: {len(canopies)}   voladizos: {len(overhangs)}", flush=True)

    ground_tree = shapely.STRtree(ground)
    print("red peatonal…", flush=True)
    edges, segments = street_lines(args.raw)
    links, plazas = plaza_links(edges, args.raw, ground_tree)
    edges += links

    arcade_lines = []
    for poly in arcades:
        depth = 2 * poly.area / poly.length
        for line in centerlines(poly):
            arcade_lines.append(dict(line=line, kind=4, name=None, fixed=False, level=False, arcade=True,
                                     bearing=open_bearing(line, depth, ground, ground_tree), id=len(arcade_lines)))
    cuts, connectors = join_arcades(edges, arcade_lines, ground, ground_tree)
    pieces = []
    for i, e in enumerate(edges):
        pieces += split(e, cuts.get(("e", i), ()))
    for arc in arcade_lines:
        pieces += split(arc, cuts.get(("a", arc["id"]), ()))
    edges = pieces + connectors
    print(f"  tramos: {len(edges)}", flush=True)

    print("cobertura y sombra de lluvia…", flush=True)
    measure_cover(edges, roofed, overhangs)
    measure_shadow(edges, ground, heights, ground_tree)
    give_names(edges, plazas)

    nodes, count = write_graph(edges, f"{args.out}/graph.json")
    write_map(args.raw, f"{args.out}/map.json", roofed, overhangs, segments)
    write_search(args.raw, f"{args.out}/search.json", edges)

    totals = defaultdict(float)
    for e in edges:
        if e["arcade"] and e["name"] and "Aeroporto" not in e["name"]:
            totals[e["name"]] += e["line"].length
    ranking = sorted(totals.items(), key=lambda kv: -kv[1])[:25]
    with open(f"{args.out}/ranking.json", "w", encoding="utf-8") as f:
        json.dump([[k, int(round(v))] for k, v in ranking], f, ensure_ascii=False)
    print(f"nodos {nodes}, tramos {count}")
    for k, v in ranking[:15]:
        print(f"  {v:6.0f} m  {k}")


if __name__ == "__main__":
    main()
