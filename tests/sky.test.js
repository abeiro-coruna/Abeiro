const test = require('node:test');
const assert = require('node:assert');
const { Sky } = require('../app/js/sky.js');

// Un lienzo de mentira que protesta como el de verdad ante un radio negativo.
function canvasContext(problems) {
  const noop = () => {};
  return new Proxy({}, {
    get: (_, name) => {
      if (name === 'arc') return (x, y, r) => { if (!(r >= 0)) problems.push(`radio ${r}`); };
      if (name === 'fillRect') return (x, y, w, h) => { if (!(w >= 0 && h >= 0)) problems.push(`rectángulo ${w}×${h}`); };
      return noop;
    },
    set: () => true,
  });
}

test('la ciudad se dibuja sin errores a cualquier ancho de ventana', () => {
  for (const [height, ground] of [[204, 52], [76, 0], [204, 0]]) {
    for (let width = 40; width <= 1600; width++) {
      const problems = [];
      Sky.skyline(canvasContext(problems), width, height, true, ground);
      assert.deepStrictEqual(problems.slice(0, 2), [], `ancho ${width}, alto ${height}`);
    }
  }
});
