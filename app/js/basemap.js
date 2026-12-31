// Dibuja el plano de la ciudad en teselas canvas a partir de map.json (sin servidores de mapas).
(function (root) {
  'use strict';

  const CELL = 250; // m
  const AREAS = ['land', 'green', 'beach', 'water', 'overhangs', 'arcades'];

  function prepare(data) {
    const grid = new Map();
    const roads = [];
    const add = (layer, coords, extra) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      const pts = new Float32Array(coords.length);
      for (let i = 0; i < coords.length; i += 2) {
        const x = (pts[i] = coords[i] / 10);
        const y = (pts[i + 1] = coords[i + 1] / 10);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      const feature = { layer, pts, x0, y0, x1, y1, ...extra };
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
        for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) {
          const key = i + ',' + j;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(feature);
        }
      }
      return feature;
    };
    for (const layer of AREAS) for (const ring of data[layer] || []) add(layer, ring);
    for (const [cls, height, ring] of data.buildings) add('buildings', ring, { cls, height });
    for (const [width, name, coords] of data.roads) roads.push(add('roads', coords, { width, name }));
    for (let i = 0; i < data.shelters.length; i += 2) add('shelters', data.shelters.slice(i, i + 2));
    return { grid, roads };
  }

  function collect(grid, x0, y0, x1, y1) {
    const found = new Set();
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
      for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) {
        for (const f of grid.get(i + ',' + j) || []) {
          if (f.x1 >= x0 && f.x0 <= x1 && f.y1 >= y0 && f.y0 <= y1) found.add(f);
        }
      }
    }
    const byLayer = {};
    for (const f of found) (byLayer[f.layer] || (byLayer[f.layer] = [])).push(f);
    return byLayer;
  }

  function inside(pts, x, y) {
    let odd = false;
    for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
      if (pts[i + 1] > y !== pts[j + 1] > y && x < ((pts[j] - pts[i]) * (y - pts[i + 1])) / (pts[j + 1] - pts[i + 1]) + pts[i]) odd = !odd;
    }
    return odd;
  }

  // Los tramos del borde de un anillo que pasan por una caja. La costa es un anillo enorme:
  // trazarla entera en cada tesela era más de la mitad de lo que costaba pintarla.
  function edgesNear(pts, x0, y0, x1, y1) {
    const runs = [];
    let run = null;
    for (let i = 0; i < pts.length; i += 2) {
      const j = (i + 2) % pts.length; // el último lado cierra el anillo
      const ax = pts[i], ay = pts[i + 1], bx = pts[j], by = pts[j + 1];
      if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1 || Math.max(ay, by) < y0 || Math.min(ay, by) > y1) {
        run = null;
        continue;
      }
      if (!run) runs.push((run = [ax, ay]));
      run.push(bx, by);
    }
    return runs;
  }

  // Zona sin lluvia a sotavento de cada edificio: su huella arrastrada en la dirección del viento.
  function rainShadow(found, wind, px, py, size, ratio, colour) {
    const sheet = document.createElement('canvas');
    sheet.width = size.x * ratio;
    sheet.height = size.y * ratio;
    const pen = sheet.getContext('2d');
    pen.scale(ratio, ratio);
    pen.fillStyle = colour('--shelter');
    for (const f of found) {
      const off = Router.shadowOffset(wind, f.height);
      if (!off) continue;
      const { pts } = f;
      for (let i = 0; i + 3 < pts.length; i += 2) {
        pen.beginPath();
        pen.moveTo(px(pts[i]), py(pts[i + 1]));
        pen.lineTo(px(pts[i + 2]), py(pts[i + 3]));
        pen.lineTo(px(pts[i + 2] + off.dx), py(pts[i + 3] + off.dy));
        pen.lineTo(px(pts[i] + off.dx), py(pts[i + 1] + off.dy));
        pen.fill();
      }
      pen.beginPath();
      pen.moveTo(px(pts[0] + off.dx), py(pts[1] + off.dy));
      for (let i = 2; i < pts.length; i += 2) pen.lineTo(px(pts[i] + off.dx), py(pts[i + 1] + off.dy));
      pen.fill();
    }
    return sheet;
  }

  // ---- rótulos --------------------------------------------------------------
  // Se colocan una sola vez por nivel de zoom para toda la ciudad: así no se pisan
  // ni se cortan entre teselas.
  const SHOWN = {
    Barrio: [13, 15], Playa: [14, 19], Monumento: [14, 19], Estación: [14, 19], Parque: [15, 19], Plaza: [16, 19], Plazuela: [18, 19],
    Estadio: [15, 19], Acuario: [15, 19], 'Centro comercial': [15, 19], 'Grandes almacenes': [16, 19],
    Hospital: [15, 19], Campus: [15, 19], Administración: [17, 19],
  };

  function collisions() {
    const cells = new Map();
    const R = 24;
    const near = (x, y) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => cells.get(`${Math.floor(x / R) + i},${Math.floor(y / R) + j}`) || []));
    return {
      // circles: [x, y, r] en píxeles. Devuelve false si alguno choca.
      take(circles) {
        if (circles.some(([x, y, r]) => near(x, y).some(([a, b, s]) => Math.hypot(x - a, y - b) < r + s))) return false;
        for (const c of circles) {
          const key = `${Math.floor(c[0] / R)},${Math.floor(c[1] / R)}`;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(c);
        }
        return true;
      },
    };
  }

  function along(x, y, angle, width, height) {
    const out = [];
    const r = height / 2 + 1;
    const steps = Math.max(1, Math.ceil(width / height));
    for (let i = 0; i <= steps; i++) {
      const d = -width / 2 + (width * i) / steps;
      out.push([x + Math.cos(angle) * d, y + Math.sin(angle) * d, r]);
    }
    return out;
  }

  // El tramo casi recto más largo de una calle.
  function straightRun(pts) {
    let best = null;
    let start = 0;
    const heading = (i) => Math.atan2(pts[i + 3] - pts[i + 1], pts[i + 2] - pts[i]);
    for (let i = 0; i + 3 < pts.length; i += 2) {
      let turn = Math.abs(heading(i) - heading(start));
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      if (turn > 0.22) start = i;
      const length = Math.hypot(pts[i + 2] - pts[start], pts[i + 3] - pts[start + 1]);
      if (!best || length > best.length) best = { length, from: start, to: i + 2 };
    }
    return best;
  }

  const fontFor = (z, landmark, kind) => {
    const base = z >= 18 ? 13 : z >= 17 ? 12 : 11;
    if (!landmark) return `${base}px Atkinson, system-ui, sans-serif`;
    if (kind === 'Barrio') return `700 ${z >= 15 ? 15 : 13}px Bricolage, system-ui, sans-serif`;
    return `700 ${base}px Atkinson, system-ui, sans-serif`;
  };

  function placeLabels(z, ppm, roads, landmarks) {
    const ctx = document.createElement('canvas').getContext('2d');
    const grid = collisions();
    const placed = [];
    for (const [name, kind, x, y] of landmarks) {
      const range = SHOWN[kind];
      if (!range || z < range[0] || z > range[1]) continue;
      const font = fontFor(z, true, kind);
      ctx.font = font;
      const width = ctx.measureText(name).width;
      const barrio = kind === 'Barrio';
      const [cx, cy] = [x * ppm, -y * ppm + (barrio ? 0 : 11)];
      if (!grid.take(along(cx, cy, 0, width, 14))) continue;
      placed.push({ text: name, font, x, y, angle: 0, width, dot: !barrio, kind });
    }
    if (z < 15) return placed;
    const widths = new Map();
    const font = fontFor(z, false);
    ctx.font = font;
    const seen = new Map();
    const minimum = z === 15 ? 2 : z === 16 ? 1 : 0;
    const ordered = roads.filter((r) => r.name && r.width >= minimum)
      .map((road) => ({ road, run: straightRun(road.pts) }))
      .filter((c) => c.run)
      .sort((a, b) => b.road.width - a.road.width || b.run.length - a.run.length);
    for (const { road, run } of ordered) {
      if (!widths.has(road.name)) widths.set(road.name, ctx.measureText(road.name).width);
      const width = widths.get(road.name);
      if (run.length * ppm < width * 0.92) continue;
      const { pts } = road;
      const x = (pts[run.from] + pts[run.to]) / 2;
      const y = (pts[run.from + 1] + pts[run.to + 1]) / 2;
      const [cx, cy] = [x * ppm, -y * ppm];
      const others = seen.get(road.name) || [];
      if (others.some(([a, b]) => Math.hypot(cx - a, cy - b) < 300)) continue;
      let angle = Math.atan2(-(pts[run.to + 1] - pts[run.from + 1]), pts[run.to] - pts[run.from]);
      if (angle > Math.PI / 2) angle -= Math.PI;
      if (angle < -Math.PI / 2) angle += Math.PI;
      if (!grid.take(along(cx, cy, angle, width, 11))) continue;
      seen.set(road.name, [...others, [cx, cy]]);
      placed.push({ text: road.name, font, x, y, angle, width });
    }
    return placed;
  }

  // ---- cola de pintado ------------------------------------------------------
  // Pintar todas las teselas de golpe congela la pantalla (en un monitor son más de cien):
  // se pintan unas pocas en cada fotograma, las más cercanas primero y nunca dos veces.
  function paintQueue(draw, {
    budget = 8, rank = () => 0, now = () => performance.now(), schedule = (fn) => requestAnimationFrame(fn),
  } = {}) {
    const pending = new Map(); // tesela → encargo
    let waiting = false;
    const ask = () => {
      if (waiting || !pending.size) return;
      waiting = true;
      schedule(run);
    };
    function run() {
      waiting = false;
      const start = now();
      for (const [tile, job] of [...pending].sort((a, b) => rank(a[1]) - rank(b[1]))) {
        pending.delete(tile);
        draw(tile, job);
        if (now() - start >= budget) break;
      }
      ask();
    }
    return {
      add(tile, job) { pending.set(tile, { ...pending.get(tile), ...job }); ask(); },
      drop(tile) { pending.delete(tile); },
    };
  }

  // ---- capa -----------------------------------------------------------------
  function create(L, data, projection, landmarks = []) {
    let wind = null;
    let shelterOn = true;
    let photoOn = false;
    const { grid, roads } = prepare(data);
    const labelCache = new Map();
    let palette = new Map();
    const colour = (name) => {
      if (!palette.has(name)) palette.set(name, getComputedStyle(document.documentElement).getPropertyValue(name).trim());
      return palette.get(name);
    };

    const Layer = L.GridLayer.extend({
      initialize(options) {
        L.GridLayer.prototype.initialize.call(this, options);
        this._queue = paintQueue((tile, { coords, done }) => {
          if (!this._map) return;
          this._paint(tile, coords);
          if (done) done(null, tile);
        }, { rank: ({ coords }) => this._distance(coords) });
        this.on('tileunload', ({ tile }) => this._queue.drop(tile));
      },

      createTile(coords, done) {
        const size = this.getTileSize();
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const tile = document.createElement('canvas');
        tile.width = size.x * ratio;
        tile.height = size.y * ratio;
        this._queue.add(tile, { coords, done });
        return tile;
      },

      // Vuelve a pintar las teselas que ya hay, sobre lo que tienen: así no parpadea.
      repaint() {
        for (const { el, coords } of Object.values(this._tiles || {})) this._queue.add(el, { coords });
      },

      // Del centro de la pantalla a la tesela; las de otro nivel de zoom, al final.
      _distance(coords) {
        const size = this.getTileSize();
        const centre = this._map.project(this._map.getCenter(), coords.z);
        const away = Math.hypot((coords.x + 0.5) * size.x - centre.x, (coords.y + 0.5) * size.y - centre.y);
        return away + (coords.z === this._map.getZoom() ? 0 : 1e9);
      },

      _paint(tile, coords) {
        const size = this.getTileSize();
        const ratio = tile.width / size.x;
        const ctx = tile.getContext('2d');
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

        const nw = projection.toLocal(this._map.unproject([coords.x * size.x, coords.y * size.y], coords.z));
        const se = projection.toLocal(this._map.unproject([(coords.x + 1) * size.x, (coords.y + 1) * size.y], coords.z));
        const sx = size.x / (se.x - nw.x); // píxeles por metro
        const sy = size.y / (nw.y - se.y);
        const px = (x) => (x - nw.x) * sx;
        const py = (y) => (nw.y - y) * sy;
        const pad = Math.max(24 / sx, 50); // sombras y bordes de edificios vecinos
        const found = collect(grid, nw.x - pad, se.y - pad, se.x + pad, nw.y + pad);
        const z = coords.z;

        const trace = (f, close, dx = 0, dy = 0) => {
          ctx.moveTo(px(f.pts[0]) + dx, py(f.pts[1]) + dy);
          for (let i = 2; i < f.pts.length; i += 2) ctx.lineTo(px(f.pts[i]) + dx, py(f.pts[i + 1]) + dy);
          if (close) ctx.closePath();
        };
        const path = (list, close = true) => {
          ctx.beginPath();
          for (const f of list || []) trace(f, close);
        };
        const fill = (layer, style) => {
          path(found[layer]);
          ctx.fillStyle = style;
          ctx.fill();
        };

        ctx.clearRect(0, 0, size.x, size.y); // al repintar sobre la tesela no debe quedar nada de antes
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        // Con la foto aérea debajo solo se dibuja lo que la foto no cuenta: qué tapa y los nombres.
        if (!photoOn) {
          ctx.fillStyle = colour('--map-sea');
          ctx.fillRect(0, 0, size.x, size.y);
          // Aguas someras: un halo claro alrededor de la costa.
          ctx.strokeStyle = colour('--map-shallow');
          ctx.lineWidth = Math.max(6, Math.min(26, 30 * sx));
          const reach = ctx.lineWidth / 2 / Math.min(sx, sy) + 1; // lo que asoma el trazo desde fuera
          ctx.beginPath();
          for (const f of found.land || []) {
            for (const pts of edgesNear(f.pts, nw.x - reach, se.y - reach, se.x + reach, nw.y + reach)) trace({ pts }, false);
          }
          ctx.stroke();
          fill('land', colour('--map-land'));
          fill('green', colour('--map-green'));
          fill('beach', colour('--map-beach'));
          fill('water', colour('--map-sea'));

          const roadWidth = (w) => Math.max(z >= 16 ? [3, 7, 10, 13][w] * sx : [0.5, 1, 2, 3][w] * (z - 12) * 0.6, 0.5);
          for (const [style, extra] of [[colour('--map-casing'), 2], [colour('--map-road'), 0]]) {
            ctx.strokeStyle = style;
            for (let w = 0; w <= 3; w++) {
              if (w === 0 && z < 16) continue;
              path((found.roads || []).filter((f) => f.width === w), false);
              ctx.lineWidth = roadWidth(w) + extra;
              ctx.stroke();
            }
          }
        }

        if (z >= 16 && shelterOn && wind && found.buildings) {
          ctx.globalAlpha = photoOn ? 0.12 : 0.34;
          ctx.drawImage(rainShadow(found.buildings, wind, px, py, size, ratio, colour), 0, 0, size.x, size.y);
          ctx.globalAlpha = 1;
        }

        if (z >= 14 && found.buildings) {
          if (z >= 16 && !photoOn) {
            // Sombra arrojada según la altura: da relieve sin mover la huella.
            ctx.beginPath();
            for (const f of found.buildings) {
              const lift = Math.min(5.5, 1 + f.height * 0.13) * sx;
              trace(f, true, lift * 0.75, lift);
            }
            ctx.fillStyle = colour('--map-shade');
            ctx.fill();
          }
          // Cada edificio según lo que tapa: soportal, voladizo o nada.
          // Sobre la foto el relleno deja ver el tejado.
          for (const [cls, style, line, weight, veil] of [
            [0, '--map-building', '--map-building-line', 0.8, 0],
            [1, '--house-partial', '--house-partial-line', 1, 0.3],
            [2, '--house-arcade', '--arcade-line', 1.8, 0.45],
          ]) {
            if (photoOn && !veil) continue;
            path(found.buildings.filter((f) => f.cls === cls));
            ctx.fillStyle = colour(style);
            ctx.globalAlpha = photoOn ? veil : 1;
            ctx.fill();
            ctx.globalAlpha = 1;
            if (z >= 16 || cls === 2) {
              ctx.strokeStyle = colour(line);
              ctx.lineWidth = weight;
              ctx.stroke();
            }
          }
        }
        ctx.globalAlpha = photoOn ? 0.75 : 1;
        if (z >= 16) fill('overhangs', colour('--overhang'));
        fill('arcades', colour('--arcade'));
        ctx.globalAlpha = 1;
        if (found.arcades) {
          path(found.arcades);
          ctx.strokeStyle = colour('--arcade-line');
          ctx.lineWidth = z >= 17 ? 1 : 2;
          ctx.stroke();
        }
        if (z >= 17 && found.shelters) {
          ctx.fillStyle = colour('--arcade');
          ctx.strokeStyle = colour('--map-label');
          ctx.lineWidth = 1.5;
          for (const f of found.shelters) {
            ctx.beginPath();
            ctx.rect(px(f.pts[0]) - 4, py(f.pts[1]) - 4, 8, 8);
            ctx.fill();
            ctx.stroke();
          }
        }

        if (!labelCache.has(z)) labelCache.set(z, placeLabels(z, sx, roads, landmarks));
        drawLabels(ctx, labelCache.get(z), size, px, py, colour);
      },
    });

    const layer = new Layer({
      minZoom: 13, maxZoom: 19, keepBuffer: 3, updateWhenZooming: false, zIndex: 1,
      attribution: '© OpenStreetMap · Overture Maps',
    });
    // Solo se repinta si cambia algo que se note.
    layer.setShelter = (next, on = true) => {
      const rounded = next && next.speed >= 8 ? { from: (Math.round(next.from / 10) * 10) % 360, speed: Math.round(next.speed / 5) * 5 } : null;
      if (on === shelterOn && JSON.stringify(rounded) === JSON.stringify(wind)) return;
      wind = rounded;
      shelterOn = on;
      layer.repaint();
    };
    layer.setPhoto = (on) => {
      if (on === photoOn) return;
      photoOn = on;
      layer.repaint();
    };
    layer.restyle = () => {
      palette = new Map();
      labelCache.clear();
      layer.repaint();
    };
    layer.buildingAt = ({ x, y }) => (collect(grid, x, y, x, y).buildings || []).find((f) => inside(f.pts, x, y)) || null;
    return layer;
  }

  // Ortofoto oficial (PNOA, del Instituto Geográfico Nacional). Va debajo del plano y necesita red.
  // `onFail` salta si fallan cuatro teselas seguidas: sin red no habría mapa que ver.
  const photo = (L, onFail = () => {}) => {
    let failed = 0;
    return L.tileLayer(
      'https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=OI.OrthoimageCoverage'
      + '&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg',
      {
        minZoom: 13, maxZoom: 20, zIndex: 0, detectRetina: true, updateWhenZooming: false,
        attribution: 'Foto: PNOA © IGN (CC BY 4.0)',
      },
    )
      .on('add', () => { failed = 0; })
      .on('tileload', () => { failed = 0; })
      .on('tileerror', () => { if (++failed === 4) onFail(); });
  };

  function drawLabels(ctx, labels, size, px, py, colour) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const label of labels) {
      const x = px(label.x);
      const y = py(label.y);
      const reach = label.width / 2 + 24;
      if (x < -reach || x > size.x + reach || y < -reach || y > size.y + reach) continue;
      const barrio = label.kind === 'Barrio';
      ctx.save();
      ctx.translate(x, y);
      if (label.dot) {
        ctx.beginPath();
        ctx.arc(0, 0, 3.2, 0, 7);
        ctx.fillStyle = colour(label.kind === 'Playa' ? '--map-label-sea' : '--map-label');
        ctx.fill();
        ctx.strokeStyle = colour('--map-land');
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.translate(0, 11);
      }
      ctx.rotate(label.angle);
      ctx.font = label.font;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = colour('--map-halo');
      ctx.fillStyle = colour(barrio ? '--map-label-area' : label.kind === 'Playa' ? '--map-label-sea' : '--map-label');
      ctx.strokeText(label.text, 0, 0);
      ctx.fillText(label.text, 0, 0);
      ctx.restore();
    }
  }

  root.Basemap = { create, photo, paintQueue, edgesNear };
})(this);
