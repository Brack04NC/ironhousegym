import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile, readdir, mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys=ON');
for (const file of (await readdir('drizzle')).filter(x => x.endsWith('.sql')).sort()) db.exec(await readFile('drizzle/' + file, 'utf8'));
const seedFile = resolve('.bootstrap-admin.sql');
try { await readFile(seedFile); throw new Error('Per i test usa una copia senza .bootstrap-admin.sql personale.'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
function seed(email, name) {
  const result = spawnSync(process.execPath, ['scripts/create-admin-seed.mjs', '--email', email, '--name', name], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr); return readFile(seedFile, 'utf8');
}
let checks = 0;
const equal = (a, b, label) => { assert.deepEqual(a, b, label); checks++; };
class Statement {
  constructor(sql, params = []) { this.sql = sql; this.params = params; }
  bind(...params) { return new Statement(this.sql, params); }
  async first() { return db.prepare(this.sql).get(...this.params) ?? null; }
  async all() { return { success: true, results: db.prepare(this.sql).all(...this.params), meta: { changes: Number(db.prepare('SELECT changes() n').get().n) } }; }
  async run() { const r = db.prepare(this.sql).run(...this.params); return { success: true, results: [], meta: { changes: Number(r.changes) } }; }
}
globalThis.__releaseEnv = { DB: {
  prepare: sql => new Statement(sql), batch: async statements => {
    db.exec('BEGIN'); try { const results = []; for (const s of statements) results.push(await s.all()); db.exec('COMMIT'); return results; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  },
}, GOOGLE_CLIENT_ID: '123456789-test.apps.googleusercontent.com', AUTH_MODE: 'standalone' };
const esbuildFolder = (await readdir('node_modules/.pnpm')).find(x => x.startsWith('esbuild@'));
const { build } = await import(pathToFileURL(resolve('node_modules/.pnpm', esbuildFolder, 'node_modules/esbuild/lib/main.js')).href);
await mkdir('.sites-runtime', { recursive: true });
const compiled = resolve('.sites-runtime/release-cloudflare.mjs');
try {
  db.exec(await seed('release-admin@gmail.com', "Admin d'esempio"));
  equal(db.prepare('SELECT COUNT(*) n FROM members').get().n, 1, 'one invited administrator');
  const admin = db.prepare('SELECT * FROM members').get();
  equal(admin.name, "Admin d'esempio", 'SQL escaping'); equal(admin.role, 'admin', 'admin role'); equal(admin.auth_id, null, 'no fake native identity'); equal(admin.google_subject, null, 'Google subject must be verified later');
  equal(db.prepare('SELECT COUNT(*) n FROM exercises').get().n, 19, 'initial exercise catalog');
  db.exec(await seed('another@gmail.com', 'Another administrator'));
  equal(db.prepare('SELECT COUNT(*) n FROM members').get().n, 1, 'seed cannot change initialized gym');
  const rejected = spawnSync(process.execPath, ['scripts/create-admin-seed.mjs', '--email', 'external@example.test', '--name', 'External'], { encoding: 'utf8' });
  equal(rejected.status !== 0, true, 'third-party first admin blocked');
  await build({
    stdin: { contents: "export * as gym from './app/api/gym/route.ts'; export * as logout from './app/api/auth/logout/route.ts'; export {default as worker,standaloneRequest} from './deployment/cloudflare/worker.ts';", resolveDir: process.cwd(), loader: 'ts' },
    outfile: compiled, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'silent',
    plugins: [{ name: 'release-runtime', setup(b) {
      b.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: 'env', namespace: 'test' }));
      b.onResolve({ filter: /^vinext\/server\/fetch-handler$/ }, () => ({ path: 'handler', namespace: 'test' }));
      b.onLoad({ filter: /^env$/, namespace: 'test' }, () => ({ contents: 'export const env=globalThis.__releaseEnv;', loader: 'js' }));
      b.onLoad({ filter: /^handler$/, namespace: 'test' }, () => ({ contents: `export default {fetch:async(req)=>{
        const path=new URL(req.url).pathname;
        if(path==='/')return new Response('<html lang="it"></html>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
        if(path==='/api/gym')return req.method==='POST'?globalThis.__releaseGym.POST(req):globalThis.__releaseGym.GET(req);
        if(path==='/api/auth/logout')return globalThis.__releaseLogout.GET(req);
        return Response.json({headers:Object.fromEntries(req.headers),body:req.method==='POST'?await req.text():''});
      }};`, loader: 'js' }));
    } }],
  });
  const { gym, logout, worker } = await import(pathToFileURL(compiled).href);
  globalThis.__releaseGym = gym; globalThis.__releaseLogout = logout;
  const forged = { 'oai-authenticated-user-id': 'attacker', 'oai-authenticated-user-email': admin.email, 'oai-authenticated-user-full-name': 'Admin', 'oai-authenticated-user-anything': 'attack' };
  const req = (path, options = {}) => new Request('https://gym.test' + path, options);
  const health = () => worker.fetch(req('/api/health'), globalThis.__releaseEnv, {});
  equal((await (await health()).json()).schema, 'ready', 'migrated schema is ready');
  db.exec('BEGIN');
  try {
    db.exec('DROP TRIGGER workout_session_entry_removed');
    equal((await health()).status, 503, 'missing session status trigger rejected');
  } finally {
    db.exec('ROLLBACK');
  }
  db.exec('BEGIN');
  try {
    db.exec('ALTER TABLE member_invitations RENAME COLUMN purpose TO old_purpose');
    equal((await health()).status, 503, 'incomplete schema rejected');
  } finally {
    db.exec('ROLLBACK');
  }
  let r = await worker.fetch(req('/api/gym', { headers: forged }), globalThis.__releaseEnv, {});
  equal(r.status, 401, 'edge rejects forged native identity'); equal(db.prepare('SELECT auth_id FROM members').get().auth_id, null, 'native invitation not claimed by attacker');
  r = await worker.fetch(req('/api/gym', { method: 'POST', headers: { ...forged, Origin: 'https://gym.test', 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'setup', name: 'Attacker', examples: false }) }), globalThis.__releaseEnv, {});
  equal(r.status, 401, 'public native setup blocked');
  r = await worker.fetch(req('/echo', { method: 'POST', headers: { ...forged, Cookie: 'app=kept', Origin: 'https://gym.test' }, body: 'request body preserved' }), globalThis.__releaseEnv, {});
  const echo = await r.json(); equal(Object.keys(echo.headers).some(x => x.startsWith('oai-authenticated-user-')), false, 'all identity headers removed'); equal(echo.headers.cookie, 'app=kept', 'Google cookies forwarded'); equal(echo.body, 'request body preserved', 'POST body preserved');
  equal(r.headers.get('Cross-Origin-Opener-Policy'), 'same-origin-allow-popups', 'Google popup policy');
  const document = await worker.fetch(req('/'), globalThis.__releaseEnv, {});
  equal(document.headers.get('X-Content-Type-Options'), 'nosniff', 'document MIME policy');
  equal(document.headers.get('X-Frame-Options'), 'SAMEORIGIN', 'standalone document frame policy');
  equal(document.headers.get('Content-Security-Policy').includes("frame-ancestors 'self'"), true, 'enforced frame policy');
  equal(document.headers.get('Content-Security-Policy-Report-Only').includes('https://accounts.google.com/gsi/'), true, 'GSI resource policy');
  equal((await worker.fetch(req('/'), {}, {})).status, 503, 'mode misconfiguration rejected');
  equal((await worker.fetch(req('/signin-with-chatgpt'), globalThis.__releaseEnv, {})).status, 404, 'unsupported native sign-in hidden');
  equal((await worker.fetch(req('/signout-with-chatgpt'), globalThis.__releaseEnv, {})).headers.get('location'), '/', 'standalone logout returns home');
  const secret = 's'.repeat(43), digest = createHash('sha256').update(secret).digest('hex');
  db.prepare('UPDATE members SET google_subject=? WHERE id=?').run('verified-test-subject', admin.id);
  db.prepare('INSERT INTO google_sessions (token_hash,member_id,expires_at,created_at) VALUES (?,?,?,?)').run(digest, admin.id, Math.floor(Date.now() / 1000) + 3600, new Date().toISOString());
  const sessionHeaders = { ...forged, Cookie: '__Host-iron-google=' + secret };
  r = await worker.fetch(req('/api/gym', { headers: sessionHeaders }), globalThis.__releaseEnv, {});
  equal(r.status, 200, 'valid Google session reaches app'); const data = await r.json(); equal(data.member.id, admin.id, 'invited admin reused'); equal(data.exercises.length, 27, 'machine and cardio catalog initialized');
  r = await worker.fetch(req('/api/auth/logout', { headers: sessionHeaders }), globalThis.__releaseEnv, {});
  equal(r.status, 303, 'Google logout clears session before redirect'); equal(db.prepare('SELECT COUNT(*) n FROM google_sessions').get().n, 0, 'session revoked');
  equal((await worker.fetch(req('/api/gym', { headers: sessionHeaders }), globalThis.__releaseEnv, {})).status, 401, 'revoked session rejected');
  console.log(JSON.stringify({ passed: checks, verified: ['bootstrap SQL', 'existing admin protection', 'edge identity sanitation', 'Google session continuity', 'logout', 'catalog setup'] }));
} finally {
  db.close(); delete globalThis.__releaseEnv; delete globalThis.__releaseGym; delete globalThis.__releaseLogout;
  await rm(seedFile, { force: true }); await rm(compiled, { force: true });
}
