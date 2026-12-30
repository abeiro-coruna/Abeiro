// Pinta la ventana al cielo y el panel del tiempo. Los datos ya vienen interpretados.
(function (root) {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), attrs);
    node.append(...children);
    return node;
  };
  const icon = (markup, attrs = {}) => {
    const node = el('span', attrs);
    node.innerHTML = markup; // solo SVG propios de icons.js
    return node;
  };

  const zone = { timeZone: 'Europe/Madrid' };
  const clock = (t) => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', ...zone });
  const hourOf = (t) => Number(new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', hourCycle: 'h23', ...zone }).slice(0, 2));
  const dayKey = (t) => new Date(t).toLocaleDateString('en-CA', zone); // aaaa-mm-dd, se puede ordenar
  const comma = (n) => n.toFixed(1).replace('.', ',');

  let sky = null;

  function isNight(forecast, now) {
    const day = forecast?.days?.find((d) => dayKey(d.t) === dayKey(now));
    if (day) return now < day.sunrise || now > day.sunset;
    const hour = hourOf(now);
    return hour < 8 || hour >= 19;
  }

  // La hora de la previsión que corresponde a este momento.
  const hourNow = (forecast, now) => forecast?.hours.filter((h) => h.t <= now + 3600000).find((h) => h.t > now - 3600000) ?? forecast?.hours[0];

  function sceneFor({ forecast, conditions, now }) {
    const code = forecast?.now.code ?? 3;
    // Con el tiempo elegido a mano el cielo sigue a la elección, no al código.
    const base = conditions.source === 'manual' ? (conditions.mmh >= 0.1 ? 63 : 2) : code;
    const look = Weather.describe(base, conditions.mmh ?? 0);
    return { look, night: isNight(forecast, now) };
  }

  function card({ forecast, forecastAt, conditions, station, now }) {
    sky ||= Sky.create($('sky-canvas'));
    const { look, night } = sceneFor({ forecast, conditions, now });
    // Bajo la ciudad se reserva el sitio de las barras de lluvia.
    try {
      sky.set({ kind: look.kind, night, mmh: conditions.mmh ?? 0, wind: conditions.wind, ground: conditions.quarters.length ? 52 : 0 });
    } catch (error) {
      console.error(error); // el dibujo es adorno: sin él, el tiempo y el mapa siguen funcionando
    }

    const { quarters, wind } = conditions;
    const bits = [];
    if (!quarters.length && conditions.source === 'measured') {
      $('sky-headline').textContent = 'Está lloviendo ahora';
      $('sky-sub').textContent = `Medido en ${station.station}, sin previsión en directo`;
    } else if (!quarters.length) {
      $('sky-headline').textContent = 'Sin previsión en directo';
      $('sky-sub').textContent = 'Toca para elegir el tiempo que hace';
    } else {
      let headline = Weather.outlook(quarters, now).text;
      if (conditions.source === 'measured') headline = 'Está lloviendo ahora';
      $('sky-headline').textContent = headline;
      if (conditions.source === 'manual') bits.push('Elegido por ti');
      else if (conditions.source === 'measured') bits.push(`Medido en ${station.station}`);
      else bits.push(look.label);
      if (wind) bits.push(wind.speed < 6 ? 'sin viento' : `viento ${Weather.windName(wind.from)} a ${Math.round(wind.speed)} km/h`);
      if (conditions.source === 'forecast' && forecastAt && now - forecastAt > 30 * 60000) bits.push(`descargado a las ${clock(forecastAt)}`);
      $('sky-sub').textContent = bits.join(', ');
    }
    const temp = station?.temp ?? forecast?.now.temp;
    const fresh = station?.temp != null || (forecastAt && now - forecastAt < 3 * 3600000);
    $('sky-temp').textContent = temp != null && fresh ? `${Math.round(temp)}°` : '';

    const top = Math.max(4, ...quarters.map((q) => q.mm * 4));
    $('rain-strip').replaceChildren(...quarters.map((q, i) => {
      const mmh = q.mm * 4;
      const bar = el('i');
      bar.style.height = mmh < 0.1 ? '0' : `${Math.max(3, (mmh / top) * 24)}px`;
      return el('span', {}, bar, el('b', { textContent: i % 2 ? '' : clock(q.t - 900000) }));
    }));
    $('weather').setAttribute('aria-label',
      `${$('sky-headline').textContent}. ${$('sky-sub').textContent}. ${$('sky-temp').textContent} Abrir la previsión completa.`);
  }

  function rainChart(quarters) {
    const box = $('rain-chart');
    const readout = $('rain-readout');
    for (const id of ['rain-title', 'rain-chart', 'rain-readout']) $(id).hidden = !quarters.length;
    if (!quarters.length) return box.replaceChildren();
    const top = Math.max(4, ...quarters.map((q) => q.mm * 4));
    const describe = (q) => `De ${clock(q.t - 900000)} a ${clock(q.t)}: ${q.mm < 0.025 ? 'sin lluvia' : `${comma(q.mm)} mm, ${Weather.intensity(q.mm * 4).label}`}.`;
    const bars = quarters.map((q, i) => {
      const bar = el('i');
      bar.style.height = q.mm < 0.025 ? '0' : `${Math.max(3, ((q.mm * 4) / top) * 100)}%`;
      const button = el('button', { type: 'button', ariaLabel: describe(q) }, bar, el('b', { textContent: i % 2 ? '' : clock(q.t - 900000) }));
      button.onclick = () => {
        for (const other of box.children) other.setAttribute('aria-pressed', String(other === button));
        readout.textContent = describe(q);
      };
      return button;
    });
    box.replaceChildren(...bars);
    const total = quarters.reduce((sum, q) => sum + q.mm, 0);
    readout.textContent = total < 0.05 ? 'No se esperan gotas en las próximas dos horas.' : `${comma(total)} mm en dos horas. Toca una barra para ver el detalle.`;
  }

  function hours(forecast, now) {
    const next = (forecast?.hours ?? []).filter((h) => h.t > now - 3600000).slice(0, 24);
    $('hours-title').hidden = $('hours').hidden = !next.length;
    $('hours').replaceChildren(...next.map((h) => {
      const look = Weather.describe(h.code, h.mm);
      return el('div', { className: h.mm >= 0.1 ? 'rainy' : '', title: look.label },
        el('span', { textContent: `${String(hourOf(h.t)).padStart(2, '0')} h` }),
        icon(Icons.weather(look.kind, isNight(forecast, h.t), 24), { role: 'img', ariaLabel: look.label }),
        el('b', { textContent: `${Math.round(h.temp)}°` }),
        el('span', { className: 'mm', textContent: h.mm >= 0.05 ? `${comma(h.mm)} mm` : '' }),
        el('span', { className: 'prob', textContent: h.probability ? `${h.probability} %` : '' }));
    }));
  }

  function days(forecast, now) {
    const list = (forecast?.days ?? []).filter((d) => dayKey(d.t) >= dayKey(now));
    $('days-title').hidden = !list.length;
    if (!list.length) return $('days').replaceChildren();
    const low = Math.min(...list.map((d) => d.min));
    const span = Math.max(1, Math.max(...list.map((d) => d.max)) - low);
    const tomorrow = dayKey(now + 24 * 3600000);
    $('days').replaceChildren(...list.map((d) => {
      const name = dayKey(d.t) === dayKey(now) ? 'Hoy' : dayKey(d.t) === tomorrow ? 'Mañana'
        : new Date(d.t).toLocaleDateString('es-ES', { weekday: 'short', ...zone }).replace('.', '');
      const look = Weather.describe(d.code, 0);
      const range = el('i');
      range.style.left = `${((d.min - low) / span) * 100}%`;
      range.style.width = `${Math.max(6, ((d.max - d.min) / span) * 100)}%`;
      const water = d.mm >= 0.1 ? `${comma(d.mm)} mm` : d.probability ? `${d.probability} %` : 'seco';
      return el('li', {},
        el('span', { textContent: name }),
        icon(Icons.weather(look.kind, false, 22), { role: 'img', ariaLabel: look.label, title: look.label }),
        el('span', { className: 'low', textContent: `${Math.round(d.min)}°` }),
        el('span', { className: 'range' }, range),
        el('span', { textContent: `${Math.round(d.max)}°` }),
        el('span', { className: 'mm', textContent: water }));
    }));
  }

  function panel({ forecast, forecastAt, conditions, station, now }) {
    const umbrella = $('umbrella').querySelector('span:last-child');
    umbrella.textContent = forecast
      ? Weather.advice(forecast, now).text
      : 'Sin previsión no puedo decirte si coger paraguas. En A Coruña, por si acaso, chubasquero.';
    $('measured').hidden = !station;
    if (station) {
      $('measured').textContent = `Medido hace ${station.ageMin} min en ${station.station}: ${
        station.raining ? `${comma(station.rain10)} l/m² en 10 minutos` : 'sin lluvia'}${station.temp != null ? `, ${comma(station.temp)}°` : ''}.`;
    }
    rainChart(conditions.quarters);
    hours(forecast, now);
    days(forecast, now);
    $('source').textContent = forecastAt
      ? `Previsión descargada a las ${clock(forecastAt)}: modelo de Météo-France, completado con el combinado de Open-Meteo. Es un modelo, no una medición en tu calle.`
      : 'La previsión en directo necesita conexión con Open-Meteo, que desde aquí no responde.';
  }

  root.Forecast = { card, panel, clock };
})(this);
