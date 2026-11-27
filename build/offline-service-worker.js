/* global CACHE, ASSETS */
const shell = '/offline';
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const options = { credentials: 'omit', cache: 'reload', redirect: 'error' };
    try {
      await cache.addAll(ASSETS.map(path => new Request(path, options)));
      const html = await fetch(new Request(shell, { ...options, headers: { Accept: 'text/html' } }));
      if (!html.ok || !html.headers.get('Content-Type')?.includes('text/html')) {
        throw new Error('Shell offline non disponibile');
      }
      await cache.put(shell, html);
    } catch (error) {
      await caches.delete(CACHE);
      throw error;
    }
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('iron-house-public-') && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === shell)) {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(CACHE);
      return (await cache.match(shell)) || Response.error();
    }));
    return;
  }
  if (ASSETS.includes(url.pathname) && !url.search) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      return (await cache.match(url.pathname)) || fetch(request);
    })());
  }
});
