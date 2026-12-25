/* Part of the service worker (vite.config.ts, importScripts): serves map data the user saved for
 * offline use. Cache name and tile key must match src/lib/offlineMap.ts. */
const OFFLINE_MAP_CACHE = 'offline-map-v1';

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith('https://tiles.openfreemap.org/')) return;
  event.respondWith(offlineMapResponse(request));
});

async function offlineMapResponse(request) {
  // Tile addresses carry a weekly version; saved tiles stay valid beyond it.
  const key = request.url.replace(/\/planet\/[^/]+\/(\d+\/\d+\/\d+\.pbf)$/, '/planet/$1');
  const saved = await caches.match(key, { cacheName: OFFLINE_MAP_CACHE, ignoreVary: true });
  if (!saved) return fetch(request);
  if (/\/\d+\/\d+\/\d+\.\w+$/.test(key)) return saved;
  // Style, fonts and tile index: fresh when the network answers in time, else as saved.
  try {
    const fresh = await fetch(request, { signal: AbortSignal.timeout(4000) });
    return fresh.ok ? fresh : saved;
  } catch {
    return saved;
  }
}
