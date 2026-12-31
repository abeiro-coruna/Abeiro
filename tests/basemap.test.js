const test = require('node:test');
const assert = require('node:assert');
const { Basemap } = require('../app/js/basemap.js');

// Un reloj y unos fotogramas de mentira: cada tesela tarda `cost` ms en pintarse.
function setup({ cost = 5, budget = 8, rank } = {}) {
  let clock = 0;
  const frames = [];
  const drawn = [];
  const queue = Basemap.paintQueue((tile, job) => { drawn.push([tile, job]); clock += cost; }, {
    budget, rank, now: () => clock, schedule: (fn) => frames.push(fn),
  });
  const frame = () => frames.shift()();
  const flush = () => { while (frames.length) frame(); };
  return { queue, drawn, frames, frame, flush, names: () => drawn.map(([tile]) => tile) };
}

test('no pinta nada en el acto: espera al siguiente fotograma', () => {
  const { queue, drawn, frames } = setup();
  queue.add('a', { coords: 1 });
  assert.strictEqual(drawn.length, 0);
  assert.strictEqual(frames.length, 1);
});

test('reparte las teselas en varios fotogramas según lo que tardan', () => {
  const { queue, frame, frames, names } = setup({ cost: 5, budget: 8 });
  for (const tile of ['a', 'b', 'c', 'd', 'e']) queue.add(tile, {});
  frame();
  assert.deepStrictEqual(names(), ['a', 'b']);
  frame();
  assert.deepStrictEqual(names(), ['a', 'b', 'c', 'd']);
  frame();
  assert.deepStrictEqual(names(), ['a', 'b', 'c', 'd', 'e']);
  assert.strictEqual(frames.length, 0, 'no deja fotogramas pedidos sin nada que pintar');
});

test('aunque una tesela se pase del presupuesto, cada fotograma avanza una', () => {
  const { queue, frame, names } = setup({ cost: 50, budget: 8 });
  queue.add('a', {});
  queue.add('b', {});
  frame();
  assert.deepStrictEqual(names(), ['a']);
});

test('pedir dos veces la misma tesela antes de pintarla la pinta una sola vez', () => {
  const { queue, drawn, flush } = setup();
  const done = () => {};
  queue.add('a', { coords: 1, done });
  queue.add('a', { coords: 1 });
  flush();
  assert.strictEqual(drawn.length, 1);
  assert.strictEqual(drawn[0][1].done, done, 'conserva el aviso de la primera petición');
});

test('pinta antes lo más cercano', () => {
  const { queue, flush, names } = setup({ rank: (job) => job.far });
  queue.add('lejos', { far: 9 });
  queue.add('cerca', { far: 1 });
  queue.add('medio', { far: 4 });
  flush();
  assert.deepStrictEqual(names(), ['cerca', 'medio', 'lejos']);
});

test('una tesela retirada ya no se pinta', () => {
  const { queue, flush, names } = setup();
  queue.add('a', {});
  queue.add('b', {});
  queue.drop('a');
  flush();
  assert.deepStrictEqual(names(), ['b']);
});

// Un cuadrado de 100 × 100 m como costa.
const square = [0, 0, 100, 0, 100, 100, 0, 100];

test('de la costa solo se traza lo que pasa por la tesela, sin cortar las esquinas', () => {
  assert.deepStrictEqual(Basemap.edgesNear(square, 90, -10, 110, 10), [[0, 0, 100, 0, 100, 100]]);
});

test('una tesela lejos de la costa no traza nada, aunque esté dentro de tierra', () => {
  assert.deepStrictEqual(Basemap.edgesNear(square, 40, 40, 60, 60), []);
});

test('cuenta el lado que cierra el anillo', () => {
  assert.deepStrictEqual(Basemap.edgesNear(square, -10, 40, 10, 60), [[0, 100, 0, 0]]);
});

test('un lado que cruza la tesela entra aunque sus dos puntas queden fuera', () => {
  assert.deepStrictEqual(Basemap.edgesNear(square, 40, -5, 60, 5), [[0, 0, 100, 0]]);
});

// ---- foto aérea -------------------------------------------------------------
// Un lienzo que apunta lo que se pinta y con qué color; un Leaflet y un DOM mínimos.
function recorder(calls) {
  const state = { fillStyle: '', strokeStyle: '' };
  return new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'measureText') return () => ({ width: 10 });
      return () => calls.push({ op: key, fill: target.fillStyle, stroke: target.strokeStyle });
    },
  });
}

function paintedTile() {
  global.window = { devicePixelRatio: 1 };
  global.getComputedStyle = () => ({ getPropertyValue: (name) => name }); // cada color se llama como su variable
  global.document = { documentElement: {}, createElement: () => ({ getContext: () => recorder([]) }) };
  function Base() {}
  Object.assign(Base.prototype, { initialize() {}, on() {}, getTileSize: () => ({ x: 256, y: 256 }) });
  const L = {
    GridLayer: Object.assign(Base, {
      extend(methods) {
        function Layer(options) { this.initialize(options); }
        Layer.prototype = Object.assign(Object.create(Base.prototype), methods);
        return Layer;
      },
    }),
  };
  const square = [0, 0, 1000, 0, 1000, -1000, 0, -1000]; // 100 m de lado
  const data = { land: [square], green: [], beach: [], water: [], overhangs: [], arcades: [square], buildings: [[0, 10, square], [2, 10, square]], roads: [[2, 'Rúa', [0, -500, 2000, -500]]], shelters: [] };
  const layer = Basemap.create(L, data, { toLocal: ([x, y]) => ({ x, y: -y }) });
  layer._map = { unproject: (point) => point };
  return { layer, paint() { const calls = []; layer._paint({ width: 256, getContext: () => recorder(calls) }, { x: 0, y: 0, z: 17 }); return calls; } };
}

const used = (calls, colour) => calls.some((c) => (c.op.startsWith('fill') && c.fill === colour) || (c.op === 'stroke' && c.stroke === colour));

test('sin foto se pinta el plano entero', () => {
  const calls = paintedTile().paint();
  for (const colour of ['--map-sea', '--map-land', '--map-road', '--map-building', '--house-arcade']) assert.ok(used(calls, colour), colour);
});

test('con foto aérea solo queda lo que tapa, sobre un fondo transparente', () => {
  const { layer, paint } = paintedTile();
  layer.setPhoto(true);
  const calls = paint();
  assert.strictEqual(calls.find((c) => c.op !== 'setTransform').op, 'clearRect', 'borra lo que hubiera antes de pintar');
  for (const colour of ['--map-sea', '--map-land', '--map-road', '--map-building']) assert.ok(!used(calls, colour), colour);
  for (const colour of ['--arcade', '--arcade-line', '--house-arcade']) assert.ok(used(calls, colour), colour);
  layer.setPhoto(false);
  assert.ok(used(paint(), '--map-land'), 'al quitar la foto vuelve el plano');
});

// Una capa de Leaflet de mentira que deja disparar sus avisos.
function fakePhoto(onFail) {
  const heard = {};
  let asked;
  Basemap.photo({ tileLayer: (url, options) => {
    asked = { url, options };
    const layer = { on(name, fn) { heard[name] = fn; return layer; } };
    return layer;
  } }, onFail);
  return { asked, fire: (name, times = 1) => { for (let i = 0; i < times; i++) heard[name](); } };
}

test('si la foto no llega avisa una sola vez, para volver al mapa', () => {
  let failures = 0;
  const { fire } = fakePhoto(() => failures++);
  fire('add');
  fire('tileerror', 3);
  assert.strictEqual(failures, 0, 'un fallo suelto no basta');
  fire('tileerror', 9);
  assert.strictEqual(failures, 1);
  fire('add'); // se vuelve a intentar
  fire('tileerror', 4);
  assert.strictEqual(failures, 2);
});

test('fallos sueltos entre fotos que sí llegan no quitan la vista', () => {
  let failures = 0;
  const { fire } = fakePhoto(() => failures++);
  fire('add');
  for (let i = 0; i < 6; i++) { fire('tileerror', 3); fire('tileload'); }
  assert.strictEqual(failures, 0);
});

test('la foto aérea es la oficial del IGN y lleva su crédito', () => {
  const { asked } = fakePhoto();
  assert.match(asked.url, /^https:\/\/www\.ign\.es\/wmts\/pnoa-ma\?.*TILEMATRIX=\{z\}.*TILEROW=\{y\}.*TILECOL=\{x\}/);
  assert.match(asked.options.attribution, /PNOA.*IGN.*CC BY 4\.0/);
});
