// Torongo service worker: makes the app installable and opens it instantly on repeat visits.
// Video streams are never cached; they come straight from each broadcaster.
const SHELL = 'torongo-shell-v1';
const DATA = 'torongo-data-v1';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('torongo-') && key !== SHELL && key !== DATA) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  // Hashed build files never change: cache first.
  if (url.pathname.includes('/_astro/')) {
    event.respondWith(caches.open(SHELL).then(async (cache) => {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    }));
    return;
  }

  // Page, channel data, icons: fresh from the network, the last copy when offline.
  event.respondWith((async () => {
    const cache = await caches.open(DATA);
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      throw new Error('offline');
    }
  })());
});
