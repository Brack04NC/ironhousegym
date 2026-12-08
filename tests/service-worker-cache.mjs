import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile('build/offline-service-worker.js', 'utf8');
const origin = 'https://gym.test';
const stable = '/_next/static/chunks/stable.js';
const changed = '/_next/static/chunks/changed.js';
const corrupt = '/_next/static/chunks/corrupt.js';
const icon = '/icon-192.png';
const shell = '/offline';
const oldCache = 'iron-house-public-previous';
const newCache = 'iron-house-public-current';
const assets = [stable, changed, corrupt, icon];

const stores = new Map();
const requests = [];
const network = new Map([[stable, 'stable'], [changed, 'before'], [corrupt, 'expected'], [icon, 'old icon'], [shell, 'old shell']]);
let failedRequest;
let claimed = 0;

function request(path, options) {
  return new Request(new URL(path, origin), options);
}

async function fetchResource(input) {
  const path = new URL(input.url).pathname;
  assert.equal(input.credentials, 'omit', 'La cache pubblica non usa le credenziali');
  requests.push(path);
  if (path === failedRequest) return new Response('Unavailable', {status: 503});
  return new Response(network.get(path), {headers: {'Content-Type': path === shell ? 'text/html' : 'application/octet-stream'}});
}

function store(name) {
  const responses = new Map();
  const cache = {
    async match(path) {
      return responses.get(path)?.clone();
    },
    async put(path, response) {
      responses.set(path, response.clone());
    },
    async addAll(inputs) {
      const entries = await Promise.all(inputs.map(async input => {
        const response = await fetchResource(input);
        assert.ok(response.ok);
        return [new URL(input.url).pathname, response];
      }));
      for (const [path, response] of entries) await cache.put(path, response);
    },
  };
  stores.set(name, cache);
  return cache;
}

function worker(cacheName) {
  const handlers = new Map();
  const digests = Object.fromEntries([stable, changed, corrupt].map(path => [
    path, createHash('sha256').update(network.get(path)).digest('hex'),
  ]));
  runInNewContext(source, {
    CACHE: cacheName,
    ASSETS: assets,
    ASSET_DIGESTS: digests,
    Request: request,
    crypto,
    caches: {
      async keys() { return [...stores.keys()]; },
      async open(name) { return stores.get(name) ?? store(name); },
      async match(path, {cacheName: name}) { return stores.get(name)?.match(path); },
      async delete(name) { return stores.delete(name); },
    },
    fetch: fetchResource,
    self: {
      addEventListener(type, receive) { handlers.set(type, receive); },
      clients: {async claim() { claimed++; }},
    },
  });
  return type => {
    let task;
    handlers.get(type)({waitUntil(promise) { task = promise; }});
    return task;
  };
}

await worker(oldCache)('install');
assert.deepEqual(requests.splice(0).sort(), [...assets, shell].sort());
await stores.get(oldCache).put(corrupt, new Response('wrong body'));
network.set(changed, 'after');
network.set(icon, 'new icon');
network.set(shell, 'new shell');

failedRequest = shell;
const update = worker(newCache);
await assert.rejects(update('install'), /Shell offline non disponibile/);
assert.deepEqual(requests.splice(0).sort(), [changed, corrupt, icon, shell].sort());
assert.equal(stores.has(newCache), false, 'Rimuove la nuova cache parziale');
assert.equal(await (await stores.get(oldCache).match(shell)).text(), 'old shell');

failedRequest = undefined;
await update('install');
assert.deepEqual(requests.splice(0).sort(), [changed, corrupt, icon, shell].sort(), 'Riusa unicamente i byte corrispondenti');
assert.equal(await (await stores.get(oldCache).match(icon)).text(), 'old icon');
for (const path of [...assets, shell]) {
  assert.equal(await (await stores.get(newCache).match(path)).text(), network.get(path));
}
assert.equal(claimed, 0, 'Non prende il controllo dei client prima dell’attivazione');
await update('activate');
assert.deepEqual([...stores.keys()], [newCache]);
assert.equal(claimed, 1);
console.log('Aggiornamento PWA: riuso verificato, risorse cambiate riscaricate e guasto isolato.');
