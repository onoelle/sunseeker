// Alle App-Dateien mit Prüfsumme. Nicht von Hand ändern, sondern `npm run build` ausführen.
// <Dateien>
const VERSION = 'b0f1be79dd01';
const FILES = {
  "app.js": "sha256-aZjb/rxwekkX4ER1r6+iEpppbywRl1W0u81ohnqAvuk=",
  "apple-touch-icon.png": "sha256-Rc6cMmNMgK1Uea87oNKvS3rDHjbg0yPlBMtWCiTU5tw=",
  "data/places-small.json": "sha256-KoxxXhLdU9YHsyz/TEpddchRcnL+Iafy1QGq3sZcHBo=",
  "data/places.json": "sha256-QrVeh4V0VrVv2UT80+ob9WIkj2wbyGuSdkEahdYVgec=",
  "icon-192.png": "sha256-HKg7CpvSD+FmDuJQOY0kKWxoARLhQFN/lbdugFGSaYg=",
  "icon-512.png": "sha256-C0lXbEz6UhDohzB8PZhbeKj9d0DOOniaPfHHAUfqXzU=",
  "icon-maskable-512.png": "sha256-3WnGXaB4MuM4xO61Kvg0oRmwculqcM1UkIW/4h7yleo=",
  "icon.svg": "sha256-IF0dseH2crLQBk6C1yo1KmzQjJ6cOWicvHOhRj6JnwQ=",
  "index.html": "sha256-nr9op176BN74tMcyjG0MGR5Lh5jNtzbqKZDvPpr0Bew=",
  "logic.js": "sha256-d0K5G3zw6U3lLEqVSKjVEw4NLmPaKxTycd24ONmHj7c=",
  "manifest.webmanifest": "sha256-tiWpvt6HH6chmMVkdj3VYYel840fuTDnCoAKDr/Iv4E=",
  "pwa.js": "sha256-It40K0eUZGSGoZUZZQ/Dm21+SmZ7o08gxc5z9+gEGKM=",
  "style.css": "sha256-aMJovD05R0EkcNYrnLTBTC3rvI6OLiVI3/TBaoP5cBI=",
  "vendor/leaflet.css": "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=",
  "vendor/leaflet.js": "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo="
};
// </Dateien>

// Andere Projekte unter derselben github.io-Adresse teilen sich den Speicher, daher der eigene Name davor.
const PREFIX = 'sunseeker-';
const CACHE = PREFIX + VERSION;

/** Lädt die ganze Version. Passt eine Datei nicht zur Prüfsumme, etwa mitten in einer Veröffentlichung, gilt weiter die alte. */
async function install() {
  const cache = await caches.open(CACHE);
  await Promise.all(Object.entries(FILES).map(async ([path, integrity]) => {
    const response = await fetch(path, { cache: 'no-cache', integrity });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    await cache.put(path, response);
  }));
}

async function removeOldVersions() {
  for (const name of await caches.keys()) {
    if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
  }
}

self.addEventListener('install', (event) => event.waitUntil(install()));
self.addEventListener('activate', (event) => event.waitUntil(removeOldVersions()));
self.addEventListener('message', (event) => { if (event.data === 'activate') self.skipWaiting(); });

// Nur eigene Dateien. Wetter holt die App selbst, und Kartenkacheln dürfen laut OpenStreetMap nicht für offline gespeichert werden.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  const scope = self.registration.scope;
  if (request.method !== 'GET' || !url.href.startsWith(scope)) return;
  const path = (url.origin + url.pathname).slice(scope.length) || 'index.html';
  if (!Object.hasOwn(FILES, path)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(path) ?? fetch(request);
  })());
});
