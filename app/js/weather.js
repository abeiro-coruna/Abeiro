// Interpretación de la previsión. Funciones puras salvo la construcción de URLs.
(function (root) {
  'use strict';

  const QUARTER = 15 * 60000;
  const WET = 0.1; // mm en 15 min
  const POINT = { lat: 43.3667, lon: -8.405 };

  function intensity(mmh) {
    const table = [[0.1, 'sin lluvia'], [2, 'lluvia débil'], [15, 'lluvia moderada'], [30, 'lluvia fuerte'], [60, 'lluvia muy fuerte']];
    if (mmh < table[0][0]) return { level: 0, label: table[0][1] };
    for (let i = 1; i < table.length; i++) if (mmh <= table[i][0]) return { level: i, label: table[i][1] };
    return { level: 5, label: 'lluvia torrencial' };
  }

  const ahead = (quarters, now) => quarters.filter((q) => q.t > now).slice(0, 9);

  // "en unos 25 min", "en una hora", "en 1 h 20 min": la previsión no afina al minuto.
  function within(minutes) {
    if (minutes <= 5) return 'en unos minutos';
    const round = Math.round(minutes / 5) * 5;
    if (round < 60) return `en unos ${round} min`;
    return round === 60 ? 'en una hora' : `en ${Math.floor(round / 60)} h${round % 60 ? ` ${round % 60} min` : ''}`;
  }

  function outlook(quarters, now) {
    const next = ahead(quarters, now).slice(0, 8);
    if (!next.length) return { rainingNow: false, changeInMin: null, text: 'Sin datos de lluvia' };
    const rainingNow = next[0].mm >= WET;
    const change = next.find((q) => q.mm >= WET !== rainingNow);
    if (!change) {
      return {
        rainingNow,
        changeInMin: null,
        text: rainingNow ? 'Lluvia durante las próximas 2\u00a0horas' : 'No lloverá en las próximas 2\u00a0horas',
      };
    }
    const changeInMin = Math.max(1, Math.round((change.t - QUARTER - now) / 60000));
    return {
      rainingNow,
      changeInMin,
      text: rainingNow
        ? `${changeInMin <= 5 ? 'Llueve, pero para' : 'Llueve. Para'} ${within(changeInMin)}`
        : `Empieza a llover ${within(changeInMin)}`,
    };
  }

  // Milímetros que caen entre start y end.
  function rainBetween(quarters, start, end) {
    return quarters.reduce((sum, q) => {
      const overlap = Math.min(end, q.t) - Math.max(start, q.t - QUARTER);
      return overlap > 0 ? sum + (q.mm * overlap) / QUARTER : sum;
    }, 0);
  }

  function bestDeparture(quarters, now, durationMin) {
    const length = durationMin * 60000;
    const last = quarters.length ? quarters[quarters.length - 1].t : now;
    const nowMm = rainBetween(quarters, now, now + length);
    let best = { delayMin: 0, mm: nowMm, nowMm };
    for (let delayMin = 15; delayMin <= 105; delayMin += 15) {
      const start = now + delayMin * 60000;
      if (start + length > last) break;
      const mm = rainBetween(quarters, start, start + length);
      if (mm < best.mm - 0.01) best = { delayMin, mm, nowMm };
    }
    return best;
  }

  // Nombre del cielo según el código WMO y la lluvia (mm/h). El agua fina es orballo.
  function describe(code, mmh = 0) {
    const say = (kind, label) => ({ kind, label });
    if (code >= 95) return say('storm', 'Tormenta');
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return say('snow', 'Nieve');
    const wet = mmh >= 0.1 || (code >= 51 && code <= 67) || (code >= 80 && code <= 82);
    if (wet) {
      if (mmh > 15) return say('heavy', 'Lluvia fuerte');
      if (code >= 80) return say('rain', 'Chaparrones');
      if (mmh < 1 && (mmh >= 0.1 || code <= 57)) return say('drizzle', 'Orballo');
      return say('rain', 'Lluvia');
    }
    if (code === 45 || code === 48) return say('fog', 'Niebla');
    if (code === 0) return say('clear', 'Despejado');
    if (code === 1) return say('clear', 'Casi despejado');
    if (code === 2) return say('partly', 'Nubes y claros');
    return say('cloudy', 'Nublado');
  }

  const GUSTY = 45; // km/h: con esto el paraguas ya se da la vuelta

  // ¿Hay que salir preparado? Mira las próximas 12 horas.
  function advice(forecast, now) {
    const next = forecast.hours.filter((h) => h.t > now - 3600000 && h.t < now + 12 * 3600000);
    const soon = forecast.quarters.filter((q) => q.t > now).slice(0, 8);
    const wetQuarter = soon.find((q) => q.mm >= WET);
    const wetHour = next.find((h) => h.mm >= 0.2 || h.probability >= 55);
    if (!wetQuarter && !wetHour) return { need: false, from: null, text: 'Hoy puedes salir sin paraguas: no se espera lluvia en 12 horas.' };
    const from = Math.max(now, Math.min(wetQuarter ? wetQuarter.t - QUARTER : Infinity, wetHour ? wetHour.t - 3600000 : Infinity));
    const gusts = Math.max(0, ...next.map((h) => h.wind.gusts || 0));
    if (gusts >= GUSTY) {
      return { need: true, from, text: `Con rachas de ${Math.round(gusts)} km/h el paraguas sufre: mejor chubasquero con capucha.` };
    }
    const when = from - now < 10 * 60000 ? '' : `: puede llover desde las ${new Date(from).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' })}`;
    return { need: true, from, text: `Coge paraguas${when}.` };
  }

  // Lo que han medido las estaciones de MeteoGalicia, si es de hace poco.
  function measured(obs, now, maxAgeMin = 40) {
    const fresh = (obs?.stations ?? [])
      .map((st) => ({ ...st, ageMin: Math.round((now - Date.parse(st.time)) / 60000) }))
      .filter((st) => st.ageMin >= -5 && st.ageMin <= maxAgeMin);
    if (!fresh.length) return null;
    const wettest = fresh.reduce((a, b) => ((b.rain ?? 0) > (a.rain ?? 0) ? b : a));
    return {
      raining: (wettest.rain ?? 0) > 0,
      rain10: wettest.rain ?? 0,
      station: wettest.name,
      temp: wettest.temp ?? fresh.find((st) => st.temp != null)?.temp ?? null,
      ageMin: Math.max(0, wettest.ageMin),
    };
  }

  // El tiempo con el que se calcula todo: lo elegido a mano, si no lo medido, si no la previsión.
  function conditions(forecast, station, manual, now) {
    const upcoming = (forecast?.quarters ?? []).filter((q) => q.t > now).slice(0, 8);
    const wind = manual.dir !== '' ? { from: Number(manual.dir), speed: Number(manual.speed) } : forecast?.now?.wind ?? null;
    if (manual.rain !== '') {
      const mmh = Number(manual.rain);
      const quarters = Array.from({ length: 8 }, (_, i) => ({ t: now + (i + 1) * QUARTER, mm: mmh / 4 }));
      return { mmh, wind, quarters, source: 'manual' };
    }
    const mmh = upcoming.length ? upcoming[0].mm * 4 : null;
    if (station?.raining && !(mmh >= 0.1)) {
      const measured = Math.max(0.2, station.rain10 * 6);
      const quarters = upcoming.map((q, i) => (i ? q : { ...q, mm: Math.max(q.mm, measured / 4) }));
      return { mmh: measured, wind, quarters, source: manual.dir !== '' ? 'manual' : 'measured' };
    }
    return { mmh, wind, quarters: upcoming, source: manual.dir !== '' ? 'manual' : 'forecast' };
  }

  // Se piden dos modelos. Comparados 72 h con las estaciones de Coruña (27-30 dic 2026), Météo-France
  // erró la temperatura 0,7° en la Torre de Hércules y 1,2° en el dique; el combinado, 1,2° y 1,3°.
  const MODELS = ['meteofrance_seamless', 'best_match'];

  function openMeteoUrl(point = POINT) {
    const params = {
      latitude: point.lat,
      longitude: point.lon,
      current: 'temperature_2m,apparent_temperature,precipitation,weather_code,is_day,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
      minutely_15: 'precipitation',
      hourly: 'temperature_2m,precipitation,precipitation_probability,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_gusts_10m_max,sunrise,sunset',
      models: MODELS.join(','),
      forecast_days: 6,
      forecast_minutely_15: 16,
      forecast_hours: 24,
      timeformat: 'unixtime',
      timezone: 'Europe/Madrid',
    };
    const query = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    return `https://api.open-meteo.com/v1/forecast?${query}`;
  }

  // Con varios modelos cada dato llega con el nombre del modelo detrás: se toma el primero que lo tenga.
  function pick(block, name, i) {
    for (const key of [...MODELS.map((model) => `${name}_${model}`), name]) {
      const value = block[key]?.[i];
      if (value != null) return value;
    }
    return null;
  }

  function parseOpenMeteo(json) {
    const c = json.current;
    const m = json.minutely_15;
    const h = json.hourly;
    const d = json.daily;
    return {
      now: {
        t: c.time * 1000,
        temp: c.temperature_2m,
        feels: c.apparent_temperature,
        mmh: (c.precipitation * 3600) / (c.interval || 900),
        code: c.weather_code,
        isDay: c.is_day == null ? null : Boolean(c.is_day),
        wind: { speed: c.wind_speed_10m, from: c.wind_direction_10m, gusts: c.wind_gusts_10m },
      },
      quarters: m.time.map((t, i) => ({ t: t * 1000, mm: pick(m, 'precipitation', i) || 0 })),
      hours: h.time.map((t, i) => ({
        t: t * 1000,
        mm: pick(h, 'precipitation', i) || 0,
        probability: pick(h, 'precipitation_probability', i),
        temp: pick(h, 'temperature_2m', i),
        code: pick(h, 'weather_code', i),
        wind: { speed: pick(h, 'wind_speed_10m', i), from: pick(h, 'wind_direction_10m', i), gusts: pick(h, 'wind_gusts_10m', i) },
      })),
      days: (d?.time ?? []).map((t, i) => ({
        t: t * 1000,
        code: pick(d, 'weather_code', i),
        max: pick(d, 'temperature_2m_max', i),
        min: pick(d, 'temperature_2m_min', i),
        mm: pick(d, 'precipitation_sum', i) || 0,
        probability: pick(d, 'precipitation_probability_max', i),
        gusts: pick(d, 'wind_gusts_10m_max', i),
        sunrise: pick(d, 'sunrise', i) * 1000,
        sunset: pick(d, 'sunset', i) * 1000,
      })),
    };
  }

  function windName(deg) {
    const names = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'];
    return `del ${names[Math.round((((deg % 360) + 360) % 360) / 45) % 8]}`;
  }

  const api = { intensity, outlook, describe, advice, measured, conditions, rainBetween, bestDeparture, openMeteoUrl, parseOpenMeteo, windName, POINT };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Weather = api;
})(this);
