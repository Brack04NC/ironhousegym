import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,readdir,mkdir,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const esbuildPackage=(await readdir('node_modules/.pnpm')).find(name=>name.startsWith('esbuild@'));
const {build}=await import(pathToFileURL(resolve('node_modules/.pnpm',esbuildPackage,'node_modules/esbuild/lib/main.js')).href);
const sql=new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
for (const name of (await readdir('drizzle')).filter(name=>name.endsWith('.sql')).sort()) {
  sql.exec(await readFile('drizzle/'+name,'utf8'));
}

class Statement {
  constructor(text, parameters=[]) {this.text=text; this.parameters=parameters;}
  bind(...params) {return new Statement(this.text,params);}
  async first() {return sql.prepare(this.text).get(...this.parameters)??null;}
  async all() {
    const results=sql.prepare(this.text).all(...this.parameters);
    return {success:true,results,meta:{changes:this.text.trimStart().startsWith('SELECT')?0:sql.prepare('SELECT changes() n').get().n}};
  }
  async run() {
    return {results:[],meta:{changes:sql.prepare(this.text).run(...this.parameters).changes}};
  }
}

let queue=Promise.resolve();
const DB={
  prepare:text=>new Statement(text),
  batch(statements) {
    const current=queue.then(async()=>{
      sql.exec('BEGIN');
      try {
        const results=[];
        for (const statement of statements) results.push(await statement.all());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    });
    queue=current.catch(()=>{});
    return current;
  },
};

globalThis.__workoutTestEnv={DB};
await mkdir('.sites-runtime',{recursive:true});
const target=resolve('.sites-runtime/workout-session-history-api.mjs');
try {
  await build({
    stdin:{contents:`
      export {GET,POST} from './app/api/gym/route.ts';
      export {makeWorkoutProgramFile,parseWorkoutProgramFile} from './lib/workout-program-file.ts';
    `,resolveDir:process.cwd()},outfile:target,bundle:true,platform:'node',format:'esm',target:'node22',
    logLevel:'silent',plugins:[{name:'d1-test',setup(builder){
      builder.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'test'}));
      builder.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const env=globalThis.__workoutTestEnv;',loader:'js'}));
    }}],
  });
  const api=await import(pathToFileURL(target).href);
  async function send(user, body, status=200, query=''){
    const headers={'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.test'};
    if (body) headers['Content-Type']='application/json';
    const response=await (body?api.POST:api.GET)(new Request('https://gym.test/api/gym'+query,{
      method:body?'POST':'GET',headers,...body?{body:JSON.stringify(body)}:{},
    }));
    const json=await response.json();
    assert.equal(response.status,status,JSON.stringify(json));
    return json;
  }

  await send('owner',{action:'setup',name:'Proprietario',examples:false},201);
  const ownerId=(await send('owner')).member.id;
  const {id:athleteId}=await send('owner',{
    action:'member',name:'Atleta',email:'athlete@example.test',role:'user',status:'active',
  });
  await send('athlete');
  const workout={
    action:'workout',memberId:athleteId,official:true,title:'Serie avanzate',description:'',advancedFormat:1,
    items:[
      {exerciseId:'bench',sets:1,reps:'8',weight:22,advanced:{version:1,series:[{series:1,drops:[{reps:'12',load:{percent:-20}}]}]}},
      {exerciseId:'cardio-warmup',sets:1,reps:'5 min',weight:null},
    ],
  };
  const {id:workoutId,itemIds}=await send('owner',workout,201);
  const modern=await send('athlete',undefined,200,'?advanced=1');
  assert.deepEqual(JSON.parse(modern.items.find(item=>item.id===itemIds[0]).advanced_json),workout.items[0].advanced);
  const asFile=include=>api.makeWorkoutProgramFile(modern.workouts.find(row=>row.id===workoutId),
    modern.items.filter(row=>row.workout_id===workoutId),new Map(modern.exercises.map(row=>[row.id,row])),include);
  const withLoads=api.parseWorkoutProgramFile(asFile(true));
  assert.equal(withLoads.ok,true);
  assert.deepEqual(withLoads.workout.items[0].advanced,workout.items[0].advanced);
  const withoutLoads=api.parseWorkoutProgramFile(asFile(false));
  assert.equal(withoutLoads.ok,true);
  assert.equal(withoutLoads.workout.items[0].weight,null);
  assert.deepEqual(withoutLoads.workout.items[0].advanced.series[0].drops,[{reps:'12'}]);
  const older=await send('athlete');
  assert.equal(older.items.some(item=>item.workout_id===workoutId),false);
  const legacySave=await send('owner',{...workout,id:workoutId,version:1,advancedFormat:undefined,items:
    workout.items.map((item,index)=>({...item,id:itemIds[index],advanced:undefined}))},409);
  assert.equal(legacySave.code,'advanced_workout_requires_update');
  assert.deepEqual(JSON.parse(sql.prepare("SELECT advanced_json FROM workout_items WHERE id=?").get(itemIds[0]).advanced_json),workout.items[0].advanced);
  const expectedMemberId=athleteId;
  const sessionId=crypto.randomUUID();
  const begin={action:'session-start',sessionId,workoutId,workoutVersion:1,startedAt:'2026-03-20T08:03:00.000Z',
    occurrenceDate:'2026-03-19',operationId:crypto.randomUUID(),expectedMemberId};
  const previousId=crypto.randomUUID();
  await send('athlete',{...begin,sessionId:previousId,startedAt:'2026-03-13T08:03:00.000Z',
    occurrenceDate:undefined,operationId:crypto.randomUUID()},201);
  await send('athlete',{action:'entry',kind:'weight',sessionId:previousId,workoutId,itemId:itemIds[0],exerciseId:'bench',
    seriesNumber:1,weight:22,reps:8,sets:1,date:'2026-03-13',operationId:crypto.randomUUID(),expectedMemberId},201);
  await send('athlete',{action:'session-finish',sessionId:previousId,finishedAt:'2026-03-13T09:00:00.000Z',
    operationId:crypto.randomUUID(),expectedMemberId});
  await send('owner',{...begin,expectedMemberId:ownerId},409);
  const acknowledgement=await send('athlete',begin,201);
  assert.deepEqual(await send('athlete',begin,201),acknowledgement);
  await send('athlete',{...begin,workoutVersion:3},409);
  await send('athlete',{...begin,sessionId:crypto.randomUUID(),workoutVersion:3,operationId:crypto.randomUUID()},409);
  assert.equal((await send('athlete',undefined,200,'?compact=1')).trainingSessions[0].status,'in_progress');

  const register={action:'entry',kind:'weight',sessionId,workoutId,itemId:itemIds[0],exerciseId:'bench',seriesNumber:1,
    weight:25,reps:8,sets:1,rpe:8.5,date:'2026-03-20',operationId:crypto.randomUUID(),expectedMemberId};
  const firstSet=await send('athlete',register,201);
  assert.deepEqual(await send('athlete',register,201),firstSet);
  await send('athlete',{...register,operationId:crypto.randomUUID()},409);
  await send('athlete',{...register,step:1,rir:2,operationId:crypto.randomUUID()},400);
  await send('athlete',{...register,step:2,operationId:crypto.randomUUID()},409);
  await send('athlete',{...register,sessionId:undefined,operationId:crypto.randomUUID()},409);
  await send('owner',{...register,expectedMemberId:ownerId,operationId:crypto.randomUUID()},409);

  await send('owner',{action:'archive',id:workoutId,archived:true});
  await send('athlete',{...register,step:1,weight:20,reps:12,rpe:undefined,rir:2,operationId:crypto.randomUUID()},201);
  await send('athlete',{...register,itemId:itemIds[1],exerciseId:'cardio-warmup',kind:'cardio',weight:0,reps:1,
    duration:300,rpe:undefined,operationId:crypto.randomUUID()},201);
  const finish={action:'session-finish',sessionId,finishedAt:'2026-03-20T09:00:00.000Z',operationId:crypto.randomUUID(),expectedMemberId};
  const result=await send('athlete',finish);
  assert.deepEqual(await send('athlete',finish),result);
  assert.deepEqual(await send('athlete',register,201),firstSet);
  const history=await send('athlete',undefined,200,'?sessionHistory=1');
  assert.equal(history.sessions.length,2);
  const summary=history.sessions[0];
  assert.deepEqual([summary.status,summary.completedExercises,summary.completedSeries,summary.volume,summary.durationSeconds],
    ['completed',2,3,440,300]);
  assert.equal(summary.occurrenceDate,'2026-03-19');
  assert.equal(summary.durationMs,57*60*1000);
  const sessionLink='?sessionDetail='+sessionId;
  const detail=await send('athlete',undefined,200,sessionLink);
  assert.equal(detail.previous.id,previousId);
  assert.equal(detail.previous.status,'partial');
  assert.equal(detail.session.records[0].previousWeight,22);
  assert.equal(detail.session.records[0].weight,25);
  assert.deepEqual(detail.session.entries.map(entry=>[entry.series_step,entry.rpe,entry.rir]).sort(),
    [[0,null,null],[0,8.5,null],[1,null,2]]);
  assert.equal(detail.session.plan[0].advanced.series[0].drops.length,1);
  await send('owner',undefined,403,'?sessionHistory=1&member='+athleteId);
  await send('owner',undefined,404,sessionLink);
  await send('athlete',{action:'delete-entry',id:firstSet.id});
  assert.equal((await send('athlete',undefined,200,sessionLink)).session.volume,240);
  const restored={...register,workoutId:null,sessionId:undefined,itemId:undefined,seriesNumber:undefined,
    recoveredWorkoutId:workoutId,operationId:crypto.randomUUID()};
  const restoredWeight=await send('athlete',restored,201);
  assert.deepEqual(await send('athlete',restored,201),restoredWeight);
  await send('owner',{...restored,operationId:crypto.randomUUID(),expectedMemberId:ownerId},409);
  const restoredTime=await send('athlete',{...restored,kind:'timed_set',weight:0,reps:1,duration:15,rpe:undefined,
    operationId:crypto.randomUUID()},201);
  const loaded=(await send('athlete')).entries;
  assert.equal(loaded.find(entry=>entry.id===restoredWeight.id).rpe,8.5);
  assert.equal(loaded.find(entry=>entry.id===restoredTime.id).duration,15);
  assert.equal(loaded.find(entry=>entry.id===restoredTime.id).workout_id,null);
  assert.equal(sql.prepare('SELECT count(*) n FROM workout_sessions').get().n,2);
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(),[]);
  console.log('Sessioni persistenti, serie avanzate, privacy, revisioni, riepilogo e replay verificati.');
} finally {
  sql.close();
  await rm(target,{force:true});
}
