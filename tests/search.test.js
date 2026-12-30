const test = require('node:test');
const assert = require('node:assert');
const S = require('../app/js/search.js');

const index = S.build({
  streets: [['Praza de María Pita', 100, 200], ['Rúa Real', 300, 400], ['Avenida da Mariña', 500, 600]],
  addresses: [['RUA REAL', [[2, 310, 410], [20, 320, 420], [31, 330, 430]]]],
  places: [['Estadio Abanca-Riazor', 'Estadio', 700, 800]],
});

test('encuentra sin tildes ni el tipo de vía', () => {
  assert.strictEqual(S.query(index, 'maria pita')[0].label, 'Praza de María Pita');
  assert.strictEqual(S.query(index, 'marina')[0].label, 'Avenida da Mariña');
});

test('con número, va al portal', () => {
  const hit = S.query(index, 'rúa real 20')[0];
  assert.strictEqual(hit.label, 'Rúa Real 20');
  assert.deepStrictEqual([hit.x, hit.y], [32, 42]);
});

test('si el portal no existe, usa el más cercano y lo dice', () => {
  const hit = S.query(index, 'real 29')[0];
  assert.strictEqual(hit.label, 'Rúa Real 31');
  assert.strictEqual(hit.detail, 'No hay portal 29; el más cercano');
});

test('encuentra lugares', () => {
  const hit = S.query(index, 'riazor')[0];
  assert.strictEqual(hit.label, 'Estadio Abanca-Riazor');
  assert.strictEqual(hit.detail, 'Estadio');
});

test('con menos de dos letras no sugiere nada', () => {
  assert.deepStrictEqual(S.query(index, 'r'), []);
});

test('entre dos parecidos gana el sitio principal, y playa vale por praia', () => {
  const index = S.build({
    streets: [], addresses: [],
    places: [['Riazor', 'Estadio', 0, 0, 0], ['Praia de Riazor', 'Playa', 10, 10, 1]],
  });
  assert.strictEqual(S.query(index, 'riazor')[0].label, 'Praia de Riazor');
  assert.strictEqual(S.query(index, 'playa de riazor')[0].label, 'Praia de Riazor');
});

test('en castellano también encuentra los nombres en gallego', () => {
  const index = S.build({
    streets: [['Praza de Catro Camiños', 0, 0], ['Rúa da Fonte', 10, 10], ['Praza de Santa María do Campo', 20, 20]],
    addresses: [], places: [['Cidade Vella', 'Barrio', 30, 30, 1]],
  });
  assert.strictEqual(S.query(index, 'cuatro caminos')[0].label, 'Praza de Catro Camiños');
  assert.strictEqual(S.query(index, 'fuente')[0].label, 'Rúa da Fonte');
  assert.strictEqual(S.query(index, 'ciudad vieja')[0].label, 'Cidade Vella');
});
