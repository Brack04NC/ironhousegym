import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile, readdir, mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';

const esbuildFolder = (await readdir('node_modules/.pnpm')).find(x => x.startsWith('esbuild@'));
const { build } = await import(pathToFileURL(resolve('node_modules/.pnpm', esbuildFolder, 'node_modules/esbuild/lib/main.js')).href);
const migrations = (await readdir('drizzle')).filter(x => x.endsWith('.sql')).sort();
const legacy = new DatabaseSync(':memory:'); legacy.exec('PRAGMA foreign_keys=ON');
for (const file of migrations.filter(x => x < '0007')) legacy.exec(await readFile('drizzle/' + file, 'utf8'));
legacy.exec(`INSERT INTO gym (id,owner_auth_id,created_at) VALUES ('main','old-owner','2026-01-01');
  INSERT INTO members (id,auth_id,name,email,role,status,created_at) VALUES ('old-member','old-owner','Owner','owner@gmail.com','admin','active','2026-01-01');
  INSERT INTO exercises (id,name,muscle,description) VALUES ('bench','Panca piana','Petto','');
  INSERT INTO workouts (id,member_id,creator_id,title,official,created_at,updated_at) VALUES ('sheet','old-member','old-member','Scheda precedente',1,'2026-01-01','2026-01-01');
  INSERT INTO entries (id,member_id,exercise_id,workout_id,weight,reps,sets,performed_at,created_at) VALUES ('pr','old-member','bench','sheet',55,8,3,'2026-01-01','2026-01-01');`);
const preservedQueries = [
  'SELECT id,auth_id,name,email,role,status,created_at FROM members',
  'SELECT id,member_id,creator_id,title,description,official,archived,version,created_at,updated_at,mutation_id FROM workouts',
  'SELECT id,member_id,exercise_id,workout_id,weight,reps,sets,note,performed_at,created_at,kind,duration,distance,speed FROM entries',
];
const preserved = preservedQueries.map(sql => legacy.prepare(sql).all());
for (const file of migrations.filter(x => x >= '0007')) legacy.exec(await readFile('drizzle/' + file, 'utf8'));
assert.deepEqual(preservedQueries.map(sql => legacy.prepare(sql).all()), preserved);
assert.equal(legacy.prepare('SELECT google_subject FROM members').get().google_subject, null);
assert.deepEqual({...legacy.prepare('SELECT variant_of_workout_id,variant_number FROM workouts').get()},
  {variant_of_workout_id:null,variant_number:null});
assert.equal(legacy.prepare('SELECT workout_item_id FROM entries').get().workout_item_id, null);
assert.equal(legacy.prepare('SELECT series_number FROM entries').get().series_number, null);
legacy.close();
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for (const file of migrations) db.exec(await readFile('drizzle/' + file, 'utf8'));
let afterMemberRead;
class Statement {
  constructor(sql, params = []) { this.sql = sql; this.params = params; }
  bind(...params) { return new Statement(this.sql, params); }
  async first() {
    const row = db.prepare(this.sql).get(...this.params) ?? null;
    if (row && afterMemberRead && this.sql === afterMemberRead.sql) {
      const update = afterMemberRead.run;
      afterMemberRead = undefined;
      update();
    }
    return row;
  }
  async all() { return { success: true, results: db.prepare(this.sql).all(...this.params), meta: { changes: Number(db.prepare('SELECT changes() n').get().n) } }; }
  async run() { const r = db.prepare(this.sql).run(...this.params); return { success: true, results: [], meta: { changes: Number(r.changes) } }; }
}
let queue = Promise.resolve();
const testEnv = globalThis.__gymGoogleEnv = { DB: {
  prepare: sql => new Statement(sql),
  batch: statements => {
    const operation = queue.then(async () => {
      db.exec('BEGIN');
      try { const results = []; for (const s of statements) results.push(await s.all()); db.exec('COMMIT'); return results; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    });
    queue = operation.catch(() => {}); return operation;
  },
} };
const clientId = '123456789-test.apps.googleusercontent.com'; // Test fixture, never configured in production.
const key = await generateKeyPair('RS256'), otherKey = await generateKeyPair('RS256');
const jwk = { ...await exportJWK(key.publicKey), kid: 'test-key', alg: 'RS256', use: 'sig' };
const originalFetch = globalThis.fetch;
globalThis.fetch = async url => {
  assert.equal(String(url), 'https://www.googleapis.com/oauth2/v3/certs');
  return Response.json({ keys: [jwk] });
};
await mkdir('.sites-runtime', { recursive: true });
const compiled = resolve('.sites-runtime/gym-google-auth.mjs');
await build({
  stdin: { contents: `export * as gym from './app/api/gym/route.ts'; export * as google from './app/api/auth/google/route.ts'; export * as logout from './app/api/auth/logout/route.ts'; export * as nativeSignIn from './app/api/auth/chatgpt/signin/route.ts'; export * as auth from './lib/gym-auth.ts';`, resolveDir: process.cwd(), loader: 'ts' },
  outfile: compiled, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'silent',
  plugins: [{ name: 'test-env', setup(b) {
    b.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: 'env', namespace: 'test' }));
    b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export const env=globalThis.__gymGoogleEnv;', loader: 'js' }));
  } }],
});
const { gym, google, logout, nativeSignIn, auth } = await import(pathToFileURL(compiled).href);
const origin = 'https://gym.test';
const native = (id, email) => ({ 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email });
const ownerHeaders = native('native-owner', 'owner@gmail.com'), aliceHeaders = native('native-alice', 'alice@gmail.com');
let checks = 2;
function equal(actual, expected, label) { assert.deepEqual(actual, expected, label); checks++; }
function truth(value, label) { assert.ok(value, label); checks++; }
const cookie = (response, name) => response.headers.getSetCookie().find(x => x.startsWith(name + '='))?.split(';')[0];
const postReq = (path, body, headers = {}) => new Request(origin + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...headers }, body: JSON.stringify(body),
});
async function gymGet(headers, status = 200, memberId = '') {
  const r = await gym.GET(new Request(origin + '/api/gym' + (memberId ? '?member=' + memberId : ''), { headers }));
  equal(r.status, status, 'gym GET status'); return r.json();
}
async function gymPost(headers, body, status = 200) {
  const r = await gym.POST(postReq('/api/gym', body, headers));
  const result = await r.json(); equal(r.status, status, result.error || 'gym POST status'); return result;
}
async function start(headers = {}, status = 200) {
  const r = await google.GET(new Request(origin + '/api/auth/google', { headers }));
  equal(r.status, status, 'challenge status');
  const data = await r.json(); return { ...data, state: cookie(r, auth.GOOGLE_STATE_COOKIE), response: r };
}
async function token(challenge, claims = {}, privateKey = key.privateKey) {
  const time = Math.floor(Date.now() / 1000);
  return new SignJWT({ sub: 'google-alice', email: 'alice@gmail.com', email_verified: true, nonce: challenge.nonce, iat: time, exp: time + 3600, iss: 'https://accounts.google.com', aud: clientId, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' }).sign(privateKey);
}
async function sign(challenge, claims = {}, headers = {}, status = 200, privateKey) {
  const credential = await token(challenge, claims, privateKey);
  const r = await google.POST(postReq('/api/auth/google', { credential, nonce: challenge.nonce }, { Cookie: challenge.state, ...headers }));
  const result = await r.json(); equal(r.status, status, result.error || 'Google POST status');
  return { response: r, session: cookie(r, auth.GOOGLE_SESSION_COOKIE), credential, result };
}
try {
  await start({}, 503);
  testEnv.GOOGLE_CLIENT_ID = 'invalid'; equal(auth.googleClientId(), undefined, 'invalid config disabled');
  testEnv.GOOGLE_CLIENT_ID = clientId;
  equal(await auth.gymIdentity(new Headers()), null, 'anonymous visitor');
  equal(await auth.gymIdentity(new Headers({ ...ownerHeaders, Cookie: auth.GOOGLE_SESSION_COOKIE + '=forged' })), null, 'invalid Google cookie cannot select native account');
  const beforeSetup = await start();
  await sign(beforeSetup, { sub: 'google-owner', email: 'owner@gmail.com' }, {}, 403);
  await gymPost(ownerHeaders, { action: 'setup', name: 'Owner', examples: true }, 201);
  for (const [name, email] of [['Alice', 'alice@gmail.com'], ['Bob', 'bob@gmail.com'], ['External', 'athlete@example.test'], ['Workspace', 'runner@team.test'], ['New member', 'new@gmail.com']]) {
    await gymPost(ownerHeaders, { action: 'member', name, email, role: 'user', status: 'active' });
  }
  const alice = await gymGet(aliceHeaders), aliceId = alice.member.id;
  const personal = await gymPost(aliceHeaders, { action: 'workout', memberId: aliceId, official: false, title: 'Scheda da mantenere', description: 'Prima di Google', items: [{ exerciseId: 'bench', sets: 3, reps: '10', weight: 25, notes: '', description: '' }] }, 201);
  const originalEmail = 'race@gmail.com', changedEmail = 'corrected@gmail.com';
  const raceId = (await gymPost(ownerHeaders, { action: 'member', name: 'Race fixture', email: originalEmail, role: 'user', status: 'active' })).id;
  afterMemberRead = { sql: 'SELECT * FROM members WHERE email=?', run() {
    db.prepare('UPDATE members SET email=? WHERE id=?').run(changedEmail, raceId);
  } };
  await sign(await start(), { sub: 'race-identity', email: originalEmail }, {}, 409);
  equal(db.prepare('SELECT google_subject FROM members WHERE id=?').get(raceId).google_subject, null, 'email changed during Google linking');
  afterMemberRead = { sql: 'SELECT * FROM members WHERE id=?', run() {
    db.prepare('UPDATE members SET google_subject=? WHERE id=?').run('race-identity', raceId);
  } };
  await gymPost(ownerHeaders, { action: 'member', id: raceId, name: 'Race fixture', email: originalEmail, role: 'user', status: 'active' }, 409);
  const protectedMember = db.prepare('SELECT email,status FROM members WHERE id=?').get(raceId);
  equal([protectedMember.email, protectedMember.status], [changedEmail, 'active'], 'activation during admin email change preserves member');
  db.prepare('DELETE FROM members WHERE id=?').run(raceId);
  let cancelled = false;
  const oversized = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(20001)); },
    cancel() { cancelled = true; },
  });
  const largeResponse = await google.POST(new Request(origin+'/api/auth/google', {
    method: 'POST', headers: { Origin: origin }, body: oversized, duplex: 'half',
  }));
  equal(largeResponse.status, 413, 'oversized Google body without Content-Length');
  equal(cancelled, true, 'Google body stream cancelled at its byte limit');
  const countMembers = db.prepare('SELECT COUNT(*) n FROM members').get().n;
  await start({ 'Sec-Fetch-Site': 'cross-site' }, 403);
  const originTest = await start();
  const jwt = await token(originTest);
  for (const originValue of ['https://evil.test', 'null', '']) {
    const h = { 'Content-Type': 'application/json', Cookie: originTest.state };
    if (originValue) h.Origin = originValue;
    const r = await google.POST(new Request(origin + '/api/auth/google', { method: 'POST', headers: h, body: JSON.stringify({ credential: jwt, nonce: originTest.nonce }) }));
    equal(r.status, 403, 'CSRF origin rejected');
  }
  await sign(originTest, {}, { Cookie: '' }, 401);
  const wrongNonce = await start(); await sign(wrongNonce, { nonce: 'x'.repeat(43) }, {}, 401);
  const expiredChallenge = await start(); db.exec('UPDATE google_auth_challenges SET expires_at=0'); await sign(expiredChallenge, {}, {}, 401);
  const invalidClaims = [
    { aud: 'different.apps.googleusercontent.com' }, { iss: 'https://evil.test' }, { exp: 1 }, { iat: Math.floor(Date.now() / 1000) + 3600 },
    { email_verified: false }, { email: 'invalid-email' }, { azp: 'different.apps.googleusercontent.com' }, { sub: '' }, { sub: 12345 }, { exp: undefined }, { iat: undefined },
  ];
  for (const claims of invalidClaims) await sign(await start(), claims, {}, 401);
  await sign(await start(), {}, {}, 401, otherKey.privateKey);
  await sign(await start(), { sub: 'unknown', email: 'unknown@gmail.com' }, {}, 403);
  await sign(await start(), { sub: 'external', email: 'athlete@example.test' }, {}, 403);
  equal(db.prepare('SELECT google_subject FROM members WHERE email=?').get('athlete@example.test').google_subject, null, 'third party address not linked automatically');
  await gymGet(native('native-external', 'athlete@example.test'));
  await sign(await start(), { sub: 'external', email: 'athlete@example.test' }, native('different-native', 'athlete@example.test'), 403);
  const external = await sign(await start(), { sub: 'external', email: 'athlete@example.test' }, native('native-external', 'athlete@example.test'));
  equal((await gymGet({ Cookie: external.session })).member.email, 'athlete@example.test', 'third party email linked with native session');
  equal(db.prepare("SELECT recovery_email FROM members WHERE email='athlete@example.test'").get().recovery_email,null,'a third-party address still requires mailbox verification');
  const workspace = await sign(await start(), { sub: 'workspace', email: 'runner@team.test', hd: 'team.test' });
  equal((await gymGet({ Cookie: workspace.session })).member.role, 'user', 'verified Workspace login');
  equal(db.prepare("SELECT recovery_email FROM members WHERE email='runner@team.test'").get().recovery_email,'runner@team.test','matching Workspace address is verified via Google');
  equal((await gymGet(native('native-workspace', 'runner@team.test'))).member.id, (await gymGet({ Cookie: workspace.session })).member.id, 'Google-first member can still use native sign-in');
  const valid = await start(), signed = await sign(valid);
  equal(db.prepare("SELECT recovery_email FROM members WHERE email='alice@gmail.com'").get().recovery_email,'alice@gmail.com','matching Gmail address is verified via Google');
  truth(signed.session, 'session issued');
  for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=604800']) truth(signed.response.headers.getSetCookie().some(x => x.startsWith(auth.GOOGLE_SESSION_COOKIE + '=') && x.includes(attribute)), 'session cookie ' + attribute);
  truth(signed.response.headers.getSetCookie().some(x => x.startsWith(auth.GOOGLE_STATE_COOKIE + '=') && x.includes('Max-Age=0')), 'nonce cookie cleared');
  equal(signed.response.headers.get('cache-control'), 'private, no-store', 'credentials never cached');
  truth(!JSON.stringify(signed.result).includes(signed.credential), 'credential not returned');
  const googleAliceHeaders = { Cookie: signed.session };
  const googleAlice = await gymGet(googleAliceHeaders);
  equal(googleAlice.member.id, aliceId, 'same member reused'); equal(googleAlice.member.role, 'user', 'role preserved');
  truth(googleAlice.workouts.some(w => w.id === personal.id), 'existing sheet preserved');
  equal(db.prepare('SELECT auth_id FROM members WHERE id=?').get(aliceId).auth_id, 'native-alice', 'native identity retained');
  equal(db.prepare('SELECT COUNT(*) n FROM members').get().n, countMembers, 'no duplicate profiles');
  const stored = db.prepare('SELECT token_hash FROM google_sessions WHERE member_id=?').get(aliceId).token_hash;
  equal(stored.length, 64, 'hashed session'); truth(!stored.includes(signed.session.split('=')[1]), 'raw session not stored');
  await sign(valid, {}, {}, 401); // One-time challenge cannot be replayed.
  const replayRace = await start(), replayJwt = await token(replayRace);
  const replayed = await Promise.all([0, 1].map(() => google.POST(postReq('/api/auth/google', { credential: replayJwt, nonce: replayRace.nonce }, { Cookie: replayRace.state }))));
  equal(replayed.map(r => r.status).sort(), [200, 401], 'concurrent token replay rejected');
  const bob = await gymGet(native('native-bob', 'bob@gmail.com'));
  await gymGet(googleAliceHeaders, 403, bob.member.id);
  await gymPost(googleAliceHeaders, { action: 'member', name: 'Escalation', email: 'escalation@gmail.com', role: 'admin', status: 'active' }, 403);
  await gymPost(googleAliceHeaders, { action: 'setup', name: 'Escalation', examples: false }, 403);
  const noOriginMutation = await gym.POST(new Request(origin + '/api/gym', { method: 'POST', headers: { ...googleAliceHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'entry' }) }));
  equal(noOriginMutation.status, 403, 'Google mutations require origin');
  const oldData = db.prepare('SELECT COUNT(*) n FROM entries WHERE member_id=?').get(aliceId).n;
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  await gymPost(googleAliceHeaders, { action: 'entry', exerciseId: 'bench', workoutId: null, weight: 30, reps: 10, sets: 3, note: 'Google', date }, 201);
  equal((await gymGet(aliceHeaders)).entries.length, Number(oldData) + 1, 'progress visible through both providers');
  // Stable subject still selects the same member if Google later changes its email.
  const renamed = await sign(await start(), { email: 'renamed@gmail.com' });
  equal((await gymGet({ Cookie: renamed.session, ...ownerHeaders })).member.id, aliceId, 'Google session wins over native owner');
  equal((await gymGet({ Cookie: renamed.session })).member.email, 'alice@gmail.com', 'Google email does not overwrite membership');
  await sign(await start(), { sub: 'different-alice' }, {}, 409);
  const linkedOwner = await sign(await start(), { sub: 'google-owner', email: 'owner@gmail.com' });
  const googleOwner = await gymGet({ Cookie: linkedOwner.session }); equal(googleOwner.member.role, 'admin', 'existing administrator role retained');
  truth(googleOwner.members.length > 0, 'admin views members');
  await gymPost({ Cookie: linkedOwner.session }, { action: 'member', name: 'Google admin invite', email: 'invite@gmail.com', role: 'user', status: 'active' });
  await gymPost(ownerHeaders, { action: 'member', id: aliceId, name: 'Alice', email: 'changed@gmail.com', role: 'user', status: 'active' }, 400);
  const memberStatus = {action:'member',id:aliceId,name:'Alice',email:'alice@gmail.com',role:'user'};
  await gymPost({Cookie:linkedOwner.session},{...memberStatus,status:'active',app_access_blocked:true});
  const blockedLogin = await sign(await start(), {}, {}, 403);
  equal(blockedLogin.session, undefined, 'Google sign-in never issues a blocked session');
  equal(blockedLogin.result.code, 'app_access_blocked', 'Google reports WebApp restriction');
  await gymGet(googleAliceHeaders, 403);
  const blockedIdentity = await auth.gymIdentity(new Headers(googleAliceHeaders), {includeBlocked:true});
  equal([blockedIdentity?.appAccessBlocked,blockedIdentity?.memberId],[true,aliceId],'SSR can identify blocked session safely');
  await gymPost({Cookie:linkedOwner.session},{...memberStatus,status:'active',app_access_blocked:false});
  const aliceSignIn = await start();
  const batch = testEnv.DB.batch;
  testEnv.DB.batch = async statements => {
    if (statements.some(statement => statement.sql.includes('INSERT INTO google_sessions'))) {
      testEnv.DB.batch = batch;
      await gymPost({Cookie:linkedOwner.session},{...memberStatus,status:'suspended'});
    }
    return batch(statements);
  };
  try {
    const interruptedSignIn = await sign(aliceSignIn, {}, {Cookie:linkedOwner.session+'; '+aliceSignIn.state}, 409);
    equal(interruptedSignIn.session, undefined, 'suspension before commit returns no session');
  } finally { testEnv.DB.batch = batch; }
  equal(db.prepare('SELECT COUNT(*) n FROM google_sessions WHERE member_id=?').get(aliceId).n,0,'suspension preserves session revocation');
  equal((await gymGet({Cookie:linkedOwner.session})).member.id,googleOwner.member.id,'failed rotation retains the previous session');
  await gymGet(googleAliceHeaders, 401); await sign(await start(), {}, {}, 403);
  await gymPost({Cookie:linkedOwner.session},{...memberStatus,status:'active'});
  db.prepare('UPDATE google_sessions SET expires_at=0 WHERE member_id=?').run(aliceId);
  await gymGet(googleAliceHeaders, 401); equal(await auth.gymIdentity(new Headers({ Cookie: signed.session, ...ownerHeaders })), null, 'expired session does not switch accounts');
  const rotationStart = await start(), rotation = await sign(rotationStart);
  // A new challenge and session rotate the current browser session correctly.
  const rotationChallenge = await start({ Cookie: rotation.session });
  const replacement = await sign(rotationChallenge, {}, { Cookie: rotation.session + '; ' + rotationChallenge.state });
  await gymGet({ Cookie: rotation.session }, 401); await gymGet({ Cookie: replacement.session });
  const leave = await logout.GET(new Request(origin + '/api/auth/logout', { headers: { Cookie: replacement.session } }));
  equal(leave.status, 303, 'logout redirect'); equal(leave.headers.get('location'), '/signout-with-chatgpt?return_to=%2F', 'native logout retained');
  truth(leave.headers.getSetCookie().some(x => x.startsWith(auth.GOOGLE_SESSION_COOKIE + '=') && x.includes('Max-Age=0')), 'logout cookie cleared'); await gymGet({ Cookie: replacement.session }, 401);
  const leaveNative = await nativeSignIn.GET(new Request(origin + '/api/auth/chatgpt/signin', { headers: { Cookie: linkedOwner.session } }));
  equal(leaveNative.headers.get('location'), '/signin-with-chatgpt?return_to=%2F', 'native login retains platform integration');
  await gymGet({ Cookie: linkedOwner.session }, 401); await gymGet(ownerHeaders);
  equal((await logout.GET(new Request(origin + '/api/auth/logout', { headers: { 'Sec-Fetch-Site': 'cross-site' } }))).status, 403, 'cross-site logout rejected');
  // Concurrent first links with different subjects cannot overwrite one another.
  const c1 = await start(), c2 = await start();
  const concurrent = await Promise.all([c1, c2].map(async (c, i) => google.POST(postReq('/api/auth/google', { credential: await token(c, { sub: 'new-subject-' + i, email: 'new@gmail.com' }), nonce: c.nonce }, { Cookie: c.state }))));
  equal(concurrent.map(r => r.status).sort(), [200, 409], 'concurrent account linking');
  const connected = db.prepare('SELECT google_subject FROM members WHERE email=?').get('new@gmail.com').google_subject;
  truth(['new-subject-0', 'new-subject-1'].includes(connected), 'one stable subject bound');
  delete testEnv.GOOGLE_CLIENT_ID;
  equal(await auth.gymIdentity(new Headers({ Cookie: signed.session, ...ownerHeaders })), null, 'disabling Google invalidates provider access');
  await gymGet(ownerHeaders);
  console.log(JSON.stringify({ passed: checks, verified: ['JWT signature and claims', 'CSRF and one-time nonce', 'invited accounts only', 'safe email linking', 'data continuity', 'server roles', 'hashed sessions', 'session expiry and suspension', 'logout and provider switching', 'concurrent links'] }));
} finally {
  db.close(); globalThis.fetch = originalFetch; delete globalThis.__gymGoogleEnv; await rm(compiled, { force: true });
}
