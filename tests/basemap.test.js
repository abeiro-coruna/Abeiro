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
