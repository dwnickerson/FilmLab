// Offline support: every file Filmlab needs is kept in a cache. Network first, so a
// new version shows up whenever the server is reachable; the cache when it isn't.
// Photos are never cached: they are read from your disk, not fetched. The AI models are kept
// apart, in 'filmlab-models' (ai.js), so a new version does not download them again.
const CACHE = 'filmlab-1.34.1';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'css/themes.css',
  'js/ai.js', 'js/auto.js', 'js/blurworker.js', 'js/cameranames.js', 'js/contact.js', 'js/customlut.js', 'js/decode.js', 'js/dngworker.js', 'js/exif.js', 'js/export.js', 'js/geometry.js', 'js/half.js', 'js/heifworker.js', 'js/idle.js', 'js/kelvin.js', 'js/lens.js', 'js/lensblur.js', 'js/lensblurgl.js', 'js/lrpreset.js',
  'js/main.js', 'js/renderer.js', 'js/segment.js', 'js/session.js', 'js/shaders.js', 'js/store.js', 'js/tiff.js',
  'vendor/libraw/index.js', 'vendor/libraw/worker.js', 'vendor/libraw/libraw.js', 'vendor/libraw/libraw.wasm',
  'vendor/fflate/fflate.js', 'vendor/exifr/full.esm.mjs', 'vendor/utif/UTIF.js', 'vendor/utif/pako_inflate.min.js',
  'vendor/libheif/libheif.js', 'vendor/libheif/libheif.wasm', 'vendor/jxl-oxide/jxl_oxide_wasm.js', 'vendor/jxl-oxide/jxl_oxide_wasm_bg.wasm',
  'fonts/archivo-400.woff2', 'fonts/archivo-600.woff2', 'fonts/archivo-800.woff2', 'fonts/barlow-400.woff2', 'fonts/barlow-600.woff2', 'fonts/barlow-condensed-600.woff2', 'fonts/cormorant-garamond-500.woff2', 'fonts/cormorant-garamond-500-italic.woff2', 'fonts/ibm-plex-mono-500.woff2', 'fonts/ibm-plex-sans-400.woff2', 'fonts/ibm-plex-sans-600.woff2', 'fonts/sofia-sans-400.woff2', 'fonts/sofia-sans-600.woff2', 'fonts/sofia-sans-condensed-700.woff2',
  'data/films.json', 'data/films.png', 'data/lensfun.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/logo.svg', 'favicon.ico',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(FILES.map((f) => fetch(f + '?v=' + CACHE, { cache: 'reload' }).then((r) => {   // ?v= gets past the web host's cache too
    if (!r.ok) throw new Error(f + ': ' + r.status);
    return c.put(f, r);
  })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== 'filmlab-models').map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first, but never wait on a network that doesn't answer: a connection that
// hangs (wifi with no internet, a half-dropped link) would otherwise keep the app from
// opening at all. After WAIT ms the cached copy is used; the network reply, if it ever
// comes, still refreshes the cache for next time.
const WAIT = 3000;
let down = 0;                                   // until when the network is taken as gone: the cache answers at once
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const cached = () => caches.match(e.request, { ignoreSearch: true, ignoreVary: true })
    .then((hit) => hit || (e.request.mode === 'navigate' ? caches.match('index.html', { ignoreVary: true }) : undefined));
  const stop = new AbortController(), give = setTimeout(() => stop.abort(), 60000);   // a hung request is dropped in a minute
  const net = fetch(e.request, { cache: 'no-store', signal: stop.signal }).finally(() => clearTimeout(give));
  e.waitUntil(net.then((res) => (down = 0, res.ok) && caches.open(CACHE).then((c) => c.put(e.request, res.clone())), () => {}));   // a late reply still refreshes the cache
  if (url.searchParams.has('fresh')) {              // the app asks for this copy from the network
    e.respondWith(net.catch(() => cached().then((hit) => hit || Promise.reject(new Error('offline')))));
    return;
  }
  const slow = new Promise((ok) => setTimeout(ok, Date.now() < down ? 0 : WAIT)).then(cached)
    .then((hit) => { if (hit) { down = Date.now() + 30000; return hit; } return net; });
  e.respondWith(Promise.race([net, slow]).catch(async () => {
    const hit = await cached();
    if (hit) return hit;
    throw new Error('offline');
  }));
});
