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
    export {membersWithCoverage} from './lib/membership-coverage.ts';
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

// The invitation search belongs to reception, including older installed clients.
for(const list of ['invite','recipients']){
  const path='?adminList='+list+'&email=';
  await send('trainer',path+'athlete@example.test',undefined,403);
  const known=(await send('desk',path+'ATHLETE@example.test')).member;
  assert.equal(known.id,'athlete');
  assert.equal('subscription_type' in known,false);
  assert.equal((await send('desk',path+'new@example.test')).member,null);
}
await send('desk','?adminList=invite',undefined,400);
const recipients=(await send('trainer','?adminList=recipients&paged=1')).items;
assert.deepEqual(Object.keys(recipients[0]).sort(),['email','id','name','status']);

sql.exec("UPDATE members SET status='suspended' WHERE id='other'");
const activeList=await send('desk','?adminList=members&role=user&status=active');
assert.equal((await send('desk','/management?view=dashboard')).members.active,activeList.total);
assert.deepEqual(activeList.items.map(m=>m.id),['athlete']);
assert.equal((await send('desk','?adminList=members&role=user&status=suspended')).items[0].id,'other');
await send('desk','?adminList=members&status=unknown',undefined,400);
sql.exec("UPDATE members SET status='active' WHERE id='other'");

const today=api.romeDate(),tomorrow=api.addCalendarDays(today,1);
const renewal={action:'renew-membership',id:crypto.randomUUID(),memberId:'athlete',subscriptionType:'Mensile',
  startsOn:today,endsOn:api.addCalendarDays(today,30),priceCents:4500,note:'Rinnovo presso il desk',
  correctsId:null,expectedLatestId:null};
await send('trainer','/management',renewal,403);
for(const memberId of ['owner','trainer','desk']){
  const staffPeriod={...renewal,id:crypto.randomUUID(),memberId,priceCents:0};
  await send('desk','/management',staffPeriod,403);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM membership_periods WHERE member_id=?').get(memberId).n,0);
  await send('owner','/management',staffPeriod);
  await send('desk','/management',{...staffPeriod,id:crypto.randomUUID(),expectedLatestId:staffPeriod.id,correctsId:staffPeriod.id},403);
  if(memberId!=='desk')await send('desk','/management?view=memberships&member='+memberId,undefined,403);
  const [self]=(await send(memberId,'/management?view=memberships')).periods;
  assert.deepEqual([self.note,self.actor_id,self.operator],['',null,null]);
}
assert.equal((await send('owner','/management?view=memberships&member=trainer')).periods[0].note,renewal.note);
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

// Project the ledger at the civil day, even for an old profile whose stored
// end date was incorrectly set to the last future renewal.
const day=delta=>api.addCalendarDays(today,delta);
let lastId=null;
async function period(start,end,subscriptionType,correctsId=null){
  const payload={...renewal,id:crypto.randomUUID(),memberId:'other',subscriptionType,
    startsOn:day(start),endsOn:day(end),expectedLatestId:lastId,correctsId};
  await send('desk','/management',payload);
  lastId=payload.id;
  return lastId;
}
const coverageOn=delta=>sql.prepare('SELECT effective_expires_on AS expiry,effective_subscription_type AS plan,subscription_starts_on AS next FROM '+api.membersWithCoverage('id=?')).get(day(delta),'other');
await period(1,10,'Futuro');
assert.deepEqual({...coverageOn(0)},{expiry:null,plan:null,next:tomorrow});
assert.equal((await send('owner','?expiredBlock=1')).count,0);
await period(-30,-1,'Passato');
await period(2,3,'Sovrapposto');
const adjacent=await period(11,30,'Prosecuzione');
sql.prepare("UPDATE members SET subscription_expires_on=? WHERE id='other'").run(day(30));
assert.deepEqual({...coverageOn(0)},{expiry:day(-1),plan:'Passato',next:tomorrow});
assert.deepEqual({...coverageOn(1)},{expiry:day(30),plan:'Futuro',next:null});
assert.deepEqual({...coverageOn(11)},{expiry:day(30),plan:'Prosecuzione',next:null});
assert.deepEqual(await send('other','?access=1'),{memberId:'other',subscriptionExpiresOn:day(-1),subscriptionType:'Passato',subscriptionStartsOn:tomorrow});
assert.equal((await send('other')).member.subscription_expires_on,day(-1));
const expiredRoster=await send('desk','?adminList=members&role=user&subscriptionExpiry=expired');
assert.deepEqual(expiredRoster.items.map(m=>[m.id,m.subscription_starts_on]),[['other',tomorrow]]);
assert.equal(expiredRoster.total,1);
assert.equal((await send('desk','/management?view=dashboard')).members.memberships_expired,1);
assert.equal((await send('owner','?expiredBlock=1')).count,1);
assert.equal((await send('owner','',{action:'block-expired-members',expectedCount:1})).count,1);
assert.equal(sql.prepare("SELECT app_access_blocked FROM members WHERE id='other'").get().app_access_blocked,1);
sql.exec("UPDATE members SET app_access_blocked=0 WHERE id='other'");
const fixed=await period(12,30,'Rettifica',adjacent);
assert.deepEqual({...coverageOn(1)},{expiry:day(10),plan:'Futuro',next:day(12)});
await period(11,31,'Seconda rettifica',fixed);
await period(0,0,'Passaggio');
assert.equal((await send('other')).member.subscription_expires_on,day(31));
assert.equal((await send('owner','?expiredBlock=1')).count,0);
assert.equal((await send('desk','/management?view=dashboard')).members.memberships_expired,0);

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

// Identical timestamps deliberately force the last ID in the sort tuple to break ties.
const copyTemplate=sql.prepare(`INSERT INTO workout_templates
  SELECT ?,creator_id,?,description,program_json,revision,updated_at FROM workout_templates WHERE id=?`);
const publish=sql.prepare(`INSERT INTO gym_announcements (id,title,body,category,starts_on,created_by,created_at)
  VALUES (?,'Avviso','Test',?,?,'trainer',?)`);
for(let i=0;i<100;i++)copyTemplate.run(crypto.randomUUID(),'Modello '+i,savedTemplate.id);
for(let i=0;i<101;i++)publish.run(crypto.randomUUID(),i%3===0?'urgent':'news',today,startedAt);
async function readAllPages(user,path,field,sizes){
  let before=null;
  const items=[];
  for(const size of sizes){
    const page=await send(user,path+(before?'&before='+encodeURIComponent(before):''));
    assert.equal(page[field].length,size);
    items.push(...page[field]);
    before=page.next;
  }
  assert.equal(before,null);
  assert.equal(new Set(items.map(item=>item.id)).size,items.length);
  return items;
}
const templates=await readAllPages('trainer','?templates=1','templates',[100,1]);
assert.equal((await send('trainer','?templates='+templates.at(-1).id)).template.id,templates.at(-1).id);
const published=await readAllPages('athlete',news,'announcements',[30,30,30,11]);
assert.ok(published.slice(0,34).every(item=>item.category==='urgent'));
assert.ok(published.every(item=>item.starts_on===today&&!item.archived_at&&item.author===null));
const managed=await readAllPages('trainer',news+'&manage=1','announcements',[100,3]);
assert.ok(managed.some(item=>item.starts_on===tomorrow));
assert.ok(managed.some(item=>item.archived_at));
await send('athlete',news+'&manage=1',undefined,403);
await send('athlete',news+'&before=bad',undefined,400);
await send('trainer','?templates=1&before=[]',undefined,400);

sql.close();
console.log('Permessi staff, rinnovi, comunicazioni, scadenze, modelli e alternative sincronizzate verificati.');
