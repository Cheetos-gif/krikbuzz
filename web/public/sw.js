// Service worker: makes the app open with no network.
//
// It handles ONLY this site's own files (the page, scripts, styles, icons). It never touches the API or
// the WebSocket (different host, and different rules: live data must never be served stale from here).
// The last scorecard itself is kept by the app in localStorage; this file's job is to make sure the app
// that shows it can start.
//
// Bump VERSION to throw away everything cached by an older version.
const VERSION = 'krikbuzz-shell-v3-icon';
const SHELL = ['/', '/manifest.webmanifest', '/icon-v2-192.png', '/icon-v2-512.png', '/icon-v2-maskable-192.png', '/icon-v2-maskable-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // the API and the socket are not ours to cache

  // Opening the app: try the network so a new release is picked up, fall back to the saved page.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put('/', copy));
          return response;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  // Built files have the content in their name (app-3f9a1c.js), so a cached one is never out of date.
  if (url.pathname.startsWith('/assets/') || SHELL.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(VERSION).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});
