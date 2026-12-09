// Offline support: every file Filmlab needs is kept in a cache. Network first, so a
// new version shows up whenever the server is reachable; the cache when it isn't.
// Photos are never cached: they are read from your disk, not fetched.
const CACHE = 'filmlab-2026-12-09r';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/auto.js', 'js/customlut.js', 'js/decode.js', 'js/exif.js', 'js/export.js', 'js/geometry.js', 'js/lens.js',
  'js/main.js', 'js/renderer.js', 'js/segment.js', 'js/shaders.js', 'js/store.js', 'js/tiff.js',
  'vendor/libraw/index.js', 'vendor/libraw/worker.js', 'vendor/libraw/libraw.js', 'vendor/libraw/libraw.wasm',
  'vendor/fflate/fflate.js', 'vendor/utif/UTIF.js', 'vendor/utif/pako_inflate.min.js',
  'data/films.json', 'data/films.png', 'data/lensfun.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(e.request, { cache: 'no-store' });
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    } catch {
      const hit = await caches.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      if (e.request.mode === 'navigate') return caches.match('index.html');
      throw new Error('offline');
    }
  })());
});
