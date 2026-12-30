const test = require('node:test');
const assert = require('node:assert');
const R = require('../app/js/router.js');

const NO_SHADOW = '0'.repeat(24);
// Dos caminos de A a B: recto y descubierto (100 m) o rodeo por soportal (140 m).
//   C(0,20) ====soportal==== D(100,20)
//   |                        |
//   A(0,0) ------recto------ B(100,0)
function graph() {
  return {
    origin: [-8.41, 43.36],
    scale: [80900, 111132],
    nodes: [0, 0, 1000, 0, 0, 200, 1000, 200],
    names: ['Rúa Aberta', 'Praza Cuberta', 'Rúa Lateral'],
    edges: [
      [0, 1, 1000, 0, 0, 0, 0, -1, NO_SHADOW, []],
      [0, 2, 200, 0, 0, 0, 2, -1, NO_SHADOW, []],
      [2, 3, 1000, 100, 0, 4, 1, 0, NO_SHADOW, []],
      [3, 1, 200, 0, 0, 0, 2, -1, NO_SHADOW, []],
    ],
  };
}
const A = { x: 0, y: 0 };
const B = { x: 100, y: 0 };

test('sin importar la lluvia, coge el camino corto', () => {
  const r = R.route(R.load(graph()), A, B, { weight: 0 });
  assert.strictEqual(Math.round(r.length), 100);
  assert.strictEqual(Math.round(r.wet), 100);
});

test('queriendo no mojarse, rodea por el soportal', () => {
  const r = R.route(R.load(graph()), A, B, { weight: 4 });
  assert.strictEqual(Math.round(r.length), 140);
  assert.strictEqual(Math.round(r.covered), 100);
  assert.strictEqual(Math.round(r.wet), 40);
  assert.deepStrictEqual(r.legs.map((l) => l.name), ['Rúa Lateral', 'Praza Cuberta', 'Rúa Lateral']);
});

test('con poca preferencia no compensa el rodeo', () => {
  const r = R.route(R.load(graph()), A, B, { weight: 0.5 });
  assert.strictEqual(Math.round(r.length), 100);
});

test('origen y destino a mitad de calle se enganchan a la red', () => {
  const r = R.route(R.load(graph()), { x: 10, y: -3 }, { x: 60, y: -3 }, { weight: 4 });
  assert.strictEqual(Math.round(r.length), 50);
  assert.deepStrictEqual(r.coords[0].map(Math.round), [10, 0]);
  assert.deepStrictEqual(r.coords[r.coords.length - 1].map(Math.round), [60, 0]);
});

test('un punto lejos de cualquier calle no tiene ruta', () => {
  assert.strictEqual(R.route(R.load(graph()), A, { x: 9000, y: 9000 }, { weight: 1 }), null);
});

test('el viento de frente mete lluvia en el soportal', () => {
  const edge = { cover: 1, partial: 0, bearing: 270, shadow: NO_SHADOW };
  assert.strictEqual(R.exposure(edge, { speed: 0, from: 270 }), 0);
  assert.strictEqual(R.exposure(edge, { speed: 40, from: 90 }), 0);
  assert.ok(R.exposure(edge, { speed: 40, from: 270 }) > 0.15);
  assert.ok(R.exposure(edge, { speed: 40, from: 270 }) <= 0.5);
});

test('un edificio a barlovento resguarda solo si hay viento de ese lado', () => {
  const code = '999' + '000'.repeat(7); // resguardado con viento del norte
  assert.ok(R.shelter(code, 0, 30) > 0.9);
  assert.strictEqual(R.shelter(code, 180, 30), 0);
  assert.strictEqual(R.shelter(code, 0, 0), 0);
  assert.ok(R.shelter(code, 22.5, 30) > 0.4 && R.shelter(code, 22.5, 30) < 0.6);
});

test('un voladizo protege solo en parte', () => {
  const edge = { cover: 0, partial: 1, bearing: -1, shadow: NO_SHADOW };
  const e = R.exposure(edge, { speed: 0, from: 0 });
  assert.ok(e > 0.3 && e < 0.8);
});

test('un soportal añadido a mano cuenta como cubierto', () => {
  const net = R.load(graph());
  R.applyUserArcades(net, [{ type: 'add', a: { x: 0, y: 1 }, b: { x: 100, y: 1 } }]);
  const r = R.route(net, A, B, { weight: 4 });
  assert.strictEqual(Math.round(r.length), 100);
  assert.strictEqual(Math.round(r.wet), 0);
});

test('marcar que no hay soportal lo descubre, y borrar la marca lo recupera', () => {
  const net = R.load(graph());
  R.applyUserArcades(net, [{ type: 'remove', a: { x: 0, y: 20 }, b: { x: 100, y: 20 } }]);
  assert.strictEqual(Math.round(R.route(net, A, B, { weight: 4 }).length), 100);
  R.applyUserArcades(net, []);
  assert.strictEqual(Math.round(R.route(net, A, B, { weight: 4 }).length), 140);
});

test('los trocitos de una misma calle se juntan en una sola línea', () => {
  const g = {
    origin: [-8.41, 43.36],
    scale: [80900, 111132],
    nodes: [0, 0, 600, 0, 750, 0, 1400, 0],
    names: ['Rúa Longa'],
    edges: [
      [0, 1, 600, 0, 0, 0, 0, -1, NO_SHADOW, []],
      [1, 2, 150, 0, 100, 0, 0, -1, NO_SHADOW, []],
      [2, 3, 650, 0, 0, 0, 0, -1, NO_SHADOW, []],
    ],
  };
  const r = R.route(R.load(g), { x: 0, y: 0 }, { x: 140, y: 0 }, { weight: 1 });
  assert.strictEqual(r.legs.length, 1);
  assert.strictEqual(r.legs[0].cls, 'open');
  assert.strictEqual(Math.round(r.legs[0].length), 140);
  assert.strictEqual(r.segments.length, 3); // el dibujo sí conserva el detalle
});

test('no engancha el punto a un trocito de calle que no lleva a ninguna parte', () => {
  const g = graph();
  g.nodes.push(400, -10, 600, -10); // acera suelta a 1 m, sin conexión
  g.edges.push([4, 5, 200, 0, 0, 1, -1, -1, NO_SHADOW, []]);
  const r = R.route(R.load(g), { x: 50, y: -1.2 }, B, { weight: 0 });
  assert.ok(r, 'debe haber ruta');
  assert.strictEqual(Math.round(r.length), 50);
});

test('la zona resguardada cae al lado contrario de donde viene el viento', () => {
  // 36 km/h a 10 m -> 6 m/s a pie de calle, igual que la caída: sombra tan larga como alto el edificio
  const north = R.shadowOffset({ from: 0, speed: 36 }, 12);
  assert.strictEqual(Math.round(north.length), 12);
  assert.ok(Math.abs(north.dx) < 0.01 && north.dy < -11.9, 'viento del norte -> resguardo al sur');
  const west = R.shadowOffset({ from: 270, speed: 36 }, 12);
  assert.ok(west.dx > 11.9, 'viento del oeste -> resguardo al este');
});

test('sin viento no hay zona resguardada, y con temporal no crece sin límite', () => {
  assert.strictEqual(R.shadowOffset({ from: 0, speed: 0 }, 12), null);
  assert.strictEqual(R.shadowOffset(null, 12), null);
  assert.strictEqual(R.shadowOffset({ from: 0, speed: 120 }, 60).length, 45);
});

test('distingue lo que queda a resguardo del viento por los edificios', () => {
  const g = graph();
  g.edges[0][8] = '999'.repeat(8); // el camino recto queda siempre a sotavento
  const r = R.route(R.load(g), A, B, { weight: 0, wind: { speed: 40, from: 0 } });
  assert.deepStrictEqual(r.segments.map((s) => s.cls), ['lee']);
  assert.strictEqual(R.route(R.load(g), A, B, { weight: 0 }).segments[0].cls, 'open');
});

test('encuentra el soportal más cercano andando desde donde estás', () => {
  const net = R.load(graph());
  const r = R.nearestCover(net, { x: 0, y: 0 });
  assert.strictEqual(Math.round(r.length), 20);
  assert.strictEqual(r.name, 'Praza Cuberta');
  assert.strictEqual(R.nearestCover(net, { x: 50, y: 20 }).length < 1, true, 'ya estás debajo');
});

test('si no hay soportal a mano, lo dice', () => {
  const g = graph();
  g.edges[2][3] = 0;
  assert.strictEqual(R.nearestCover(R.load(g), { x: 0, y: 0 }), null);
});

test('ofrece las rutas distintas que merecen la pena, sin repetirlas', () => {
  const net = R.load(graph());
  const two = R.alternatives(net, A, B);
  assert.deepStrictEqual(two.map((o) => [o.kind, Math.round(o.route.length)]), [['short', 100], ['dry', 140]]);
  const g = graph();
  g.edges[2][3] = 0;
  const one = R.alternatives(R.load(g), A, B);
  assert.deepStrictEqual(one.map((o) => o.kind), ['short']);
});

test('no ofrece como distinta una ruta que moja casi lo mismo', () => {
  // corta: 1000 m a la intemperie. Dos rodeos casi igual de secos: solo se ofrece uno.
  const g = {
    origin: [-8.41, 43.36], scale: [80900, 111132], names: ['Recta', 'Media', 'Seca', 'Enlace'],
    nodes: [0, 0, 10000, 0, 0, 1000, 10000, 1000, 0, 1500, 10000, 1500],
    edges: [
      [0, 1, 10000, 0, 0, 0, 0, -1, NO_SHADOW, []],
      [0, 2, 1000, 0, 0, 0, 3, -1, NO_SHADOW, []], [2, 3, 10000, 80, 0, 0, 1, -1, NO_SHADOW, []], [3, 1, 1000, 0, 0, 0, 3, -1, NO_SHADOW, []],
      [2, 4, 500, 0, 0, 0, 3, -1, NO_SHADOW, []], [4, 5, 10000, 92, 0, 0, 2, -1, NO_SHADOW, []], [5, 3, 500, 0, 0, 0, 3, -1, NO_SHADOW, []],
    ],
  };
  const options = R.alternatives(R.load(g), { x: 0, y: 0 }, { x: 1000, y: 0 });
  assert.deepStrictEqual(options.map((o) => o.kind), ['short', 'dry']);
});

// El rodeo cubierto es un túnel, no un soportal.
const tunnel = () => {
  const g = graph();
  g.edges[2][5] = 0;
  g.edges[2][10] = 1;
  return g;
};

test('un túnel tapa la lluvia pero no se da por soportal', () => {
  const r = R.route(R.load(tunnel()), A, B, { weight: 1 });
  assert.deepStrictEqual(r.segments.map((s) => s.cls), ['open', 'passage', 'open']);
  assert.deepStrictEqual(r.legs.map((l) => l.cls), ['open', 'passage', 'open']);
  assert.strictEqual(Math.round(r.wet), 40);
});

test('el soportal más cercano nunca es un túnel', () => {
  assert.strictEqual(R.nearestCover(R.load(tunnel()), { x: 0, y: 0 }), null);
  assert.strictEqual(R.nearestCover(R.load(tunnel()), { x: 50, y: 20 }), null);
});

test('marcar a mano un soportal en un paso lo convierte, y borrar la marca lo devuelve', () => {
  const net = R.load(tunnel());
  R.applyUserArcades(net, [{ type: 'add', a: { x: 0, y: 20 }, b: { x: 100, y: 20 } }]);
  assert.strictEqual(R.classOf(net.edges[2]), 'covered');
  R.applyUserArcades(net, []);
  assert.strictEqual(R.classOf(net.edges[2]), 'passage');
});
