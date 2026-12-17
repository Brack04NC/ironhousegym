import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';

const esbuildPackage=(await readdir('node_modules/.pnpm')).find(name=>name.startsWith('esbuild@'));
const {build}=await import(pathToFileURL(resolve('node_modules/.pnpm',esbuildPackage,'node_modules/esbuild/lib/main.js')).href);
const sql=new DatabaseSync(':memory:');
sql.exec('PRAGMA foreign_keys=ON');
for (const name of (await readdir('drizzle')).filter(name=>name.endsWith('.sql')).sort()) {
  sql.exec(await readFile('drizzle/'+name,'utf8'));
}

class Statement {
  constructor(text,parameters=[]) {this.text=text;this.parameters=parameters;}
  bind(...parameters) {return new Statement(this.text,parameters);}
  async first() {return sql.prepare(this.text).get(...this.parameters)??null;}
  async all() {
    const results=sql.prepare(this.text).all(...this.parameters);
    return {success:true,results,meta:{changes:this.text.trimStart().startsWith('SELECT')?0:sql.prepare('SELECT changes() n').get().n}};
  }
  async run() {return {success:true,results:[],meta:{changes:sql.prepare(this.text).run(...this.parameters).changes}};}
}
let batchQueue=Promise.resolve();
globalThis.__managementTestEnv={
  GOOGLE_CLIENT_ID:'123456789-test.apps.googleusercontent.com',
  DB:{prepare:text=>new Statement(text),batch(statements){
    const finished=batchQueue.then(async()=>{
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
    batchQueue=finished.catch(()=>{});
    return finished;
  }},
};
const compiled=await build({
  stdin:{contents:`
    export {GET as getGym,POST as postGym} from './app/api/gym/route.ts';
    export {GET as getManagement,POST as postManagement} from './app/api/gym/management/route.ts';
    export {addCalendarDays,romeDate} from './lib/member-expiry.ts';
  `,resolveDir:process.cwd()},
  bundle:true,write:false,platform:'node',format:'esm',target:'node22',logLevel:'silent',
  plugins:[{name:'d1-test',setup(builder){
    builder.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'test'}));
    builder.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const env=globalThis.__managementTestEnv;',loader:'js'}));
  }}],
});
const api=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

async function send(user, path='', body, status=200) {
  const management=path.startsWith('/management');
  const headers={'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.test'};
  if(body)Object.assign(headers,{Origin:'https://gym.test','Content-Type':'application/json'});
  if(user==='owner')headers.Cookie=ownerCookie;
  const handler=body?(management?api.postManagement:api.postGym):(management?api.getManagement:api.getGym);
  const result=await handler(new Request('https://gym.test/api/gym'+path,{
    headers,method:body?'POST':'GET',...(body?{body:JSON.stringify(body)}:{}),
  }));
  const value=await result.json();
  assert.equal(result.status,status,JSON.stringify(value));
  return value;
}

const startedAt=new Date().toISOString();
const addMember=sql.prepare('INSERT INTO members (id,auth_id,name,email,role,status,created_at) VALUES (?,?,?,?,?,\'active\',?)');
for(const name of ['owner','trainer','desk','athlete','other']){
  addMember.run(name,name,name,name+'@example.test',['owner','trainer'].includes(name)?'admin':'user',startedAt);
}
sql.prepare("INSERT INTO gym (id,owner_auth_id,created_at) VALUES ('main','owner',?)").run(startedAt);
sql.exec("INSERT INTO exercises (id,name,muscle,description) VALUES ('bench','Panca piana','Petto','')");
const token=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
const ownerCookie='__Host-iron-google='+token;
const tokenHash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex');
sql.exec("UPDATE members SET google_subject='google-owner' WHERE id='owner'");
sql.prepare("INSERT INTO google_sessions (token_hash,member_id,expires_at,created_at,provider) VALUES (?,'owner',?,?,'google')")
  .run(tokenHash,Math.floor(Date.now()/1000)+3600,startedAt);

const promoteReception={action:'staff-role',memberId:'desk',expectedRole:'user',role:'reception'};
await send('trainer','/management',promoteReception,403);
await send('owner','/management',promoteReception);
assert.equal((await send('desk')).member.staff_role,'reception');
await send('desk','/management',{...promoteReception,memberId:'other'},403);
await send('desk','?expiredBlock=1',undefined,403);
await send('desk','?adminList=official',undefined,403);
await send('trainer','?adminList=members',undefined,403);
await send('trainer','?adminList=official');
assert.equal(sql.prepare("SELECT new_staff_role FROM member_access_audit WHERE subject_member_id='desk'").get().new_staff_role,'reception');
assert.equal((await send('trainer','/management?view=dashboard')).members,null);

const today=api.romeDate(),tomorrow=api.addCalendarDays(today,1);
const renewal={action:'renew-membership',id:crypto.randomUUID(),memberId:'athlete',subscriptionType:'Mensile',
  startsOn:today,endsOn:api.addCalendarDays(today,30),priceCents:4500,note:'Rinnovo presso il desk',
  correctsId:null,expectedLatestId:null};
await send('trainer','/management',renewal,403);
await send('desk','/management',renewal);
await send('desk','/management',renewal);
await send('desk','/management',{...renewal,priceCents:2},409);
const correction={...renewal,id:crypto.randomUUID(),priceCents:4200,correctsId:renewal.id,expectedLatestId:renewal.id};
await send('desk','/management',correction);
await send('desk','/management',correction);
await send('desk','/management',{...correction,id:crypto.randomUUID()},409);
const ledger=await send('desk','/management?view=memberships&member=athlete');
assert.deepEqual(ledger.periods.map(row=>[row.price_cents,row.corrected]),[[4200,0],[4500,1]]);
assert.ok(ledger.periods.every(row=>row.operator==='desk'));
assert.ok((await send('athlete','/management?view=memberships')).periods.every(row=>row.operator===null&&row.note===''));
await send('other','/management?view=memberships&member=athlete',undefined,403);

const notice={action:'publish-announcement',id:crypto.randomUUID(),title:'Orario estivo',body:'La palestra cambia orario.',
  category:'info',startsOn:today,endsOn:null};
await send('athlete','/management',notice,403);
await send('desk','/management',notice);
await send('desk','/management',{...notice,id:crypto.randomUUID(),startsOn:tomorrow,title:'In programma'});
const news='/management?view=announcements';
assert.deepEqual((await send('athlete',news)).announcements.map(row=>row.id),[notice.id]);
await send('athlete',news+'&manage=1',undefined,403);
await send('athlete','/management',{action:'read-announcement',id:notice.id});
assert.ok((await send('athlete',news)).announcements[0].read_at);
assert.equal((await send('other',news)).announcements[0].read_at,null);
await send('trainer','/management',{action:'archive-announcement',id:notice.id});
assert.equal((await send('athlete',news)).announcements.length,0);

const template={action:'workout',memberId:'athlete',official:true,description:'',
  items:[{exerciseId:'bench',sets:3,reps:'8',weight:null,notes:'',description:''}]};
const create=async title=>(await send('trainer','',{...template,title},201)).id;
const expired=await create('Dorso scaduta');
const soon=await create('Dorso in scadenza');
const later=await create('Dorso valida');
const archived=await create('Dorso archiviata');
const setExpiry=(id,expiresOn)=>send('trainer','',{action:'workout-expiry',id,expiresOn,expectedExpiry:null});
await send('athlete','',{action:'workout-expiry',id:expired,expiresOn:today,expectedExpiry:null},403);
await setExpiry(expired,api.addCalendarDays(today,-1));
await setExpiry(soon,api.addCalendarDays(today,7));
await setExpiry(later,api.addCalendarDays(today,8));
await setExpiry(archived,today);
await send('trainer','',{action:'workout-expiry',id:expired,expiresOn:today,expectedExpiry:null},409);
await send('trainer','',{action:'archive',id:archived,archived:true});
const filtered=async filter=>(await send('trainer','?adminList=official&query=dorso&workoutExpiry='+filter)).items.map(item=>item.id);
assert.deepEqual(new Set(await filtered('due')),new Set([expired,soon]));
assert.deepEqual(await filtered('expired'),[expired]);
assert.deepEqual(await filtered('soon'),[soon]);
assert.deepEqual((await send('trainer','/management?view=dashboard')).workoutExpiries,{expired:1,soon:1});
assert.ok((await send('athlete')).workouts.some(row=>row.id===expired&&row.expires_on));

const advanced={version:1,series:[{series:1,drops:[{reps:'12',load:{percent:-20}}]}]};
const saveTemplate={action:'template-save',id:crypto.randomUUID(),title:'Modello da assegnare',description:'',
  expectedRevision:null,items:[{...template.items[0],machineId:null,advanced}]};
await send('athlete','',saveTemplate,403);
await send('desk','?templates=1',undefined,403);
await send('desk','',saveTemplate,403);
const savedTemplate=await send('trainer','',saveTemplate);
assert.equal(savedTemplate.revision,1);
const assignment={action:'template-assign',id:savedTemplate.id,assignmentId:crypto.randomUUID(),expectedRevision:1,
  memberIds:['athlete','other']};
await send('trainer','',{...assignment,assignmentId:crypto.randomUUID(),memberIds:['athlete','absent']},409);
assert.equal(sql.prepare("SELECT count(*) n FROM workouts WHERE title=?").get(saveTemplate.title).n,0);
const firstAssignment=await send('owner','',assignment);
assert.equal(firstAssignment.count,2);
assert.deepEqual(await send('owner','',{...assignment,memberIds:['other','athlete']}),firstAssignment);
await send('owner','',{...assignment,memberIds:['other']},409);
await send('trainer','',{...saveTemplate,expectedRevision:1,items:saveTemplate.items.map(item=>({...item,advanced:null}))});
const assigned=(await send('athlete','?advanced=1')).items.find(item=>item.workout_id===assignment.assignmentId+':athlete');
assert.ok(assigned);
assert.deepEqual(JSON.parse(assigned.advanced_json),advanced);
assert.ok((await send('other','?advanced=1')).items.some(item=>item.workout_id===assignment.assignmentId+':other'));
assert.equal(sql.prepare("SELECT count(*) n FROM workouts WHERE title=?").get(saveTemplate.title).n,2);

const machine=await send('trainer','',{action:'machine',name:'Panca a leva',muscle:'Petto',status:'available'});
const machineWorkout=await send('trainer','',{...template,title:'Allenamento con alternativa',
  items:[{...template.items[0],machineId:machine.id,exerciseId:machine.exerciseId,weight:75}]},201);
const unavailable=await send('trainer','',{action:'machine-lifecycle',id:machine.id,expectedRevision:0,
  status:'out_of_service',alternativeExerciseId:'bench'});
assert.equal((await send('trainer','/management?view=dashboard')).machines.maintenance,1);
await send('trainer','',{action:'machine-lifecycle',id:machine.id,
  expectedRevision:unavailable.machine.availability_revision,status:'available'});
const queuedBegin={action:'session-start',sessionId:crypto.randomUUID(),workoutId:machineWorkout.id,workoutVersion:1,
  expectedMemberId:'athlete',startedAt:startedAt,operationId:crypto.randomUUID()};
const offlineChoice={itemId:machineWorkout.itemIds[0],exerciseId:'bench'};
await send('athlete','',{...queuedBegin,equipmentChoices:[{...offlineChoice,exerciseId:'cardio-bike'}]},409);
await send('athlete','',{...queuedBegin,equipmentChoices:[offlineChoice]},201);
await send('athlete','',{action:'entry',kind:'weight',sessionId:queuedBegin.sessionId,workoutId:machineWorkout.id,
  exerciseId:'bench',itemId:offlineChoice.itemId,seriesNumber:1,sets:1,reps:8,weight:25,date:today,
  expectedMemberId:'athlete',operationId:crypto.randomUUID()},201);
const history=(await send('athlete','?sessionDetail='+queuedBegin.sessionId)).session;
assert.deepEqual([history.plan[0].originalExerciseId,history.plan[0].exerciseId,history.plan[0].targetWeight],
  [machine.exerciseId,'bench',null]);
assert.equal(history.entries[0].exercise_id,'bench');

sql.close();
console.log('Permessi staff, rinnovi, comunicazioni, scadenze, modelli e alternative sincronizzate verificati.');
