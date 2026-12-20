/* global CACHE, ASSETS, ASSET_DIGESTS */
const shell = '/offline';
const cachePrefix = 'iron-house-public-';

async function reuseAsset(cache, path, previousCaches) {
  const expected = ASSET_DIGESTS[path];
  if (!expected) return false;
  for (const cacheName of previousCaches) {
    const response = await caches.match(path, {cacheName});
    if (!response?.ok || response.redirected) continue;
    const bytes = await response.clone().arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const actual = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    if (actual === expected) {
      await cache.put(path, response);
      return true;
    }
  }
  return false;
}

async function prepare(cache, previousCaches = []) {
  const options = { credentials: 'omit', cache: 'reload', redirect: 'error' };
  const missing = await Promise.all(ASSETS.map(async path => {
    if ((await cache.match(path))?.ok) return null;
    // The old release remains readable while installation stages a complete new copy.
    // Any unreadable cached response falls back to the version currently served.
    return await reuseAsset(cache, path, previousCaches).catch(() => false) ? null : path;
  }));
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
      const previousCaches = (await caches.keys()).filter(name => name.startsWith(cachePrefix) && name !== CACHE).reverse();
      await prepare(cache, previousCaches);
    } catch (error) {
      await caches.delete(CACHE);
      throw error;
    }
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(cachePrefix) && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});
// A slow home navigation keeps its original HTTP result. The public waiting
// document exposes a second, independently authenticated way to open a local copy.
const pendingHome = new Map();
const slowNavigationMs = 3000;

async function navigationResponse(request) {
  const online = await fetch(request).catch(() => undefined);
  if (online && online.status < 500) return online;
  return await caches.match(shell, {cacheName: CACHE}).catch(() => undefined) || online || Response.error();
}

async function openHome(event) {
  const result = navigationResponse(event.request);
  let timer;
  const response = await Promise.race([
    result,
    new Promise(resolve => { timer = setTimeout(resolve, slowNavigationMs); }),
  ]);
  clearTimeout(timer);
  if (response) return response;
  const cached = await caches.match(shell, {cacheName: CACHE}).catch(() => undefined);
  if (!cached) return result;

  const key = crypto.randomUUID();
  const next = '/?riprendi=' + key;
  const encoder = new TextEncoder();
  let closed = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(`<!doctype html><html lang="it"><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark">
        <title>Connessione lenta · Iron House Gym Osimo</title>
        <style nonce="${key}">html{background:#17191d;color:#fff;font:1rem/1.5 system-ui,sans-serif}
        main{max-width:32rem;margin:14vh auto;padding:1.5rem}h1{line-height:1.15}a{color:#fff;
        display:inline-block;padding:.65rem 1rem;border:1px solid currentColor;border-radius:.5rem}</style>
        <main><h1>La connessione è lenta</h1><p>Stiamo aprendo la tua area allenamento.</p>
        <a href="/offline/personale">Apri la copia personale</a></main>
        <noscript><a href="/?online=1">Continua online</a></noscript>`.padEnd(2048, ' ')));
      result.then(original => {
        if (closed) return;
        // Only this transition can consume the response. A lost or expired
        // continuation goes through ordinary authenticated navigation again.
        const expires = setTimeout(() => pendingHome.delete(key), 30000);
        pendingHome.set(key, {response: original, clientId: event.resultingClientId, expires});
        controller.enqueue(encoder.encode(`<script nonce="${key}">location.replace('${next}' + location.hash)</script></html>`));
        controller.close();
      });
    },
    cancel() { closed = true; },
  });
  return new Response(body, {headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${key}'; style-src 'nonce-${key}'; frame-ancestors 'self'; base-uri 'none'`,
    'X-Content-Type-Options': 'nosniff',
  }});
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === shell)) {
    const key = url.searchParams.get('riprendi');
    const pending = url.pathname === '/' && key && pendingHome.get(key);
    const previousClient = event.replacesClientId || event.clientId;
    if (pending && (!previousClient || !pending.clientId || previousClient === pending.clientId)) {
      pendingHome.delete(key);
      clearTimeout(pending.expires);
      event.respondWith(pending.response);
    } else {
      event.respondWith(url.pathname === '/' && !url.search ? openHome(event) : navigationResponse(request));
    }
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
  if (!port) return;
  if (action === 'CHECK_REMINDER_PUSH' || action === 'CHECK_WORKOUT_NOTIFICATIONS' || action === 'CHECK_INVITE_REQUEST_PUSH' || action === 'CHECK_WORKOUT_REMINDER_PUSH' || action === 'CHECK_GYM_ANNOUNCEMENT_PUSH') {
    port.postMessage(true);
    return;
  }
  if (action !== 'CHECK_OFFLINE_CACHE' && action !== 'PREPARE_OFFLINE_CACHE') return;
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

function sendWorkoutCommand(client, command, timeout, type = 'WORKOUT_NOTIFICATION_COMMAND') {
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      resolve(false);
    }, timeout);
    channel.port1.onmessage = event => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(event.data === true);
    };
    try {
      client.postMessage({type, command}, [channel.port2]);
    } catch {
      clearTimeout(timer);
      channel.port1.close();
      channel.port2.close();
      resolve(false);
    }
  });
}

const reminderDestinations = {
  invites: {path: '/#inviti-richieste=1', command: 'OPEN_INVITE_REQUESTS'},
  calendar: {path: '/#calendario=1', command: 'OPEN_WORKOUT_CALENDAR'},
  announcements: {path: '/#comunicazioni=1', command: 'OPEN_GYM_ANNOUNCEMENTS'},
};

function openReminder(event, destination) {
  event.notification.close();
  event.waitUntil((async () => {
    const route = reminderDestinations[destination];
    const target = new URL(route?.path ?? '/', self.location.origin);
    const clients = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const client = clients.find(window => ['/', shell].includes(new URL(window.url).pathname));
    if (client) {
      try {
        await client.focus();
        if (!route || await sendWorkoutCommand(client, null, 750, route.command)) return;
      } catch {
        // A window can close between discovery and the tap.
      }
    }
    await self.clients.openWindow(target.href);
  })());
}

self.addEventListener('notificationclick', event => {
  if (event.notification.data?.type === 'IRON_INVITE_REQUEST') {
    openReminder(event, 'invites');
    return;
  }
  if (event.notification.data?.type === 'IRON_REMINDER') {
    const tag=event.notification.tag??'';
    openReminder(event,tag.startsWith('iron-reminder-workout-')?'calendar':tag.startsWith('iron-reminder-announcement-')?'announcements':undefined);
    return;
  }
  if (event.notification.tag !== 'iron-house-training') return;
  const {sessionId, workoutId} = event.notification.data ?? {};
  const action = event.action || 'open';
  if (!sessionId || !workoutId || !['open','pause','resume','lap','stop'].includes(action)) return;
  const command = {sessionId, workoutId, action, commandId: crypto.randomUUID()};
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const app = clients.filter(client => ['/', shell].includes(new URL(client.url).pathname));
    for (const client of app) {
      if (await sendWorkoutCommand(client, command, 250)) {
        if (action === 'open' || action === 'stop') await client.focus();
        return;
      }
    }
    const target = new URL('/', self.location.origin);
    target.hash = new URLSearchParams({allenamento: sessionId, scheda: workoutId, azione: action, richiesta: command.commandId}).toString();
    const client = app[0];
    if (client) {
      try {
        await client.focus();
        if (await sendWorkoutCommand(client, command, 1000)) return;
        if (await sendWorkoutCommand(client, command, 1500, 'WORKOUT_NOTIFICATION_LAUNCH')) return;
      } catch {
        // A window can close between discovery and the tap.
      }
    }
    await self.clients.openWindow(target.href);
  })());
});

self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  if (payload?.type === 'IRON_INVITE_REQUEST') {
    event.waitUntil(self.registration.showNotification('Nuova richiesta di invito', {
      body: 'Apri l’area amministratore di Iron House per esaminare le richieste.',
      icon: '/icon-192.png',
      tag: 'iron-reminder-invite-requests',
      data: {type: 'IRON_INVITE_REQUEST'},
    }));
    return;
  }
  if (payload?.type !== 'IRON_REMINDER' || typeof payload.title !== 'string' || typeof payload.body !== 'string' ||
      typeof payload.tag !== 'string' || !/^iron-reminder-(test|(morning|evening)-[0-9]{4}-[0-9]{2}-[0-9]{2}|workout-[a-f0-9]{20}|announcement-[a-f0-9-]{36})$/.test(payload.tag)) return;
  event.waitUntil(self.registration.showNotification(payload.title, {
    body: payload.body,
    tag: payload.tag,
    icon: '/icon-192.png',
    data: {type: 'IRON_REMINDER'},
  }));
});
