const test = require('node:test');
const assert = require('node:assert');
const Report = require('../app/js/report.js');

const FORM = 'https://docs.google.com/forms/d/e/abc/viewform?usp=pp_url&entry.123456=PRUEBA';
const toLatLng = (p) => [43.3 + p.y / 1000000, -8.4 + p.x / 1000000];
const edit = (i, type = 'add') => ({ type, a: { x: i, y: 0 }, b: { x: i + 1, y: 2 } });

test('el aviso lleva los tramos marcados, con coordenadas cortas', () => {
  assert.deepStrictEqual(JSON.parse(Report.text([edit(1, 'remove')], toLatLng)), [
    { tipo: 'remove', desde: [43.3, -8.399999], hasta: [43.300002, -8.399998] },
  ]);
});

test('con muchos tramos se mandan los últimos, para que el enlace no se dispare', () => {
  const sent = JSON.parse(Report.text(Array.from({ length: 40 }, (_, i) => edit(i)), toLatLng));
  assert.strictEqual(sent.length, 25);
  assert.strictEqual(sent[24].desde[1], Number((-8.4 + 39 / 1000000).toFixed(6)));
});

test('el formulario se abre con el aviso ya escrito', () => {
  const url = new URL(Report.link(FORM, '[{"tipo":"add"}]'));
  assert.strictEqual(url.searchParams.get('entry.123456'), '[{"tipo":"add"}]');
  assert.strictEqual(url.searchParams.get('usp'), 'pp_url');
  assert.strictEqual(url.pathname, '/forms/d/e/abc/viewform');
});

test('con un formulario de Tally, el aviso va donde pone PRUEBA', () => {
  const url = new URL(Report.link('https://tally.so/r/abc?tramo=PRUEBA', '[{"tipo":"add"}]'));
  assert.strictEqual(url.searchParams.get('tramo'), '[{"tipo":"add"}]');
  assert.strictEqual(url.pathname, '/r/abc');
});

test('sin formulario configurado, o con un enlace que no sirve, no hay envío', () => {
  assert.strictEqual(Report.link('', 'x'), null);
  assert.strictEqual(Report.link(undefined, 'x'), null);
  assert.strictEqual(Report.link('https://docs.google.com/forms/d/e/abc/viewform', 'x'), null);
  assert.strictEqual(Report.link('javascript:alert(1)?entry.1=a', 'x'), null);
});
