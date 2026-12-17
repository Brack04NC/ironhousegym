import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readdir, readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const esbuildFolder = (await readdir('node_modules/.pnpm')).find(folder => folder.startsWith('esbuild@'));
const {build} = await import(pathToFileURL(resolve('node_modules/.pnpm', esbuildFolder, 'node_modules/esbuild/lib/main.js')).href);
const {outputFiles} = await build({
  stdin: {contents: `
    export * from './lib/push-reminders.ts';
    export {dispatchGymAnnouncements} from './lib/gym-announcement-push.ts';
    export {GET, POST} from './app/api/push/route.ts';
    export {hash, clearGoogleSession} from './lib/gym-auth.ts';
  `, resolveDir: process.cwd()}, bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{name: 'test-env', setup(plugin) {
    plugin.onResolve({filter: /^cloudflare:workers$/}, () => ({path: 'env', namespace: 'test'}));
    plugin.onLoad({filter: /.*/, namespace: 'test'}, () => ({contents: 'export const env=globalThis.__pushTestEnv;'}));
  }}],
});
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for (const name of (await readdir('drizzle')).filter(name => name.endsWith('.sql')).sort()) {
  db.exec(await readFile('drizzle/' + name, 'utf8'));
}
class Statement {
  constructor(sql, args = []) { this.statement = db.prepare(sql); this.sql = sql; this.args = args; }
  bind(...args) { return new Statement(this.sql, args); }
  async first() { return this.statement.get(...this.args) ?? null; }
  async all() { return {results: this.statement.all(...this.args)}; }
  async run() { return {meta: this.statement.run(...this.args)}; }
}
const pair = () => crypto.subtle.generateKey({name:'ECDH', namedCurve:'P-256'}, true, ['deriveBits']);
const vapid = await pair(), client = await pair();
const raw = async key => Buffer.from(await crypto.subtle.exportKey('raw', key)).toString('base64url');
const env = globalThis.__pushTestEnv = {
  DB: {prepare: sql => new Statement(sql), batch: statements => Promise.all(statements.map(statement => statement.run()))},
  AUTH_MODE:'standalone', PUBLIC_APP_URL:'https://gym.test',
  WEB_PUSH_PUBLIC_KEY: await raw(vapid.publicKey),
  WEB_PUSH_PRIVATE_KEY: (await crypto.subtle.exportKey('jwk', vapid.privateKey)).d,
};
const {GET, POST, hash, clearGoogleSession, scheduledReminder, dispatchReminders, dispatchGymAnnouncements, notifyAdminInviteRequests, removeInactivePushSubscriptions, validPushEndpoint} =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
assert.equal(scheduledReminder(Date.parse('2026-03-29T06:00:00Z')).kind, 'morning');
assert.equal(scheduledReminder(Date.parse('2026-03-29T07:00:00Z')), null);
assert.equal(scheduledReminder(Date.parse('2026-12-01T07:00:00Z')).kind, 'morning');
assert.equal(scheduledReminder(Date.parse('2026-12-01T21:00:00Z')).kind, 'evening');
const week = Array.from({length:7}, (_, index) => scheduledReminder(Date.UTC(2026, 11, 1 + index, 7)).body);
assert.equal(new Set(week).size, 7);
assert.equal(scheduledReminder(Date.UTC(2026, 11, 8, 7)).body, week[0]);
assert.equal(validPushEndpoint('https://web.push.apple.com/push/token'), true);
assert.equal(validPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/token'), true);
assert.equal(validPushEndpoint('https://fcm.googleapis.com.evil.test/fcm/send/foo'), false);
assert.equal(validPushEndpoint('https://fcm.googleapis.com/other'), false);

const keys = {auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'), p256dh: await raw(client.publicKey)};
const insert = db.prepare("INSERT INTO members(id,name,email,role,status,created_at) VALUES (?,?,?,'user','active','2026-01-01')");
const cookies = {};
for (const owner of ['one','two']) {
  insert.run(owner, owner, owner + '@example.test');
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  cookies[owner] = '__Host-iron-google=' + token;
  db.prepare("INSERT INTO google_sessions (token_hash,member_id,expires_at,created_at,provider) VALUES (?,?,unixepoch()+3600,'2026-01-01','password')")
    .run(await hash(token), owner);
}
const endpoint = 'https://fcm.googleapis.com/fcm/send/test-one';
const otherEndpoint = 'https://fcm.googleapis.com/fcm/send/test-two';
async function request(body, owner = 'one', origin = 'https://gym.test') {
  return POST(new Request('https://gym.test/api/push', {method:'POST',
    headers:{origin, ...(owner ? {cookie:cookies[owner]} : {})}, body:JSON.stringify(body)}));
}
assert.equal((await request({action:'status',endpoint}, null)).status,401);
assert.equal((await request({action:'status',endpoint}, 'one', 'https://other.test')).status,403);
assert.equal((await GET(new Request('https://gym.test/api/push',{headers:{cookie:cookies.one}}))).status,200);
assert.equal((await request({action:'enable',endpoint,morning:false,evening:false,...keys})).status,400);
assert.equal((await request({action:'enable',endpoint,morning:true,evening:false,...keys})).status,200);
assert.equal((await request({action:'enable',endpoint:otherEndpoint,morning:true,evening:true,...keys},'two')).status,200);
assert.deepEqual(await (await request({action:'status',endpoint},'two')).json(),{morning:false,evening:false});
assert.equal((await request({action:'enable',endpoint,morning:false,evening:true,...keys},'two')).status,409);
assert.equal((await request({action:'disable',endpoint},'two')).status,200);
assert.deepEqual(await (await request({action:'status',endpoint})).json(),{morning:true,evening:false});

const deliveries = [];
let rejectFirst = true;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (target, options) => {
  assert.equal(options.headers['content-encoding'], 'aes128gcm');
  assert.match(options.headers.authorization, /^vapid /i);
  assert.equal(options.redirect, 'error');
  deliveries.push({target, topic: options.headers.topic});
  if (target === endpoint && options.headers.topic === 'iron-morning' && rejectFirst) {
    rejectFirst = false;
    return new Response(null,{status:503});
  }
  return new Response(null,{status: target === otherEndpoint && options.headers.topic === 'iron-evening' ? 410 : 201});
};
try {
  assert.equal((await request({action:'test',endpoint})).status,200);
  assert.equal((await request({action:'test',endpoint})).status,429);
  db.prepare("UPDATE members SET app_access_blocked=1 WHERE id='one'").run();
  db.prepare("UPDATE members SET status='suspended' WHERE id='two'").run();
  const morning = Date.parse('2026-12-01T07:00:00Z');
  const blocked=await request({action:'status',endpoint});
  assert.equal(blocked.status,403);
  assert.equal((await blocked.json()).code,'app_access_blocked');
  await dispatchReminders(env,morning);
  assert.deepEqual(deliveries.filter(item => item.topic === 'iron-morning'),[]);
  db.prepare("UPDATE members SET app_access_blocked=0 WHERE id='one'").run();
  await Promise.all([dispatchReminders(env,morning),dispatchReminders(env,morning)]);
  assert.equal(deliveries.filter(item => item.topic === 'iron-morning').length,1);
  await dispatchReminders(env,morning + 300_000);
  await dispatchReminders(env,morning + 600_000);
  assert.deepEqual(deliveries.filter(item => item.topic === 'iron-morning').map(item => item.target),[endpoint,endpoint]);
  db.prepare("UPDATE members SET status='active' WHERE id='two'").run();
  const notice=crypto.randomUUID(),laterNotice=crypto.randomUUID();
  const insertNotice=db.prepare(`INSERT INTO gym_announcements (id,title,body,category,starts_on,created_by,created_at,notify_at)
    VALUES (?,'Avviso','Testo della palestra','info',?,'one','2026-12-01T07:00:00Z','2026-12-01T07:00:00Z')`);
  insertNotice.run(notice,'2026-12-01');
  insertNotice.run(laterNotice,'2026-12-02');
  assert.equal((await request({action:'enable',endpoint,morning:true,evening:false,gymAnnouncements:true,...keys})).status,200);
  assert.equal((await (await request({action:'status',endpoint})).json()).gymAnnouncements,true);
  await Promise.all([dispatchGymAnnouncements(env,morning),dispatchGymAnnouncements(env,morning)]);
  await dispatchGymAnnouncements(env,morning+300_000);
  assert.deepEqual(deliveries.filter(item=>item.topic===notice.replaceAll('-','')).map(item=>item.target),[endpoint]);
  assert.equal(deliveries.some(item=>item.topic===laterNotice.replaceAll('-','')),false);
  await dispatchReminders(env,Date.parse('2026-12-01T21:00:00Z'));
  assert.deepEqual(deliveries.filter(item => item.topic === 'iron-evening').map(item => item.target),[otherEndpoint]);
  assert.equal(db.prepare('SELECT count(*) n FROM push_subscriptions WHERE endpoint=?').get(otherEndpoint).n,0);
  await clearGoogleSession(new Headers({cookie:cookies.one}));
  assert.equal(db.prepare('SELECT count(*) n FROM push_subscriptions').get().n,0);

  const inviteOptions = {action:'enable',endpoint:otherEndpoint,morning:false,evening:false,inviteRequests:true,...keys};
  assert.equal((await request(inviteOptions,'two')).status,403);
  db.prepare("UPDATE members SET role='admin',staff_role='reception' WHERE id='two'").run();
  assert.equal((await request(inviteOptions,'two')).status,200);
  assert.deepEqual(await (await request({action:'status',endpoint:otherEndpoint},'two')).json(),{morning:false,evening:false,inviteRequests:true});
  // An older UI can still change its reminder choices without clearing this opt-in.
  assert.equal((await request({action:'enable',endpoint:otherEndpoint,morning:true,evening:false,...keys},'two')).status,200);
  assert.equal((await request({action:'enable',endpoint,morning:true,evening:false,...keys},'two')).status,200);
  const invites = () => deliveries.filter(item => item.topic === 'iron-invite-requests').map(item => item.target);
  await notifyAdminInviteRequests(env);
  assert.deepEqual(invites(),[otherEndpoint]);
  db.prepare("UPDATE members SET status='suspended' WHERE id='two'").run();
  await notifyAdminInviteRequests(env);
  db.prepare("UPDATE members SET status='active',role='user' WHERE id='two'").run();
  await notifyAdminInviteRequests(env);
  assert.deepEqual(invites(),[otherEndpoint]);
  db.prepare("UPDATE members SET role='admin' WHERE id='two'").run();
  assert.equal((await request({...inviteOptions,morning:true,inviteRequests:false},'two')).status,200);
  await notifyAdminInviteRequests(env);
  assert.deepEqual(invites(),[otherEndpoint]);
  assert.deepEqual(await (await request({action:'status',endpoint:otherEndpoint},'two')).json(),{morning:true,evening:false,inviteRequests:false});

  assert.equal((await request(inviteOptions,'two')).status,200);
  db.prepare("UPDATE google_sessions SET expires_at=unixepoch()-1 WHERE member_id='two'").run();
  const countBeforeExpiry = deliveries.length;
  await dispatchReminders(env,Date.parse('2026-12-02T07:00:00Z'));
  await notifyAdminInviteRequests(env);
  assert.equal(deliveries.length,countBeforeExpiry,'expired sessions cannot dispatch reminders or staff notices');
  await removeInactivePushSubscriptions(env.DB);
  assert.equal(db.prepare('SELECT count(*) n FROM push_subscriptions').get().n,0,'expired registrations are purged');
} finally {
  globalThis.fetch = originalFetch;
  db.close();
}
console.log('Web Push verificato con D1 simulato, cifratura reale e provider di prova.');
