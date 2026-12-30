// Rutas a pie que penalizan la lluvia que te cae encima. Sin dependencias.
(function (root) {
  'use strict';

  const CELL = 60; // m
  const SNAP_MAX = 150; // m
  const WALK_M_PER_MIN = 78; // 4,7 km/h
  const STAIRS = 3;

  function load(json) {
    const n = json.nodes.length / 2;
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      x[i] = json.nodes[2 * i] / 10;
      y[i] = json.nodes[2 * i + 1] / 10;
    }
    const adj = Array.from({ length: n }, () => []);
    const grid = new Map();
    const edges = json.edges.map((raw, id) => {
      const [a, b, , cover, partial, kind, name, bearing, shadow, inner, passage] = raw;
      const pts = [[x[a], y[a]]];
      for (let i = 0; i < inner.length; i += 2) pts.push([inner[i] / 10, inner[i + 1] / 10]);
      pts.push([x[b], y[b]]);
      const acc = [0];
      for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + dist(pts[i - 1], pts[i]));
      adj[a].push(id);
      adj[b].push(id);
      for (let i = 1; i < pts.length; i++) {
        cellsOfBox(pts[i - 1], pts[i], 0, (key) => {
          let bucket = grid.get(key);
          if (!bucket) grid.set(key, (bucket = new Set()));
          bucket.add(id);
        });
      }
      return {
        id, a, b, pts, acc, length: acc[acc.length - 1],
        cover: cover / 100, baseCover: cover / 100, partial: partial / 100,
        kind, name: name >= 0 ? json.names[name] : null, bearing, shadow,
        passage: passage === 1, basePassage: passage === 1,
      };
    });
    markMainNetwork(n, adj, edges);
    return { x, y, adj, edges, grid, origin: json.origin, scale: json.scale };
  }

  // Marca los tramos del mayor conjunto conectado: solo a esos se puede enganchar un punto.
  function markMainNetwork(n, adj, edges) {
    const group = new Int32Array(n).fill(-1);
    let biggest = 0;
    let biggestSize = 0;
    for (let start = 0, id = 0; start < n; start++) {
      if (group[start] >= 0) continue;
      let size = 0;
      const stack = [start];
      group[start] = id;
      while (stack.length) {
        const node = stack.pop();
        size++;
        for (const e of adj[node]) {
          const other = edges[e].a === node ? edges[e].b : edges[e].a;
          if (group[other] < 0) { group[other] = id; stack.push(other); }
        }
      }
      if (size > biggestSize) { biggest = id; biggestSize = size; }
      id++;
    }
    for (const e of edges) e.main = group[e.a] === biggest;
  }

  function dist(p, q) {
    return Math.hypot(p[0] - q[0], p[1] - q[1]);
  }

  function cellsOfBox(p, q, pad, visit) {
    const x0 = Math.floor((Math.min(p[0], q[0]) - pad) / CELL);
    const x1 = Math.floor((Math.max(p[0], q[0]) + pad) / CELL);
    const y0 = Math.floor((Math.min(p[1], q[1]) - pad) / CELL);
    const y1 = Math.floor((Math.max(p[1], q[1]) + pad) / CELL);
    for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) visit(i + ',' + j);
  }

  function project(p, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    const point = [a[0] + t * dx, a[1] + t * dy];
    return { t, point, d: dist(p, point) };
  }

  function nearest(net, p, max = SNAP_MAX) {
    const q = [p.x, p.y];
    let best = null;
    const seen = new Set();
    cellsOfBox(q, q, max, (key) => {
      for (const id of net.grid.get(key) || []) {
        if (seen.has(id)) continue;
        seen.add(id);
        const e = net.edges[id];
        if (!e.main) continue;
        for (let i = 1; i < e.pts.length; i++) {
          const hit = project(q, e.pts[i - 1], e.pts[i]);
          if (hit.d <= max && (!best || hit.d < best.dist)) {
            best = { edge: e, dist: hit.d, at: e.acc[i - 1] + hit.t * (e.acc[i] - e.acc[i - 1]), point: hit.point };
          }
        }
      }
    });
    return best;
  }

  function angleBetween(a, b) {
    return Math.abs(((a - b + 540) % 360) - 180);
  }

  // Viento a pie de calle (60 % del de 10 m) entre la velocidad de caída de la gota (6 m/s).
  const slant = (speed) => ((speed / 3.6) * 0.6) / 6;

  // Hacia dónde y cuánto se extiende la zona sin lluvia de un edificio de cierta altura.
  function shadowOffset(wind, height) {
    if (!wind || !wind.speed) return null;
    const length = Math.min(45, height * slant(wind.speed));
    if (length < 1) return null;
    const towards = ((wind.from + 180) * Math.PI) / 180;
    return { dx: Math.sin(towards) * length, dy: Math.cos(towards) * length, length };
  }

  // Fracción del tramo a sotavento de un edificio, según el viento (km/h, de dónde).
  function shelter(code, from, speed) {
    if (!speed || !code) return 0;
    const k = slant(speed);
    const at = (dir) => {
      const [f0, f1, f2] = [0, 1, 2].map((t) => Number(code[dir * 3 + t]) / 9);
      if (k <= 0.5) return (f0 * k) / 0.5;
      if (k <= 1) return f0 + ((f1 - f0) * (k - 0.5)) / 0.5;
      if (k <= 1.7) return f1 + ((f2 - f1) * (k - 1)) / 0.7;
      return f2;
    };
    const pos = (((from % 360) + 360) % 360) / 45;
    const low = Math.floor(pos) % 8;
    const mix = pos - Math.floor(pos);
    return at(low) * (1 - mix) + at((low + 1) % 8) * mix;
  }

  // 0 = no te cae nada, 1 = a la intemperie.
  function exposure(edge, wind) {
    const speed = (wind && wind.speed) || 0;
    const from = (wind && wind.from) || 0;
    const roof = edge.partial * 0.45 * (speed > 30 ? 0.5 : 1);
    const open = (1 - edge.cover) * (1 - roof) * (1 - 0.6 * shelter(edge.shadow, from, speed));
    let leak = 0;
    if (edge.cover > 0 && edge.bearing >= 0 && speed > 10) {
      const off = angleBetween(from, edge.bearing);
      if (off < 75) leak = Math.min(0.5, (speed - 10) / 60) * Math.cos((off * Math.PI) / 180);
    }
    return open + edge.cover * leak;
  }

  function heap() {
    const items = [];
    return {
      get size() { return items.length; },
      push(cost, node) {
        items.push([cost, node]);
        let i = items.length - 1;
        while (i > 0) {
          const up = (i - 1) >> 1;
          if (items[up][0] <= items[i][0]) break;
          [items[up], items[i]] = [items[i], items[up]];
          i = up;
        }
      },
      pop() {
        const top = items[0];
        const last = items.pop();
        if (items.length) {
          items[0] = last;
          let i = 0;
          for (;;) {
            let m = i;
            for (const c of [2 * i + 1, 2 * i + 2]) if (c < items.length && items[c][0] < items[m][0]) m = c;
            if (m === i) break;
            [items[m], items[i]] = [items[i], items[m]];
            i = m;
          }
        }
        return top;
      },
    };
  }

  function search(net, start, end, perMetre) {
    const prev = new Map();
    const best = new Map();
    const queue = heap();
    const offer = (node, cost, edge, from) => {
      if (cost < (best.has(node) ? best.get(node) : Infinity)) {
        best.set(node, cost);
        prev.set(node, { edge, from });
        queue.push(cost, node);
      }
    };
    const s = start.edge;
    const t = end.edge;
    offer(s.a, start.at * perMetre(s), s, null);
    offer(s.b, (s.length - start.at) * perMetre(s), s, null);
    let total = s === t ? Math.abs(end.at - start.at) * perMetre(s) : Infinity;
    let last = null;
    while (queue.size) {
      const [cost, node] = queue.pop();
      if (cost >= total) break;
      if (cost > best.get(node)) continue;
      if (node === t.a && cost + end.at * perMetre(t) < total) {
        total = cost + end.at * perMetre(t);
        last = node;
      }
      if (node === t.b && cost + (t.length - end.at) * perMetre(t) < total) {
        total = cost + (t.length - end.at) * perMetre(t);
        last = node;
      }
      for (const id of net.adj[node]) {
        const e = net.edges[id];
        const other = e.a === node ? e.b : e.a;
        offer(other, cost + e.length * perMetre(e), e, node);
      }
    }
    if (total === Infinity) return null;
    if (last === null) return [{ edge: s, from: start.at, to: end.at }];
    const pieces = [{ edge: t, from: last === t.a ? 0 : t.length, to: end.at }];
    let node = last;
    for (;;) {
      const step = prev.get(node);
      const e = step.edge;
      if (step.from === null) {
        pieces.unshift({ edge: e, from: start.at, to: node === e.a ? 0 : e.length });
        return pieces;
      }
      const forward = e.b === node && e.a === step.from;
      pieces.unshift({ edge: e, from: forward ? 0 : e.length, to: forward ? e.length : 0 });
      node = step.from;
    }
  }

  function slice(edge, from, to) {
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const at = (d) => {
      let i = 1;
      while (i < edge.acc.length - 1 && edge.acc[i] < d) i++;
      const span = edge.acc[i] - edge.acc[i - 1];
      const t = span ? (d - edge.acc[i - 1]) / span : 0;
      const [p, q] = [edge.pts[i - 1], edge.pts[i]];
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    };
    const out = [at(lo)];
    edge.acc.forEach((d, i) => { if (d > lo && d < hi) out.push(edge.pts[i]); });
    out.push(at(hi));
    return from <= to ? out : out.reverse();
  }

  // Con viento, además, puede quedar a sotavento de un edificio ('lee').
  function classOf(edge, wind) {
    if (edge.cover >= 0.6) return edge.passage ? 'passage' : 'covered'; // 'passage': túnel o paso cubierto
    if (edge.cover >= 0.25 || edge.partial >= 0.5) return 'partial';
    if (wind && wind.speed >= 8 && shelter(edge.shadow, wind.from, wind.speed) >= 0.5) return 'lee';
    return 'open';
  }

  function summarise(pieces, wind) {
    const coords = [];
    const segments = [];
    const legs = [];
    let length = 0;
    let covered = 0;
    let partial = 0;
    let wet = 0;
    let effort = 0;
    for (const piece of pieces) {
      const e = piece.edge;
      const len = Math.abs(piece.to - piece.from);
      if (len < 0.05) continue;
      const line = slice(e, piece.from, piece.to);
      coords.push(...(coords.length ? line.slice(1) : line));
      length += len;
      covered += len * e.cover;
      partial += len * (1 - e.cover) * e.partial;
      wet += len * exposure(e, wind);
      effort += len * (e.kind === STAIRS ? 1.6 : 1);
      const cls = classOf(e);
      const drawn = classOf(e, wind); // el dibujo distingue el resguardo; la lista de calles, no
      const seg = segments[segments.length - 1];
      if (seg && seg.cls === drawn) {
        seg.coords.push(...line.slice(1));
        seg.length += len;
      } else segments.push({ cls: drawn, length: len, coords: line.slice() });
      const name = e.name || (e.kind === STAIRS ? 'Escaleras' : 'Paso sin nombre');
      const leg = legs[legs.length - 1];
      if (leg && leg.name === name && leg.cls === cls) leg.length += len;
      else legs.push({ name, cls, length: len });
    }
    return { coords, segments, legs: tidy(legs), length, covered, partial, wet, minutes: effort / WALK_M_PER_MIN };
  }

  // Los trocitos de pocos metros (cruces, enlaces) no merecen una línea propia.
  // El dibujo y la barra conservan el detalle; la lista de calles, no.
  function tidy(legs) {
    const out = [];
    for (const leg of legs) {
      const last = out[out.length - 1];
      if (!last) out.push({ ...leg });
      else if (leg.length < 8) last.length += leg.length;
      else if (last.length < 8) out[out.length - 1] = { ...leg, length: leg.length + last.length };
      else if (last.name === leg.name && (last.cls === leg.cls || Math.min(last.length, leg.length) < 25)) {
        if (leg.length > last.length) last.cls = leg.cls;
        last.length += leg.length;
      } else out.push({ ...leg });
    }
    return out;
  }

  function route(net, from, to, options = {}) {
    const { weight = 4, wind = null } = options;
    const start = nearest(net, from);
    const end = nearest(net, to);
    if (!start || !end) return null;
    const perMetre = (e) => 1 + weight * exposure(e, wind) + (e.kind === STAIRS ? 0.3 : 0);
    const pieces = search(net, start, end, perMetre);
    return pieces && summarise(pieces, wind);
  }

  // Las opciones que de verdad son distintas: la corta, una intermedia y la más seca.
  function alternatives(net, from, to, wind = null) {
    const short = route(net, from, to, { weight: 0, wind });
    if (!short) return [];
    const dry = route(net, from, to, { weight: 10, wind });
    const middle = route(net, from, to, { weight: 2.5, wind });
    const out = [{ kind: 'short', route: short }];
    const worth = short.wet - dry.wet >= 15;
    // Menos de 40 m (o un 8 %) de diferencia bajo la lluvia no se nota.
    const enough = Math.max(20, Math.min(40, short.wet * 0.2), short.wet * 0.08);
    const differs = (a, b) => Math.abs(a.length - b.length) >= 15 && Math.abs(a.wet - b.wet) >= enough;
    if (worth && differs(middle, short) && differs(middle, dry)) out.push({ kind: 'balanced', route: middle });
    if (worth) out.push({ kind: 'dry', route: dry });
    return out;
  }

  // El soportal al que antes se llega andando.
  function nearestCover(net, from, wind = null, max = 700) {
    const start = nearest(net, from);
    if (!start) return null;
    const covered = (e) => e.cover >= 0.6 && !e.passage; // un túnel no es un soportal
    const done = (pieces, edge) => {
      const summary = summarise(pieces, wind);
      return { ...summary, name: edge.name || 'Soportal', here: summary.length < 1 };
    };
    const s = start.edge;
    if (covered(s)) return { ...done([], s), coords: [start.point] };
    const queue = heap();
    const best = new Map();
    const prev = new Map();
    const offer = (node, cost, edge, back) => {
      if (cost <= max && cost < (best.has(node) ? best.get(node) : Infinity)) {
        best.set(node, cost);
        prev.set(node, { edge, from: back });
        queue.push(cost, node);
      }
    };
    offer(s.a, start.at, s, null);
    offer(s.b, s.length - start.at, s, null);
    while (queue.size) {
      const [cost, node] = queue.pop();
      if (cost > best.get(node)) continue;
      const roof = net.adj[node].map((id) => net.edges[id]).find(covered);
      if (roof) {
        const pieces = [];
        let at = node;
        for (;;) {
          const step = prev.get(at);
          const e = step.edge;
          if (step.from === null) {
            pieces.unshift({ edge: e, from: start.at, to: at === e.a ? 0 : e.length });
            break;
          }
          const forward = e.b === at && e.a === step.from;
          pieces.unshift({ edge: e, from: forward ? 0 : e.length, to: forward ? e.length : 0 });
          at = step.from;
        }
        return done(pieces, roof);
      }
      for (const id of net.adj[node]) {
        const e = net.edges[id];
        offer(e.a === node ? e.b : e.a, cost + e.length, e, node);
      }
    }
    return null;
  }

  // Correcciones del usuario: [{type:'add'|'remove', a:{x,y}, b:{x,y}}]
  function applyUserArcades(net, list) {
    for (const e of net.edges) {
      e.cover = e.baseCover;
      e.passage = e.basePassage;
    }
    for (const item of list) {
      const a = [item.a.x, item.a.y];
      const b = [item.b.x, item.b.y];
      const heading = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const touched = new Set();
      cellsOfBox(a, b, 12, (key) => (net.grid.get(key) || []).forEach((id) => touched.add(id)));
      for (const id of touched) {
        const e = net.edges[id];
        const [p, q] = [e.pts[0], e.pts[e.pts.length - 1]];
        const turn = Math.abs(Math.sin(Math.atan2(q[1] - p[1], q[0] - p[0]) - heading));
        if (turn > 0.57) continue;
        const steps = Math.max(1, Math.round(e.length / 4));
        let inside = 0;
        for (let i = 0; i < steps; i++) {
          const [point] = slice(e, ((i + 0.5) / steps) * e.length, e.length);
          if (project(point, a, b).d <= 9) inside++;
        }
        const share = inside / steps;
        if (!share) continue;
        e.cover = item.type === 'add' ? Math.max(e.cover, share) : e.cover * (1 - share);
        if (item.type === 'add' && share >= 0.6) e.passage = false;
      }
    }
  }

  const api = { load, route, alternatives, nearestCover, nearest, exposure, shelter, shadowOffset, applyUserArcades, classOf };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Router = api;
})(this);
