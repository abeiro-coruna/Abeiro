// Une datos, tiempo, buscador, mapa, ubicación y guiado.
(function () {
  'use strict';

  const L = window.L;
  const $ = (id) => document.getElementById(id);
  const app = $('app');
  const STORE = { edits: 'soportales.correcciones.v1', weather: 'soportales.prevision.v1', prefs: 'soportales.ajustes.v1' };
  const BOUNDS = [[43.29, -8.49], [43.41, -8.34]];
  const EMBEDDED = window.self !== window.top; // p. ej. la vista previa de Claude: sin GPS ni red externa
  const CHIPS = [
    ['María Pita', 'praza de maria pita'], ['Estación de tren', 'estacion de tren de a coruña'], ['Praia de Riazor', 'praia de riazor'],
    ['Torre de Hércules', 'torre de hercules'], ['Praza de Lugo', 'praza de lugo'], ['Catro Camiños', 'praza de catro caminos'],
    ['Praza de Pontevedra', 'praza de pontevedra'], ['Marineda City', 'marineda city'],
  ];
  const NAMES = { short: 'Corta', balanced: 'Media', dry: 'Seca' };
  const CLASSES = { covered: 'Soportal', passage: 'Túnel o paso cubierto', partial: 'Voladizos', lee: 'Resguardo del viento', open: 'A la intemperie' };

  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sin almacenamiento */ }
  }

  const state = {
    net: null, index: null, view: 'home',
    forecast: null, forecastAt: 0, observations: null,
    from: null, to: null, options: [], choice: null,
    nav: null, follow: false, pending: null, quiet: false,
    edits: read(STORE.edits, []), editType: 'add', editStart: null,
  };
  const prefs = { choice: 'balanced', voice: false, shelter: true, photo: false, saved: {}, recents: [], installDismissed: false, ...read(STORE.prefs, {}) };
  const savePrefs = () => write(STORE.prefs, prefs);

  const el = (tag, attrs = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), attrs);
    node.append(...children);
    return node;
  };
  const svg = (markup) => {
    const holder = document.createElement('span');
    holder.innerHTML = markup; // solo SVG propios de icons.js
    return holder.firstChild;
  };
  const metres = (m) => (m >= 950 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);
  const { clock } = Forecast;

  function decorate(scope = document) {
    for (const node of scope.querySelectorAll('[data-icon]')) node.prepend(svg(Icons.svg(node.dataset.icon, 22)));
  }

  // ---- proyección local <-> lat/lon (la misma que usa build_data.py)
  let projection = null;
  function makeProjection({ origin, scale }) {
    return {
      toLocal: (ll) => ({ x: (ll.lng - origin[0]) * scale[0], y: (ll.lat - origin[1]) * scale[1] }),
      toLatLng: ([x, y]) => [origin[1] + y / scale[1], origin[0] + x / scale[0]],
    };
  }
  const latlngOf = (p) => projection.toLatLng([p.x, p.y]);

  // ---- avisos ---------------------------------------------------------------
  let toastTimer = 0;
  function toast(text, { action, onAction, ms = 4500 } = {}) {
    const box = $('toast');
    const button = box.querySelector('button');
    box.querySelector('span').textContent = text;
    button.hidden = !action;
    button.textContent = action || '';
    button.onclick = () => { box.hidden = true; onAction?.(); };
    box.hidden = false;
    clearTimeout(toastTimer);
    if (ms) toastTimer = setTimeout(() => { box.hidden = true; }, ms);
  }

  // ---- tiempo ---------------------------------------------------------------
  const manual = () => ({ rain: $('manual-rain').value, dir: $('manual-dir').value, speed: $('manual-speed').value });

  function weather(now = Date.now()) {
    const forecast = state.forecast && now - state.forecastAt < 3 * 3600000 ? state.forecast : null;
    const station = Weather.measured(state.observations, now);
    return { forecast, forecastAt: forecast ? state.forecastAt : 0, station, now, conditions: Weather.conditions(forecast, station, manual(), now) };
  }

  function renderWeather() {
    const data = weather();
    Forecast.card(data);
    if (!$('forecast').hidden) Forecast.panel(data);
    applyShelter(data.conditions);
  }

  function applyShelter({ wind }) {
    if (!base) return;
    base.setShelter(wind, prefs.shelter);
    const windy = wind && wind.speed >= 8;
    $('key-lee').textContent = windy ? `Resguardo, viento ${Weather.windName(wind.from)}` : 'Sin viento: sin resguardo';
  }

  async function loadForecast() {
    try {
      const response = await fetch(Weather.openMeteoUrl(), { cache: 'no-store' });
      if (!response.ok) throw new Error(response.status);
      const json = await response.json();
      state.forecast = Weather.parseOpenMeteo(json);
      state.forecastAt = Date.now();
      write(STORE.weather, { at: state.forecastAt, json });
    } catch { /* se queda la guardada, o el modo manual */ }
    await loadObservations();
    renderWeather();
    refreshRoute();
  }

  function cachedForecast() {
    const cached = read(STORE.weather, null);
    if (!cached || Date.now() - cached.at > 3 * 3600000) return;
    try {
      state.forecast = Weather.parseOpenMeteo(cached.json);
      state.forecastAt = cached.at;
    } catch { /* guardada con otro formato */ }
  }

  // Alojada en GitHub Pages, una tarea del repositorio deja las mediciones en la rama "observaciones".
  function observationsUrl() {
    if (!location.hostname.endsWith('.github.io')) return null;
    const owner = location.hostname.split('.')[0];
    const repo = location.pathname.split('/').filter(Boolean)[0] || `${owner}.github.io`;
    return `https://raw.githubusercontent.com/${owner}/${repo}/observaciones/obs.json`;
  }

  async function loadObservations() {
    const url = observationsUrl();
    if (!url) return;
    try {
      const response = await fetch(url, { cache: 'no-store' });
      if (response.ok) state.observations = await response.json();
    } catch { /* sin mediciones se usa la previsión */ }
  }

  // ---- mapa -----------------------------------------------------------------
  let map, base, sheet, locator, routeLayer, pins, editLayer, meLayer, meMarker, meCircle;
  let framed = null; // ruta encuadrada; se suelta en cuanto tocas el mapa
  let aerial, satellite = false;

  function showSatellite(on) {
    satellite = on;
    base.setPhoto(on);
    if (on) aerial.addTo(map);
    else aerial.remove();
    // El botón enseña adónde lleva, no dónde estás.
    $('view-button').dataset.mode = on ? 'foto' : 'plano';
    const text = on ? 'Ver mapa' : 'Ver modo satélite';
    $('view-label').textContent = text;
    $('view-short').textContent = on ? 'Mapa' : 'Satélite';
    $('view-button').setAttribute('aria-label', text);
  }

  function makeMap(data, landmarks) {
    map = L.map('map', {
      zoomControl: false, fadeAnimation: false, minZoom: 13, maxZoom: 19,
    }).setView([43.3705, -8.3972], 16);
    map.attributionControl.setPrefix(false);
    base = Basemap.create(L, data, projection, landmarks).addTo(map);
    // Sin red se vuelve al mapa, pero se recuerda la preferencia para la próxima vez.
    aerial = Basemap.photo(L, () => {
      showSatellite(false);
      toast('El modo satélite necesita internet. Te dejo el mapa.');
    });
    showSatellite(prefs.photo);
    editLayer = L.layerGroup().addTo(map);
    routeLayer = L.layerGroup().addTo(map);
    pins = L.layerGroup().addTo(map);
    meLayer = L.layerGroup().addTo(map);
    map.on('click', onMapClick);
    map.on('moveend', keepInCity);
    map.on('dragstart', () => setFollow(false));
    $('map').addEventListener('pointerdown', () => { framed = null; });
    new ResizeObserver(() => { map.invalidateSize({ animate: false }); frame(); }).observe($('map'));
    // La tarjeta del tiempo encoge con una animación: hay que volver a medir cuando acaba.
    $('weather').addEventListener('transitionend', (event) => { if (event.propertyName === 'height') frame(); });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { base.restyle(); drawRoute(); });
    document.fonts?.ready.then(() => base.restyle());
  }

  // Solo el centro tiene que quedarse en la ciudad. Con maxBounds lo tenía que hacer la
  // pantalla entera, y en una grande con poco zoom el mapa no se dejaba arrastrar.
  function keepInCity() {
    const [[south, west], [north, east]] = BOUNDS;
    const here = map.getCenter();
    const back = L.latLng(Math.min(north, Math.max(south, here.lat)), Math.min(east, Math.max(west, here.lng)));
    // Con margen: tras redondear a píxeles, el centro puede quedar un pelo fuera.
    if (map.project(here).distanceTo(map.project(back)) > 2) map.panTo(back);
  }

  // Cuánto mapa tapan la ventana del cielo (arriba) y el panel (abajo).
  function covered() {
    const top = state.view === 'nav' ? $('turn') : $('top');
    const upper = sheet.wide || top.offsetParent === null ? 0 : top.getBoundingClientRect().bottom;
    return { top: upper, bottom: sheet.covered(), left: sheet.wide ? $('sheet').getBoundingClientRect().right : 0 };
  }

  function frame() {
    if (!framed || !map) return;
    const gap = covered();
    const size = map.getSize();
    // Con poco sitio entre la tarjeta y el panel se apuran los márgenes; sin nada, se ignora la tarjeta.
    const room = size.y - gap.top - gap.bottom;
    const air = room < 160 ? 8 : 24;
    map.fitBounds(framed, {
      // A los lados quedan libres el botón de satélite y los redondos, para que no tapen la ruta.
      paddingTopLeft: [gap.left + 74, room < 80 ? 20 : gap.top + air],
      paddingBottomRight: [60, gap.bottom + air],
      maxZoom: 18, animate: false,
    });
  }

  // Centra un punto en la parte del mapa que se ve.
  function centerOn(latlng, zoom = map.getZoom(), animate = true) {
    const gap = covered();
    const shift = L.point(-gap.left / 2, (gap.bottom - gap.top) / 2);
    map.setView(map.unproject(map.project(latlng, zoom).add(shift), zoom), zoom, { animate });
  }

  function settle() {
    const full = !sheet.wide && sheet.snap === 'full';
    app.toggleAttribute('data-full', full);
    if (!full) app.style.setProperty('--covered-px', `${sheet.covered()}px`);
    frame();
  }

  // ---- vistas ---------------------------------------------------------------
  // La altura mínima del panel depende de lo que tiene que verse en cada vista.
  function peekFor(view) {
    const last = { home: 'refuge', route: 'options', nav: 'view-nav', edit: 'view-edit', about: 'view-about' }[view];
    const node = view === 'route' && !$('options').childElementCount ? $('from-help').hidden ? $('route-note') : $('from-help') : $(last);
    const safe = parseFloat(getComputedStyle(app).getPropertyValue('--safe-bottom')) || 0;
    $('scroll').scrollTop = 0;
    const height = node.getBoundingClientRect().bottom - $('sheet').getBoundingClientRect().top + 12 + safe;
    return Math.round(Math.max(120, Math.min(height, window.innerHeight * 0.62)));
  }

  function fit(snap, options) {
    $('sheet').dataset.peek = peekFor(state.view);
    sheet.to(snap || sheet.snap, options);
  }

  function show(view, snap = 'peek') {
    state.view = view;
    app.dataset.view = view;
    for (const name of ['home', 'route', 'nav', 'edit', 'about']) $(`view-${name}`).hidden = name !== view;
    $('turn').hidden = view !== 'nav';
    $('layers').hidden = true;
    map?.closePopup();
    // Al salir de la ruta, lo que estuviera esperando al GPS ya no interesa.
    if (view !== 'route' && view !== 'nav') state.pending = null;
    fit(snap, { animate: false });
  }

  function goHome() {
    state.to = null;
    state.from = null;
    state.options = [];
    state.choice = null;
    framed = null;
    routeLayer.clearLayers();
    pins.clearLayers();
    for (const id of ['search', 'from', 'to']) $(id).value = '';
    for (const id of ['search-list', 'from-list', 'to-list']) $(id).hidden = true;
    renderHome();
    show('home');
  }

  // ---- inicio: atajos y recientes -------------------------------------------
  const lookup = (query) => Search.query(state.index, query, 1)[0];

  function renderHome() {
    if (!state.index) return;
    const saved = [['home', 'Casa', 'home'], ['work', 'Trabajo', 'work']]
      .filter(([key]) => prefs.saved[key])
      .map(([key, text, glyph]) => chip(text, prefs.saved[key], glyph));
    const stars = (prefs.saved.stars || []).map((place) => chip(place.label, place, 'star'));
    const usual = CHIPS.map(([text, query]) => [text, lookup(query)]).filter(([, hit]) => hit)
      .map(([text, hit]) => el('button', { type: 'button', textContent: text, onclick: () => choose({ ...hit, label: text }) }));
    $('chips').replaceChildren(...saved, ...stars, ...usual);
    $('recents').hidden = !prefs.recents.length;
    $('recent-list').replaceChildren(...prefs.recents.map((place) =>
      el('li', {}, el('button', { type: 'button', onclick: () => choose(place) }, svg(Icons.svg('clock', 20)), place.label))));
  }

  function chip(text, place, glyph) {
    return el('button', { type: 'button', className: 'saved', onclick: () => choose(place) }, svg(Icons.svg(glyph, 18)), text);
  }

  function remember(place) {
    if (!place || place.mine) return;
    const { x, y, label } = place;
    prefs.recents = [{ x, y, label }, ...prefs.recents.filter((p) => p.label !== label)].slice(0, 4);
    savePrefs();
  }

  // ---- buscador -------------------------------------------------------------
  function wireField(id, pick) {
    const input = $(id);
    const list = $(`${id}-list`);
    const fill = () => {
      const text = input.value.trim();
      const hits = state.index ? Search.query(state.index, text) : [];
      list.replaceChildren(...hits.map((hit) => el('li', {}, el('button', {
        type: 'button', onclick: () => { input.blur(); list.hidden = true; pick(hit); },
      }, hit.label, el('small', { textContent: hit.detail })))));
      if (!hits.length && text.length >= 3) {
        list.append(el('li', { className: 'empty', textContent: 'No lo encuentro. Prueba con el nombre de la calle y el número, o toca el mapa.' }));
      }
      list.hidden = !list.childElementCount;
    };
    input.addEventListener('input', fill);
    input.addEventListener('focus', () => { sheet.to('full', { animate: false }); input.select(); });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        list.querySelector('button')?.click();
      } else if (event.key === 'Escape') input.blur();
    });
    input.addEventListener('blur', () => {
      window.scrollTo(0, 0);
      // Un campo de la ruta vaciado sin elegir nada vuelve a mostrar lo que había.
      // Se espera un momento para no quitar la lista antes de que llegue el toque sobre ella.
      if (id !== 'search') setTimeout(() => {
        if (document.activeElement === input || (input.value.trim() && !list.hidden)) return;
        list.hidden = true;
        input.value = state[id]?.label ?? '';
      }, 300);
    });
  }

  // ---- elegir origen y destino ----------------------------------------------
  const myPlace = () => {
    const fix = locator.fix;
    if (!fix || !inCity(fix)) return null;
    return { ...projection.toLocal(fix), label: 'Mi ubicación', mine: true };
  };
  const inCity = ({ lat, lng }) => lat > BOUNDS[0][0] && lat < BOUNDS[1][0] && lng > BOUNDS[0][1] && lng < BOUNDS[1][1];

  function choose(place) {
    state.to = place;
    $('search').value = '';
    $('search-list').hidden = true;
    openRoute();
  }

  function openRoute() {
    if (!state.from) {
      state.from = myPlace();
      if (!state.from && locator.status !== 'denied' && !EMBEDDED) {
        state.pending = 'origin';
        state.quiet = true; // nadie lo ha pedido expresamente: si falla, se dice sin avisos flotantes
        locator.start();
      }
    }
    show('route', 'half');
    plan({ refit: true });
  }

  function setEnd(which, place) {
    state[which] = place;
    if (which === 'from') state.pending = null;
    if (which === 'to' && state.view !== 'route') return choose(place);
    if (state.view !== 'route') {
      if (!state.to) {
        drawPins();
        toast('Salida marcada. Ahora elige a dónde vas.');
        return;
      }
      return openRoute();
    }
    plan({ refit: true });
    fit('half');
  }

  function drawPins() {
    pins.clearLayers();
    for (const which of ['from', 'to']) {
      const place = state[which];
      if (!place || (which === 'from' && place.mine)) continue;
      const icon = L.divIcon({ className: `pin ${which}`, iconSize: which === 'to' ? [22, 22] : [20, 20] });
      L.marker(latlngOf(place), { icon, title: place.label, keyboard: false }).addTo(pins);
    }
  }

  // ---- ruta -----------------------------------------------------------------
  function preferred(options) {
    const order = [prefs.choice, 'balanced', 'dry', 'short'];
    return order.map((kind) => options.find((o) => o.kind === kind)).find(Boolean);
  }

  function plan({ refit = false } = {}) {
    if (!state.net || state.view !== 'route') return;
    const { from, to } = state;
    if (document.activeElement !== $('from')) $('from').value = from?.label ?? '';
    if (document.activeElement !== $('to')) $('to').value = to?.label ?? '';
    drawPins();
    const note = $('route-note');
    const stop = (text) => {
      state.options = [];
      state.choice = null;
      framed = null;
      routeLayer.clearLayers();
      $('options').replaceChildren();
      $('detail').hidden = true;
      note.textContent = text;
    };
    $('from-help').hidden = Boolean(from) || locator.status === 'asking';
    $('use-here').hidden = EMBEDDED || locator.status === 'denied';
    if (!to) return stop('Escribe a dónde vas.');
    if (!from) {
      stop(locator.status === 'asking' ? 'Buscando tu posición…' : '');
      if (refit) centerOn(latlngOf(to), 17, false);
      return;
    }
    const data = weather();
    const options = Router.alternatives(state.net, from, to, data.conditions.wind);
    if (!options.length) return stop('No encuentro camino a pie entre esos dos puntos. Prueba con un punto junto a una calle.');
    if (options[0].route.length < 15) return stop('Ya estás allí.');
    state.options = options;
    const keep = !refit && options.find((o) => o.kind === state.choice?.kind);
    state.choice = keep || preferred(options);
    note.textContent = options.length === 1 ? 'La más corta es también la que menos moja.' : '';
    renderOptions(data);
    renderDetail(data);
    drawRoute();
    if (refit) {
      remember(to);
      framed = state.choice.route.coords.map(projection.toLatLng);
      fit(sheet.snap === 'full' ? 'half' : sheet.snap);
      frame();
    }
  }

  function renderOptions({ conditions }) {
    const raining = conditions.mmh >= 0.1;
    // Si dos rutas se mojan «los mismos minutos», los metros dicen cuál se moja menos.
    const minutes = state.options.map(({ route }) => Math.round(route.wet / 78));
    const tied = raining && new Set(minutes).size < minutes.length;
    $('options').replaceChildren(...state.options.map((option) => {
      const { route, kind } = option;
      const dry = Math.round(Math.max(0, 1 - route.wet / route.length) * 100);
      const wetMinutes = Math.round(route.wet / 78);
      const button = el('button', { type: 'button', role: 'radio', ariaChecked: String(option === state.choice) },
        el('span', { className: 'name', textContent: state.options.length === 1 ? 'La mejor' : NAMES[kind] }),
        el('span', { className: 'time', textContent: `${Math.max(1, Math.round(route.minutes))} min` }),
        el('span', { className: 'meta', textContent: metres(route.length) }),
        el('span', { className: 'wet', textContent: !raining ? `${dry} % a resguardo`
          : wetMinutes < 1 ? 'casi en seco' : tied ? `${metres(route.wet)} al raso` : `te mojas ${wetMinutes} min` }));
      button.onclick = () => {
        state.choice = option;
        prefs.choice = kind;
        savePrefs();
        const now = weather();
        renderOptions(now);
        renderDetail(now);
        drawRoute();
        framed = option.route.coords.map(projection.toLatLng);
        frame();
      };
      return button;
    }));
  }

  function ribbonPieces(route) {
    return route.segments.map((s) => {
      const piece = el('i', { className: s.cls });
      piece.style.width = `${(s.length / route.length) * 100}%`;
      return piece;
    });
  }

  function departureAdvice({ conditions, now }, route) {
    const { quarters } = conditions;
    if (!quarters.length) return '';
    const best = Weather.bestDeparture(quarters, now, Math.max(1, route.minutes));
    if (best.nowMm < 0.05) return 'Si sales ahora no se espera lluvia en el camino.';
    if (best.delayMin && best.mm <= best.nowMm * 0.6) return `Si sales a las ${clock(now + best.delayMin * 60000)} te caerá bastante menos.`;
    return 'Esperar no cambia mucho: sal cuando quieras, preparado.';
  }

  function renderDetail(data) {
    const { route, kind } = state.choice;
    $('detail').hidden = false;
    $('ribbon').replaceChildren(...ribbonPieces(route));
    const present = Object.keys(CLASSES).filter((cls) => route.segments.some((s) => s.cls === cls));
    const share = (cls) => Math.round((route.segments.filter((s) => s.cls === cls).reduce((sum, s) => sum + s.length, 0) / route.length) * 100);
    $('ribbon').setAttribute('aria-label', present.map((cls) => `${CLASSES[cls]} ${share(cls)} %`).join(', '));
    $('legend').replaceChildren(...present.map((cls) => el('li', {}, el('i', { className: cls }), CLASSES[cls])));
    let advice = departureAdvice(data, route);
    const short = state.options[0].route;
    const saved = short.wet - route.wet;
    if (kind !== 'short' && saved > 15) {
      advice = `Andas ${metres(Math.max(0, route.length - short.length))} más que por la corta y pasas ${metres(saved)} menos a la intemperie. ${advice}`;
    }
    $('advice').textContent = advice;
    $('save-as').hidden = true;
    $('share').hidden = EMBEDDED;
    const { steps } = Nav.build(route);
    $('steps').replaceChildren(...steps.map((step, i) => {
      const next = steps[i + 1];
      return el('li', { className: step.cls === 'covered' ? 'arcade' : '' },
        el('span', { className: 'icon' }, svg(Icons.turn(step.turn, 20))),
        el('span', {}, el('b', { textContent: step.text }),
          el('small', { textContent: next ? metres(next.at - step.at) : state.to.label })));
    }));
  }

  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function paintRoute(route) {
    const line = (coords, options) => L.polyline(coords.map(projection.toLatLng), { interactive: false, ...options }).addTo(routeLayer);
    line(route.coords, { color: css('--casing'), weight: 13, opacity: 0.95 });
    line(route.coords, { color: css('--ink'), weight: 9.5, opacity: 0.55 });
    for (const segment of route.segments) {
      line(segment.coords, { color: css(segment.cls === 'partial' ? '--partial' : `--${segment.cls}`), weight: 6.5 });
      if (segment.cls === 'partial') line(segment.coords, { color: css('--covered'), weight: 6.5, dashArray: '2 9' });
    }
  }

  function drawRoute() {
    if (!routeLayer) return;
    routeLayer.clearLayers();
    if (state.nav) return paintRoute(state.nav.route);
    if (state.view !== 'route' || !state.choice) return;
    for (const other of state.options) {
      if (other === state.choice) continue;
      L.polyline(other.route.coords.map(projection.toLatLng), { color: css('--muted'), weight: 5, opacity: 0.55, dashArray: '1 9', interactive: false }).addTo(routeLayer);
    }
    paintRoute(state.choice.route);
  }

  // El tiempo cambia: se recalcula sin mover el mapa.
  function refreshRoute() {
    if (state.view === 'route' && state.choice) plan();
    else if (state.nav) renderNav();
  }

  // ---- ubicación ------------------------------------------------------------
  function setFollow(on) {
    state.follow = on;
    if (state.nav) state.nav.follow = on;
    paintLocateButton();
  }

  function paintLocateButton() {
    if (!locator) return;
    const status = locator.status;
    $('locate-button').dataset.state = status === 'on' && state.follow ? 'follow' : status;
    $('nav-follow').hidden = Boolean(state.nav?.follow);
  }

  function drawMe(fix, snapped) {
    const at = snapped || [fix.lat, fix.lng];
    if (!meMarker) {
      const icon = L.divIcon({ className: 'me', iconSize: [28, 28], html: '<span class="cone"></span><span class="dot"></span>' });
      meCircle = L.circle(at, { radius: fix.accuracy, color: '#1e6ff0', weight: 1, opacity: 0.35, fillOpacity: 0.1, interactive: false }).addTo(meLayer);
      meMarker = L.marker(at, { icon, interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(meLayer);
    }
    meMarker.setLatLng(at);
    meCircle.setLatLng(at).setRadius(Math.min(fix.accuracy, 250));
    const cone = meMarker.getElement()?.querySelector('.cone');
    if (cone) {
      cone.hidden = fix.heading == null;
      cone.style.transform = `rotate(${fix.heading || 0}deg)`;
    }
  }

  const GPS_HELP = EMBEDDED
    ? 'En esta vista previa no hay GPS. Con la app instalada en tu móvil sí. Mientras, toca el mapa donde estás.'
    : 'No tengo permiso para ver tu ubicación. En el iPhone: Ajustes, Privacidad y seguridad, Localización, Safari.';

  function onStatus(status) {
    paintLocateButton();
    if (status === 'denied' || status === 'unavailable' || status === 'timeout') {
      const waiting = state.pending;
      state.pending = null;
      if (waiting === 'origin' && state.quiet) {
        $('route-note').textContent = 'No tengo tu ubicación.';
      } else if (status === 'denied' || waiting) {
        toast(status === 'denied' ? GPS_HELP : 'No consigo tu posición. Sal a cielo abierto o toca el mapa donde estás.', { ms: 9000 });
      }
      state.quiet = false;
      if (waiting === 'refuge') $('home-note').textContent = 'Toca el mapa donde estás y elige «Techo cerca».';
    }
    if (state.view === 'route' && !state.choice) {
      const message = $('route-note').textContent;
      plan();
      if (status !== 'asking' && status !== 'on' && message) $('route-note').textContent = message;
      fit();
    }
  }

  function onFix(fix) {
    const point = projection.toLocal(fix);
    const here = inCity(fix);
    if (state.nav) return onNavFix(fix, point);
    drawMe(fix);
    paintLocateButton();
    const waiting = state.pending;
    if (waiting) {
      state.pending = null;
      if (!here) {
        toast('Parece que estás fuera de A Coruña. Elige la salida en el mapa.', { ms: 8000 });
        if (state.view === 'route') { plan(); fit(); }
        return;
      }
      if (waiting === 'origin') { state.from = myPlace(); plan({ refit: true }); fit('half'); return; }
      if (waiting === 'refuge') return refuge(myPlace());
      if (waiting === 'center') { setFollow(true); centerOn([fix.lat, fix.lng], Math.max(17, map.getZoom())); return; }
    }
    if (state.follow && here) centerOn([fix.lat, fix.lng]);
    // Si has andado un buen trecho desde que se calculó, se rehace desde donde estás.
    if (state.view === 'route' && state.from?.mine && here && Math.hypot(point.x - state.from.x, point.y - state.from.y) > 45) {
      state.from = myPlace();
      plan();
    }
  }

  function locateTapped() {
    locator.askCompass();
    const fix = locator.fix;
    if (fix) {
      if (!inCity(fix)) return toast('Estás fuera de A Coruña: este mapa solo cubre la ciudad.');
      setFollow(true);
      centerOn([fix.lat, fix.lng], Math.max(17, map.getZoom()));
      return;
    }
    // Aunque se negara antes, se vuelve a intentar: puede haber dado el permiso desde entonces.
    state.pending = 'center';
    locator.stop();
    locator.start();
  }

  // ---- llévame bajo techo ---------------------------------------------------
  function refuge(origin) {
    if (!origin) {
      const elsewhere = locator.fix && !inCity(locator.fix);
      if (elsewhere || EMBEDDED) {
        $('home-note').textContent = 'Toca el mapa donde estás y elige «Techo cerca».';
        sheet.to('peek');
        return toast(elsewhere ? 'Estás fuera de A Coruña: este mapa solo cubre la ciudad.' : GPS_HELP, { ms: 7000 });
      }
      state.pending = 'refuge';
      toast('Buscando tu posición…');
      locator.stop();
      locator.start();
      return;
    }
    const found = Router.nearestCover(state.net, origin, weather().conditions.wind);
    if (!found) return toast('No tengo ningún soportal a menos de 700 m de ahí.', { ms: 6000 });
    if (found.here) return toast(`Ya estás junto a un soportal: ${found.name}.`, { ms: 6000 });
    const end = found.coords[found.coords.length - 1];
    state.from = origin;
    state.to = { x: end[0], y: end[1], label: `Soportal de ${found.name}`.replace('de Soportal', 'más cercano') };
    openRoute();
    toast(`El soportal más cercano está a ${metres(found.length)}.`);
  }

  // ---- guiado ---------------------------------------------------------------
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on) wakeLock = await navigator.wakeLock?.request('screen');
      else { await wakeLock?.release(); wakeLock = null; }
    } catch { /* el móvil puede negarlo con poca batería */ }
  }

  function say(text) {
    if (!prefs.voice || !('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const phrase = new SpeechSynthesisUtterance(text);
    phrase.lang = 'es-ES';
    speechSynthesis.speak(phrase);
  }

  function startTapped() {
    locator.askCompass();
    const fix = locator.fix;
    if (fix && inCity(fix)) return startNav(fix);
    if (fix) return toast('Estás fuera de A Coruña: no puedo guiarte, pero abajo tienes el paso a paso.', { ms: 7000 });
    if (locator.status === 'denied' || EMBEDDED) {
      sheet.to('full');
      return toast(`${GPS_HELP} Abajo tienes el paso a paso.`, { ms: 9000 });
    }
    state.pending = 'start';
    toast('Buscando tu posición para guiarte…');
    locator.start();
  }

  function startNav(fix) {
    if (state.view !== 'route' || !state.choice) return;
    const point = projection.toLocal(fix);
    let route = state.choice.route;
    // Si la ruta se calculó desde otro sitio, se rehace desde donde estás.
    const startsAt = route.coords[0];
    if (Math.hypot(point.x - startsAt[0], point.y - startsAt[1]) > 60) {
      state.from = myPlace();
      plan({ refit: false });
      if (!state.choice) return;
      route = state.choice.route;
    }
    state.nav = { route, kind: state.choice.kind, plan: Nav.build(route), track: null, follow: true, said: new Set() };
    state.follow = true;
    framed = null;
    show('nav');
    drawRoute();
    paintLocateButton();
    keepAwake(true);
    onNavFix(fix, point);
    fit('peek', { animate: false }); // ahora que el panel tiene texto se sabe cuánto mide
    map.setZoom(18, { animate: false });
    centerOn(meMarker.getLatLng(), 18, false);
    say(`Empezamos. ${state.nav.plan.steps[0].text}`);
  }

  function onNavFix(fix, point) {
    const nav = state.nav;
    const track = Nav.track(nav.plan, nav.track, { x: point.x, y: point.y, accuracy: fix.accuracy });
    nav.track = track;
    if (track.offRoute && inCity(fix)) return reroute(fix, point);
    // Cerca de la línea, el punto se pega a ella para que no baile entre aceras.
    const snapped = track.offset < 18 ? projection.toLatLng(Nav.pointAt(nav.plan, track.along)) : null;
    drawMe(fix, snapped);
    renderNav();
    if (nav.follow) centerOn(meMarker.getLatLng());
  }

  function reroute(fix, point) {
    const nav = state.nav;
    const options = Router.alternatives(state.net, { x: point.x, y: point.y }, state.to, weather().conditions.wind);
    const option = options.find((o) => o.kind === nav.kind) || preferred(options);
    if (!option) return renderNav();
    nav.route = option.route;
    nav.plan = Nav.build(option.route);
    nav.track = Nav.track(nav.plan, null, { x: point.x, y: point.y, accuracy: fix.accuracy });
    nav.said.clear();
    drawMe(fix);
    drawRoute();
    renderNav();
    toast('Te has salido del camino: ruta nueva desde aquí.');
    say('Ruta nueva.');
  }

  function renderNav() {
    const nav = state.nav;
    if (!nav?.track) return;
    const { plan: guide, track, route } = nav;
    const step = track.arrived ? guide.steps[guide.steps.length - 1] : track.next;
    const index = guide.steps.indexOf(step);
    const icon = $('turn-icon');
    if (icon.dataset.turn !== step.turn) {
      icon.dataset.turn = step.turn;
      icon.replaceChildren(svg(Icons.turn(step.turn, 34)));
    }
    $('turn-distance').textContent = track.arrived ? '' : track.toNext < 15 ? 'Ahora' : metres(track.toNext);
    $('turn-text').textContent = track.arrived ? `Has llegado a ${state.to.label}` : step.turn === 'arrive' ? `Llegas a ${state.to.label}` : step.text;
    const after = guide.steps[index + 1];
    $('turn-then').textContent = !track.arrived && after ? `Después: ${after.turn === 'arrive' ? 'llegas' : after.text.charAt(0).toLowerCase() + after.text.slice(1)}` : '';

    const minutes = track.arrived ? 0 : Math.max(1, Math.ceil(track.remaining / 78));
    $('nav-time').textContent = track.arrived ? 'Has llegado' : `${minutes} min`;
    $('nav-rest').textContent = track.arrived ? '' : `${metres(track.remaining)}, llegas a las ${clock(Date.now() + minutes * 60000)}`;
    const ribbon = $('nav-ribbon');
    ribbon.querySelector('span').replaceChildren(...ribbonPieces(route));
    ribbon.querySelector(':scope > i').style.left = `${(track.along / guide.total) * 100}%`;
    navStatus(track);
    $('nav-stop').lastChild.textContent = track.arrived ? 'Terminar' : 'Salir';

    if (track.arrived) {
      if (!nav.said.has('arrived')) {
        nav.said.add('arrived');
        say('Has llegado.');
        keepAwake(false);
      }
      return;
    }
    const key = `${index}:${track.toNext <= 18 ? 'now' : 'soon'}`;
    if (track.toNext <= 70 && !nav.said.has(key)) {
      nav.said.add(key);
      say(track.toNext <= 18 ? step.text : `${Nav.spoken(track.toNext)}, ${step.text}`);
    }
  }

  // Debajo de la barra: lo que conviene saber sin mirar otra pantalla.
  function navStatus(track, lost = false) {
    const { quarters, mmh } = weather().conditions;
    let text = '';
    if (lost) text = 'Hace rato que el GPS no da tu posición.';
    else if (track.weak) text = 'La señal del GPS es débil: la posición es aproximada.';
    else if (!track.arrived && quarters.length) {
      const outlook = Weather.outlook(quarters, Date.now());
      if (outlook.changeInMin != null || mmh >= 0.1) text = outlook.text;
    }
    if ($('nav-status').textContent === text) return;
    $('nav-status').textContent = text;
    if (sheet.snap === 'peek') fit('peek', { animate: false });
  }

  function stopNav() {
    const arrived = state.nav?.track?.arrived;
    state.nav = null;
    keepAwake(false);
    window.speechSynthesis?.cancel();
    state.follow = false;
    paintLocateButton();
    if (arrived) return goHome();
    show('route', 'half');
    plan({ refit: true });
  }

  // ---- compartir y guardar --------------------------------------------------
  function shareLink() {
    const geo = (p) => projection.toLatLng([p.x, p.y]).map((v) => v.toFixed(5)).join(',');
    const query = new URLSearchParams({ a: geo(state.to), n: state.to.label });
    if (state.from && !state.from.mine) {
      query.set('de', geo(state.from));
      query.set('dn', state.from.label);
    }
    return `${location.origin}${location.pathname}?${query}`;
  }

  async function share() {
    const url = shareLink();
    try {
      if (navigator.share) return await navigator.share({ title: 'Abeiro', text: `Cómo ir a ${state.to.label} sin mojarte`, url });
      await navigator.clipboard.writeText(url);
      toast('Enlace copiado.');
    } catch (error) {
      if (error.name !== 'AbortError') toast('No he podido compartir el enlace.');
    }
  }

  function fromLink() {
    const query = new URLSearchParams(location.search);
    const place = (coords, label) => {
      const [lat, lng] = (coords || '').split(',').map(Number);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !inCity({ lat, lng })) return null;
      return { ...projection.toLocal({ lat, lng }), label: (label || 'Punto compartido').slice(0, 60) };
    };
    const to = place(query.get('a'), query.get('n'));
    if (!to) return;
    state.from = place(query.get('de'), query.get('dn'));
    state.to = to;
    openRoute();
  }

  function saveAs(kind) {
    const { x, y, label } = state.to;
    const place = { x, y, label };
    if (kind === 'star') prefs.saved.stars = [place, ...(prefs.saved.stars || []).filter((p) => p.label !== label)].slice(0, 5);
    else prefs.saved[kind] = place;
    savePrefs();
    renderHome();
    $('save-as').hidden = true;
    toast(`Guardado. Lo tienes en la pantalla de inicio${kind === 'home' ? ' como Casa' : kind === 'work' ? ' como Trabajo' : ''}.`);
  }

  // ---- tocar el mapa --------------------------------------------------------
  function describeBuilding(building) {
    if (!building) return null;
    const what = ['No me consta que aquí haya techo. Si lo hay, márcalo en «Falta un soportal»', 'Tiene voladizos o galerías: tapan a medias', 'Tiene soportal o un techo a la entrada'][building.cls];
    const off = Router.shadowOffset(weather().conditions.wind, building.height);
    const lee = off && off.length >= 3 ? ` Con este viento resguarda unos ${Math.round(off.length)} m al otro lado.` : '';
    return el('p', { textContent: `${what}.${lee}` });
  }

  function onMapClick(event) {
    for (const id of ['search-list', 'from-list', 'to-list']) $(id).hidden = true;
    document.activeElement?.blur?.();
    if (!$('layers').hidden) return toggleLayers(false);
    if (state.nav) return;
    const point = projection.toLocal(event.latlng);
    if (state.view === 'edit') return addEdit(point);
    const hit = Router.nearest(state.net, point);
    if (!hit) return toast('Ahí no hay calles a pie cerca.');
    const label = hit.edge.name ? `Junto a ${hit.edge.name}` : 'Punto del mapa';
    const place = { ...point, label };
    const button = (text, run) => el('button', {
      type: 'button', textContent: text,
      onclick: (click) => { L.DomEvent.stop(click); map.closePopup(); run(); },
    });
    const info = describeBuilding(base.buildingAt(point)) || el('p', { textContent: label });
    const content = el('div', {}, info,
      el('div', { className: 'choices' }, button('Salgo de aquí', () => setEnd('from', place)), button('Voy aquí', () => setEnd('to', place))),
      el('div', { className: 'choices' }, button('Techo cerca de aquí', () => refuge({ ...place }))));
    L.popup({ closeButton: false, autoPanPaddingTopLeft: [10, covered().top + 10], autoPanPaddingBottomRight: [10, covered().bottom + 10] })
      .setLatLng(event.latlng).setContent(content).openOn(map);
  }

  // ---- capas y panel del tiempo ---------------------------------------------
  function toggleLayers(open = $('layers').hidden) {
    if (open) map?.closePopup();
    $('layers').hidden = !open;
    $('layers-button').setAttribute('aria-expanded', String(open));
  }

  let opener = null;
  function openForecast() {
    opener = document.activeElement;
    $('toast').hidden = true;
    $('forecast').hidden = false;
    Forecast.panel(weather());
    $('forecast-close').focus();
    $('forecast').querySelector('.panel').scrollTop = 0;
    $('hours').scrollLeft = 0;
  }
  function closeForecast() {
    $('forecast').hidden = true;
    opener?.focus?.();
  }

  // ---- correcciones ---------------------------------------------------------
  function drawEdits() {
    editLayer.clearLayers();
    for (const item of state.edits) {
      L.polyline([latlngOf(item.a), latlngOf(item.b)], {
        color: item.type === 'add' ? '#d18f00' : '#c0392b', weight: 5, dashArray: '8 8', interactive: false,
      }).addTo(editLayer);
    }
  }

  function editorHint(text) {
    $('editor-hint').textContent = text ??
      (state.editStart ? 'Ahora toca donde termina el tramo.' : 'Toca en el mapa donde empieza el tramo y luego donde termina.');
  }

  function saveEdits() {
    write(STORE.edits, state.edits);
    Router.applyUserArcades(state.net, state.edits);
    drawEdits();
    $('edit-export').hidden = true;
    paintSend();
  }

  // Solo hay envío si la página tiene un formulario configurado y algo que contar.
  function paintSend() {
    const form = document.querySelector('meta[name="report-form"]')?.content;
    const href = state.edits.length ? Report.link(form, Report.text(state.edits, latlngOf)) : null;
    const changed = $('edit-send').hidden !== !href;
    $('edit-send').hidden = $('send-note').hidden = !href;
    if (href) $('edit-send').href = href;
    $('edit-copy').hidden = !state.edits.length; // sin nada marcado solo copiaría una lista vacía
    if (changed && state.view === 'edit' && sheet.snap === 'peek') fit('peek', { animate: false });
  }

  function addEdit(point) {
    if (!state.editStart) {
      state.editStart = point;
      L.circleMarker(latlngOf(point), { radius: 7, color: '#d18f00', interactive: false }).addTo(editLayer);
      return editorHint();
    }
    const [a, b] = [state.editStart, point];
    state.editStart = null;
    if (Math.hypot(b.x - a.x, b.y - a.y) > 400) {
      drawEdits();
      return editorHint('Son más de 400 m. Márcalo en tramos rectos más cortos.');
    }
    state.edits.push({ type: state.editType, a, b });
    saveEdits();
    return editorHint('Guardado en este dispositivo. Puedes marcar otro.');
  }

  function wireEditor() {
    $('open-edit').onclick = () => {
      state.editStart = null;
      editorHint();
      paintSend();
      show('edit');
    };
    for (const type of ['add', 'remove']) {
      $(`edit-${type}`).onclick = () => {
        state.editType = type;
        $('edit-add').setAttribute('aria-pressed', String(type === 'add'));
        $('edit-remove').setAttribute('aria-pressed', String(type === 'remove'));
      };
    }
    $('edit-undo').onclick = () => {
      if (state.editStart) state.editStart = null;
      else state.edits.pop();
      saveEdits();
      editorHint();
    };
    $('edit-copy').onclick = async () => {
      const text = Report.text(state.edits, latlngOf);
      $('edit-export').value = text;
      $('edit-export').hidden = false;
      fit('full');
      try {
        await navigator.clipboard.writeText(text);
        editorHint('Copiadas.');
      } catch {
        $('edit-export').select();
        editorHint('Copia el texto de abajo.');
      }
    };
  }

  // ---- arranque -------------------------------------------------------------
  function flyToStreet(name) {
    const hit = lookup(name);
    if (!hit) return;
    goHome();
    centerOn(latlngOf(hit), 17, false);
  }

  function wire() {
    decorate();
    // Para navegadores sin 'overflow: clip': al enfocar algo fuera de la vista no se mueve la app.
    app.addEventListener('scroll', () => { app.scrollTop = 0; app.scrollLeft = 0; });
    sheet = Sheet.create($('sheet'), $('grip'), $('scroll'), settle);
    locator = Locator.create({
      onStatus,
      onFix: (fix) => {
        if (state.pending === 'start') {
          state.pending = null;
          if (inCity(fix)) return startNav(fix);
          toast('Estás fuera de A Coruña: no puedo guiarte hasta aquí.');
        }
        onFix(fix);
      },
      onLost: () => { if (state.nav?.track) navStatus(state.nav.track, true); },
    });
    wireField('search', choose);
    wireField('from', (hit) => setEnd('from', hit));
    wireField('to', (hit) => setEnd('to', hit));
    wireEditor();
    $('weather').onclick = openForecast;
    $('forecast-close').onclick = closeForecast;
    $('forecast').onclick = (e) => { if (e.target === $('forecast')) closeForecast(); };
    for (const id of ['manual-rain', 'manual-dir', 'manual-speed']) $(id).onchange = () => { renderWeather(); refreshRoute(); };
    $('layers-button').onclick = () => toggleLayers();
    $('show-shelter').checked = prefs.shelter;
    $('show-shelter').onchange = () => { prefs.shelter = $('show-shelter').checked; savePrefs(); renderWeather(); };
    $('view-button').onclick = () => { prefs.photo = !satellite; savePrefs(); showSatellite(prefs.photo); };
    $('locate-button').onclick = locateTapped;
    $('refuge').onclick = () => { locator.askCompass(); refuge(myPlace()); };
    $('use-here').onclick = () => {
      locator.askCompass();
      const here = myPlace();
      if (here) return setEnd('from', here);
      state.pending = 'origin';
      locator.stop();
      locator.start();
    };
    $('route-back').onclick = goHome;
    $('swap').onclick = () => {
      [state.from, state.to] = [state.to, state.from];
      plan({ refit: true });
      fit();
    };
    $('go').onclick = startTapped;
    $('save-place').onclick = () => { $('save-as').hidden = !$('save-as').hidden; if (!$('save-as').hidden) sheet.to('full'); };
    for (const button of document.querySelectorAll('[data-save]')) button.onclick = () => saveAs(button.dataset.save);
    $('share').onclick = share;
    $('nav-stop').onclick = stopNav;
    $('nav-follow').onclick = () => { setFollow(true); if (meMarker) centerOn(meMarker.getLatLng(), Math.max(17, map.getZoom())); };
    const voiceButton = () => {
      $('nav-voice').setAttribute('aria-pressed', String(prefs.voice));
      $('nav-voice').replaceChildren(svg(Icons.svg(prefs.voice ? 'volume' : 'mute', 22)), 'Voz');
    };
    voiceButton();
    $('nav-voice').onclick = () => {
      prefs.voice = !prefs.voice;
      savePrefs();
      voiceButton();
      say('Voz activada.');
    };
    for (const button of document.querySelectorAll('.close-view')) button.onclick = goHome;
    $('open-about').onclick = () => { show('about', 'full'); };
    for (const button of document.querySelectorAll('[data-fly]')) button.onclick = () => flyToStreet(button.dataset.fly);
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!$('forecast').hidden) closeForecast();
      else if (!$('layers').hidden) toggleLayers(false);
      else map?.closePopup();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      if (state.nav) {
        keepAwake(true);
        // iOS deja de dar la posición al bloquear el móvil y no siempre la retoma solo.
        locator.stop(true);
        locator.start();
      }
      if (Date.now() - state.forecastAt > 5 * 60000) loadForecast();
      else renderWeather();
    });
    window.addEventListener('online', loadForecast);
    offerInstall();
  }

  function offerInstall() {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    $('install').hidden = EMBEDDED || !ios || installed || prefs.installDismissed;
    $('install-close').onclick = () => { $('install').hidden = true; prefs.installDismissed = true; savePrefs(); };
  }

  async function registerWorker() {
    const local = location.hostname === 'localhost';
    if (!('serviceWorker' in navigator) || (location.protocol !== 'https:' && !local) || EMBEDDED) return;
    try {
      const had = Boolean(navigator.serviceWorker.controller);
      const registration = await navigator.serviceWorker.register('sw.js');
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && had) {
            toast('Hay una versión nueva.', { action: 'Actualizar', ms: 0, onAction: () => worker.postMessage('skip-waiting') });
          }
        });
      });
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!had || reloading) return;
        reloading = true;
        location.reload();
      });
    } catch { /* vista sin service workers */ }
  }

  async function json(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return response.json();
  }

  async function start() {
    wire();
    cachedForecast();
    renderWeather();
    const forecast = loadForecast();
    try {
      const [mapData, graph, search, ranking] = await Promise.all(
        ['data/map.json', 'data/graph.json', 'data/search.json', 'data/ranking.json'].map(json));
      projection = makeProjection(graph);
      state.net = Router.load(graph);
      Router.applyUserArcades(state.net, state.edits);
      state.index = Search.build(search);
      makeMap(mapData, search.places.filter((p) => p[4]).map(([name, kind, x, y]) => [name, kind, x / 10, y / 10]));
      drawEdits();
      renderWeather();
      $('ranking').replaceChildren(...ranking.slice(0, 12).map(([name, length]) =>
        el('li', {}, el('button', { type: 'button', textContent: `${name}: ${metres(length)}`, onclick: () => flyToStreet(name) }))));
      renderHome();
      show('home');
      fromLink();
      $('splash').classList.add('gone');
      setTimeout(() => { $('splash').hidden = true; }, 400);
      window.appReady = true;
      if (!EMBEDDED && (await Locator.granted())) locator.start();
    } catch (error) {
      $('splash').querySelector('p').textContent = `No se pudo cargar el mapa (${error.message}).`;
      $('splash').append(el('button', { type: 'button', textContent: 'Reintentar', onclick: () => location.reload() }));
    }
    await forecast;
    setInterval(loadForecast, 10 * 60000);
    setInterval(renderWeather, 60000);
    registerWorker();
  }

  start();
})();
