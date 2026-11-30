/* global CACHE, ASSETS */
const shell = '/offline';

async function prepare(cache) {
  const options = { credentials: 'omit', cache: 'reload', redirect: 'error' };
  const missing = await Promise.all(ASSETS.map(async path => (await cache.match(path))?.ok ? null : path));
  await cache.addAll(missing.filter(Boolean).map(path => new Request(path, options)));
  if ((await cache.match(shell))?.ok) return;
  const html = await fetch(new Request(shell, { ...options, headers: { Accept: 'text/html' } }));
  if (!html.ok || !html.headers.get('Content-Type')?.includes('text/html')) {
    throw new Error('Shell offline non disponibile');
  }
  await cache.put(shell, html);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    try {
      await prepare(cache);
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

self.addEventListener('message', event => {
  const port = event.ports[0];
  const action = event.data?.type;
  if (!port || (action !== 'CHECK_OFFLINE_CACHE' && action !== 'PREPARE_OFFLINE_CACHE')) return;
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      if (action === 'PREPARE_OFFLINE_CACHE') await prepare(cache);
      const files = await Promise.all([shell, ...ASSETS].map(path => cache.match(path)));
      port.postMessage({ready: files.every(file => file?.ok)});
    } catch {
      port.postMessage({ready: false});
    }
  })());
});
