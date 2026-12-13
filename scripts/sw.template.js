/* «فليكتب» on the web (falyaktub.shahed.uk) — the service worker.
 *
 * Built by vite.config.ts (serviceWorker plugin): __VERSION__ and __PRECACHE__
 * are filled in with the build's own files, so every build gets a new cache.
 * Registered only in a web production build (src/lib/serviceWorker.ts); the
 * Android app never uses it.
 *
 *   app files (hashed JS/CSS, fonts, icons, the SQLite wasm) → cache first:
 *       a file name never changes content, so the cache is always right.
 *   pages (navigations)  → network first, the cached shell when offline:
 *       online you always get the newest build; offline the app still opens.
 *   /api                 → never touched: money data is never served stale.
 */
const VERSION = '__VERSION__';
const CACHE = `falyaktub-${VERSION}`;
const PRECACHE = __PRECACHE__;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(['/', ...PRECACHE]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('falyaktub-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          void caches.open(CACHE).then((c) => c.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') {
        const copy = res.clone();
        void caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return res;
    })),
  );
});
