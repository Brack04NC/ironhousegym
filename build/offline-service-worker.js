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
    event.respondWith((async () => {
      const online = await fetch(request).catch(() => undefined);
      if (online && online.status < 500) return online;
      const saved = await caches.match(shell, {cacheName: CACHE}).catch(() => undefined);
      return saved || online || Response.error();
    })());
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
  if (action === 'CHECK_REMINDER_PUSH' || action === 'CHECK_WORKOUT_NOTIFICATIONS' || action === 'CHECK_INVITE_REQUEST_PUSH') {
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

function openReminder(event, inviteRequests = false) {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL(inviteRequests ? '/#inviti-richieste=1' : '/', self.location.origin);
    const clients = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const client = clients.find(window => ['/', shell].includes(new URL(window.url).pathname));
    if (client) {
      try {
        await client.focus();
        if (!inviteRequests || await sendWorkoutCommand(client, null, 750, 'OPEN_INVITE_REQUESTS')) return;
      } catch {
        // A window can close between discovery and the tap.
      }
    }
    await self.clients.openWindow(target.href);
  })());
}

self.addEventListener('notificationclick', event => {
  if (event.notification.data?.type === 'IRON_INVITE_REQUEST') {
    openReminder(event, true);
    return;
  }
  if (event.notification.data?.type === 'IRON_REMINDER') {
    openReminder(event);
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
      typeof payload.tag !== 'string' || !/^iron-reminder-(test|(morning|evening)-[0-9]{4}-[0-9]{2}-[0-9]{2})$/.test(payload.tag)) return;
  event.waitUntil(self.registration.showNotification(payload.title, {
    body: payload.body,
    tag: payload.tag,
    icon: '/icon-192.png',
    data: {type: 'IRON_REMINDER'},
  }));
});
