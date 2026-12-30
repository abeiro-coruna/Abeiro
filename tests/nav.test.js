const test = require('node:test');
const assert = require('node:assert');
const Nav = require('../app/js/nav.js');

// Recorrido en L: 100 m hacia el este por Rúa Real y 80 m hacia el norte por los soportales de la praza.
const route = {
  coords: [[0, 0], [60, 0], [100, 0], [100, 40], [100, 80]],
  legs: [
    { name: 'Rúa Real', cls: 'open', length: 100 },
    { name: 'Praza de María Pita', cls: 'covered', length: 80 },
  ],
  length: 180,
};

test('da las indicaciones en orden, con el giro y la distancia a la que toca', () => {
  const plan = Nav.build(route);
  assert.deepStrictEqual(plan.steps.map((s) => [Math.round(s.at), s.turn]), [[0, 'start'], [100, 'left'], [180, 'arrive']]);
  assert.strictEqual(plan.steps[0].text, 'Sal por Rúa Real');
  assert.strictEqual(plan.steps[1].text, 'Gira a la izquierda, a los soportales de Praza de María Pita');
  assert.strictEqual(plan.steps[2].text, 'Has llegado');
});

test('distingue derecha, izquierda, recto y media vuelta', () => {
  assert.strictEqual(Nav.turnKind(90, 180), 'right');
  assert.strictEqual(Nav.turnKind(90, 0), 'left');
  assert.strictEqual(Nav.turnKind(350, 10), 'straight');
  assert.strictEqual(Nav.turnKind(0, 40), 'slight-right');
  assert.strictEqual(Nav.turnKind(0, 320), 'slight-left');
  assert.strictEqual(Nav.turnKind(0, 180), 'back');
});

test('con la posición del GPS dice cuánto falta para el siguiente giro y para llegar', () => {
  const plan = Nav.build(route);
  const state = Nav.track(plan, null, { x: 70, y: 3, accuracy: 8 });
  assert.strictEqual(Math.round(state.along), 70);
  assert.strictEqual(state.next.turn, 'left');
  assert.strictEqual(Math.round(state.toNext), 30);
  assert.strictEqual(Math.round(state.remaining), 110);
  assert.strictEqual(state.offRoute, false);
  assert.strictEqual(state.arrived, false);
});

test('un salto suelto del GPS no recalcula la ruta; tres seguidos sí', () => {
  const plan = Nav.build(route);
  let state = Nav.track(plan, null, { x: 30, y: 0, accuracy: 8 });
  state = Nav.track(plan, state, { x: 30, y: 60, accuracy: 8 });
  assert.strictEqual(state.offRoute, false);
  assert.strictEqual(Math.round(state.along), 30, 'fuera de ruta no avanza el progreso');
  state = Nav.track(plan, state, { x: 32, y: 62, accuracy: 8 });
  state = Nav.track(plan, state, { x: 34, y: 64, accuracy: 8 });
  assert.strictEqual(state.offRoute, true);
});

test('con una señal mala no da por hecho que te has salido', () => {
  const plan = Nav.build(route);
  let state = Nav.track(plan, null, { x: 30, y: 0, accuracy: 8 });
  for (let i = 0; i < 5; i++) state = Nav.track(plan, state, { x: 30, y: 45, accuracy: 70 });
  assert.strictEqual(state.offRoute, false);
  assert.strictEqual(state.weak, true);
});

test('avisa de la llegada', () => {
  const plan = Nav.build(route);
  let state = Nav.track(plan, null, { x: 100, y: 60, accuracy: 8 });
  assert.strictEqual(state.arrived, false);
  state = Nav.track(plan, state, { x: 101, y: 73, accuracy: 8 });
  assert.strictEqual(state.arrived, true);
});

test('en una ruta que va y vuelve no salta al tramo de vuelta', () => {
  const uturn = Nav.build({
    coords: [[0, 0], [100, 0], [100, 6], [0, 6]],
    legs: [{ name: 'Rúa Ida', cls: 'open', length: 103 }, { name: 'Rúa Volta', cls: 'open', length: 103 }],
    length: 206,
  });
  let state = Nav.track(uturn, null, { x: 20, y: 0, accuracy: 8 });
  state = Nav.track(uturn, state, { x: 40, y: 4, accuracy: 8 });
  assert.ok(state.along < 60, `progreso ${state.along}`);
});

test('las distancias se dicen como las diría una persona', () => {
  assert.strictEqual(Nav.spoken(4), 'ahora');
  assert.strictEqual(Nav.spoken(37), 'en 40 metros');
  assert.strictEqual(Nav.spoken(268), 'en 250 metros');
  assert.strictEqual(Nav.spoken(1260), 'en 1,3 kilómetros');
});

// Línea recta hacia el este troceada en tramos [nombre, clase, metros].
const straight = (...parts) => {
  let x = 0;
  const coords = [[0, 0], ...parts.map(([, , m]) => [(x += m), 0])];
  return { coords, legs: parts.map(([name, cls, length]) => ({ name, cls, length })), length: x };
};
const texts = (r) => Nav.build(r).steps.map((s) => s.text);

test('no repite la misma calle mientras sigues recto', () => {
  assert.deepStrictEqual(texts(straight(['Rúa A', 'open', 100], ['Rúa A', 'partial', 100], ['Rúa A', 'open', 100])), ['Sal por Rúa A', 'Has llegado']);
});

test('un trocito de otra calle o de soportal no merece aviso', () => {
  assert.deepStrictEqual(texts(straight(['Rúa A', 'open', 100], ['Rúa B', 'open', 15], ['Rúa A', 'open', 100])), ['Sal por Rúa A', 'Has llegado']);
  assert.deepStrictEqual(texts(straight(['Rúa A', 'open', 100], ['Rúa A', 'covered', 12], ['Rúa A', 'open', 100])), ['Sal por Rúa A', 'Has llegado']);
});

test('entrar y salir de un soportal de verdad sí se avisa', () => {
  assert.deepStrictEqual(texts(straight(['Rúa A', 'open', 100], ['Rúa A', 'covered', 60], ['Rúa A', 'open', 100])),
    ['Sal por Rúa A', 'Entra en los soportales de Rúa A', 'Sales de los soportales: sigue por Rúa A', 'Has llegado']);
});

test('un paso corto sin nombre toma el nombre de la calle a la que lleva', () => {
  const corner = {
    coords: [[0, 0], [100, 0], [100, 10], [100, 100]],
    legs: [{ name: 'Rúa A', cls: 'open', length: 100 }, { name: 'Paso sin nombre', cls: 'open', length: 10 }, { name: 'Rúa B', cls: 'open', length: 90 }],
    length: 200,
  };
  assert.deepStrictEqual(texts(corner), ['Sal por Rúa A', 'Gira a la izquierda en Rúa B', 'Has llegado']);
  assert.deepStrictEqual(texts(straight(['Paso sin nombre', 'open', 10], ['Rúa A', 'open', 100])), ['Sal por Rúa A', 'Has llegado']);
});

test('una curva suave de la misma calle no es un giro', () => {
  const bend = {
    coords: [[0, 0], [100, 0], [180, 56]],
    legs: [{ name: 'Rúa A', cls: 'open', length: 100 }, { name: 'Rúa A', cls: 'partial', length: 98 }],
    length: 198,
  };
  assert.deepStrictEqual(texts(bend), ['Sal por Rúa A', 'Has llegado']);
});

test('un túnel o paso cubierto se anuncia como tal, no como soportal', () => {
  assert.deepStrictEqual(texts(straight(['Rúa A', 'open', 100], ['Paso sin nombre', 'passage', 60], ['Rúa A', 'open', 100])),
    ['Sal por Rúa A', 'Entra en el paso cubierto', 'Sales del paso cubierto: sigue por Rúa A', 'Has llegado']);
});
