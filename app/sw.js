// Guarda la app y el mapa para que funcionen sin cobertura. La previsión va siempre a la red.
// VERSION y FILES los escribe tools/stamp.py a partir del contenido: no se editan a mano.
const VERSION = 'b198a3f469b5';
const FILES = ['./', 'css/app.css', 'data/graph.json', 'data/map.json', 'data/ranking.json', 'data/search.json', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'img/plano.svg', 'img/satelite.jpg', 'index.html', 'js/app.js', 'js/basemap.js', 'js/forecast.js', 'js/icons.js', 'js/location.js', 'js/nav.js', 'js/report.js', 'js/router.js', 'js/search.js', 'js/sheet.js', 'js/sky.js', 'js/weather.js', 'manifest.webmanifest', 'vendor/fonts/display-800.woff2', 'vendor/fonts/text-400.woff2', 'vendor/fonts/text-700.woff2', 'vendor/leaflet.css', 'vendor/leaflet.js'];
const CACHE = `soportales-${VERSION}`;

self.addEventListener('install', (event) => {
  // 'reload' salta la caché del navegador: una versión nueva se guarda entera y nueva.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('soportales-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  // Todo lo de la app sale de la copia de esta versión, así no se mezclan ficheros viejos y nuevos.
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    const saved = await cache.match(event.request, { ignoreSearch: true });
    return saved || fetch(event.request);
  }));
});
