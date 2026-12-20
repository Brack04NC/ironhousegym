import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const packagePath=(await readdir('node_modules/.pnpm')).find(folder=>folder.startsWith('esbuild@'));
const {build}=await import(pathToFileURL(resolve('node_modules/.pnpm',packagePath,'node_modules/esbuild/lib/main.js')).href);
const {outputFiles}=await build({
  stdin:{contents:`
    export * from './lib/workout-calendar.ts';
    export * from './lib/workout-calendar-db.ts';
    export * from './lib/workout-calendar-push.ts';
    export * from './lib/offline-model.ts';
    export * from './lib/member-expiry.ts';
    export {romeDayStart} from './lib/training-insights.ts';
  `,resolveDir:process.cwd()},bundle:true,format:'esm',platform:'node',write:false,
  plugins:[{name:'d1-test',setup(builder){
    builder.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'test'}));
    builder.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const env={};'}));
  }}],
});
await mkdir('.sites-runtime',{recursive:true});
const modulePath=resolve('.sites-runtime/workout-calendar-test.mjs');
await writeFile(modulePath,outputFiles[0].contents);
const api=await import(pathToFileURL(modulePath).href).finally(()=>rm(modulePath,{force:true}));
const {romeDate,addCalendarDays,deriveWorkoutOccurrences,changeWorkoutOccurrence,readWorkoutCalendar,workoutReminderWindows,
  dispatchWorkoutReminders,deviceState,resolveIssue,mutationSchema,nextOperation}=api;

const sql=new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
for(const name of (await readdir('drizzle')).filter(name=>name.endsWith('.sql')).sort())sql.exec(await readFile('drizzle/'+name,'utf8'));
class Statement {
  constructor(text,args=[]){this.text=text;this.args=args;}
  bind(...args){return new Statement(this.text,args);}
  async first(){return sql.prepare(this.text).get(...this.args)??null;}
  async all(){return {success:true,results:sql.prepare(this.text).all(...this.args)};}
  async run(){return {meta:sql.prepare(this.text).run(...this.args)};}
}
const db={prepare:text=>new Statement(text),async batch(statements){
  sql.exec('BEGIN');
  try {
    const results=[];
    for(const statement of statements)results.push(await statement.run());
    sql.exec('COMMIT');
    return results;
  }catch(error){sql.exec('ROLLBACK');throw error;}
}};
const today=romeDate();
const tomorrow=addCalendarDays(today,1);
const following=addCalendarDays(today,2);
const isoWeekday=((new Date(today+'T00:00:00Z').getUTCDay()+6)%7)+1;
const program={id:'w',member_id:'athlete',title:'Dorso',official:1,archived:0,schedule:{days:[isoWeekday],revision:1}};
for(const name of ['trainer','athlete','other']) {
  sql.prepare('INSERT INTO members (id,name,email,status,created_at) VALUES (?,?,?,\'active\',?)')
    .run(name,name,name+'@gym.test',today);
}
sql.exec("INSERT INTO workouts (id,member_id,creator_id,title,official,created_at,updated_at) VALUES ('w','athlete','trainer','Dorso',1,'2026-01-01','2026-01-01')");
sql.exec("INSERT INTO exercises (id,name,muscle) VALUES ('exercise','Dorso','Dorso')");
sql.exec("INSERT INTO workout_items (id,workout_id,exercise_id,position,sets,reps) VALUES ('item','w','exercise',0,1,'10')");
sql.prepare("INSERT INTO workout_schedule (workout_id,weekday_mask,revision,mutation_id) VALUES ('w',?,1,'initial')").run(1<<(isoWeekday-1));
const body={action:'workout-occurrence',workoutId:'w',sourceDate:today,targetDate:tomorrow,reminder:'18:10',expectedRevision:null};
const op=crypto.randomUUID();
const response=await changeWorkoutOccurrence(db,'athlete',op,body);
assert.equal(response.status,200,await response.clone().text());
const receipt=await response.json();
assert.deepEqual(await (await changeWorkoutOccurrence(db,'athlete',op,body)).json(),receipt);
assert.equal((await changeWorkoutOccurrence(db,'athlete',op,{...body,targetDate:following})).status,409);
assert.equal((await changeWorkoutOccurrence(db,'other',crypto.randomUUID(),body)).status,409);
assert.equal((await changeWorkoutOccurrence(db,'athlete',crypto.randomUUID(),{...body,targetDate:following})).status,409);
assert.equal(sql.prepare('SELECT count(*) AS amount FROM gym_operations').get().amount,1);
const calendar=await readWorkoutCalendar(db,'athlete');
assert.equal((await readWorkoutCalendar(db,'other')).exceptions.length,0);
assert.deepEqual(calendar.periods.map(period=>period.weekdayMask),[1<<(isoWeekday-1)]);
assert.deepEqual(deriveWorkoutOccurrences([program],calendar,today,tomorrow,today).map(e=>[e.date,e.state]),[
  [today,'moved'],[tomorrow,'planned'],
]);
assert.equal(deriveWorkoutOccurrences([{...program,archived:1}],calendar,today,tomorrow,today).length,0);
const completed={id:'s',occurrenceDate:today,workoutId:'w',title:'Dorso',startedAt:tomorrow+'T13:00:00.000Z',status:'completed'};
assert.equal(deriveWorkoutOccurrences([program],calendar,tomorrow,tomorrow,tomorrow,[completed])[0].state,'completed');
const offlineChange=mutationSchema.parse({...body,targetDate:tomorrow,reminder:null});
const conflict={
  operationId:crypto.randomUUID(),createdAt:new Date().toISOString(),body:offlineChange,
  error:{message:'Aggiornato altrove.',status:409,code:'calendar_occurrence_conflict'},
};
const data={member:{id:'athlete'},workouts:[program],workoutCalendar:calendar,entries:[],items:[],exercises:[],annotations:[]};
const lastMove={operationId:crypto.randomUUID(),createdAt:new Date().toISOString(),
  body:mutationSchema.parse({...body,targetDate:following,reminder:'20:15',expectedRevision:1})};
const queue={ownerId:'athlete',snapshot:data,queue:[conflict,lastMove]};
assert.equal(deviceState(queue).data.workoutCalendar.exceptions[0].targetDate,following);
assert.deepEqual(deviceState(queue).issues[0].localDetails,[api.formatMemberExpiryDate(following),'20:15']);
assert.equal(deviceState(queue).issues[0].canReapply,true);
assert.equal(nextOperation(queue),undefined);
assert.equal(resolveIssue(queue,conflict.operationId,'local').pending,1);
assert.equal(queue.queue[0].body.expectedRevision,1);
assert.equal(queue.queue[0].body.reminder,'20:15');
const retained=await changeWorkoutOccurrence(db,'athlete',queue.queue[0].operationId,queue.queue[0].body);
assert.equal(retained.status,200);
assert.equal((await readWorkoutCalendar(db,'athlete')).exceptions[0].targetDate,following);
const skipped=await changeWorkoutOccurrence(db,'athlete',crypto.randomUUID(),{...body,expectedRevision:2,targetDate:null,reminder:''});
assert.equal(skipped.status,200);
assert.equal(deriveWorkoutOccurrences([program],await readWorkoutCalendar(db,'athlete'),today,today,today)[0].state,'skipped');
const restored=await changeWorkoutOccurrence(db,'athlete',crypto.randomUUID(),{...body,expectedRevision:3,targetDate:today,reminder:null});
assert.equal(restored.status,200);

// Offline rescheduling started before midnight in Rome. Since then the
// trainer changed the weekly plan. Preserve the historical occurrence.
const yesterday=addCalendarDays(today,-1);
const past=addCalendarDays(today,-2);
const oldMask=1<<((isoWeekday+5)%7);
sql.prepare("UPDATE workout_schedule_periods SET since=? WHERE workout_id='w'").run(api.romeDayStart(today));
sql.prepare("INSERT INTO workout_schedule_periods (workout_id,revision,weekday_mask,since) VALUES ('w',0,?,?)")
  .run(oldMask,api.romeDayStart(yesterday));
const delayed={...body,sourceDate:yesterday,targetDate:today};
const rejected={ownerId:'athlete',snapshot:data,queue:[{
  operationId:crypto.randomUUID(),body:delayed,error:{status:400,code:'calendar_occurrence_unavailable'},
}]};
assert.equal(nextOperation(rejected),undefined);
api.reconcileLegacyQueue(rejected);
assert.deepEqual(nextOperation(rejected).body,delayed);
assert.equal((await changeWorkoutOccurrence(db,'athlete',crypto.randomUUID(),{...delayed,sourceDate:past})).status,409);
assert.equal((await changeWorkoutOccurrence(db,'athlete',crypto.randomUUID(),{...delayed,targetDate:past})).status,400);
const delayedId=nextOperation(rejected).operationId;
const delayedReceipt=await changeWorkoutOccurrence(db,'athlete',delayedId,delayed);
assert.equal(delayedReceipt.status,200);
assert.deepEqual(await (await changeWorkoutOccurrence(db,'athlete',delayedId,delayed)).json(),await delayedReceipt.json());
const staleMove=await changeWorkoutOccurrence(db,'athlete',crypto.randomUUID(),{...delayed,targetDate:tomorrow});
assert.equal((await staleMove.json()).code,'calendar_occurrence_conflict');
sql.prepare(`INSERT INTO workout_sessions (id,member_id,workout_id,workout_version,title,started_at,occurrence_date,plan_json,planned_steps,mutation_id)
  VALUES ('past','athlete','w',1,'Dorso',?,?,'[]',1,'started')`).run(api.romeDayStart(today),yesterday);
const busy=await changeWorkoutOccurrence(db,'athlete',crypto.randomUUID(),{...delayed,targetDate:tomorrow,expectedRevision:1});
assert.equal((await busy.json()).code,'calendar_occurrence_unavailable');
sql.exec("DELETE FROM workout_sessions WHERE id='past'");
sql.prepare("DELETE FROM workout_calendar_exceptions WHERE workout_id='w' AND source_date=?").run(yesterday);

const wrangler=JSON.parse(await readFile('wrangler.json','utf8'));
assert.equal(api.workoutReminderCron,'*/2 * * * *');
for(const config of [wrangler,wrangler.env.staging,wrangler.env.production]){
  assert.ok(config.triggers.crons.includes(api.workoutReminderCron));
  assert.ok(config.triggers.crons.includes('*/5 * * * *'));
}
assert.deepEqual(workoutReminderWindows(Date.parse('2026-03-29T01:00:00Z')),[{date:'2026-03-29',lower:'01:45',upper:'03:00'}]);
assert.deepEqual(workoutReminderWindows(Date.parse('2026-03-29T22:05:00Z')),[
  {date:'2026-03-30',lower:'00:00',upper:'00:05'},{date:'2026-03-29',lower:'23:50',upper:'23:59'},
]);
const pair=()=>crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
const [vapid,client]=await Promise.all([pair(),pair()]);
const raw=async key=>Buffer.from(await crypto.subtle.exportKey('raw',key)).toString('base64url');
const endpoint='https://fcm.googleapis.com/fcm/send/calendar-test';
sql.exec("INSERT INTO google_sessions (token_hash,member_id,expires_at,created_at) VALUES ('active','athlete',unixepoch()+3600,'2026-01-01')");
sql.prepare(`INSERT INTO push_subscriptions (endpoint,member_id,session_hash,auth,p256dh,morning,evening,workout_reminders)
  VALUES (?,'athlete','active',?,?,0,0,1)`).run(endpoint,Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url'),await raw(client.publicKey));
const env={DB:db,AUTH_MODE:'standalone',PUBLIC_APP_URL:'https://gym.test',
  WEB_PUSH_PUBLIC_KEY:await raw(vapid.publicKey),WEB_PUSH_PRIVATE_KEY:(await crypto.subtle.exportKey('jwk',vapid.privateKey)).d};
const queuedTime=Date.parse('2026-12-07T17:00:00Z');
const dueDate=romeDate(queuedTime);
const priorDate=addCalendarDays(dueDate,-1);
const laterDate=addCalendarDays(dueDate,1);
sql.exec("DELETE FROM workout_calendar_exceptions");
sql.exec("UPDATE workout_schedule SET weekday_mask=1,revision=2,mutation_id='updated'");
sql.prepare("INSERT INTO workout_calendar_exceptions (workout_id,source_date,target_date,revision,mutation_id) VALUES ('w',?,?,1,'push-move')")
  .run(dueDate,laterDate);
sql.prepare("INSERT INTO workout_calendar_exceptions (workout_id,source_date,target_date,revision,mutation_id) VALUES ('w',?,?,1,'push-move-in')")
  .run(priorDate,dueDate);
const sends=[];
const actualFetch=globalThis.fetch;
globalThis.fetch=async (target,options)=>{
  assert.equal(target,endpoint);
  sends.push(options.headers.topic);
  return new Response(null,{status:201});
};
try{
  await dispatchWorkoutReminders(env,queuedTime);
  await dispatchWorkoutReminders(env,queuedTime+300_000);
  assert.equal(sends.length,1);
  assert.match(sends[0],/^workout-[a-f0-9]{20}$/);
  assert.equal(sql.prepare('SELECT source_date FROM workout_reminder_dispatches').get().source_date,priorDate);
  sql.prepare(`INSERT INTO workout_sessions (id,member_id,workout_id,workout_version,title,started_at,status,occurrence_date,plan_json,planned_steps,mutation_id)
    VALUES ('active','athlete','w',1,'Dorso',?,'in_progress',?,'[]',1,'session')`).run(dueDate+'T17:00:00Z',dueDate);
  await dispatchWorkoutReminders(env,queuedTime+86400000);
  assert.equal(sends.length,1);

  sql.exec('DELETE FROM workout_calendar_exceptions; DELETE FROM workout_sessions');
  // The old Worker omitted attempt state after sending. Upgraded dispatch must leave that receipt final.
  sql.prepare(`INSERT INTO workout_reminder_dispatches (endpoint,workout_id,source_date,due_date,claim)
    VALUES (?,'w',?,?,'legacy')`).run(endpoint,dueDate,dueDate);
  await dispatchWorkoutReminders(env,queuedTime);
  assert.equal(sends.length,1);
  sql.exec("DELETE FROM workout_reminder_dispatches WHERE claim='legacy'");
  globalThis.fetch=async()=>new Response(null,{status:503});
  assert.equal((await dispatchWorkoutReminders(env,queuedTime)).retry,1);
  sql.exec("UPDATE push_subscriptions SET workout_reminders=0");
  assert.equal((await dispatchWorkoutReminders(env,queuedTime+120000)).retry,0);
  sql.exec("UPDATE push_subscriptions SET workout_reminders=1");
  globalThis.fetch=async()=>new Response(null,{status:201});
  assert.equal((await dispatchWorkoutReminders(env,queuedTime+240000)).sent,1);
  assert.equal((await dispatchWorkoutReminders(env,queuedTime+360000)).sent,0);

  const original=sql.prepare('SELECT * FROM push_subscriptions').get();
  const insert=sql.prepare(`INSERT INTO push_subscriptions
    (endpoint,member_id,session_hash,auth,p256dh,morning,evening,workout_reminders) VALUES (?,'athlete','active',?,?,0,0,1)`);
  const outcomes=new Map();
  async function saturation(count,unavailable,time){
    sql.exec('DELETE FROM push_subscriptions');
    sql.prepare("INSERT OR REPLACE INTO workout_reminder_preferences(member_id,time) VALUES ('athlete',?)").run(time);
    for(let i=0;i<count;i++)insert.run(endpoint+'-'+String(i).padStart(3,'0'),original.auth,original.p256dh);
    outcomes.clear();
    globalThis.fetch=async target=>{
      const key=Number(target.slice(-3));
      outcomes.set(key,(outcomes.get(key)??0)+1);
      return new Response(null,{status:key<unavailable?503:201});
    };
    const summaries=[];
    for(let i=0;i<9;i++){
      const tick=queuedTime+i*120000;
      const before=[...outcomes.values()].reduce((a,b)=>a+b,0);
      // The first scheduled job can be delivered twice by the platform.
      const current=await Promise.all(Array.from({length:i===0?2:1},()=>dispatchWorkoutReminders(env,tick)));
      assert.ok([...outcomes.values()].reduce((a,b)=>a+b,0)-before<=30);
      if(unavailable===30&&i===1)assert.equal(outcomes.get(30),1);
      summaries.push(...current);
    }
    return summaries;
  }
  for(const [count,time] of [[121,'18:00'],[91,'18:01']]){
    await saturation(count,0,time);
    assert.equal(outcomes.size,count);
    assert.ok([...outcomes.values()].every(value=>value===1));
  }
  const failures=await saturation(31,30,'18:00');
  assert.equal(outcomes.get(30),1);
  assert.equal(failures.reduce((sum,row)=>sum+row.exhausted,0),30);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM workout_reminder_dispatches WHERE attempts=3 AND delivered=0').get().n,30);
  const overloaded=await saturation(241,0,'18:00');
  assert.equal(outcomes.size,240);
  assert.equal(overloaded.reduce((sum,row)=>sum+row.expired,0),1);
}finally{globalThis.fetch=actualFetch;}
console.log('Calendario: spostamenti, ripristino, idempotenza, conflitti, ora legale e invio programmato verificati.');
