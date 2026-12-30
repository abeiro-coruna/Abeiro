const test = require('node:test');
const assert = require('node:assert');
const W = require('../app/js/weather.js');

const MIN = 60000;
const NOW = 1_800_000_000_000;
// Cada tramo acaba en t y suma los 15 minutos anteriores.
const quarters = (...mm) => mm.map((v, i) => ({ t: NOW + (i + 1) * 15 * MIN, mm: v }));

test('clasifica la intensidad como AEMET', () => {
  assert.strictEqual(W.intensity(0).label, 'sin lluvia');
  assert.strictEqual(W.intensity(1).label, 'lluvia débil');
  assert.strictEqual(W.intensity(5).label, 'lluvia moderada');
  assert.strictEqual(W.intensity(20).label, 'lluvia fuerte');
  assert.strictEqual(W.intensity(45).label, 'lluvia muy fuerte');
  assert.strictEqual(W.intensity(80).label, 'lluvia torrencial');
});

test('si llueve, dice cuándo para', () => {
  const o = W.outlook(quarters(0.6, 0.4, 0, 0, 0, 0, 0, 0), NOW);
  assert.strictEqual(o.rainingNow, true);
  assert.strictEqual(o.changeInMin, 30);
  assert.strictEqual(o.text, 'Llueve. Para en unos 30 min');
});

test('si no llueve, dice cuándo empieza', () => {
  const o = W.outlook(quarters(0, 0, 0, 0.5, 0.8, 0, 0, 0), NOW);
  assert.strictEqual(o.rainingNow, false);
  assert.strictEqual(o.changeInMin, 45);
  assert.strictEqual(o.text, 'Empieza a llover en unos 45 min');
});

test('sin cambios en dos horas lo dice así', () => {
  assert.strictEqual(W.outlook(quarters(0, 0, 0, 0, 0, 0, 0, 0), NOW).text, 'No lloverá en las próximas 2\u00a0horas');
  assert.strictEqual(W.outlook(quarters(1, 1, 1, 1, 1, 1, 1, 1), NOW).text, 'Lluvia durante las próximas 2\u00a0horas');
});

test('propone salir cuando menos agua cae durante el paseo', () => {
  const best = W.bestDeparture(quarters(1.0, 0.8, 0, 0, 0, 1, 1, 1), NOW, 20);
  assert.strictEqual(best.delayMin, 30);
  assert.strictEqual(best.mm, 0);
  assert.ok(best.nowMm > 1);
});

test('si salir ya es igual de bueno, no propone esperar', () => {
  assert.strictEqual(W.bestDeparture(quarters(0, 0, 0, 0, 0, 0, 0, 0), NOW, 20).delayMin, 0);
});

test('lee la respuesta de Open-Meteo', () => {
  const s = NOW / 1000;
  const parsed = W.parseOpenMeteo({
    current: { time: s, temperature_2m: 12.4, apparent_temperature: 9.8, precipitation: 0.3, weather_code: 61,
      wind_speed_10m: 28, wind_direction_10m: 230, wind_gusts_10m: 55 },
    minutely_15: { time: [s, s + 900], precipitation: [0.2, 0.4] },
    hourly: { time: [s, s + 3600], precipitation: [1, 2], precipitation_probability: [60, 90],
      temperature_2m: [12, 11], wind_speed_10m: [28, 30], wind_direction_10m: [230, 240], weather_code: [61, 63] },
  });
  assert.strictEqual(parsed.now.temp, 12.4);
  assert.strictEqual(parsed.now.wind.from, 230);
  assert.strictEqual(parsed.now.wind.speed, 28);
  assert.deepStrictEqual(parsed.quarters[1], { t: NOW + 900000, mm: 0.4 });
  assert.strictEqual(parsed.hours[1].probability, 90);
});

test('nombra el viento por su dirección de origen', () => {
  assert.strictEqual(W.windName(0), 'del norte');
  assert.strictEqual(W.windName(225), 'del suroeste');
  assert.strictEqual(W.windName(359), 'del norte');
});

const HOUR = 60 * MIN;
const hours = (list) => list.map((h, i) => ({ t: NOW + i * HOUR, mm: 0, probability: 0, temp: 12, code: 3, wind: { speed: 10, from: 200, gusts: 20 }, ...h }));
const forecast = (hourly, quartersMm = [0, 0, 0, 0, 0, 0, 0, 0]) => ({ quarters: quarters(...quartersMm), hours: hours(hourly) });

test('llama a cada cielo por su nombre, y al agua fina, orballo', () => {
  assert.deepStrictEqual(W.describe(0, 0), { kind: 'clear', label: 'Despejado' });
  assert.deepStrictEqual(W.describe(2, 0), { kind: 'partly', label: 'Nubes y claros' });
  assert.deepStrictEqual(W.describe(3, 0), { kind: 'cloudy', label: 'Nublado' });
  assert.deepStrictEqual(W.describe(45, 0), { kind: 'fog', label: 'Niebla' });
  assert.deepStrictEqual(W.describe(51, 0.3), { kind: 'drizzle', label: 'Orballo' });
  assert.deepStrictEqual(W.describe(3, 0.6), { kind: 'drizzle', label: 'Orballo' });
  assert.deepStrictEqual(W.describe(63, 4), { kind: 'rain', label: 'Lluvia' });
  assert.deepStrictEqual(W.describe(81, 9), { kind: 'rain', label: 'Chaparrones' });
  assert.deepStrictEqual(W.describe(65, 20), { kind: 'heavy', label: 'Lluvia fuerte' });
  assert.deepStrictEqual(W.describe(95, 8), { kind: 'storm', label: 'Tormenta' });
});

test('si no va a llover, dice que no hace falta paraguas', () => {
  const a = W.advice(forecast([{}, {}, {}]), NOW);
  assert.strictEqual(a.need, false);
  assert.match(a.text, /sin paraguas/);
});

test('si llueve más tarde, dice desde qué hora', () => {
  const a = W.advice(forecast([{}, {}, { mm: 1.2, probability: 80 }]), NOW);
  assert.strictEqual(a.need, true);
  assert.strictEqual(a.from, NOW + HOUR);
  assert.match(a.text, /Coge paraguas/);
});

test('con rachas fuertes recomienda chubasquero en vez de paraguas', () => {
  const a = W.advice(forecast([{ mm: 2, probability: 90, wind: { speed: 35, from: 200, gusts: 65 } }], [1, 1, 1, 1, 0, 0, 0, 0]), NOW);
  assert.strictEqual(a.need, true);
  assert.match(a.text, /rachas de 65 km\/h.*chubasquero/);
});

test('usa la medición de la estación solo si es reciente', () => {
  const obs = { stations: [
    { name: 'Torre de Hércules', time: new Date(NOW - 8 * MIN).toISOString(), rain: 0.4, temp: 12.6 },
    { name: 'Dique', time: new Date(NOW - 18 * MIN).toISOString(), rain: 0, temp: 11.8, wind: 9.4, dir: 151 },
  ] };
  const m = W.measured(obs, NOW);
  assert.strictEqual(m.raining, true);
  assert.strictEqual(m.station, 'Torre de Hércules');
  assert.strictEqual(m.ageMin, 8);
  assert.strictEqual(m.temp, 12.6);
  assert.strictEqual(W.measured(obs, NOW + 2 * HOUR), null);
  assert.strictEqual(W.measured(null, NOW), null);
});

test('pide también los próximos días y si es de noche', () => {
  const url = new URL(W.openMeteoUrl());
  assert.match(url.searchParams.get('daily'), /temperature_2m_max.*sunset/);
  assert.match(url.searchParams.get('current'), /is_day/);
  assert.match(url.searchParams.get('hourly'), /wind_gusts_10m/);
});

test('lee los próximos días', () => {
  const s = NOW / 1000;
  const parsed = W.parseOpenMeteo({
    current: { time: s, temperature_2m: 12, apparent_temperature: 10, precipitation: 0, weather_code: 0, is_day: 0,
      wind_speed_10m: 5, wind_direction_10m: 100, wind_gusts_10m: 12 },
    minutely_15: { time: [s], precipitation: [null] },
    hourly: { time: [s], precipitation: [0], temperature_2m: [12], wind_speed_10m: [5], wind_direction_10m: [100], weather_code: [0], wind_gusts_10m: [12] },
    daily: { time: [s], weather_code: [61], temperature_2m_max: [15], temperature_2m_min: [9], precipitation_sum: [3.5],
      precipitation_probability_max: [88], wind_gusts_10m_max: [52], sunrise: [s + 30000], sunset: [s + 60000] },
  });
  assert.strictEqual(parsed.now.isDay, false);
  assert.strictEqual(parsed.quarters[0].mm, 0);
  assert.strictEqual(parsed.hours[0].probability, null);
  assert.deepStrictEqual(parsed.days[0], { t: NOW, code: 61, max: 15, min: 9, mm: 3.5, probability: 88, gusts: 52, sunrise: NOW + 30000000, sunset: NOW + 60000000 });
});

const base = { now: { mmh: 0, temp: 12, wind: { speed: 20, from: 200 } }, quarters: quarters(0, 0, 0.4, 0.4, 0, 0, 0, 0), hours: [] };
const NONE = { rain: '', dir: '', speed: 20 };

test('el tiempo de ahora sale de la previsión', () => {
  const c = W.conditions(base, null, NONE, NOW);
  assert.strictEqual(c.mmh, 0);
  assert.deepStrictEqual(c.wind, { speed: 20, from: 200 });
  assert.strictEqual(c.source, 'forecast');
  assert.strictEqual(c.quarters.length, 8);
});

test('si la estación mide lluvia y el modelo no, manda la estación', () => {
  const c = W.conditions(base, { raining: true, rain10: 0.2 }, NONE, NOW);
  assert.strictEqual(c.source, 'measured');
  assert.ok(Math.abs(c.mmh - 1.2) < 1e-9);
  assert.strictEqual(c.quarters[2].mm, 0.4, 'el resto de la previsión no cambia');
});

test('lo que eliges a mano manda sobre todo, haya previsión o no', () => {
  const c = W.conditions(null, null, { rain: '8', dir: '225', speed: 40 }, NOW);
  assert.strictEqual(c.source, 'manual');
  assert.strictEqual(c.mmh, 8);
  assert.deepStrictEqual(c.wind, { from: 225, speed: 40 });
  assert.deepStrictEqual(c.quarters.map((q) => q.mm), Array(8).fill(2));
});

test('sin previsión ni elección no se inventa nada', () => {
  const c = W.conditions(null, null, NONE, NOW);
  assert.strictEqual(c.mmh, null);
  assert.strictEqual(c.wind, null);
  assert.deepStrictEqual(c.quarters, []);
});

test('los plazos se dicen redondeados y en horas cuando son largos', () => {
  const at = (min) => [
    { t: NOW + 15 * MIN, mm: 0.5 },
    { t: NOW + (min + 15) * MIN, mm: 0 },
  ];
  assert.strictEqual(W.outlook(at(3), NOW).text, 'Llueve, pero para en unos minutos');
  assert.strictEqual(W.outlook(at(23), NOW).text, 'Llueve. Para en unos 25 min');
  assert.strictEqual(W.outlook(at(58), NOW).text, 'Llueve. Para en una hora');
  assert.strictEqual(W.outlook(at(78), NOW).text, 'Llueve. Para en 1 h 20 min');
});

test('pide primero el modelo que mejor acierta en Coruña y el combinado de reserva', () => {
  assert.strictEqual(new URL(W.openMeteoUrl()).searchParams.get('models'), 'meteofrance_seamless,best_match');
});

test('con dos modelos usa el primero y rellena sus huecos con el segundo', () => {
  const s = NOW / 1000;
  const both = (name, mf, bm) => ({ [`${name}_meteofrance_seamless`]: mf, [`${name}_best_match`]: bm });
  const parsed = W.parseOpenMeteo({
    current: { time: s, temperature_2m: 11, apparent_temperature: 9, precipitation: 0, weather_code: 3, is_day: 1,
      wind_speed_10m: 8, wind_direction_10m: 160, wind_gusts_10m: 10 },
    minutely_15: { time: [s, s + 900], ...both('precipitation', [0.6, null], [0.1, 0.2]) },
    hourly: { time: [s], ...both('temperature_2m', [11], [8]), ...both('precipitation', [0], [2]),
      ...both('precipitation_probability', [null], [70]), ...both('weather_code', [3], [80]),
      ...both('wind_speed_10m', [8], [5]), ...both('wind_direction_10m', [160], [200]), ...both('wind_gusts_10m', [10], [30]) },
    daily: { time: [s, s + 86400], ...both('weather_code', [55, null], [80, 61]),
      ...both('temperature_2m_max', [14, null], [13, 16]), ...both('temperature_2m_min', [9, null], [8, 14]),
      ...both('precipitation_sum', [1.2, null], [4.6, 10]), ...both('precipitation_probability_max', [null, null], [100, 90]),
      ...both('wind_gusts_10m_max', [53, null], [35, 62]), ...both('sunrise', [s + 100, s + 200], [s + 101, s + 201]),
      ...both('sunset', [s + 300, s + 400], [s + 301, s + 401]) },
  });
  assert.deepStrictEqual(parsed.quarters.map((q) => q.mm), [0.6, 0.2]);
  assert.strictEqual(parsed.hours[0].temp, 11);
  assert.strictEqual(parsed.hours[0].mm, 0, 'un cero del primero es un dato, no un hueco');
  assert.strictEqual(parsed.hours[0].probability, 70);
  assert.deepStrictEqual(parsed.days.map((d) => [d.code, d.max, d.mm, d.probability]), [[55, 14, 1.2, 100], [61, 16, 10, 90]]);
});

test('lo medido aparece también en el primer tramo de la gráfica, sin contradecir al titular', () => {
  const dry = { ...base, quarters: quarters(0, 0, 0, 0, 0, 0, 0, 0) };
  const c = W.conditions(dry, { raining: true, rain10: 0.2 }, NONE, NOW);
  assert.ok(Math.abs(c.quarters[0].mm - 0.3) < 1e-9, String(c.quarters[0].mm));
  assert.strictEqual(c.quarters[1].mm, 0);
  assert.strictEqual(dry.quarters[0].mm, 0, 'no cambia la previsión original');
});
