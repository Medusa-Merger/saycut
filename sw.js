// Keeps the app on the device so it opens without a connection. The speech model is added the first time it is used.
const VERSION = 'saycut-3';
const CORE = ['./', 'app.css', 'manifest.webmanifest', 'icons/180.png', 'icons/192.png', 'icons/512.png', ...['app', 'claude', 'dsp', 'export', 'media', 'mix', 'model', 'ops', 'panels', 'player', 'reel', 'reelpanels', 'render', 'speech', 'speech-core', 'speech-worker', 'timeline'].map((f) => `js/${f}.js`), 'lib/mediabunny.mjs', 'lib/aac-encoder.mjs', ...['archivo', 'anton', 'caveat', 'fredoka', 'pacifico', 'playfair', 'spacemono'].map((f) => `fonts/${f}.woff2`)];
addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CORE.map((u) => new Request(u, { cache: 'reload' })))).then(() => skipWaiting())));
addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== VERSION && n !== 'saycut-model').map((n) => caches.delete(n)))).then(() => clients.claim())));
addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => { const c = await caches.open(VERSION), hit = await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true }); if (hit) return hit; const r = await fetch(e.request); if (r.ok && r.status === 200 && /\/(lib|samples)\/|tokens\.txt/.test(u.pathname)) c.put(e.request, r.clone()); return r; })());
});
