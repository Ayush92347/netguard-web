/* NetGuard Offline-First Service Worker */
const CACHE_NAME = 'netguard-pwa-v1';
const CORE_ASSETS = [
  './app.html',
  './index.html',
  './manifest.webmanifest',
  './assets/icon.svg',
  './css/app.css',
  './css/styles.css',
  './data/zones.js',
  './data/telemetry.js',
  './data/perf.js',
  './data/sources.js',
  './js/mobile_app.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Always bypass cache for live ping probe (query param ?t=... on icon.svg or /ping)
  if (url.pathname === '/ping' || (url.pathname.endsWith('/assets/icon.svg') && url.searchParams.has('t'))) {
    event.respondWith(fetch(event.request));
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((resp) => {
          if (resp.ok && url.origin === self.location.origin) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
          }
          return resp;
        })
        .catch(() => caches.match('./app.html'));
    })
  );
});
