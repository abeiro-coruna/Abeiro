// Buscador de calles, portales y lugares. Funciona sin conexión.
(function (root) {
  'use strict';

  const SKIP = new Set(['rua', 'calle', 'avenida', 'avda', 'av', 'praza', 'plaza', 'praia', 'playa', 'de', 'da', 'do', 'das', 'dos', 'del', 'la', 'o', 'a']);

  const fold = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  // Lo que se escribe en castellano y en el callejero está en gallego.
  const SAME = { cuatro: 'catro', fuente: 'fonte', puerta: 'porta', puente: 'ponte', iglesia: 'igrexa', ciudad: 'cidade', vieja: 'vella', jardin: 'xardin' };

  function key(text) {
    const words = fold(text).split(/[^a-z0-9]+/).filter(Boolean).map((w) => SAME[w] || w);
    const core = words.filter((w) => !SKIP.has(w));
    return (core.length ? core : words).join(' ');
  }

  const titled = (text) => text.toLowerCase().replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase());

  function build(data) {
    const streets = data.streets.map(([name, x, y]) => ({ label: name, key: key(name), detail: 'Calle', x: x / 10, y: y / 10 }));
    const places = data.places.map(([name, kind, x, y, main]) => ({ label: name, key: key(name), detail: kind, main: main || 0, x: x / 10, y: y / 10 }));
    const addresses = data.addresses.map(([name, list]) => ({ name, key: key(name), list }));
    return { streets, places, addresses };
  }

  function score(entryKey, wanted) {
    if (entryKey === wanted) return 3;
    if (entryKey.startsWith(wanted)) return 2;
    const words = entryKey.split(' ');
    return wanted.split(' ').every((w) => words.some((word) => word.startsWith(w))) ? 1 : 0;
  }

  function rank(entries, wanted) {
    return entries
      .map((e) => [score(e.key, wanted), e])
      .filter(([s]) => s)
      .sort((a, b) => b[0] - a[0] || (b[1].main || 0) - (a[1].main || 0) || a[1].key.length - b[1].key.length)
      .map(([, e]) => e);
  }

  function portals(index, street, number) {
    const names = new Map(index.streets.map((s) => [s.key, s.label]));
    return rank(index.addresses, key(street)).slice(0, 4).map((a) => {
      const best = a.list.reduce((p, q) => (Math.abs(q[0] - number) < Math.abs(p[0] - number) ? q : p));
      return {
        label: `${names.get(a.key) || titled(a.name)} ${best[0]}`,
        detail: best[0] === number ? 'Portal' : `No hay portal ${number}; el más cercano`,
        x: best[1] / 10,
        y: best[2] / 10,
      };
    });
  }

  function query(index, text, limit = 6) {
    const clean = text.trim();
    if (clean.length < 2) return [];
    const numbered = clean.match(/^(.*?\D)[\s,]+(\d{1,4})$/);
    if (numbered) {
      const hits = portals(index, numbered[1], Number(numbered[2]));
      if (hits.length) return hits.slice(0, limit);
    }
    const wanted = key(clean);
    const listed = new Set();
    return rank([...index.streets, ...index.places], wanted)
      .filter((e) => !listed.has(e.label) && listed.add(e.label))
      .slice(0, limit)
      .map(({ label, detail, x, y }) => ({ label, detail, x, y }));
  }

  const api = { build, query };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Search = api;
})(this);
