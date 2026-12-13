/* NOVA BEAT service worker — lets the game run offline after the first visit.
   Page, scripts and data (.html/.js/.json/.lrc): always fetched fresh when online (so every update arrives),
   cached copy only when offline. Big media (SoundFont, music): cache first, stored the first time they are used. */
const CACHE = 'novabeat-v6';
const CORE = ['./', './index.html', './assets/audio/soundfonts/NovaStrings_FluidR3.sf2'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(CORE.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => null)))));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url); if (url.origin !== location.origin) return;
  const media = /\.(mp3|m4a|wav|ogg|sf2|sf3)$/i.test(url.pathname);
  e.respondWith(caches.open(CACHE).then(async c => {
    if (!media) {
      try { const r = await fetch(req, { cache: 'no-cache' }); if (r.ok) c.put(req, r.clone()); return r; }
      catch (err) { return (await c.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? await c.match('./index.html') : null) || Response.error(); }
    }
    const hit = await c.match(req, { ignoreSearch: true }); if (hit) return hit;
    const r = await fetch(req); if (r.ok && r.status === 200) c.put(req, r.clone()); return r;
  }));
});
