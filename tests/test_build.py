import json
import sys
import tempfile
import unittest
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
from shapely.geometry import LineString, box

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "pipeline"))
import build_data  # noqa: E402


class CoverClasses(unittest.TestCase):
    def test_marca_soportal_voladizo_y_nada(self):
        with_arcade, with_balcony, plain = box(0, 0, 20, 12), box(40, 0, 60, 12), box(80, 0, 100, 12)
        arcades = [box(0, 0, 20, 4)]
        overhangs = [box(40, -1, 60, 0)]  # sobresale de la fachada, sin solaparse con la huella
        got = build_data.cover_classes([with_arcade, with_balcony, plain], arcades, overhangs)
        self.assertEqual(got, [2, 1, 0])

    def test_un_soportal_que_solo_roza_no_marca_al_vecino(self):
        neighbour = box(20, 0, 40, 12)
        got = build_data.cover_classes([neighbour], [box(0, 0, 20, 4)], [])
        self.assertEqual(got, [0])


    def test_un_techo_grande_pegado_a_la_fachada_tambien_tapa(self):
        house = box(0, 0, 12, 10)
        canopy = box(2, -4, 10, 0)  # delante de la puerta: sobresale, no está dentro de la huella
        self.assertEqual(build_data.cover_classes([house], [canopy], []), [2])

    def test_el_soportal_de_un_edificio_no_marca_al_que_tiene_al_lado(self):
        owner, neighbour = box(0, 0, 20, 12), box(20, 0, 40, 12)
        arcade = box(0, 0, 20, 8)  # es del primero; el segundo lo toca 8 m
        self.assertEqual(build_data.cover_classes([owner, neighbour], [arcade], []), [2, 0])


class OpenRoofs(unittest.TestCase):
    def test_una_marquesina_no_es_un_edificio_macizo(self):
        def shape(east):
            return box(build_data.LON0 + east, build_data.LAT0, build_data.LON0 + east + 1e-4, build_data.LAT0 + 1e-4).wkb

        with tempfile.TemporaryDirectory() as raw:
            columns = dict(height=pa.float64(), num_floors=pa.int64(), min_floor=pa.int64())
            rows = [{"id": k, "geometry": shape(i * 1e-3), "class": k, "has_parts": False} for i, k in enumerate(["apartments", "shelter", "roof"])]
            schema = pa.schema([("id", pa.string()), ("geometry", pa.binary()), ("class", pa.string()), ("has_parts", pa.bool_()), *columns.items()])
            pq.write_table(pa.Table.from_pylist(rows, schema=schema), f"{raw}/building.parquet")
            part = pa.schema([("geometry", pa.binary()), ("building_id", pa.string()), ("min_height", pa.float64()), *columns.items()])
            pq.write_table(pa.Table.from_pylist([], schema=part), f"{raw}/building_part.parquet")

            ground, _, over, shelters = build_data.building_layers(raw)
            outlines, _ = build_data.building_outlines(raw)
        self.assertEqual([len(ground), len(over), len(shelters), len(outlines)], [1, 1, 1, 1])


class Checked(unittest.TestCase):
    """Lo comprobado en fotos (o avisado por la gente) se añade a lo que trae OpenStreetMap."""

    def test_un_soportal_crea_camino_y_un_techo_solo_tapa(self):
        a, b, c = [43.3600, -8.4100], [43.3600, -8.4096], [43.3600, -8.4092]
        entries = [{"tipo": "add", "desde": a, "hasta": b, "fuente": "foto"},
                   {"tipo": "techo", "desde": b, "hasta": c, "fondo": 6, "fuente": "foto"}]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "comprobado.json"
            path.write_text(json.dumps(entries), encoding="utf-8")
            walkways, roofs, juts = build_data.checked(path)
        length = 0.0004 * build_data.MX
        self.assertEqual([len(walkways), len(roofs)], [1, 1])
        self.assertAlmostEqual(walkways[0].area, length * 3, delta=1)
        self.assertAlmostEqual(roofs[0].area, length * 6, delta=1)

    def test_una_fachada_curva_se_apunta_con_varios_puntos(self):
        points = [[43.3600, -8.4100], [43.3600, -8.4096], [43.3604, -8.4096]]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "comprobado.json"
            path.write_text(json.dumps([{"tipo": "add", "puntos": points, "fondo": 4, "fuente": "foto"}]), encoding="utf-8")
            walkways, roofs, juts = build_data.checked(path)
        length = 0.0004 * build_data.MX + 0.0004 * build_data.MY
        self.assertEqual([len(walkways), len(roofs)], [1, 0])
        self.assertEqual(walkways[0].geom_type, "Polygon")
        self.assertAlmostEqual(walkways[0].area, length * 4, delta=5)

    def test_un_primer_piso_saliente_marca_su_edificio_y_no_al_vecino(self):
        house, neighbour = box(0, 0, 10, 10), box(10, 0, 20, 10)
        geo = lambda x, y: [build_data.LAT0 + y / build_data.MY, build_data.LON0 + x / build_data.MX]
        # la línea va medio metro por fuera de la fachada sur, de esquina a esquina
        entry = {"tipo": "vuelo", "desde": geo(0, -0.5), "hasta": geo(10, -0.5), "fondo": 1, "fuente": "foto"}
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "comprobado.json"
            path.write_text(json.dumps([entry]), encoding="utf-8")
            walkways, roofs, juts = build_data.checked(path)
        self.assertEqual([len(walkways), len(roofs), len(juts)], [0, 0, 1])
        self.assertAlmostEqual(juts[0].area, 10, delta=1)
        overhangs = build_data.add_juts([], juts, [house, neighbour])
        self.assertEqual(build_data.cover_classes([house, neighbour], [], overhangs), [1, 0])

    def test_un_vuelo_que_ya_estaba_en_el_mapa_no_se_dibuja_dos_veces(self):
        known, seen = box(0, -1, 10, 0), box(2, -1, 12, 0)
        overhangs = build_data.add_juts([known], [seen], [box(0, 0, 12, 10)])
        self.assertEqual(len(overhangs), 1)
        self.assertAlmostEqual(overhangs[0].area, 12, delta=0.5)

    def test_bajo_un_soportal_comprobado_no_hay_pared(self):
        ground, heights = build_data.carve([box(0, 0, 40, 20), box(60, 0, 80, 20)], [12.0, 7.0], [box(0, 0, 40, 4)])
        self.assertEqual(heights, [12.0, 7.0])
        self.assertAlmostEqual(sum(g.area for g in ground), 40 * 16 + 20 * 20, delta=1)

    def test_la_lista_del_proyecto_se_puede_leer(self):
        for entry in json.loads(build_data.CHECKED.read_text(encoding="utf-8")):
            self.assertIn(entry["tipo"], ("add", "techo", "vuelo"))
            self.assertTrue(entry["fuente"])
            for lat, lng in entry.get("puntos") or (entry["desde"], entry["hasta"]):
                self.assertTrue(43.29 < lat < 43.41 and -8.49 < lng < -8.34, entry)


class SearchPlaces(unittest.TestCase):
    def test_quita_duplicados_que_llevarian_a_otro_sitio(self):
        landmarks = [["Praza de María Pita", "Plaza", 100, 100], ["Praia de Riazor", "Playa", 500, 500]]
        places = [
            ["Plaza Maria De Pita En La Coruña", "Plaza", 100, 34000],
            ["Torre de Hercules, A Coruna, Espana", "Monumento", 9000, 9000],
            ["Torre de Hércules", "Monumento", 2000, 2000],
            ["Praia De Riazor", "Playa", 9000, 9000],
            ["Estación de tren de A Coruña", "Estación", 50, 50],
        ]
        got = [p[0] for p in build_data.merge_places(landmarks, places)]
        self.assertEqual(got, ["Praza de María Pita", "Praia de Riazor", "Torre de Hércules", "Estación de tren de A Coruña"])

    def test_los_sitios_principales_van_marcados(self):
        got = build_data.merge_places([["Praia de Riazor", "Playa", 1, 1]], [["Bar Pepe", "Bar", 2, 2]])
        self.assertEqual([p[4] for p in got], [1, 0])


class Passages(unittest.TestCase):
    def test_un_paso_cubierto_lejos_de_los_soportales_no_es_un_soportal(self):
        def edge(y, fixed=False, arcade=False):
            return dict(line=LineString([(0, y), (20, y)]), fixed=fixed, arcade=arcade, kind=1)

        tunnel, under_arcade, arcade, street = edge(50, fixed=True), edge(2, fixed=True), edge(2, arcade=True), edge(90)
        build_data.measure_cover([tunnel, under_arcade, arcade, street], [box(0, 0, 20, 4)], [])
        self.assertEqual([e["passage"] for e in [tunnel, under_arcade, arcade, street]], [True, False, False, False])
        self.assertEqual(tunnel["cover"], 1.0)


if __name__ == "__main__":
    unittest.main()
