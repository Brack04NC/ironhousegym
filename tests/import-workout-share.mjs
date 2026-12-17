import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile, readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for (const migration of (await readdir('drizzle')).filter(name => name.endsWith('.sql')).sort()) {
  db.exec(await readFile('drizzle/' + migration, 'utf8'));
}
let beforeBatch;
class Statement {
  constructor(sql, args = []) { this.statement = db.prepare(sql); this.sql = sql; this.args = args; }
  bind(...args) { return new Statement(this.sql, args); }
  async first() { return this.statement.get(...this.args) ?? null; }
  all() { return {success: true, results: this.statement.all(...this.args), meta: db.prepare('SELECT changes() AS changes').get()}; }
}
globalThis.importTestEnv = {DB: {
  prepare: sql => new Statement(sql),
  batch(statements) {
    beforeBatch?.();
    db.exec('BEGIN');
    try { const result = statements.map(s => s.all()); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  },
}};
const esbuild = (await readdir('node_modules/.pnpm')).find(name => name.startsWith('esbuild@'));
const {build} = await import(pathToFileURL(resolve('node_modules/.pnpm', esbuild, 'node_modules/esbuild/lib/main.js')).href);
const {outputFiles} = await build({
  stdin: {contents: `
    export {POST} from './app/api/workout-shares/[token]/save/route.ts';
    export {GET as readPublicShare} from './app/api/workout-shares/[token]/route.ts';
    export {GET as readShareStatus, POST as changeShare} from './app/api/workout-shares/route.ts';
  `, resolveDir: process.cwd()}, bundle: true, write: false, format: 'esm', platform: 'node',
  plugins: [{name: 'test-env', setup(plugin) {
    plugin.onResolve({filter: /^cloudflare:workers$/}, () => ({path: 'env', namespace: 'test'}));
    plugin.onLoad({filter: /.*/, namespace: 'test'}, () => ({contents: 'export const env=globalThis.importTestEnv'}));
  }}],
});
const {POST, readPublicShare, readShareStatus, changeShare} =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
for (const id of ['author','first','second']) {
  db.prepare('INSERT INTO members(id,auth_id,name,email,created_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)').run(id,id,id,id+'@example.test');
}
db.exec(`
  INSERT INTO workouts(id,member_id,creator_id,title,created_at,updated_at)
    VALUES ('source','author','author','A','now','now');
  INSERT INTO exercises(id,owner_id,name,muscle,description,equipment) VALUES
    ('shared',NULL,'Panca','Petto','','free'),('private','author','Privato','Core','annotazione riservata','free'),
    ('machine',NULL,'Pressa','Gambe','','machine');
  INSERT INTO machines(id,exercise_id,name,muscle) VALUES ('press','machine','Pressa','Gambe');
  INSERT INTO workout_items(id,workout_id,exercise_id,position,sets,reps,target_weight,notes,description,machine_id) VALUES
    ('a','source','shared',0,2,'8–10',24,'personale','nota privata',NULL),
    ('b','source','private',1,3,'12',NULL,'','',NULL),('c','source','private',2,1,'4',8,'','',NULL),
    ('d','source','machine',3,2,'6',30,'','','press');
`);
const advanced={version:1,series:[{series:2,reps:'6',load:{kg:65},drops:[{reps:'8',load:{percent:-20},rest:30}]}]};
const redacted={version:1,series:[{series:2,reps:'6',drops:[{reps:'8',rest:30}]}]};
db.prepare("UPDATE workout_items SET advanced_json=? WHERE id='a'").run(JSON.stringify(advanced));
const origin = 'https://gym.test';
const authorHeaders = {'oai-authenticated-user-id':'author','oai-authenticated-user-email':'author@example.test'};
async function createLink(options = {}) {
  const request = new Request(origin+'/api/workout-shares',{
    method:'POST', headers:{...authorHeaders,origin,'Content-Type':'application/json'},
    body:JSON.stringify({action:'create',workoutId:'source',...options}),
  });
  return changeShare(request);
}
async function linkStatus() {
  return readShareStatus(new Request(origin+'/api/workout-shares?workoutId=source',{headers:authorHeaders}));
}
async function publicProgramItems(tokenValue) {
  const req = new Request(origin+'/api/workout-shares/'+tokenValue);
  const response = await readPublicShare(req,{params:Promise.resolve({token:tokenValue})});
  assert.equal(response.status,200);
  return (await response.json()).workout.items;
}
const publicWeights=async tokenValue=>(await publicProgramItems(tokenValue)).map(row=>row.weight);
assert.equal((await createLink({includeWeights:'true'})).status,400);
const created = await createLink();
assert.equal(created.status,201);
const defaultLink = await created.json();
assert.equal(defaultLink.includeWeights,false);
assert.equal((await (await linkStatus()).json()).includeWeights,false);
const token = defaultLink.url.split('/').at(-1);
assert.deepEqual(await publicWeights(token),[null,null,null,null]);
assert.deepEqual((await publicProgramItems(token))[0].advanced,redacted);
const stored = db.prepare("SELECT snapshot_json FROM workout_shares WHERE revoked_at IS NULL").get();
assert.ok(JSON.parse(stored.snapshot_json).every(row => row.weight === null));
assert.deepEqual(JSON.parse(stored.snapshot_json)[0].advanced,redacted);
// A snapshot persisted before opt-in could contain weights. Hide them from both paths.
db.exec("UPDATE workout_shares SET snapshot_json=json_set(snapshot_json,'$[0].weight',24) WHERE revoked_at IS NULL");
assert.deepEqual(await publicWeights(token),[null,null,null,null]);
function post(member, tokenValue=token, requestOrigin=origin) {
  const headers = {origin:requestOrigin};
  if (member) Object.assign(headers,{'oai-authenticated-user-id':member,'oai-authenticated-user-email':member+'@example.test'});
  const req = new Request(origin+'/api/workout-shares/'+tokenValue+'/save',{method:'POST',headers});
  return POST(req,{params:Promise.resolve({token:tokenValue})});
}
assert.equal((await post(null)).status,401);
assert.equal((await post('first',token,'https://other.test')).status,403);
assert.equal((await post('first','x'.repeat(250))).status,404);
const responses = await Promise.all([post('first'),post('first')]);
assert.deepEqual(responses.map(r => r.status).sort(),[200,201]);
const copies = await Promise.all(responses.map(r => r.json()));
assert.equal(copies[0].workoutId,copies[1].workoutId);
assert.equal(copies[0].title,'Scheda A di author');
assert.deepEqual(copies.map(c => c.alreadySaved).sort(),[false,true]);
const items = id => db.prepare('SELECT i.*,e.owner_id,e.description AS exercise_description FROM workout_items i JOIN exercises e ON i.exercise_id=e.id WHERE workout_id=? ORDER BY position').all(id);
const copied = items(copies[0].workoutId);
assert.equal(copied.length,4);
assert.equal(copied[0].exercise_id,'shared');
assert.equal(copied[0].sets,2);
assert.equal(copied[0].reps,'8–10');
assert.equal(copied[0].target_weight,null);
assert.deepEqual(JSON.parse(copied[0].advanced_json),redacted);
assert.equal(copied[0].description,'');
assert.equal(copied[0].notes,'');
assert.equal(copied[1].owner_id,'first');
assert.equal(copied[1].exercise_description,'');
assert.notEqual(copied[1].exercise_id,'private');
assert.equal(copied[1].exercise_id,copied[2].exercise_id);
assert.equal(copied[3].machine_id,'press');
assert.equal(copied[3].machine_name,'Pressa');
db.prepare("UPDATE machines SET status='maintenance' WHERE id='press'").run();
// Pre-existing private exercises from older catalogues may have no identity_key.
db.prepare("INSERT INTO exercises(id,owner_id,name,muscle,description) VALUES ('old-press','second','PRESSA','Gambe','')").run();
const secondResponse = await post('second');
assert.equal(secondResponse.status,201);
const other = items((await secondResponse.json()).workoutId);
assert.equal(other[1].owner_id,'second');
assert.notEqual(other[1].exercise_id,copied[1].exercise_id);
assert.equal(other[3].machine_id,null);
assert.equal(other[3].owner_id,'second');
assert.equal(other[3].exercise_id,'old-press');
db.prepare('UPDATE workouts SET title=? WHERE id=?').run('🐯'.repeat(50),'source');
const replaced = await createLink({includeWeights:true});
assert.equal(replaced.status,201);
const replacement = await replaced.json();
assert.equal(replacement.includeWeights,true);
assert.equal((await (await linkStatus()).json()).includeWeights,true);
const fresh = replacement.url.split('/').at(-1);
assert.deepEqual(await publicWeights(fresh),[24,null,8,30]);
assert.deepEqual((await publicProgramItems(fresh))[0].advanced,advanced);
assert.equal((await post('first')).status,404);
const long = await (await post('first',fresh)).json();
assert.ok(long.title.length <= 100 && long.title.isWellFormed());
assert.equal(items(long.workoutId)[1].exercise_id,copied[1].exercise_id);
assert.deepEqual(items(long.workoutId).map(row => row.target_weight),[24,null,8,30]);
const count = () => db.prepare('SELECT COUNT(*) AS n FROM workouts').get().n;
const before = count();
db.exec("CREATE TEMP TRIGGER fail_copy BEFORE INSERT ON workout_items BEGIN SELECT RAISE(ABORT,'simulated write failure'); END");
assert.equal((await post('second',fresh)).status,503);
assert.equal(count(),before,'failure inserting the prescription rolls back the new workout');
db.exec('DROP TRIGGER fail_copy');
beforeBatch = () => db.exec("UPDATE workout_shares SET revoked_at='now' WHERE revoked_at IS NULL");
assert.equal((await post('second',fresh)).status,404);
assert.equal(count(),before,'revocation between reading the snapshot and committing creates no workout');
beforeBatch = undefined;
db.exec(`
 INSERT INTO exercises(id,owner_id,name,muscle) VALUES
  ('cardio-warmup',NULL,'Riscaldamento','Cardio'),('legacy-warmup','author','Riscaldamento','Cardio');
 INSERT INTO workout_items(id,workout_id,exercise_id,position,sets,reps) VALUES
  ('warmup','source','cardio-warmup',4,1,'5 min'),('warmup-legacy','source','legacy-warmup',5,3,'12');
`);
const warmupLink = await createLink();
assert.equal(warmupLink.status,201);
const warmupToken = (await warmupLink.json()).url.split('/').at(-1);
const publicWarmup = await readPublicShare(new Request(origin+'/api/workout-shares/'+warmupToken),
  {params:Promise.resolve({token:warmupToken})});
const publicItems = (await publicWarmup.json()).workout.items;
assert.equal(publicItems[4].durationOnly,true);
assert.equal(publicItems[5].durationOnly,undefined);
const importedWarmup = await post('second',warmupToken);
assert.equal(importedWarmup.status,201);
const warmupItems = items((await importedWarmup.json()).workoutId);
assert.deepEqual([warmupItems[4].exercise_id,warmupItems[4].reps],['cardio-warmup','5 min']);
assert.equal(warmupItems[5].owner_id,'second');
assert.equal(warmupItems[5].reps,'12');
assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
db.close();
console.log('OK: import personale atomico, replay concorrente, isolamento, consenso ai carichi e revoca.');
