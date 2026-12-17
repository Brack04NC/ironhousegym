import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for (const name of (await readdir('drizzle')).filter(name=>name.endsWith('.sql')).sort()) {
  db.exec(await readFile(join('drizzle',name),'utf8'));
}

class Statement {
  constructor(sql,parameters=[]){this.sql=sql;this.parameters=parameters;}
  bind(...parameters){return new Statement(this.sql,parameters);}
  first(){return db.prepare(this.sql).get(...this.parameters)??null;}
  all(){return {success:true,results:db.prepare(this.sql).all(...this.parameters)};}
  run(){return {success:true,meta:{changes:Number(db.prepare(this.sql).run(...this.parameters).changes)}};}
}
globalThis.__insightsDb={prepare:sql=>new Statement(sql)};
const esbuild=(await readdir('node_modules/.pnpm')).find(folder=>folder.startsWith('esbuild@'));
const {build}=await import(pathToFileURL(resolve('node_modules/.pnpm',esbuild,'node_modules/esbuild/lib/main.js')).href);
async function load(path) {
  const output=await build({entryPoints:[path],bundle:true,platform:'node',format:'esm',target:'node22',
    write:false,logLevel:'silent',plugins:[{name:'synthetic-d1',setup(plugin){
      plugin.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'insights'}));
      plugin.onLoad({filter:/.*/,namespace:'insights'},()=>({contents:'export const env={DB:globalThis.__insightsDb};'}));
    }}]});
  return import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));
}

const {romeDayStart,goalWindows,suggestedLoad}=await load('lib/training-insights.ts');
assert.equal(romeDayStart('2026-03-29'),'2026-03-28T23:00:00.000Z');
assert.equal(romeDayStart('2026-03-30'),'2026-03-29T22:00:00.000Z');
assert.equal(romeDayStart('2026-10-25'),'2026-10-24T22:00:00.000Z');
assert.deepEqual(goalWindows({
  startedOn:'2026-01-01',kind:'weekly_sessions',deadline:'2026-01-11',archivedOn:null,
},'2026-02-02').current,{from:'2026-01-05',through:'2026-01-11'});

const {
  readPersonalGoals,readProgression,readProgressionReferences,savePersonalGoal,saveProgressionPreference,
}=await load('lib/training-insights-db.ts');
const d1=globalThis.__insightsDb;
db.exec(`
  INSERT INTO members(id,name,email,role,auth_id,created_at) VALUES
    ('athlete','Atleta','athlete@example.test','user','athlete-sub','2026-01-01'),
    ('trainer','Trainer','trainer@example.test','admin','trainer-sub','2026-01-01');
  INSERT INTO exercises(id,name,muscle,owner_id) VALUES ('lift','Panca','Petto',NULL),('private','Privato','Petto','athlete');
  INSERT INTO workouts(id,member_id,creator_id,title,official,created_at,updated_at)
    VALUES('official','athlete','trainer','Programma',1,'2026-01-01','2026-01-01');
  INSERT INTO workout_items(id,workout_id,exercise_id,position,sets,reps) VALUES('item','official','lift',0,2,'8–10');
`);
const plan=[{id:'item',exerciseId:'lift',sets:2,reps:'8–10',registration:'weight',advanced:null}];
const times=[['2026-04-04T22:30:00.000Z','2026-04-04T23:30:00.000Z','2026-04-05'],
  ['2026-04-05T22:30:00.000Z','2026-04-05T23:30:00.000Z','2026-04-06']];
const insertSession=db.prepare(`INSERT INTO workout_sessions (id,member_id,workout_id,workout_version,title,
  started_at,finished_at,status,plan_json,planned_steps,mutation_id)
  VALUES(?,'athlete','official',1,'Programma',?,?,'completed',?,2,'')`);
const insertEntry=db.prepare(`INSERT INTO entries (id,member_id,exercise_id,workout_id,workout_item_id,series_number,series_step,
  session_id,weight,reps,sets,kind,performed_at,created_at,rpe,rir) VALUES
  (?,'athlete','lift','official','item',?,0,?,40,10,1,'weight',?,?,?,?)`);
for (const [index,[started,finished,date]] of times.entries()) {
  const session='training-'+index;
  insertSession.run(session,started,finished,JSON.stringify(plan));
  insertEntry.run(session+'-1',1,session,date,started,8,null);
  insertEntry.run(session+'-2',2,session,date,started,null,2);
}

const progress=await readProgression(d1,'athlete','lift');
assert.equal(progress.suggestedKg,42.5);
assert.equal(progress.recent.volume,800);
assert.equal(progress.previous.date,'2026-04-05');
assert.equal(progress.points.length,2);
assert.equal(progress.points[0].date,'2026-04-06');
assert.equal(progress.points[0].rpe,8);
assert.equal(progress.points[0].rir,2);
assert.deepEqual((await readProgression(d1,'trainer','lift')).points,[]);
await assert.rejects(readProgression(d1,'trainer','private'),{status:403});
assert.equal(suggestedLoad([{workoutId:'a',status:'completed',plan,entries:[]},
  {workoutId:'b',status:'completed',plan,entries:[]}],'lift',2.5),null);
db.prepare('UPDATE entries SET rpe=10 WHERE id=?').run('training-1-1');
assert.equal((await readProgression(d1,'athlete','lift')).suggestedKg,null);
db.prepare('UPDATE entries SET rpe=8 WHERE id=?').run('training-1-1');

const preference={incrementKg:1.25,referenceKg:41.25,revision:null};
assert.equal((await saveProgressionPreference(d1,'athlete','lift',preference,'prefs')).revision,1);
assert.equal((await saveProgressionPreference(d1,'athlete','lift',preference,'prefs')).revision,1);
await assert.rejects(saveProgressionPreference(d1,'athlete','lift',preference,'stale'),{status:409});
assert.deepEqual(await readProgressionReferences(d1,'athlete'),{lift:41.25});
assert.deepEqual(await readProgressionReferences(d1,'trainer'),{});
assert.equal((await readProgression(d1,'athlete','lift')).suggestedKg,41.25);

const when=new Date('2026-04-07T12:00:00.000Z');
const weekly={kind:'weekly_sessions',exerciseId:null,target:2,deadline:null};
const strength={kind:'weight',exerciseId:'lift',target:50,deadline:'2026-04-30'};
assert.equal(await savePersonalGoal(d1,'athlete','weekly',null,'create',weekly,when),1);
assert.equal(await savePersonalGoal(d1,'athlete','weekly',null,'create',weekly,when),1);
assert.equal(await savePersonalGoal(d1,'athlete','strength',null,'create',strength,when),1);
await assert.rejects(savePersonalGoal(d1,'trainer','strength',1,'overwrite',{archived:true},when),{status:409});
await assert.rejects(savePersonalGoal(d1,'athlete','weekly',null,'other',weekly,when),{status:409});
const goals=await readPersonalGoals(d1,'athlete','2026-04-07');
assert.equal(goals.find(goal=>goal.id==='weekly').current.value,1);
assert.equal(goals.find(goal=>goal.id==='strength').baseline,40);
assert.equal(goals.find(goal=>goal.id==='strength').exerciseName,'Panca');
assert.deepEqual(await readPersonalGoals(d1,'trainer','2026-04-07'),[]);
assert.equal(await savePersonalGoal(d1,'athlete','weekly',1,'archive',{archived:true},when),2);
assert.equal(await savePersonalGoal(d1,'athlete','weekly',2,'restore',{archived:false},when),3);
db.exec("DELETE FROM entries WHERE session_id='training-1'");
assert.equal((await readPersonalGoals(d1,'athlete','2026-04-07')).find(goal=>goal.id==='weekly').current.value,0);

const {acknowledge,deviceState,mutationSchema,nextOperation,resolveIssue,validateOwnership}=await load('lib/offline-model.ts');
const goalId=crypto.randomUUID();
const change=mutationSchema.parse({action:'goal',id:goalId,revision:null,goal:weekly,createdOn:'2026-04-07'});
const state={
  ownerId:'athlete',
  snapshot:{member:{id:'athlete'},exercises:[],workouts:[],entries:[],annotations:[],items:[]},
  queue:[{body:change,operationId:'offline-test',createdAt:'2026-04-07T12:00:00.000Z'}],
};
assert.equal(deviceState(state).data.personalGoals[0].pending,true);
assert.equal(nextOperation(state).operationId,'offline-test');
assert.throws(()=>validateOwnership(deviceState(state).data,change),/già cambiato/);
await savePersonalGoal(d1,'athlete',goalId,null,'offline-test',weekly,when,'2026-04-07');
const [savedGoal]=await readPersonalGoals(d1,'athlete','2026-04-07',true,goalId);
assert.throws(()=>acknowledge(state,state.queue[0],{id:goalId,goal:{...savedGoal,target:1000}}),/conferma dell’obiettivo/);
assert.equal(state.queue.length,1);
acknowledge(state,state.queue[0],{id:goalId,goal:savedGoal});
assert.equal(deviceState(state).data.personalGoals[0].pending,undefined);
assert.equal(state.queue.length,0);
const changed=mutationSchema.parse({action:'goal',id:goalId,revision:1,goal:{...weekly,target:4}});
state.queue.push({body:changed,operationId:'from-device-two',createdAt:when.toISOString(),error:{status:409,message:'Conflitto'}});
state.snapshot.personalGoals[0].revision=2;
assert.equal(deviceState(state).issues[0].canReapply,true);
assert.equal(nextOperation(state),undefined);
resolveIssue(state,'from-device-two','local');
assert.equal(nextOperation(state).body.revision,2);
assert.equal(deviceState(state).data.personalGoals[0].target,4);

const {GET,POST}=await load('app/api/training-insights/route.ts');
const headers={'oai-authenticated-user-id':'trainer-sub','oai-authenticated-user-email':'trainer@example.test'};
assert.equal((await GET(new Request('https://gym.test/api/training-insights?owner=athlete',{headers}))).status,403);
assert.deepEqual(await (await GET(new Request('https://gym.test/api/training-insights?owner=trainer',{headers}))).json(),{goals:[]});
const changes={action:'progression',exerciseId:'lift',incrementKg:2.5,referenceKg:null,revision:null,
  expectedMemberId:'athlete',operationId:crypto.randomUUID()};
assert.equal((await POST(new Request('https://gym.test/api/training-insights',{method:'POST',headers:{...headers,origin:'https://gym.test'},
  body:JSON.stringify(changes)}))).status,403);
db.close();
console.log('Obiettivi, progressione comparabile, privacy e limiti di data verificati.');
