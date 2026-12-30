// Avisos de soportales que faltan o sobran: texto y enlace a un formulario.
(function (root) {
  'use strict';

  const MOST = 25; // un enlace demasiado largo no se abre

  function text(edits, toLatLng) {
    const geo = (point) => toLatLng(point).map((value) => Number(value.toFixed(6)));
    return JSON.stringify(edits.slice(-MOST).map((e) => ({ tipo: e.type, desde: geo(e.a), hasta: geo(e.b) })));
  }

  // La plantilla es el «enlace previamente rellenado» de Google Forms: se cambia su primera respuesta.
  function link(template, message) {
    if (!template?.startsWith('https://')) return null;
    const url = new URL(template);
    const field = [...url.searchParams.keys()].find((key) => key.startsWith('entry.'));
    if (!field) return null;
    url.searchParams.set(field, message);
    return url.toString();
  }

  const api = { text, link };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Report = api;
})(this);
