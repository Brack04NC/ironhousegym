import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, readdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';

const esbuildFolder = (await readdir('node_modules/.pnpm')).find(folder => folder.startsWith('esbuild@'));
const {build} = await import(pathToFileURL(resolve('node_modules/.pnpm', esbuildFolder, 'node_modules/esbuild/lib/main.js')).href);
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for (const file of (await readdir('drizzle')).filter(name => name.endsWith('.sql')).sort()) {
  db.exec(await readFile(join('drizzle', file), 'utf8'));
}

class Statement {
  constructor(sql, params = []) { this.sql = sql; this.params = params; }
  bind(...params) { return new Statement(this.sql, params); }
  first() { return db.prepare(this.sql).get(...this.params) ?? null; }
  all() { return {success: true, results: db.prepare(this.sql).all(...this.params)}; }
  run() { return {meta: {changes: Number(db.prepare(this.sql).run(...this.params).changes)}}; }
}
globalThis.__inviteRequestDb = {
  prepare: sql => new Statement(sql),
  batch(statements) {
    db.exec('BEGIN');
    try {
      const results = statements.map(statement => statement.all());
      db.exec('COMMIT');
      return results;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  },
};
globalThis.__inviteRequestPushes = [];

const dir = await mkdtemp(join(tmpdir(), 'iron-invite-requests-'));
try {
  const outfile = join(dir, 'routes.mjs');
  await build({
    stdin: {resolveDir: process.cwd(), contents: `
      export * as guest from './app/api/workout-shares/[token]/request-invite/route.ts';
      export * as staff from './app/api/admin/invite-requests/route.ts';
      export {pendingInviteRequestCutoff, removeExpiredInviteRequests} from './lib/workout-invite-requests.ts';
    `},
    outfile, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'silent',
    plugins: [{
      name: 'workout-invite-test-env',
      setup(plugin) {
        plugin.onResolve({filter: /^cloudflare:workers$/}, () => ({path: 'env', namespace: 'test-env'}));
        plugin.onLoad({filter: /.*/, namespace: 'test-env'}, () => ({
          contents: `export const env = {DB: globalThis.__inviteRequestDb};
          export const waitUntil = promise => globalThis.__inviteRequestPushes.push(promise);`,
        }));
      },
    }],
  });
  const {guest, staff, pendingInviteRequestCutoff, removeExpiredInviteRequests} = await import(pathToFileURL(outfile).href);
  const origin = 'https://gym.test';
  const tokenA = 'a'.repeat(43), tokenB = 'b'.repeat(43);
  const timestamp = new Date().toISOString();
  const member = db.prepare('INSERT INTO members(id,name,email,role,status,auth_id,google_subject,created_at) VALUES (?,?,?,?,?,?,?,?)');
  member.run('admin', 'Admin', 'admin@example.test', 'admin', 'active', 'admin-session', null, timestamp);
  db.prepare("UPDATE members SET staff_role='reception' WHERE id='admin'").run();
  member.run('trainer', 'Trainer', 'trainer@example.test', 'user', 'active', 'trainer-session', null, timestamp);
  member.run('pre', 'Pre-iscritto', 'pre@example.test', 'user', 'active', null, null, timestamp);
  member.run('google', 'Google', 'google@example.test', 'user', 'active', null, 'google-fixture', timestamp);
  member.run('password', 'Password', 'password@example.test', 'user', 'active', null, null, timestamp);
  member.run('suspended', 'Sospeso', 'suspended@example.test', 'user', 'suspended', null, null, timestamp);
  db.prepare('INSERT INTO member_credentials(member_id,password_hash,updated_at) VALUES (?,?,?)')
    .run('password', 'fixture', timestamp);
  for (const [id, token] of [['one', tokenA], ['two', tokenB]]) {
    db.prepare(`INSERT INTO workouts(id,member_id,creator_id,title,created_at,updated_at)
      VALUES (?,'trainer','trainer',?,?,?)`).run(id, 'Scheda ' + id, timestamp, timestamp);
    db.prepare(`INSERT INTO workout_shares(id,token_hash,workout_id,owner_id,title,author_name,snapshot_json,created_at)
      VALUES (?,?,?,'trainer',?,'trainer-pubblico','[]',?)`)
      .run(id, createHash('sha256').update(token).digest('hex'), id, 'Scheda ' + id, timestamp);
  }

  const adminHeaders = {'oai-authenticated-user-id': 'admin-session', 'oai-authenticated-user-email': 'admin@example.test'};
  const athleteHeaders = {'oai-authenticated-user-id': 'trainer-session', 'oai-authenticated-user-email': 'trainer@example.test'};
  const submit = (email, {token = tokenA, ip = '192.0.2.1', headers, name = '  Nuovo Atleta  '} = {}) => guest.POST(
    new Request(origin + '/api/workout-shares/' + token + '/request-invite', {
      method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json', 'cf-connecting-ip': ip, ...headers},
      body: JSON.stringify({name, email}),
    }),
    {params: Promise.resolve({token})},
  );
  const list = (headers = adminHeaders, suffix = '') => staff.GET(new Request(origin + '/api/admin/invite-requests' + suffix, {headers}));
  const handle = (action, id, headers = adminHeaders) => staff.POST(new Request(origin + '/api/admin/invite-requests', {
    method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json', ...headers},
    body: JSON.stringify({action, id}),
  }));
  async function accepted(response) {
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), {ok: true});
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
  }
  function rateLimited(response) {
    assert.equal(response.status, 429);
    const retry = Number(response.headers.get('retry-after'));
    assert.ok(retry > 0 && retry <= 900);
  }

  assert.equal((await list({})).status, 401);
  assert.equal((await list(athleteHeaders, '?count=1')).status, 403);
  assert.equal((await list({...adminHeaders, 'sec-fetch-site': 'cross-site'})).status, 403);
  assert.equal((await submit('guest@example.test', {headers: {Origin: 'https://other.test'}})).status, 403);
  assert.equal((await submit('guest@example.test', {headers: {'Content-Type': 'text/plain'}})).status, 415);
  assert.equal((await submit('invalid')).status, 400);
  assert.equal((await submit('guest@example.test', {token: 'invalid'})).status, 404);
  db.prepare("UPDATE workouts SET archived=1 WHERE id='one'").run();
  assert.equal((await submit('guest@example.test')).status, 404);
  db.prepare("UPDATE workouts SET archived=0 WHERE id='one'").run();
  db.prepare("UPDATE workout_shares SET revoked_at=? WHERE id='one'").run(timestamp);
  assert.equal((await submit('guest@example.test')).status, 404);
  db.prepare("UPDATE workout_shares SET revoked_at=NULL WHERE id='one'").run();

  const concurrent = await Promise.all([
    submit('Guest@example.test'),
    submit('guest@example.test', {token: tokenB, ip: '192.0.2.2'}),
  ]);
  for (const response of concurrent) await accepted(response);
  assert.equal(globalThis.__inviteRequestPushes.length, 1, 'one notification for one inserted request');
  await accepted(await submit('PRE@example.test'));
  for (const email of ['trainer', 'google', 'password', 'suspended']) {
    await accepted(await submit(email + '@example.test'));
  }
  assert.equal(globalThis.__inviteRequestPushes.length, 2, 'registered addresses have no notification');

  assert.deepEqual(await (await list(adminHeaders, '?count=1')).json(), {pendingCount: 2});
  const queue = await (await list()).json();
  assert.equal(queue.pendingCount, 2);
  const pending = queue.requests.find(item => item.email === 'guest@example.test');
  assert.match(pending.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(Object.keys(pending).sort(), ['createdAt','email','id','name','sharedBy','sharedTitle']);
  assert.equal(pending.name, 'Nuovo Atleta');
  assert.equal(pending.sharedBy, 'trainer-pubblico');
  assert.match(pending.sharedTitle, /^Scheda (one|two)$/);
  assert.ok(Date.parse(pending.createdAt));
  assert.equal((await handle('resolve', pending.id)).status, 409);
  assert.equal((await handle('dismiss', pending.id, athleteHeaders)).status, 403);
  assert.equal((await handle('dismiss', pending.id, {...adminHeaders, Origin: 'https://other.test'})).status, 403);
  member.run('guest', 'Guest', 'guest@example.test', 'user', 'active', null, null, timestamp);
  assert.deepEqual(await (await handle('resolve', pending.id)).json(), {ok: true});
  assert.equal((await handle('resolve', pending.id)).status, 200);
  assert.equal((await handle('dismiss', pending.id)).status, 409);
  const pre = queue.requests.find(item => item.email === 'pre@example.test');
  assert.equal((await handle('dismiss', pre.id)).status, 200);
  assert.equal((await handle('dismiss', pre.id)).status, 200);
  assert.deepEqual(await (await list()).json(), {pendingCount: 0, requests: []});

  db.exec('DELETE FROM auth_rate_limits');
  for (let i = 0; i < 3; i++) await accepted(await submit('limited@example.test', {ip: '192.0.2.' + (10 + i)}));
  rateLimited(await submit('LIMITED@example.test', {token: tokenB, ip: '192.0.2.30'}));
  db.exec('UPDATE auth_rate_limits SET expires_at=0');
  await accepted(await submit('limited@example.test'));

  db.exec('DELETE FROM auth_rate_limits');
  for (let i = 0; i < 10; i++) await accepted(await submit('ip-' + i + '@example.test'));
  rateLimited(await submit('ip-last@example.test', {token: tokenB}));

  db.exec('DELETE FROM auth_rate_limits');
  for (let i = 0; i < 50; i++) await accepted(await submit('share-' + i + '@example.test', {ip: '192.0.2.' + (100 + i)}));
  rateLimited(await submit('share-last@example.test', {ip: '192.0.2.200'}));
  await accepted(await submit('share-last@example.test', {token: tokenB, ip: '192.0.2.200'}));
  const bounded = await (await list()).json();
  assert.equal(bounded.pendingCount, 62);
  assert.equal(bounded.requests.length, 50);
  const pageParams = new URLSearchParams({beforeDate:bounded.next.date,beforeId:bounded.next.id});
  const older = await (await list(adminHeaders, '?' + pageParams)).json();
  assert.equal(older.pendingCount, 62);
  assert.equal(older.requests.length, 12);
  assert.equal(new Set([...bounded.requests,...older.requests].map(row => row.id)).size, 62);
  assert.equal(older.next, undefined);
  assert.equal((await list(adminHeaders, '?beforeDate=invalid')).status, 400);

  const addExpired = db.prepare(`INSERT INTO workout_invite_requests
    (id,share_id,name,email,shared_title,shared_by,status,created_at)
    VALUES (?,'one','Richiesta sintetica',?,'Scheda','Autore','pending','2000-01-01T00:00:00.000Z')`);
  const cleanupId = crypto.randomUUID();
  const resubmitId = crypto.randomUUID();
  addExpired.run(cleanupId,'expiry-cleanup@example.test');
  addExpired.run(resubmitId,'expiry-resubmit@example.test');
  assert.deepEqual(await (await list(adminHeaders, '?count=1')).json(), {pendingCount: 62});
  assert.equal((await handle('dismiss',cleanupId)).status,404);
  db.exec('DELETE FROM auth_rate_limits');
  await accepted(await submit('expiry-resubmit@example.test'));
  assert.notEqual(db.prepare('SELECT id FROM workout_invite_requests WHERE email=?').get('expiry-resubmit@example.test').id,resubmitId);
  await removeExpiredInviteRequests(globalThis.__inviteRequestDb,pendingInviteRequestCutoff());
  assert.equal(db.prepare('SELECT id FROM workout_invite_requests WHERE id=?').get(cleanupId),undefined);
  await Promise.all(globalThis.__inviteRequestPushes);
  console.log('Richieste di invito: deduplicazione, autorizzazioni, risoluzione e quote verificate.');
} finally {
  db.close();
  await rm(dir, {recursive: true, force: true});
}
