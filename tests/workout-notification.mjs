import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { MessageChannel } from 'node:worker_threads';

const origin = 'https://gym.test';
const listeners = new Map();
const data = {sessionId: crypto.randomUUID(), workoutId: crypto.randomUUID()};
const calls = [];
let clients = [];

runInNewContext(await readFile('build/offline-service-worker.js', 'utf8'), {
  MessageChannel, URL, URLSearchParams, crypto, setTimeout, clearTimeout,
  self: {
    location: {origin},
    addEventListener(type, receive) { listeners.set(type, receive); },
    registration: {async showNotification(title, options) { calls.push(['shown', title, options]); }},
    clients: {
      async matchAll() { return clients; },
      async openWindow(url) { calls.push(['open', new URL(url)]); },
    },
  },
});

function client({accept = true, acceptLaunch = false, pathname = '/'} = {}) {
  return {
    url: origin + pathname,
    postMessage(message, [port]) {
      calls.push(['message', message]);
      port.postMessage(message.type === 'WORKOUT_NOTIFICATION_LAUNCH' ? acceptLaunch : accept);
      port.close();
    },
    async focus() { calls.push(['focus']); },
  };
}

async function click(action, tag = 'iron-house-training') {
  let work;
  listeners.get('notificationclick')({action, notification: {tag, data}, waitUntil(promise) { work = promise; }});
  await work;
}

clients = [client({pathname: '/privacy'}), client()];
await click('lap');
assert.deepEqual(calls.map(([type]) => type), ['message']);
assert.equal(calls[0][1].command.action, 'lap');
assert.equal(calls[0][1].command.sessionId, data.sessionId);
assert.match(calls[0][1].command.commandId, /^[\da-f-]{36}$/);

calls.length = 0;
await click('stop');
assert.deepEqual(calls.map(([type]) => type), ['message', 'focus']);

calls.length = 0;
clients = [client({accept: false})];
await click('pause');
assert.deepEqual(calls.map(([type]) => type), ['message', 'focus', 'message', 'message', 'open']);
const target = calls.at(-1)[1];
const params = new URLSearchParams(target.hash.slice(1));
assert.equal(target.origin, origin);
assert.equal(target.pathname, '/');
assert.equal(params.get('azione'), 'pause');
assert.equal(params.get('richiesta'), calls[0][1].command.commandId);
assert.equal(params.get('richiesta'), calls[2][1].command.commandId);
assert.equal(calls[3][1].type, 'WORKOUT_NOTIFICATION_LAUNCH');

calls.length = 0;
clients = [client({accept: false, acceptLaunch: true})];
await click('resume');
assert.deepEqual(calls.map(([type]) => type), ['message', 'focus', 'message', 'message']);
assert.equal(calls[3][1].type, 'WORKOUT_NOTIFICATION_LAUNCH');

let capabilities;
listeners.get('message')({data:{type:'CHECK_WORKOUT_NOTIFICATIONS'},ports:[{postMessage(answer){capabilities=answer;}}]});
assert.equal(capabilities,true);

calls.length = 0;
clients = [];
await click('');
assert.equal(calls[0][0], 'open');
assert.equal(new URLSearchParams(calls[0][1].hash.slice(1)).get('azione'), 'open');

calls.length = 0;
await click('lap', 'other');
assert.equal(calls.length, 0);
let shown;
listeners.get('push')({
  data: {json: () => ({type:'IRON_REMINDER', title:'Buongiorno', body:'Test', tag:'iron-reminder-morning-2026-12-01'})},
  waitUntil(promise) { shown = promise; },
});
await shown;
assert.equal(calls[0][0], 'shown');
assert.equal(calls[0][2].data.type, 'IRON_REMINDER');
calls.length = 0;
clients = [client()];
let clicked;
listeners.get('notificationclick')({
  notification: {data:{type:'IRON_REMINDER'},close(){calls.push(['close']);}},
  waitUntil(promise){clicked=promise;},
});
await clicked;
assert.deepEqual(calls.map(([type]) => type), ['close','focus']);
console.log('Comandi della notifica verificati con app attiva, sospesa e chiusa.');
