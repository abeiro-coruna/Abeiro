// Iconos propios en SVG, de trazo, para no depender de fuentes ni emojis.
(function (root) {
  'use strict';

  const cloud = 'M7 18h10a4 4 0 0 0 .6-7.96A5.5 5.5 0 0 0 7 9.5 4.25 4.25 0 0 0 7 18Z';
  const smallCloud = 'M7 15h10a4 4 0 0 0 .6-7.96A5.5 5.5 0 0 0 7 6.5 4.25 4.25 0 0 0 7 15Z';

  const PATHS = {
    // cielo
    clear: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/>',
    'clear-night': '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>',
    partly: '<path d="M8.5 6.2A3.6 3.6 0 0 1 14.8 8M11 2.5v1.3M4.6 8.7h1.3M6.2 4.2l1 1"/><path d="M8 20h9a3.6 3.6 0 0 0 .5-7.17A5 5 0 0 0 8 12.3 3.85 3.85 0 0 0 8 20Z"/>',
    cloudy: `<path d="${cloud}"/>`,
    fog: '<path d="M4 8h13M7 12h13M4 16h13M8 20h9"/>',
    drizzle: `<path d="${smallCloud}"/><path d="M8.5 18v.6M12 19.5v.6M15.5 18v.6M10 21.5v.4M14 21.5v.4"/>`,
    rain: `<path d="${smallCloud}"/><path d="M9 17.5 8 20.5M13 17.5l-1 3M17 17.5l-1 3"/>`,
    heavy: `<path d="${smallCloud}"/><path d="m8 17-1.5 4.5M11.5 17 10 21.5M15 17l-1.5 4.5M18.5 17 17 21.5"/>`,
    storm: `<path d="${smallCloud}"/><path d="m12.5 16-2.5 4h3l-2 3"/>`,
    snow: `<path d="${smallCloud}"/><path d="M9 18.5h.01M12.5 20.5h.01M16 18.5h.01M10.5 22h.01M14.5 22h.01"/>`,
    // interfaz
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    locate: '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/><path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    swap: '<path d="M8 4v15M8 4 4.5 7.5M8 4l3.5 3.5M16 20V5M16 20l-3.5-3.5M16 20l3.5-3.5"/>',
    star: '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8L12 3.5Z"/>',
    home: '<path d="M4 11 12 4l8 7M6.5 9.5V20h11V9.5M10 20v-5h4v5"/>',
    work: '<path d="M4 8h16v11H4zM9 8V5h6v3M4 13h16"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    share: '<path d="M12 3v12M12 3 8 7M12 3l4 4M6 11H5v10h14V11h-1"/>',
    // un arco de soportal
    roof: '<path d="M3 21h18M5 21V10a7 7 0 0 1 14 0v11M9 21v-9a3 3 0 0 1 6 0v9"/>',
    umbrella: '<path d="M12 3a9 9 0 0 1 9 9H3a9 9 0 0 1 9-9ZM12 12v6.5a2.5 2.5 0 0 1-5 0"/>',
    volume: '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4v-5ZM16 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
    mute: '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4v-5ZM16 9.5l5 5M21 9.5l-5 5"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8h.01"/>',
    walk: '<circle cx="13" cy="4.5" r="1.8"/><path d="m10 21 2-6-2.5-2.5L11 8l3 1 2 3h3M12 15l3 2 .5 4M11 8l-4 2v3.5"/>',
    // maniobras
    start: '<path d="M12 20V5M12 5l-5 5M12 5l5 5"/>',
    straight: '<path d="M12 20V5M12 5l-5 5M12 5l5 5"/>',
    left: '<path d="M17 20v-8a3 3 0 0 0-3-3H6M6 9l4.5-4.5M6 9l4.5 4.5"/>',
    right: '<path d="M7 20v-8a3 3 0 0 1 3-3h8M18 9l-4.5-4.5M18 9l-4.5 4.5"/>',
    'slight-left': '<path d="M15 20v-7L7 6M7 6h6.5M7 6v6.5"/>',
    'slight-right': '<path d="M9 20v-7l8-7M17 6h-6.5M17 6v6.5"/>',
    back_turn: '<path d="M17 20v-9a5 5 0 0 0-10 0v7M7 18l-3.5-3.5M7 18l3.5-3.5"/>',
    arrive: '<path d="M6 21V4M6 4h11l-2.5 4L17 12H6"/>',
  };

  function svg(name, size = 24) {
    const body = PATHS[name === 'back' ? 'back' : name] || PATHS.info;
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  }

  // La maniobra "media vuelta" se llama igual que el botón de volver; se separa aquí.
  const turn = (kind, size) => svg(kind === 'back' ? 'back_turn' : kind, size);

  const weather = (kind, night, size) => svg(kind === 'clear' && night ? 'clear-night' : kind, size);

  root.Icons = { svg, turn, weather };
})(this);
