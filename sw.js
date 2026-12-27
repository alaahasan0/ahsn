/*
 * Service worker: makes the app work fully offline.
 * Strategy: precache the app shell, serve cache-first, refresh in background.
 * Bump CACHE_VERSION whenever app files change so phones pick up the update.
 */
const CACHE_VERSION = 'salary-v1.0.0';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/db/store.js',
  './js/engine/dates.js',
  './js/engine/ledger.js',
  './js/engine/money.js',
  './js/export/actions.js',
  './js/export/pdf.js',
  './js/export/reports.js',
  './js/export/statements.js',
  './js/export/xlsx.js',
  './js/platform.js',
  './js/state.js',
  './js/ui/dom.js',
  './js/ui/fields.js',
  './js/ui/format.js',
  './js/ui/forms/adjustment.js',
  './js/ui/forms/entry.js',
  './js/ui/forms/history.js',
  './js/ui/forms/payment.js',
  './js/ui/forms/settings.js',
  './js/ui/screens/companies.js',
  './js/ui/screens/home.js',
  './js/ui/screens/ledger.js',
  './js/ui/screens/months.js',
  './js/ui/screens/more.js',
  './js/ui/screens/setup.js',
  './js/ui/theme.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  event.respondWith(
    caches.open(CACHE_VERSION).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      const res = await network;
      if (res) return res;
      // Offline navigation fallback
      if (req.mode === 'navigate') return cache.match('./index.html');
      return new Response('', { status: 504 });
    })
  );
});
