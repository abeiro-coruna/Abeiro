// Avisos de soportales que faltan o sobran: texto y enlace a un formulario.
(function (root) {
  'use strict';

  const MOST = 25; // un enlace demasiado largo no se abre

  function text(edits, toLatLng) {
    const geo = (point) => toLatLng(point).map((value) => Number(value.toFixed(6)));
    return JSON.stringify(edits.slice(-MOST).map((e) => ({ tipo: e.type, desde: geo(e.a), hasta: geo(e.b) })));
  }

  // La plantilla es el enlace al formulario con una respuesta de muestra, que se cambia por el aviso:
  // en Tally, el campo que valga PRUEBA; en Google Forms, su «enlace previamente rellenado».
  function link(template, message) {
    if (!template?.startsWith('https://')) return null;
    const url = new URL(template);
    const field = [...url.searchParams].find(([key, value]) => key.startsWith('entry.') || value === 'PRUEBA')?.[0];
    if (!field) return null;
    url.searchParams.set(field, message);
    return url.toString();
  }

  const api = { text, link };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Report = api;
})(this);
