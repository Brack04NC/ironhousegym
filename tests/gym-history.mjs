import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';

const temp = await mkdtemp(join(tmpdir(),'iron-house-history-'));
const db = new DatabaseSync(':memory:');
try {
  db.exec('PRAGMA foreign_keys=ON');
  const migrations = (await readdir('drizzle')).filter(name=>name.endsWith('.sql')).sort();
  for(const name of migrations)db.exec(await readFile(join('drizzle',name),'utf8'));
  db.exec(`
    INSERT INTO gym(id,owner_auth_id,created_at) VALUES('main','trainer-session','2026-01-01');
    INSERT INTO members(id,name,email,role,auth_id,created_at) VALUES
      ('athlete','Atleta','athlete@example.test','user','athlete-session','2026-01-01'),
      ('trainer','Trainer','trainer@example.test','admin','trainer-session','2026-01-01');
    INSERT INTO exercises(id,name,muscle) VALUES('lift','Sollevamento','Petto');
    INSERT INTO workouts(id,member_id,creator_id,title,official,created_at,updated_at)
      VALUES('official','athlete','trainer','Programma',1,'2026-01-01','2026-01-01');
    INSERT INTO workout_items(id,workout_id,exercise_id,position,sets,reps) VALUES('item','official','lift',0,3,'8');
    INSERT INTO workout_items(id,workout_id,exercise_id,position,sets,reps) VALUES('other','official','lift',1,3,'8');
  `);
  const fill = db.prepare(`INSERT INTO entries(id,member_id,exercise_id,workout_id,workout_item_id,
    weight,reps,sets,kind,duration,performed_at,created_at,note) VALUES
    (?,'athlete','lift','official',?,?,8,3,?,?,?,?,'dato privato')`);
  for(let i=0;i<105;i++)fill.run('weight-'+String(i).padStart(3,'0'),'item',i,'weight',null,'2026-11-01','2026-11-01T10:00:00.000Z');
  fill.run('max-older','item',150,'weight',null,'2026-10-01','2026-10-01T10:00:00.000Z');
  fill.run('latest-row-two','other',4,'weight',null,'2026-11-02','2026-11-02T10:00:00.000Z');
  fill.run('legacy',null,8,'weight',null,'2026-11-03','2026-11-03T10:00:00.000Z');
  fill.run('cardio','item',0,'cardio',30,'2026-11-04','2026-11-04T10:00:00.000Z');
  db.exec(`INSERT INTO annotations (member_id,item_id,weight,note,updated_at,revision,source_entry_id)
    VALUES('athlete','item',150,'dato privato','2026-10-01T10:00:00.001Z','history-fixture','max-older')`);

  class Statement {
    constructor(sql,parameters=[]){this.sql=sql;this.parameters=parameters;}
    bind(...parameters){return new Statement(this.sql,parameters);}
    first(){return db.prepare(this.sql).get(...this.parameters)??null;}
    all(){return {success:true,results:db.prepare(this.sql).all(...this.parameters)};}
    run(){return {success:true,meta:{changes:Number(db.prepare(this.sql).run(...this.parameters).changes)}};}
  }
  globalThis.__historyEnv={DB:{prepare:sql=>new Statement(sql),batch(statements){
    db.exec('BEGIN');
    try{const results=statements.map(x=>x.all());db.exec('COMMIT');return results;}
    catch(error){db.exec('ROLLBACK');throw error;}
  }}};
  const esbuild=(await readdir('node_modules/.pnpm')).find(folder=>folder.startsWith('esbuild@'));
  const {build}=await import(pathToFileURL(resolve('node_modules/.pnpm',esbuild,'node_modules/esbuild/lib/main.js')).href);
  const outfile=join(temp,'route.mjs');
  await build({entryPoints:['app/api/gym/route.ts'],outfile,bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'silent',plugins:[{
    name:'synthetic-d1',setup(plugin){
      plugin.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'history-test'}));
      plugin.onLoad({filter:/.*/,namespace:'history-test'},()=>({contents:'export const env=globalThis.__historyEnv;'}));
    },
  }]});
  const {GET}=await import(pathToFileURL(outfile).href);
  async function get(query,owner='athlete',status=200){
    const response=await GET(new Request('https://gym.test/api/gym?'+query,{headers:{
      'oai-authenticated-user-id':owner+'-session','oai-authenticated-user-email':owner+'@example.test',
    }}));
    assert.equal(response.status,status);
    return response.json();
  }
  const firstView=await get('compact=1');
  assert.equal(firstView.entries.length,100);
  assert.ok(!firstView.entries.some(row=>row.id==='max-older'));
  assert.equal(firstView.historySummary.total,109);
  assert.equal(firstView.historySummary.days.length,5);
  assert.equal(firstView.historySummary.exercises.find(row=>row.id==='lift').record,150);
  assert.equal((await get('compact=1&snapshot=1')).historySummary,undefined);
  assert.equal((await get('')).entries.length,109,'preserves old clients');

  const query=new URLSearchParams({history:'1',exercise:'lift',kind:'weight'});
  const seen=new Set();
  for(const expected of [50,50,8]){
    const page=await get(query);
    assert.equal(page.entries.length,expected);
    for(const entry of page.entries){assert.ok(!seen.has(entry.id));seen.add(entry.id);}
    if(seen.size===50){
      assert.equal(page.total,108);
      assert.equal(page.record.id,'max-older');
      assert.equal(page.weightDays[0].weight,150);
      assert.equal(page.cardioEntries[0].id,'cardio');
    }
    if(!page.next){assert.equal(seen.size,108);break;}
    query.set('beforeDate',page.next.date);
    query.set('beforeCreated',page.next.created);
    query.set('beforeId',page.next.id);
  }
  const variant=await get('variant=official');
  assert.deepEqual(variant.entries.map(row=>row.id),['legacy','latest-row-two','weight-104','max-older']);
  const trainer=await get('compact=1&member=athlete','trainer');
  assert.deepEqual(trainer.historySummary.recordExerciseIds,[]);
  assert.equal(trainer.historySummary.total,1);
  const cardio=await get('history=1&exercise=lift&member=athlete','trainer');
  assert.deepEqual(cardio.entries.map(row=>[row.kind,row.weight,row.note]),[['cardio',0,'']]);
  assert.equal(cardio.record,undefined);
  assert.deepEqual(cardio.weightDays,[]);
  await get('variant=official&member=athlete','trainer',403);
  await get('history=1&exercise=lift&member=trainer','athlete',403);
  await get('history=1&exercise=lift&beforeDate=invalid','athlete',400);
  console.log('Storico limitato, coda delle pagine, record esatti, carichi variante e isolamento verificati.');
} finally {
  db.close();
  await rm(temp,{recursive:true,force:true});
}
