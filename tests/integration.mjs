import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,readdir,mkdir,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const esbuildFolder=(await readdir('node_modules/.pnpm')).find(x=>x.startsWith('esbuild@'));
const {build}=await import(pathToFileURL(resolve('node_modules/.pnpm',esbuildFolder,'node_modules/esbuild/lib/main.js')).href);
const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
for(const file of (await readdir('drizzle')).filter(x=>x.endsWith('.sql')).sort())db.exec(await readFile('drizzle/'+file,'utf8'));
let beforeAnnotationWrite;
class Statement{
 constructor(sql,params=[]){this.sql=sql;this.params=params;}
 bind(...params){return new Statement(this.sql,params);}
 async first(){await this.beforeWrite();return db.prepare(this.sql).get(...this.params)??null;}
 async all(){const result=db.prepare(this.sql).all(...this.params);return {success:true,results:result,meta:{changes:/^\s*SELECT/i.test(this.sql)?0:Number(db.prepare('SELECT changes() n').get().n)}};}
 async run(){await this.beforeWrite();const result=db.prepare(this.sql).run(...this.params);return {success:true,results:[],meta:{changes:Number(result.changes)}};}
 async beforeWrite(){
  if(beforeAnnotationWrite&&/INSERT INTO annotations/.test(this.sql)){
   const edit=beforeAnnotationWrite;
   beforeAnnotationWrite=undefined;
   await edit();
  }
 }
}
let queue=Promise.resolve();
globalThis.__gymTestEnv={DB:{prepare:sql=>new Statement(sql),batch:statements=>{const operation=queue.then(async()=>{db.exec('BEGIN');try{const results=[];for(const s of statements)results.push(await s.all());db.exec('COMMIT');return results;}catch(e){db.exec('ROLLBACK');throw e;}});queue=operation.catch(()=>{});return operation;}}};
await mkdir('.sites-runtime',{recursive:true});
const compiled=resolve('.sites-runtime/gym-integration-api.mjs');
await build({entryPoints:['app/api/gym/route.ts'],outfile:compiled,bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'silent',plugins:[{name:'test-d1',setup(b){b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'test'}));b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const env=globalThis.__gymTestEnv;',loader:'js'}));}}]});
const api=await import(pathToFileURL(compiled).href);
let checks=0;
const admin={id:'test-admin',email:'admin@example.test'},alice={id:'test-alice',email:'alice@example.test'},bob={id:'test-bob',email:'bob@example.test'},unknown={id:'test-unknown',email:'unknown@example.test'};
async function request(user,body,expected=200,memberId='',headers={}){
 const search=memberId.startsWith('?')?memberId:memberId?'?member='+memberId:'';
 const req=new Request('https://gym.test/api/gym'+search,{method:body?'POST':'GET',headers:{...(user?{'oai-authenticated-user-id':user.id,'oai-authenticated-user-email':user.email}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
 const response=await (body?api.POST(req):api.GET(req));const data=await response.json();assert.equal(response.status,expected,JSON.stringify(data));checks++;return data;
}
async function recentGoogleSession(memberId){
 globalThis.__gymTestEnv.GOOGLE_CLIENT_ID='123456789-test.apps.googleusercontent.com';
 db.prepare('UPDATE members SET google_subject=? WHERE id=?').run('google-'+memberId,memberId);
 const token=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
 const tokenHash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex');
 db.prepare("INSERT INTO google_sessions (token_hash,member_id,expires_at,created_at,provider) VALUES (?,?,?,?,'google')")
  .run(tokenHash,memberId,Math.floor(Date.now()/1000)+3600,new Date().toISOString());
 return {Cookie:'__Host-iron-google='+token,Origin:'https://gym.test'};
}
try{
 await request(null,null,401);let a=await request(admin,null);assert.equal(a.initialized,false);
 await request(admin,{action:'setup',name:'Amministratore test',examples:true},201);await request(admin,{action:'setup',name:'Secondo account',examples:false},409);
 a=await request(admin,null);assert.equal(a.exercises.length,27);assert.equal(a.exercises.find(e=>e.id==='chest').equipment,'machine');assert.equal(a.exercises.find(e=>e.id==='incline').equipment,'free');assert.ok(a.machines.some(m=>m.name==='Chest press inclinata'));assert.ok(a.items.filter(i=>['lat','legcurl'].includes(i.exercise_id)).every(i=>i.machine_id));assert.equal(a.workouts.length,2);assert.equal(a.entries.length,0);
 const warmupId='cardio-warmup';
 const warmupExercise=a.exercises.find(e=>e.id===warmupId);
 assert.deepEqual([warmupExercise.name,warmupExercise.muscle,warmupExercise.owner_id,warmupExercise.equipment],['Riscaldamento','Cardio',null,'free']);
 await request(admin,{action:'delete-exercise',id:warmupId},409);
 await request(unknown,null,403);
 await request(admin,{action:'member',name:'Atleta Alice',email:alice.email,role:'user',status:'active',subscription_type:'  Piano test  '});
 await request(admin,{action:'member',name:'Atleta Bob',email:bob.email,role:'user',status:'active'});
 let al=await request(alice,null),bo=await request(bob,null);assert.equal(al.member.role,'user');assert.equal(al.members.length,0);
 assert.equal(al.member.subscription_type,'Piano test');
 assert.equal(al.selectedMember.subscription_type,'Piano test');
 assert.equal(bo.member.subscription_type,null);
 assert.equal(al.member.has_profile_photo,0);
 assert.equal(al.selectedMember.has_profile_photo,undefined);
 const memberEdit={action:'member',id:al.member.id,name:al.member.name,email:alice.email,role:'user',status:'active'};
 const selectedAthlete=await request(admin,null,200,al.member.id);
 assert.equal(selectedAthlete.selectedMember.subscription_type,'Piano test');
 assert.equal(selectedAthlete.members.find(m=>m.id===al.member.id).subscription_type,'Piano test');
 assert.equal(selectedAthlete.members.find(m=>m.id===al.member.id).has_profile_photo,undefined);
 await request(alice,{...memberEdit,subscription_type:'Tentativo modifica'},403);
 await request(admin,{...memberEdit,subscription_type:'a'.repeat(81)},400);
 await request(admin,memberEdit);
 assert.equal((await request(alice,null)).member.subscription_type,'Piano test');
 await request(admin,{...memberEdit,subscription_type:'  Piano nuovo  '});
 assert.equal((await request(alice,null)).member.subscription_type,'Piano nuovo');
 await request(admin,{...memberEdit,subscription_type:'   '});
 assert.equal((await request(alice,null)).member.subscription_type,null);
 await request(admin,{...memberEdit,subscription_type:'Piano test'});
 await request(admin,{...memberEdit,subscription_type:null});
 assert.equal((await request(alice,null)).member.subscription_type,null);
 await request(alice,null,403,bo.member.id);
 await request(alice,{action:'member',name:'Tentativo',email:'other@example.test',role:'admin',status:'active'},403);
 const official={action:'workout',memberId:al.member.id,official:true,title:'Scheda trainer',description:'Test',items:[{exerciseId:'bench',sets:3,reps:'8–10',weight:40,notes:'Nota trainer',description:'Descrizione trainer'}]};
 await request(alice,official,403);const created=await request(admin,official,201);
 al=await request(alice,null);let w=al.workouts.find(w=>w.id===created.id),item=al.items.find(i=>i.workout_id===w.id);
 await request(alice,{...official,id:w.id,version:w.version,title:'Manomissione'},403);
 const initialAnnotation={action:'annotation',itemId:item.id,workoutId:w.id,exerciseId:'bench',annotationRevision:null,weight:42.5,note:'Nota atleta'};
 const savedAnnotation=await request(alice,{...initialAnnotation,expectedMemberId:al.member.id});
 assert.equal(savedAnnotation.annotation.note,initialAnnotation.note);
 assert.ok(savedAnnotation.annotation.revision);
 await request(alice,{...initialAnnotation,expectedMemberId:bo.member.id,annotationRevision:savedAnnotation.annotation.revision,weight:999},403);
 await request(bob,{...initialAnnotation,weight:999,note:'Tentativo di modifica'},403);
 al=await request(alice,null);assert.equal(al.annotations[0].weight,42.5);assert.equal(al.items[0].notes,'Nota trainer');assert.equal(al.entries.length,0);
 const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const log={action:'entry',exerciseId:'bench',workoutId:w.id,itemId:item.id,weight:45,reps:8,sets:3,note:'Progressione vera',date};
 await request(alice,{...log,date:'2026-02-30'},400);await request(alice,{...log,date:'2099-01-01'},400);await request(alice,{...log,weight:-1},400);await request(bob,log,403);
 const logAnnotationRevision=()=>db.prepare('SELECT revision FROM annotations WHERE member_id=? AND item_id=?').get(al.member.id,item.id).revision;
 await request(alice,{...log,annotationRevision:logAnnotationRevision()},201);
 await request(alice,{...log,annotationRevision:logAnnotationRevision(),weight:47.5},201);
 const edit={...official,id:w.id,version:w.version,items:[{...official.items[0],id:item.id,notes:'Nuova nota trainer',reps:'10–12'}]};await request(admin,edit);await request(admin,edit,409);
 al=await request(alice,null);assert.equal(al.entries.length,2);assert.equal(al.annotations[0].weight,47.5);assert.equal(al.items[0].notes,'Nuova nota trainer');
 const versioned=al.workouts.find(x=>x.id===w.id);
 const concurrent=[{...edit,version:versioned.version,title:'Versione A',items:[{...edit.items[0],notes:'Versione A'}]},{...edit,version:versioned.version,title:'Versione B',items:[{...edit.items[0],notes:'Versione B'}]}];
 const responses=await Promise.all(concurrent.map(body=>api.POST(new Request('https://gym.test/api/gym',{method:'POST',headers:{'oai-authenticated-user-id':admin.id,'oai-authenticated-user-email':admin.email,'Content-Type':'application/json'},body:JSON.stringify(body)}))));
 assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);checks++;
 const concurrentState=await request(alice,null);assert.equal(concurrentState.items.find(x=>x.id===item.id).notes,concurrentState.workouts.find(x=>x.id===w.id).title);checks++;
 await request(alice,{action:'archive',id:w.id,archived:true},403);await request(admin,{action:'archive',id:w.id,archived:true});al=await request(alice,null);assert.equal(al.workouts[0].archived,1);assert.equal(al.entries.length,2);
 await request(alice,log,403);await request(admin,{action:'archive',id:w.id,archived:false});
 const personal=await request(alice,{...official,official:false,title:'Scheda personale'},201);await request(bob,{action:'archive',id:personal.id,archived:true},403);await request(admin,{action:'archive',id:personal.id,archived:true},403);
 const custom=await request(alice,{action:'exercise',name:'Esercizio personale',muscle:'Gambe',description:'Test',shared:false},201);bo=await request(bob,null);assert.equal(bo.exercises.some(e=>e.id===custom.id),false);
 await request(bob,{action:'entry',exerciseId:custom.id,workoutId:null,weight:10,reps:8,sets:1,note:'',date},403);
 await request(alice,{action:'entry',exerciseId:custom.id,workoutId:null,weight:0,reps:15,sets:2,note:'Corpo libero',date},201);
 al=await request(alice,null);const entry=al.entries.find(e=>e.weight===47.5);await request(bob,{action:'delete-entry',id:entry.id},403);await request(alice,{action:'delete-entry',id:entry.id});al=await request(alice,null);assert.equal(Math.max(...al.entries.filter(e=>e.exercise_id==='bench').map(e=>e.weight)),45);
 await request(alice,{action:'machine',name:'Pressa',muscle:'Gambe',description:'',status:'available'},403);
 await request(admin,{action:'machine',name:'Pressa',muscle:'Gambe',description:'Macchinario palestra',status:'available'});
 let inventory=await request(admin,null);const machine=inventory.machines.find(m=>m.description==='Macchinario palestra');const initialMachineCount=inventory.machines.length;assert.equal(machine.name,'Pressa');
 al=await request(alice,null);assert.equal(al.machines.find(m=>m.id===machine.id).name,'Pressa');
 await request(alice,{action:'delete-machine',id:machine.id},403);
 const machineWorkout={...official,official:false,title:'Scheda con macchinario',items:[{...official.items[0],exerciseId:machine.exercise_id,machineId:machine.id}]};
 const machinePersonal=await request(alice,machineWorkout,201);
 al=await request(alice,null);let personalMachineItem=al.items.find(i=>i.workout_id===machinePersonal.id);assert.equal(personalMachineItem.machine_id,machine.id);assert.equal(personalMachineItem.machine_name,'Pressa');
 const machineOfficial=await request(admin,{...machineWorkout,official:true,title:'Macchinario assegnato'},201);
 al=await request(alice,null);assert.equal(al.items.find(i=>i.workout_id===machineOfficial.id).machine_id,machine.id);
 await request(alice,{...machineWorkout,id:machineOfficial.id,version:1,official:true,items:[{...machineWorkout.items[0],id:al.items.find(i=>i.workout_id===machineOfficial.id).id,machineId:null}]},403);
 await request(alice,{...machineWorkout,items:[{...machineWorkout.items[0],machineId:'inesistente'}]},400);
 let machinePersonalVersion=al.workouts.find(w=>w.id===machinePersonal.id).version;
 await request(alice,{...machineWorkout,id:machinePersonal.id,version:machinePersonalVersion,items:[{...machineWorkout.items[0],machineId:undefined,id:personalMachineItem.id}]});
 al=await request(alice,null);assert.equal(al.items.find(i=>i.id===personalMachineItem.id).machine_id,machine.id);
 await request(alice,{action:'machine',id:machine.id,name:'Tentativo',muscle:'Core',description:'',status:'available'},403);
 await request(admin,{action:'machine',id:machine.id,name:'Pressa 45°',muscle:'Quadricipiti',description:'',status:'maintenance'});
 inventory=await request(admin,null);assert.equal(inventory.machines.find(m=>m.id===machine.id).status,'maintenance');
 await request(alice,machineWorkout,400);
 al=await request(alice,null);machinePersonalVersion=al.workouts.find(w=>w.id===machinePersonal.id).version;
 await request(alice,{...machineWorkout,id:machinePersonal.id,version:machinePersonalVersion,items:[{...machineWorkout.items[0],id:personalMachineItem.id}]});
 al=await request(alice,null);assert.equal(al.items.find(i=>i.id===personalMachineItem.id).machine_name,'Pressa 45°');
 const alternateMachineExercise=await request(admin,{action:'exercise',name:'Squat con due manubri',muscle:'Gambe',shared:true},201);
 const equipmentChange={action:'machine-lifecycle',id:machine.id,status:'retired',
  expectedRevision:inventory.machines.find(m=>m.id===machine.id).availability_revision,
  alternativeExerciseId:alternateMachineExercise.id,notes:'Verbale interno di dismissione'};
 await request(alice,equipmentChange,403);
 // The sheet update above did not change the equipment revision.
 await request(admin,equipmentChange);
 await request(admin,equipmentChange,409);
 inventory=await request(admin,null);
 assert.equal(inventory.machines.length,initialMachineCount);
 assert.equal(inventory.machines.find(m=>m.id===machine.id).status,'retired');
 assert.equal(inventory.machines.find(m=>m.id===machine.id).alternative_exercise_id,alternateMachineExercise.id);
 al=await request(alice,null);
 assert.equal(al.items.find(i=>i.id===personalMachineItem.id).machine_id,machine.id);
 assert.equal(al.items.find(i=>i.id===personalMachineItem.id).machine_name,'Pressa 45°');
 assert.ok(al.workouts.some(w=>w.id===machinePersonal.id));
 assert.ok(!JSON.stringify(al.machines).includes('Verbale interno'));
 await request(alice,null,403,'?machineHistory='+machine.id);
 const machineAudit=await request(admin,null,200,'?machineHistory='+machine.id);
 assert.equal(machineAudit.interventions[0].notes,'Verbale interno di dismissione');
 assert.equal(machineAudit.interventions[0].alternative_name,'Squat con due manubri');
 const formerMachineVersion=al.workouts.find(w=>w.id===machinePersonal.id).version;
 await request(alice,{...machineWorkout,id:machinePersonal.id,version:formerMachineVersion,
  items:[{...machineWorkout.items[0],id:personalMachineItem.id,sets:4}]});
 const officialMachineItem=al.items.find(i=>i.workout_id===machineOfficial.id);
 const retiredVariant=await request(alice,{...machineWorkout,variantOfWorkoutId:machineOfficial.id,operationId:crypto.randomUUID(),expectedMemberId:al.member.id,
  items:[{...machineWorkout.items[0],sourceItemId:officialMachineItem.id,machineId:machine.id}]},201);
 al=await request(alice,null);
 assert.equal(al.items.find(i=>i.workout_id===retiredVariant.id).machine_id,machine.id);
 assert.equal(al.items.find(i=>i.workout_id===retiredVariant.id).machine_name,'Pressa 45°');
 await request(alice,{...machineWorkout,items:[{...machineWorkout.items[0],machineId:null}]},400);
 const retiredMachineSeries={action:'entry',kind:'weight',operationId:crypto.randomUUID(),expectedMemberId:al.member.id,workoutId:machineOfficial.id,
  itemId:officialMachineItem.id,exerciseId:machine.exercise_id,seriesNumber:1,sets:1,reps:8,weight:55,date};
 await request(alice,retiredMachineSeries,201);
 await request(alice,retiredMachineSeries,201);
 assert.equal((await request(alice,null)).entries.filter(entry=>entry.workout_item_id===officialMachineItem.id&&entry.weight===55).length,1);
 const substituteLog={action:'entry',kind:'weight',operationId:crypto.randomUUID(),expectedMemberId:al.member.id,
  workoutId:machineOfficial.id,itemId:officialMachineItem.id,exerciseId:alternateMachineExercise.id,sets:3,reps:8,weight:16,date};
 await request(alice,{...substituteLog,exerciseId:'bench'},400);
 const substitute=await request(alice,substituteLog,201);
 const afterSubstitute=await request(alice,null);
 assert.equal(afterSubstitute.entries.find(entry=>entry.id===substitute.id).exercise_id,alternateMachineExercise.id);
 assert.ok(!afterSubstitute.annotations.some(annotation=>annotation.item_id===officialMachineItem.id));
 // A machine is chosen directly and cannot be paired with an unrelated free exercise.
 const chest=al.machines.find(m=>m.exercise_id==='chest'),rowing=al.machines.find(m=>m.name==='Rowing');
 await request(alice,{...machineWorkout,items:[{...official.items[0],exerciseId:'bench',machineId:chest.id}]},400);
 await request(alice,{...machineWorkout,items:[{...official.items[0],exerciseId:'chest',machineId:null}]},400);
 await request(alice,{...machineWorkout,items:[{...official.items[0],exerciseId:rowing.exercise_id,machineId:rowing.id}]},201);
 await request(admin,{action:'exercise',id:'chest',name:'Chest press',muscle:'Petto',shared:true},409);
 await request(admin,{action:'delete-exercise',id:'chest'},409);
 // Admin templates are shared; personal values and new fields are private and persist across sheets.
 const template=[{id:'seat',label:'Seduta',type:'number',value:'3'},{id:'support',label:'Appoggio',type:'number',value:''}];
 await request(admin,{action:'machine',id:rowing.id,name:rowing.name,muscle:rowing.muscle,description:rowing.description,status:'available',settings:template});
 await request(alice,{action:'machine',id:rowing.id,name:rowing.name,muscle:rowing.muscle,status:'available',settings:[]},403);
 let personalSettings=await request(alice,{action:'machine-settings',machineId:rowing.id,version:0,fields:[{...template[0],value:'5'},template[1],{id:'personal-mono',label:'Mono',type:'boolean',value:'yes'}]});
 assert.equal(personalSettings.settings.version,1);
 al=await request(alice,null);assert.equal(al.machineSettings.find(s=>s.machine_id===rowing.id).fields.find(f=>f.id==='seat').value,'5');
 assert.equal(al.machineSettings.find(s=>s.machine_id===rowing.id).fields.find(f=>f.id==='personal-mono').value,'yes');
 assert.equal(al.machineSettings.find(s=>s.machine_id===rowing.id).fields.some(f=>f.id==='support'),false); // untouched defaults keep inheriting
 assert.equal(al.machines.find(m=>m.id===rowing.id).settings[0].value,'3');
 bo=await request(bob,null);assert.equal(bo.machineSettings.length,0);assert.equal(bo.machines.find(m=>m.id===rowing.id).settings.some(f=>f.id==='personal-mono'),false);
 await request(bob,{action:'machine-settings',memberId:al.member.id,machineId:rowing.id,version:1,fields:[]},403);
 await request(admin,{action:'machine-settings',memberId:al.member.id,machineId:rowing.id,version:1,fields:[]},403);
 await request(admin,{action:'machine',id:rowing.id,name:rowing.name,muscle:rowing.muscle,description:rowing.description,status:'available',settings:[{...template[0],value:'4'},template[1]]});
 al=await request(alice,null);assert.equal(al.machineSettings.find(s=>s.machine_id===rowing.id).fields.find(f=>f.id==='seat').value,'5');assert.equal(al.machines.find(m=>m.id===rowing.id).settings[0].value,'4');
 const adminTarget=await request(admin,null,200,al.member.id);
 assert.deepEqual(adminTarget.machineSettings,[]);
 assert.deepEqual(adminTarget.annotations,[]);
 assert.deepEqual(adminTarget.entries,[]);
 assert.equal(adminTarget.items.find(i=>i.workout_id===created.id).target_weight,40);
 assert.equal(adminTarget.items.find(i=>i.workout_id===personal.id).target_weight,null);
 assert.equal(adminTarget.machines.find(m=>m.id===rowing.id).settings[0].value,'4');
 assert.equal(adminTarget.members.find(m=>m.id===al.member.id).entry_count,al.entries.length);
 await request(alice,{action:'machine-settings',machineId:rowing.id,version:0,fields:[]},409);
 await request(alice,{action:'machine-settings',machineId:rowing.id,version:1,fields:[{...template[0],value:'abc'}]},400);
 await request(alice,{action:'machine-settings',machineId:rowing.id,version:1,fields:[{id:'personal-mono',label:'Mono',type:'boolean',value:'perhaps'}]},400);
 await request(alice,{action:'machine-settings',machineId:rowing.id,version:1,fields:[{id:'unreserved-id',label:'Mono',type:'boolean',value:'yes'}]},400);
 await request(alice,{action:'machine-settings',machineId:'missing',version:0,fields:[]},404);
 await request(admin,{action:'machine',id:rowing.id,name:rowing.name,muscle:rowing.muscle,status:'available',settings:[{id:'a',label:'Seduta',type:'number',value:''},{id:'b',label:'seduta',type:'number',value:''}]},400);
 // Two simultaneous saves cannot silently overwrite one another.
 const settingsResponses=await Promise.all(['no','yes'].map(value=>api.POST(new Request('https://gym.test/api/gym',{method:'POST',headers:{'oai-authenticated-user-id':alice.id,'oai-authenticated-user-email':alice.email,'Content-Type':'application/json'},body:JSON.stringify({action:'machine-settings',machineId:rowing.id,version:1,fields:[{...template[0],value:'5'},{id:'personal-mono',label:'Mono',type:'boolean',value}]})}))));
 assert.deepEqual(settingsResponses.map(r=>r.status).sort(),[200,409]);checks++;
 // Every setting is optional, including a deliberately cleared default and an empty personal value.
 await request(alice,{action:'machine-settings',machineId:rowing.id,version:2,fields:[{...template[0],value:''},{id:'personal-mono',label:'Mono',type:'boolean',value:''}]});
 al=await request(alice,null);assert.equal(al.machineSettings.find(s=>s.machine_id===rowing.id).fields.find(f=>f.id==='seat').value,'');
 await request(alice,{action:'machine-settings',machineId:chest.id,version:0,fields:[]});
 await request(admin,{action:'delete-machine',id:chest.id});al=await request(alice,null);
 assert.equal(al.machineSettings.some(s=>s.machine_id===chest.id),true);
 assert.equal(al.exercises.find(e=>e.id==='chest').archived,1);
 const retiredChest=al.machines.find(m=>m.id===chest.id);
 assert.equal(retiredChest.status,'retired');
 await request(admin,{action:'machine-lifecycle',id:chest.id,status:'available',expectedRevision:retiredChest.availability_revision});
 al=await request(alice,null);
 assert.equal(al.machines.find(m=>m.id===chest.id).status,'available');
 assert.equal(al.exercises.find(e=>e.id==='chest').archived,0);
 // Updated equipment templates preserve prior personal values without raising the new-field quota.
 const transitionTemplate=[{id:'seat',label:'Seduta',type:'number',value:'3'},{id:'support',label:'Appoggio',type:'number',value:''}];
 const transitionBody={action:'machine',name:'Macchina con modello variabile',muscle:'Core',status:'available',settings:transitionTemplate};
 const transitioning=await request(admin,transitionBody);
 const personalFields=Array.from({length:24},(_,i)=>({id:`personal-test-${i}`,label:`Personale ${i}`,type:'text',value:''}));
 const oldFields=[{...transitionTemplate[0],value:'8'},{...transitionTemplate[1],value:'6'},...personalFields];
 const saveTransition={action:'machine-settings',machineId:transitioning.id,version:0,fields:oldFields};
 await request(alice,saveTransition);
 const newDefault={...transitionTemplate[0],type:'boolean',value:'yes'};
 await request(admin,{...transitionBody,id:transitioning.id,settings:[newDefault]});
 await request(alice,{...saveTransition,version:1},409);
 const reconciled=[newDefault,...personalFields,{...oldFields[0],id:'personal-seat',label:'Seduta (precedente)'},{...oldFields[1],id:'personal-support'}];
 const reconciledSave=await request(alice,{...saveTransition,version:1,fields:reconciled});
 assert.deepEqual(reconciledSave.settings.fields,reconciled.slice(1));
 await request(alice,{...saveTransition,version:2,fields:reconciled});
 await request(alice,{...saveTransition,version:3,fields:[...reconciled,{id:'personal-extra',label:'Extra',type:'text',value:''}]},400);
 const originalRun=Statement.prototype.run;
 const nextDefault={...newDefault,value:'no'};
 Statement.prototype.run=async function(){
  if(this.sql.startsWith('INSERT INTO machine_settings')){
   Statement.prototype.run=originalRun;
   await request(admin,{...transitionBody,id:transitioning.id,settings:[nextDefault]});
  }
  return originalRun.call(this);
 };
 try{await request(alice,{...saveTransition,version:3,fields:reconciled},409);}
 finally{Statement.prototype.run=originalRun;}
 assert.equal((await request(alice,null)).machineSettings.find(s=>s.machine_id===transitioning.id).version,3);
 const settingsTemplateKey=async field=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([[field.id,field.label,field.type,field.value]])))).toString('hex');
 await request(alice,{...saveTransition,version:3,fields:reconciled,templateKey:await settingsTemplateKey(newDefault)},409);
 await request(alice,{...saveTransition,version:3,fields:[nextDefault,...reconciled.slice(1)],templateKey:await settingsTemplateKey(nextDefault)});
 const interleaveMachineBatch=async(before,during)=>{
  const adapter=globalThis.__gymTestEnv.DB,batch=adapter.batch;
  adapter.batch=async statements=>{adapter.batch=batch;await before();return batch(statements);};
  try{return await during();}finally{adapter.batch=batch;}
 };
 const retiringTarget=await request(admin,{action:'exercise',name:'Collegamento ritirato',muscle:'Core',shared:true},201);
 await interleaveMachineBatch(()=>request(admin,{action:'delete-exercise',id:retiringTarget.id}),
  ()=>request(admin,{...transitionBody,id:transitioning.id,name:'Collegamento ritirato'},409));
 const unchangedMachine=(await request(admin,null)).machines.find(m=>m.id===transitioning.id);
 assert.equal(unchangedMachine.exercise_id,transitioning.exerciseId);
 const relinkTarget=await request(admin,{action:'exercise',name:'Nuovo collegamento',muscle:'Core',shared:true},201);
 await interleaveMachineBatch(()=>request(admin,{...transitionBody,id:transitioning.id,name:'Nuovo collegamento'}),
  ()=>request(admin,{action:'delete-machine',id:transitioning.id},409));
 const relinked=await request(admin,null);
 assert.equal(relinked.machines.find(m=>m.id===transitioning.id).exercise_id,relinkTarget.id);
 assert.equal(relinked.exercises.find(e=>e.id===relinkTarget.id).archived,0);
 await request(admin,{action:'delete-machine',id:transitioning.id});
 assert.equal((await request(admin,null)).exercises.find(e=>e.id===relinkTarget.id).archived,1);
 await request(alice,{action:'exercise',id:'bench',name:'Tentativo',muscle:'Petto',shared:false},403);
 await request(admin,{action:'exercise',id:'bench',name:'Panca piana',muscle:'Petto',description:'Indicazioni trainer',shared:true});
 const shared=await request(admin,{action:'exercise',name:'Nuovo condiviso',muscle:'Core',shared:true},201);
 await request(alice,{action:'delete-exercise',id:shared.id},403);
 const sharedPrescription={...official.items[0],exerciseId:shared.id};
 const existingShared=await request(admin,{...official,title:'Con esercizio da ritirare',items:[sharedPrescription]},201);
 const historicalShared={action:'entry',kind:'weight',exerciseId:shared.id,workoutId:existingShared.id,
  itemId:existingShared.itemIds[0],weight:22,reps:8,sets:1,date};
 const oldRecord=await request(alice,historicalShared,201);
 await request(admin,{action:'delete-exercise',id:shared.id});
 al=await request(alice,null);
 assert.equal(al.exercises.find(exercise=>exercise.id===shared.id).archived,1);
 assert.ok(al.items.some(item=>item.id===existingShared.itemIds[0]&&item.exercise_id===shared.id));
 assert.ok(al.entries.some(entry=>entry.id===oldRecord.id&&entry.weight===22));
 await request(alice,{...historicalShared,operationId:crypto.randomUUID(),expectedMemberId:al.member.id,seriesNumber:2,weight:24},201);
 await request(bob,{...historicalShared,workoutId:null,itemId:undefined},403);
 await request(admin,{...official,memberId:bo.member.id,title:'Non assegnabile',items:[sharedPrescription]},400);
 await request(admin,{...official,id:existingShared.id,version:1,title:'Con esercizio conservato',
  items:[{...sharedPrescription,id:existingShared.itemIds[0]},sharedPrescription]},400);
 await request(admin,{...official,id:existingShared.id,version:1,title:'Con esercizio conservato',
  items:[{...sharedPrescription,id:existingShared.itemIds[0],sets:2}]});
 const noLongerAssigned=await request(alice,{...historicalShared,operationId:crypto.randomUUID(),expectedMemberId:al.member.id,seriesNumber:3},400);
 assert.equal(noLongerAssigned.code,'workout_assignment_removed');
 await request(admin,{action:'exercise',id:custom.id,name:'Personale altrui',muscle:'Core',shared:true},403);
 for(const kind of ['stretch','contraction','cardio'])await request(alice,{action:'entry',kind,exerciseId:kind==='cardio'?'cardio-run':'bench',workoutId:null,weight:0,reps:1,sets:2,note:'',date,duration:kind==='cardio'?1800:45,distance:kind==='cardio'?5:null},201);
 al=await request(alice,null);assert.equal(al.entries.find(e=>e.kind==='cardio').distance,5);assert.equal(al.entries.find(e=>e.kind==='stretch').duration,45);
 await request(alice,{action:'entry',kind:'stretch',exerciseId:'bench',workoutId:null,weight:0,reps:1,sets:1,date,duration:0},400);
 await request(alice,{action:'entry',kind:'contraction',exerciseId:'bench',workoutId:null,weight:0,reps:1,sets:1,date,duration:30,distance:1},400);
 await request(bob,{action:'entry',kind:'cardio',exerciseId:custom.id,workoutId:null,weight:0,reps:1,sets:1,date,duration:600},403);
 // Duplicate identity includes normalized name, group, and description.
 await request(alice,{action:'exercise',name:' Esercizio   PERSONALE ',muscle:'gambe',description:'test'},409);
 await request(alice,{action:'exercise',name:'Panca piana',muscle:'Petto',description:'Indicazioni trainer'},409);
 await request(alice,{action:'exercise',name:'Esercizio personale',muscle:'Core',description:'Test'},201);
 await request(alice,{action:'exercise',name:'Esercizio personale',muscle:'Gambe',description:'Variante diversa'},201);
 await request(bob,{action:'exercise',name:'Esercizio personale',muscle:'Gambe',description:'Test'},201);
 const duplicateBody={action:'exercise',name:'Concorrenza duplicati',muscle:'Core',description:'Unica variante'};
 const duplicateResponses=await Promise.all([1,2].map(()=>api.POST(new Request('https://gym.test/api/gym',{method:'POST',headers:{'oai-authenticated-user-id':alice.id,'oai-authenticated-user-email':alice.email,'Content-Type':'application/json'},body:JSON.stringify(duplicateBody)}))));
 assert.deepEqual(duplicateResponses.map(r=>r.status).sort(),[201,409]);checks++;
 al=await request(alice,null);assert.equal(al.exercises.filter(e=>e.name===duplicateBody.name).length,1);
 await request(admin,{action:'exercise',name:'Catalogo unico',muscle:'Core',description:'Palestra',shared:true},201);
 await request(admin,{action:'exercise',name:'catalogo UNICO',muscle:'Core',description:' palestra ',shared:true},409);
 await request(admin,{action:'exercise',id:'bench',name:'Catalogo unico',muscle:'Core',description:'Palestra',shared:true},409);
 const cardioLog={action:'entry',kind:'cardio',exerciseId:'cardio-treadmill',workoutId:null,weight:77,reps:1,sets:1,note:'Velocità macchinario',date,duration:900,speed:8.5};
 await request(alice,cardioLog,201);al=await request(alice,null);assert.equal(al.entries.find(e=>e.note==='Velocità macchinario').speed,8.5);
 const adminCardio=(await request(admin,null,200,al.member.id)).entries.find(e=>e.exercise_id===cardioLog.exerciseId);
 assert.equal(adminCardio.speed,8.5);
 assert.equal(adminCardio.weight,0);
 assert.equal(adminCardio.note,'');
 await request(alice,{...cardioLog,speed:-1},400);
 await request(alice,{...cardioLog,kind:'weight',speed:8},400);
 await request(alice,{...cardioLog,speed:0},400);
 // Removing a personal exercise keeps its existing workout and history.
 const savedWorkout=await request(alice,{...official,official:false,title:'Scheda con esercizio personale',items:[{...official.items[0],exerciseId:custom.id}]},201);
 await request(bob,{action:'delete-exercise',id:custom.id},403);
 await request(admin,{action:'delete-exercise',id:custom.id},403);
 await request(alice,{action:'delete-exercise',id:custom.id});
 al=await request(alice,null);assert.equal(al.exercises.find(e=>e.id===custom.id).archived,1);assert.ok(al.entries.some(e=>e.exercise_id===custom.id));assert.ok(al.items.some(i=>i.exercise_id===custom.id));
 await request(alice,{...official,official:false,title:'Nuova con esercizio eliminato',items:[{...official.items[0],exerciseId:custom.id}]},400);
 const saved=al.workouts.find(w=>w.id===savedWorkout.id),savedItem=al.items.find(i=>i.workout_id===saved.id);
 await request(alice,{...official,official:false,id:saved.id,version:saved.version,title:'Scheda mantenuta',items:[{...official.items[0],id:savedItem.id,exerciseId:custom.id}]});

 // The client keeps a single UUID and payload until the server acknowledges it.
 const queuedWorkout = {...official, official:false, expectedMemberId:al.member.id,
   title:'Scheda offline', operationId:crypto.randomUUID()};
 const [createdOffline, replayedCreate] = await Promise.all([
   request(alice,queuedWorkout,201), request(alice,queuedWorkout,201)
 ]);
 assert.equal(createdOffline.id,queuedWorkout.operationId);
 assert.equal(createdOffline.itemIds.length,1);
 assert.equal(createdOffline.version,1);
 assert.deepEqual(replayedCreate,createdOffline);
 await request(alice,{...queuedWorkout,title:'Altro contenuto'},409);
 const updateOffline = {...queuedWorkout,id:createdOffline.id,version:1,
   items:[{...queuedWorkout.items[0],id:createdOffline.itemIds[0],reps:'4'}],
   operationId:crypto.randomUUID()};
 const [updatedOnce, updatedTwice] = await Promise.all([
   request(alice,updateOffline), request(alice,updateOffline)
 ]);
 assert.deepEqual(updatedOnce,updatedTwice);
 assert.equal(updatedOnce.version,2);
 assert.deepEqual(updatedOnce.itemIds,createdOffline.itemIds);
 const staleKey = crypto.randomUUID();
 await request(alice,{...updateOffline,operationId:staleKey},409);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM gym_operations WHERE operation_id=?').get(staleKey).n,0);
 assert.deepEqual(await request(alice,queuedWorkout,201),createdOffline);

 const queuedEntry = {...log,expectedMemberId:al.member.id,workoutId:createdOffline.id,
   itemId:createdOffline.itemIds[0],operationId:crypto.randomUUID(),note:'Registrazione offline'};
 const [registered, replayedEntry] = await Promise.all([
   request(alice,queuedEntry,201), request(alice,queuedEntry,201)
 ]);
 assert.deepEqual(registered,replayedEntry);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM entries WHERE note=?').get(queuedEntry.note).n,1);
 assert.equal(db.prepare('SELECT workout_item_id FROM entries WHERE id=?').get(registered.id).workout_item_id,queuedEntry.itemId);
 await request(alice,{...queuedEntry,weight:80},409);
 const timed = {...queuedEntry,operationId:crypto.randomUUID(),kind:'timed_set',
   weight:0,reps:1,sets:1,note:'',seriesNumber:2,duration:12.4};
 const [lap, replayedLap] = await Promise.all([request(alice,timed,201),request(alice,timed,201)]);
 assert.deepEqual(lap,replayedLap);
 assert.deepEqual({...db.prepare('SELECT kind,workout_item_id,series_number,duration FROM entries WHERE id=?').get(lap.id)},
   {kind:'timed_set',workout_item_id:timed.itemId,series_number:2,duration:12.4});
 assert.equal(db.prepare('SELECT weight FROM annotations WHERE member_id=? AND item_id=?').get(al.member.id,timed.itemId).weight,queuedEntry.weight);
 await request(alice,{...timed,operationId:crypto.randomUUID(),seriesNumber:4},409);
 await request(alice,{...timed,operationId:crypto.randomUUID(),seriesNumber:undefined},400);
 await request(bob,{...timed,operationId:crypto.randomUUID(),expectedMemberId:bo.member.id},403);
 await request(alice,{...timed,duration:15},409);
 const rename = {action:'rename-time',expectedMemberId:al.member.id,lapId:timed.operationId,
   operationId:crypto.randomUUID(),name:' Parziale in bici '};
 await request(alice,{...rename,name:'   '},400);
 await request(bob,{...rename,expectedMemberId:bo.member.id},409);
 const [named,replayedName] = await Promise.all([request(alice,rename),request(alice,rename)]);
 assert.deepEqual(named,{ok:true,id:lap.id});
 assert.deepEqual(replayedName,named);
 await request(alice,{...rename,name:'Nome in conflitto'},409);
 await request(alice,{...rename,operationId:crypto.randomUUID(),name:'Secondo nome'});
 assert.deepEqual(await request(alice,rename),named);
 assert.equal(db.prepare('SELECT note FROM entries WHERE id=?').get(lap.id).note,'Secondo nome');
 // A sheet may be archived, or its series reduced, while a device is offline.
 // Rejected writes leave no receipt and the same lap can be retried if restored.
 const pendingLap={...timed,operationId:crypto.randomUUID()};
 await request(alice,{action:'archive',id:timed.workoutId,archived:true});
 await request(alice,pendingLap,409);
 assert.deepEqual(await request(alice,timed,201),lap);
 await request(alice,{action:'archive',id:timed.workoutId,archived:false});
 const binding=globalThis.__gymTestEnv.DB;
 const originalBatch=binding.batch;
 binding.batch=statements=>{
   db.prepare('UPDATE workout_items SET sets=1 WHERE id=?').run(timed.itemId);
   return originalBatch(statements);
 };
 try{await request(alice,pendingLap,409);}finally{binding.batch=originalBatch;}
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM gym_operations WHERE member_id=? AND operation_id=?').get(al.member.id,pendingLap.operationId).n,0);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM entries WHERE kind='timed_set' AND workout_id=?").get(timed.workoutId).n,1);
 db.prepare('UPDATE workout_items SET sets=3 WHERE id=?').run(timed.itemId);
 const recoveredLap=await request(alice,pendingLap,201);
 assert.deepEqual(await request(alice,pendingLap,201),recoveredLap);
 checks++;

 const collisionId = crypto.randomUUID();
 const postCollision = weight => api.POST(new Request('https://gym.test/api/gym', {
   method:'POST', headers:{'Content-Type':'application/json','oai-authenticated-user-id':alice.id,
     'oai-authenticated-user-email':alice.email},
   body:JSON.stringify({...queuedEntry,weight,operationId:collisionId,annotationRevision:queuedEntry.operationId,note:'collisione concorrente'})
 }));
 const collision = await Promise.all([postCollision(32),postCollision(64)]);
 assert.deepEqual(collision.map(r=>r.status).sort(),[201,409]);
 const committedEntries=db.prepare('SELECT weight FROM entries WHERE note=?').all('collisione concorrente');
 assert.equal(committedEntries.length,1);
 assert.equal(db.prepare('SELECT weight FROM annotations WHERE member_id=? AND item_id=?')
   .get(al.member.id,createdOffline.itemIds[0]).weight,committedEntries[0].weight);
 checks++;

 const persistedAnnotation=()=>({...db.prepare('SELECT weight,note,updated_at,revision,source_entry_id,weight_updated_at FROM annotations WHERE member_id=? AND item_id=?')
  .get(al.member.id,queuedEntry.itemId)});
 const automatic=persistedAnnotation();
 assert.equal(automatic.revision,collisionId);
 assert.equal(automatic.updated_at,db.prepare('SELECT created_at FROM entries WHERE id=?').get(automatic.source_entry_id).created_at);
 assert.equal(automatic.weight_updated_at,automatic.updated_at);
 db.prepare('UPDATE annotations SET weight_updated_at=NULL WHERE member_id=? AND item_id=?').run(al.member.id,queuedEntry.itemId);
 const noteOnly={action:'annotation',itemId:queuedEntry.itemId,exerciseId:'bench',workoutId:createdOffline.id,
  annotationRevision:automatic.revision,weight:automatic.weight,note:'Appunto aggiornato senza cambiare peso'};
 const annotated=await request(alice,noteOnly);
 const amended=persistedAnnotation();
 assert.equal(amended.weight_updated_at,automatic.updated_at);
 assert.equal(amended.source_entry_id,automatic.source_entry_id);
 assert.equal(amended.note,noteOnly.note);
 assert.notEqual(amended.revision,automatic.revision);
 assert.equal(annotated.id,queuedEntry.itemId);
 assert.deepEqual(await request(alice,{...noteOnly,note:' '+noteOnly.note+' '}),annotated);
 assert.deepEqual(persistedAnnotation(),amended,'a legacy retry keeps the original revision and load provenance');
 // Existing annotations can predate explicit source and revision tracking.
 db.prepare(`UPDATE annotations SET weight_updated_at=NULL,source_entry_id=NULL,revision=NULL,note=?,updated_at=?
  WHERE member_id=? AND item_id=?`).run(automatic.note,automatic.updated_at,al.member.id,queuedEntry.itemId);
 await request(alice,{...noteOnly,annotationRevision:automatic.updated_at});
 const repaired=persistedAnnotation();
 assert.equal(repaired.source_entry_id,automatic.source_entry_id);
 assert.equal(repaired.weight_updated_at,automatic.updated_at);
 const annotationRequest={action:'annotation',itemId:queuedEntry.itemId,exerciseId:'bench',workoutId:createdOffline.id,
  annotationRevision:repaired.revision,weight:81,note:'Appunto aggiornato da un secondo dispositivo'};
 await request(alice,annotationRequest);
 const manual=persistedAnnotation();
 assert.equal(manual.source_entry_id,null);
 assert.equal(manual.weight_updated_at,manual.updated_at);
 const staleAnnotation=await request(alice,{...annotationRequest,note:'Modulo rimasto aperto'},409);
 assert.deepEqual(staleAnnotation.currentAnnotation,{member_id:al.member.id,item_id:queuedEntry.itemId,...manual});
 await request(alice,{action:'annotation',itemId:queuedEntry.itemId,weight:12,note:'Modulo della versione precedente'},409);
 const delayed={...queuedEntry,annotationRevision:automatic.revision,operationId:crypto.randomUUID()};
 const delayedReceipt=await request(alice,delayed,201);
 assert.equal(db.prepare('SELECT note FROM entries WHERE id=?').get(delayedReceipt.id).note,delayed.note);
 assert.deepEqual(await request(alice,delayed,201),delayedReceipt);
 await request(alice,{...delayed,annotationRevision:undefined,operationId:crypto.randomUUID()},201);
 await request(alice,{...delayed,annotationRevision:undefined,operationId:undefined},201);
 assert.deepEqual(persistedAnnotation(),manual);

 const queuedAnnotation={...annotationRequest,annotationRevision:manual.revision,weight:null,note:'  Appunti offline  ',
  operationId:crypto.randomUUID(),expectedMemberId:al.member.id};
 await request(alice,{...queuedAnnotation,expectedMemberId:undefined},400);
 await request(alice,{...queuedAnnotation,operationId:'non-un-uuid'},400);
 const wrongAnnotationAccount=await request(bob,queuedAnnotation,403);
 assert.equal(wrongAnnotationAccount.code,'account_changed');
 const otherAnnotation=await request(bob,{...queuedAnnotation,expectedMemberId:bo.member.id},403);
 assert.equal(otherAnnotation.currentAnnotation,undefined);
 const annotationReceipts=await Promise.all([
  request(alice,queuedAnnotation),request(alice,queuedAnnotation),
 ]);
 const confirmedAnnotation=annotationReceipts[0];
 assert.deepEqual(annotationReceipts[1],confirmedAnnotation);
 assert.equal(confirmedAnnotation.id,queuedEntry.itemId);
 assert.equal(confirmedAnnotation.annotation.revision,queuedAnnotation.operationId);
 assert.equal(confirmedAnnotation.annotation.weight,null);
 assert.equal(confirmedAnnotation.annotation.note,'Appunti offline');
 assert.deepEqual(await request(alice,{...queuedAnnotation,operationId:crypto.randomUUID()}),confirmedAnnotation);
 assert.deepEqual(await request(alice,{...queuedAnnotation,annotationRevision:queuedAnnotation.operationId}),confirmedAnnotation);
 await request(alice,{...queuedAnnotation,annotationRevision:queuedAnnotation.operationId,note:'UUID già usato'},409);
 const rejectedAnnotation=await request(alice,{...queuedAnnotation,operationId:crypto.randomUUID(),note:'Valori differenti'},409);
 assert.deepEqual(rejectedAnnotation.currentAnnotation,confirmedAnnotation.annotation);
 assert.deepEqual(persistedAnnotation(),{
  weight:null,note:'Appunti offline',revision:queuedAnnotation.operationId,source_entry_id:null,
  updated_at:confirmedAnnotation.annotation.updated_at,weight_updated_at:confirmedAnnotation.annotation.weight_updated_at,
 });

 const guardedSheet=await request(admin,{...official,title:'Scheda per modifica concorrente'},201);
 const guardedItem=guardedSheet.itemIds[0];
 const guardedEntry={...queuedEntry,workoutId:guardedSheet.id,itemId:guardedItem,operationId:crypto.randomUUID(),annotationRevision:null};
 const trainerChangesExercise={...official,id:guardedSheet.id,version:guardedSheet.version,items:[{...official.items[0],id:guardedItem,exerciseId:'squat'}]};
 binding.batch=async statements=>{
  binding.batch=originalBatch;
  await request(admin,trainerChangesExercise);
  return originalBatch(statements);
 };
 try{await request(alice,guardedEntry,409);}finally{binding.batch=originalBatch;}
 assert.equal(db.prepare('SELECT COUNT(*) n FROM entries WHERE workout_id=?').get(guardedSheet.id).n,0);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM gym_operations WHERE operation_id=?').get(guardedEntry.operationId).n,0);
 const oldForm={action:'annotation',itemId:guardedItem,exerciseId:'squat',workoutId:guardedSheet.id,annotationRevision:null,weight:43,note:'Vecchia form'};
 const removedAnnotation=await request(alice,{...oldForm,annotationRevision:crypto.randomUUID()},409);
 assert.equal(removedAnnotation.currentAnnotation,null);
 beforeAnnotationWrite=()=>request(admin,{action:'archive',id:guardedSheet.id,archived:true});
 const archivedAnnotation=await request(alice,oldForm,409);
 assert.equal(archivedAnnotation.currentAnnotation,undefined);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM annotations WHERE item_id=?').get(guardedItem).n,0);

 await request(alice,{...queuedEntry,operationId:'non-un-uuid'},400);
 await request(alice,{...queuedEntry,expectedMemberId:undefined},400);
 const wrongMember = await request(bob,queuedEntry,403);
 assert.equal(wrongMember.code,'account_changed');
 await request(bob,{...queuedWorkout,expectedMemberId:bo.member.id,memberId:bo.member.id},409);
 await request(bob,queuedWorkout,403);
 await request(alice,{action:'delete-entry',id:registered.id});
 assert.deepEqual(await request(alice,queuedEntry,201),registered);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM entries WHERE id=?').get(registered.id).n,0);
 // Unrelated accounts may choose the same operation key for independent entries.
 await request(bob,{...queuedEntry,expectedMemberId:bo.member.id,workoutId:null,itemId:undefined},201);

 const originalSheet=(await request(alice,null)).workouts.find(sheet=>sheet.id===w.id);
 const variantRequest={...official,official:false,variantOfWorkoutId:w.id,useDefaultVariantTitle:true,
   expectedMemberId:al.member.id,title:'Variante 1 - '+originalSheet.title,operationId:crypto.randomUUID(),
   items:[{...official.items[0],weight:45,reps:'6–8'},{...official.items[0],exerciseId:'squat',weight:30}]};
 await request(alice,{...variantRequest,operationId:undefined},400);
 await request(alice,{...variantRequest,official:true},403);
 await request(alice,{...variantRequest,variantOfWorkoutId:personal.id},404);
 await request(bob,{...variantRequest,expectedMemberId:bo.member.id,memberId:bo.member.id},404);
 await request(alice,{...variantRequest,items:[{...variantRequest.items[0],id:item.id}]},400);

 // Each distinct create gets the next ordinal, and retrying an operation keeps the same sheet and item IDs.
 const [variantA,variantB,variantReplay]=await Promise.all([
   request(alice,variantRequest,201),
   request(alice,{...variantRequest,operationId:crypto.randomUUID()},201),
   request(alice,variantRequest,201),
 ]);
 assert.deepEqual(variantA,variantReplay);
 const variantsState=await request(alice,null);
 const variants=variantsState.workouts.filter(sheet=>sheet.variant_of_workout_id===w.id).sort((a,b)=>a.variant_number-b.variant_number);
 assert.deepEqual(variants.map(sheet=>[sheet.variant_number,sheet.title,sheet.official]),[
   [1,'Variante 1 - '+originalSheet.title,0],
   [2,'Variante 2 - '+originalSheet.title,0],
 ]);
 assert.deepEqual(new Set(variants.map(sheet=>sheet.id)),new Set([variantA.id,variantB.id]));
 assert.deepEqual(variantsState.items.filter(row=>row.workout_id===variantA.id)
   .map(row=>[row.id,row.exercise_id,row.position,row.target_weight]),[
   [variantA.itemIds[0],'bench',0,45],[variantA.itemIds[1],'squat',1,30],
 ]);
 assert.deepEqual(variantsState.workouts.find(sheet=>sheet.id===w.id),originalSheet);
 assert.equal(variantsState.annotations.some(annotation=>variantA.itemIds.includes(annotation.item_id)),false);
 assert.equal(variantsState.entries.some(entry=>entry.workout_id===variantA.id),false);

 const variantEdit={...variantRequest,id:variantA.id,version:variantA.version,variantOfWorkoutId:undefined,
   useDefaultVariantTitle:undefined,title:'Variante rinominata',operationId:crypto.randomUUID(),
   items:variantRequest.items.map((row,index)=>({...row,id:variantA.itemIds[index]})).reverse()};
 await request(alice,{...variantEdit,variantOfWorkoutId:w.id},400);
 await request(alice,variantEdit);
 const editedVariant=(await request(alice,null)).workouts.find(sheet=>sheet.id===variantA.id);
 assert.equal(editedVariant.variant_of_workout_id,w.id);
 assert.equal(editedVariant.title,'Variante rinominata');
 await request(alice,{action:'archive',id:variantA.id,archived:true});
 const thirdRequest={...variantRequest,operationId:crypto.randomUUID(),title:'Titolo a scelta',useDefaultVariantTitle:false};
 const third=await request(alice,thirdRequest,201);
 const thirdSheet=(await request(alice,null)).workouts.find(sheet=>sheet.id===third.id);
 assert.equal(thirdSheet.variant_number,3);
 assert.equal(thirdSheet.title,'Titolo a scelta');

 const archiveRace={...variantRequest,operationId:crypto.randomUUID()};
 binding.batch=statements=>{
   db.prepare('UPDATE workouts SET archived=1 WHERE id=?').run(w.id);
   return originalBatch(statements);
 };
 try{await request(alice,archiveRace,409);}finally{binding.batch=originalBatch;}
 assert.equal(db.prepare('SELECT COUNT(*) n FROM workouts WHERE id=?').get(archiveRace.operationId).n,0);
 await request(alice,archiveRace,404);
 assert.deepEqual(await request(alice,variantRequest,201),variantA);

 const memberInsert=db.prepare('INSERT INTO members(id,name,email,role,status,created_at,subscription_type) VALUES (?,?,?,?,?,?,?)');
 const officialInsert=db.prepare('INSERT INTO workouts(id,member_id,creator_id,title,official,archived,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)');
 const equalTime='2024-01-01T10:00:00.000Z';
 for(let index=0;index<46;index++){
  const suffix=String(index).padStart(2,'0'),fixtureId='page-member-'+suffix;
  memberInsert.run(fixtureId,index===1?'ÀTLETA SPECIAL':'Atleta pagina '+suffix,'pagina'+suffix+'@example.test','user',
   index===45?'suspended':'active',equalTime,index===2?'Piano 100%':'Piano storico');
  officialInsert.run('page-official-'+suffix,fixtureId,a.member.id,'Scheda paginata '+suffix,1,index===45?1:0,equalTime,equalTime);
 }
 async function administration(params,user=admin,status=200){
  const headers=user?{'oai-authenticated-user-id':user.id,'oai-authenticated-user-email':user.email}:{};
  const response=await api.GET(new Request('https://gym.test/api/gym?'+new URLSearchParams(params),{headers}));
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data));
  assert.match(response.headers.get('cache-control'),/no-store/);
  return data;
 }
 const dashboard=await administration({compact:'1',admin:'1'});
 assert.equal(dashboard.members.length,5);
 assert.equal(dashboard.adminWorkouts.length,3);
 assert.ok(dashboard.adminWorkouts.every(row=>!row.archived));
 assert.deepEqual(dashboard.adminSummary,{
  activeMembers:db.prepare("SELECT COUNT(*) n FROM members WHERE status='active'").get().n,
  activeOfficialWorkouts:db.prepare('SELECT COUNT(*) n FROM workouts WHERE official=1 AND archived=0').get().n,
  entries:db.prepare('SELECT COUNT(*) n FROM entries').get().n,
 });
 const compactAthlete=await administration({compact:'1',admin:'1'},alice);
 assert.deepEqual(compactAthlete.members,[]);
 assert.equal(compactAthlete.adminSummary,undefined);
 const legacyDashboard=await administration({});
 assert.ok(legacyDashboard.members.length>40&&legacyDashboard.adminWorkouts.length>40);
 for(const [adminList,legacyRows] of [['members',legacyDashboard.members],['official',legacyDashboard.adminWorkouts.filter(row=>!row.archived)]]){
  const firstPage=await administration({adminList});
  assert.equal(firstPage.items.length,40);
  assert.equal(firstPage.total,legacyRows.length);
  const secondPage=await administration({adminList,beforeTime:firstPage.next.time,beforeId:firstPage.next.id});
  assert.equal(secondPage.next,null);
  assert.deepEqual([...firstPage.items,...secondPage.items].map(row=>row.id),legacyRows.map(row=>row.id));
 }
 const archivedOfficial=await administration({adminList:'official',archived:'1',query:'paginata'});
 assert.deepEqual(archivedOfficial.items.map(row=>row.id),['page-official-45']);
 const byTitleOrName=await administration({adminList:'official',query:'àtleta special'});
 assert.deepEqual(byTitleOrName.items.map(row=>row.id),['page-official-01']);
 const bySubscription=await administration({adminList:'members',query:'100%'});
 assert.deepEqual(bySubscription.items.map(row=>row.id),['page-member-02']);
 const {recipients}=await administration({adminList:'recipients'});
 assert.ok(recipients.length>40&&recipients.every(row=>row.status==='active'));
 assert.deepEqual(Object.keys(recipients[0]).sort(),['email','id','name','status']);
 const recipientPage=await administration({adminList:'recipients',paged:'1'});
 assert.equal(recipientPage.items.length,40);
 const recipientNext=await administration({adminList:'recipients',paged:'1',beforeTime:recipientPage.next.time,beforeId:recipientPage.next.id});
 assert.equal(recipientNext.next,null);
 assert.deepEqual([...recipientPage.items,...recipientNext.items],recipients);
 const recipientOutsideFirst=recipientNext.items[0];
 const recipientSearch=await administration({adminList:'recipients',paged:'1',query:recipientOutsideFirst.email.toUpperCase()});
 assert.deepEqual(recipientSearch.items,[recipientOutsideFirst]);
 const recipientNameSearch=await administration({adminList:'recipients',paged:'1',query:'àtleta special'});
 assert.deepEqual(recipientNameSearch.items.map(row=>row.id),['page-member-01']);
 const recipientLookup=await administration({adminList:'recipients',email:'  PAGINA45@example.test '});
 assert.equal(recipientLookup.member.id,'page-member-45');
 assert.equal(recipientLookup.member.status,'suspended');
 assert.equal((await administration({adminList:'recipients',email:'missing@example.test'})).member,null);
 await administration({adminList:'members',beforeTime:equalTime},admin,400);
 await administration({adminList:'official'},alice,403);
 await administration({adminList:'recipients'},alice,403);
 await administration({adminList:'members'},null,401);
 checks++;

 const editableWorkout=await request(alice,{...official,official:false,title:'Scheda per correggere una registrazione',
  items:[{...official.items[0],exerciseId:'incline'}]},201);
 const editableItem=editableWorkout.itemIds[0];
 const editableLog={...log,exerciseId:'incline',workoutId:editableWorkout.id,itemId:editableItem,weight:550,note:'Prestazione da correggere'};
 const editableWeight=await request(alice,editableLog,201);
 await request(alice,{...editableLog,itemId:undefined,weight:90},201);
 const editableSeries=await request(alice,{...editableLog,expectedMemberId:al.member.id,operationId:crypto.randomUUID(),
  weight:45,sets:1,seriesNumber:2,note:'Serie registrata dal cronometro'},201);
 const readEntry=id=>({...db.prepare('SELECT * FROM entries WHERE id=?').get(id)});
 const readReference=()=>({...db.prepare('SELECT * FROM annotations WHERE member_id=? AND item_id=?').get(al.member.id,editableItem)});
 const originalEntry=readEntry(editableWeight.id);
 const reference=readReference();
 assert.equal(reference.source_entry_id,editableWeight.id);
 await request(alice,{action:'annotation',itemId:editableItem,workoutId:editableWorkout.id,exerciseId:'incline',
  annotationRevision:reference.revision,weight:550,note:'Appunto distinto dallo storico'});
 await request(alice,{action:'archive',id:editableWorkout.id,archived:true});
 const weightEdit={action:'edit-entry',id:editableWeight.id,kind:'weight',
  expected:{weight:550,reps:8,sets:3,note:editableLog.note},changes:{weight:55,reps:9,sets:3,note:'Carico corretto'}};
 await request(null,weightEdit,401);
 await request(bob,weightEdit,404);
 await request(admin,weightEdit,404);
 await request(alice,{...weightEdit,changes:{...weightEdit.changes,weight:-1}},400);
 await request(alice,weightEdit);
 const correctedReference=readReference();
 assert.deepEqual(readEntry(editableWeight.id),{...originalEntry,...weightEdit.changes});
 assert.equal(correctedReference.weight,55);
 assert.equal(correctedReference.note,'Appunto distinto dallo storico');
 assert.equal(correctedReference.weight_updated_at,reference.weight_updated_at);
 assert.equal(correctedReference.source_entry_id,editableWeight.id);
 await request(alice,weightEdit);
 assert.deepEqual(readReference(),correctedReference);
 await request(alice,{...weightEdit,changes:{...weightEdit.changes,weight:60}},409);
 const readHistory=async exercise=>{
  const response=await api.GET(new Request('https://gym.test/api/gym?history=1&exercise='+exercise,{
   headers:{'oai-authenticated-user-id':alice.id,'oai-authenticated-user-email':alice.email},
  }));
  assert.equal(response.status,200);
  return response.json();
 };
 const correctedHistory=await readHistory('incline');
 assert.equal(correctedHistory.record.weight,90);
 assert.deepEqual(correctedHistory.weightDays,[{performed_at:date,weight:90}]);
 assert.equal(correctedHistory.entries.find(e=>e.id===editableWeight.id).workout_id,editableWorkout.id);
 await request(alice,{...weightEdit,id:lap.id},404);
 const seriesBefore=readEntry(editableSeries.id);
 const seriesEdit={...weightEdit,id:editableSeries.id,
  expected:{weight:45,reps:8,sets:1,note:seriesBefore.note},changes:{weight:49,reps:10,sets:1,note:seriesBefore.note}};
 await request(alice,{...seriesEdit,changes:{...seriesEdit.changes,sets:2}},409);
 await request(alice,seriesEdit);
 assert.deepEqual(readEntry(editableSeries.id),{...seriesBefore,...seriesEdit.changes});
 assert.equal(seriesBefore.series_number,2);
 assert.deepEqual(readReference(),correctedReference);

 const cardioEditId=db.prepare("SELECT id FROM entries WHERE note='Velocità macchinario'").get().id;
 const cardioBefore=readEntry(cardioEditId);
 const cardioEdit={action:'edit-entry',id:cardioEditId,kind:'cardio',
  expected:{duration:900,distance:null,speed:8.5,note:cardioBefore.note},
  changes:{duration:1050,distance:2.5,speed:null,note:' Velocità ricalcolata '},date:'2020-01-01',workoutId:editableWorkout.id};
 await request(alice,cardioEdit);
 const correctedCardio=(await readHistory('cardio-treadmill')).cardioEntries.find(e=>e.id===cardioEditId);
 assert.deepEqual(correctedCardio,{...cardioBefore,...cardioEdit.changes,note:'Velocità ricalcolata'});
 const warmupItem={exerciseId:warmupId,sets:1,reps:'7,5 min',weight:null};
 const warmupWorkout={action:'workout',memberId:al.member.id,official:false,title:'Scheda con riscaldamento',items:[warmupItem]};
 await request(alice,{...warmupWorkout,items:[{...warmupItem,sets:3}]},400);
 const savedWarmup=await request(alice,warmupWorkout,201);
 const warmupItemId=savedWarmup.itemIds[0];
 assert.deepEqual({...db.prepare('SELECT sets,reps,target_weight FROM workout_items WHERE id=?').get(warmupItemId)},
  {sets:1,reps:'7.5 min',target_weight:null});
 const warmupRegistration={action:'entry',exerciseId:warmupId,workoutId:null,kind:'cardio',
  weight:0,reps:1,sets:1,duration:450,distance:null,speed:null,note:'',date};
 for(const change of [{kind:'weight'},{kind:'timed_set'},{duration:null},{distance:1},{speed:5},{sets:2},{reps:8},{weight:20}]){
  await request(alice,{...warmupRegistration,...change},400);
 }
 const freeWarmup=await request(alice,warmupRegistration,201);
 const warmupFromSheet={...warmupRegistration,workoutId:savedWarmup.id,itemId:warmupItemId};
 const plannedWarmup=await request(alice,warmupFromSheet,201);
 assert.equal(readEntry(plannedWarmup.id).workout_item_id,warmupItemId);
 await request(alice,{action:'annotation',itemId:warmupItemId,workoutId:savedWarmup.id,exerciseId:warmupId,
  annotationRevision:null,weight:20,note:''},400);
 const warmupTimer={...warmupFromSheet,seriesNumber:1,duration:330,operationId:crypto.randomUUID(),expectedMemberId:al.member.id};
 await request(alice,{...warmupTimer,seriesNumber:2},400);
 const timerWarmup=await request(alice,warmupTimer,201);
 assert.equal(timerWarmup.id,'serie:'+al.member.id+':'+warmupTimer.operationId);
 assert.deepEqual(await request(alice,warmupTimer,201),timerWarmup);
 assert.equal(readEntry(timerWarmup.id).series_number,1);
 const warmupEdit={action:'edit-entry',id:freeWarmup.id,kind:'cardio',
  expected:{duration:450,distance:null,speed:null,note:''},changes:{duration:480,distance:null,speed:null,note:''}};
 await request(alice,{...warmupEdit,changes:{...warmupEdit.changes,speed:5}},400);
 await request(alice,warmupEdit);
 const warmupHistory=await readHistory(warmupId);
 assert.equal(warmupHistory.record,null);
 assert.deepEqual(warmupHistory.weightDays,[]);
 assert.deepEqual(warmupHistory.cardioEntries.map(e=>e.duration).sort((a,b)=>a-b),[330,450,480]);
 assert.ok(warmupHistory.cardioEntries.every(e=>e.distance===null&&e.speed===null));
 const adminStepUp=await recentGoogleSession(a.member.id);
 const dateOffset=days=>new Date(Date.parse(date+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
 const roster=async (query='',headers=adminStepUp,expected=200)=>{
  const response=await api.GET(new Request('https://gym.test/api/gym?adminList=members&'+query,{headers}));
  assert.equal(response.status,expected);
  return response.json();
 };
 const access=async (headers,status=200)=>{
  const response=await api.GET(new Request('https://gym.test/api/gym?access=1',{headers}));
  assert.equal(response.status,status);
  return response.json();
 };
 const aliceAuth=await recentGoogleSession(al.member.id);
 const lifecycle={...memberEdit,subscription_expires_on:dateOffset(-1),medical_certificate_expires_on:dateOffset(30),
  badge_code:'  T-001  ',badge_active:false};
 await request(null,{...lifecycle,subscription_expires_on:'2026-02-29'},400,'',adminStepUp);
 await request(null,lifecycle,200,'',adminStepUp);
 const ownMembership=(await request(null,null,200,'',aliceAuth)).member;
 assert.equal(ownMembership.subscription_expires_on,lifecycle.subscription_expires_on);
 assert.equal(ownMembership.medical_certificate_expires_on,lifecycle.medical_certificate_expires_on);
 assert.equal(ownMembership.app_access_blocked,0,'expiry alone allows access');
 assert.equal(ownMembership.badge_code,undefined,'badge code is restricted to staff');
 assert.deepEqual(await access(aliceAuth),{memberId:al.member.id,subscriptionExpiresOn:lifecycle.subscription_expires_on});
 const staffPage=await roster('subscriptionExpiry=expired&medicalExpiry=soon&badge=inactive&role=user&query=t-001');
 assert.equal(staffPage.total,1);
 assert.equal(staffPage.items[0].badge_code,'T-001');
 assert.equal(staffPage.items[0].badge_active,0);
 assert.equal((await roster('medicalExpiry=valid')).items.some(member=>member.id===al.member.id),false);
 await roster('',aliceAuth,403);
 const bobEdit={action:'member',id:bo.member.id,name:'Atleta Bob',email:bob.email,role:'user',status:'active'};
 await request(null,{...bobEdit,badge_code:'t-001'},409,'',adminStepUp);
 await request(null,{...bobEdit,subscription_expires_on:date,medical_certificate_expires_on:dateOffset(31)},200,'',adminStepUp);
 assert.deepEqual((await roster('subscriptionExpiry=soon&medicalExpiry=valid&badge=missing')).items.map(member=>member.id),[bo.member.id]);
 const memberPatch={action:'member',id:al.member.id,expected:{
  name:memberEdit.name,email:memberEdit.email,role:'user',status:'active',
  subscription_type:null,subscription_expires_on:lifecycle.subscription_expires_on,
  medical_certificate_expires_on:lifecycle.medical_certificate_expires_on,
  badge_code:'T-001',badge_active:false,app_access_blocked:false,
 }};
 const nextExpiry=dateOffset(45);
 await request(null,{action:'member',id:al.member.id,changes:{subscription_expires_on:nextExpiry}},400,'',adminStepUp);
 await Promise.all([
  request(null,{...memberPatch,changes:{subscription_expires_on:nextExpiry}},200,'',adminStepUp),
  request(null,{...memberPatch,changes:{badge_code:'T-002'}},200,'',adminStepUp),
 ]);
 const updatedRoster=(await roster('query=t-002')).items[0];
 assert.deepEqual([updatedRoster.subscription_expires_on,updatedRoster.badge_code,updatedRoster.badge_active],
  [nextExpiry,'T-002',0],'independent renewal and badge edits both commit');
 const staleRenewal=await request(null,{...memberPatch,changes:{subscription_expires_on:dateOffset(20)}},409,'',adminStepUp);
 assert.equal(staleRenewal.code,'member_changed');
 const staleBadge=await request(null,{...memberPatch,changes:{badge_active:true}},409,'',adminStepUp);
 assert.equal(staleBadge.code,'member_changed','the old status checkbox cannot affect a reassigned badge');
 const freshRenewal={...memberPatch,expected:{...memberPatch.expected,subscription_expires_on:nextExpiry}};
 binding.batch=async statements=>{
  if(statements.some(statement=>statement.sql.includes('UPDATE members SET subscription_expires_on='))){
   db.prepare('UPDATE members SET subscription_expires_on=? WHERE id=?').run(dateOffset(46),al.member.id);
  }
  return originalBatch(statements);
 };
 try{
  assert.equal((await request(null,{...freshRenewal,changes:{subscription_expires_on:dateOffset(90)}},409,'',adminStepUp)).code,'member_changed');
  assert.equal((await access(aliceAuth)).subscriptionExpiresOn,dateOffset(46),'D1 checks the expected date in the same write');
 }finally{binding.batch=originalBatch;}
 await request(null,lifecycle,200,'',adminStepUp);
 binding.batch=async statements=>{
  if(statements.some(statement=>statement.sql.includes('UPDATE members SET name='))){
   db.prepare('UPDATE members SET subscription_expires_on=? WHERE id=?').run(dateOffset(45),al.member.id);
  }
  return originalBatch(statements);
 };
 try{
  await request(null,{...memberEdit,subscription_expires_on:dateOffset(7)},409,'',adminStepUp);
  assert.equal((await access(aliceAuth)).subscriptionExpiresOn,dateOffset(45));
 }finally{binding.batch=originalBatch;}
 await request(null,{...memberEdit,app_access_blocked:true},200,'',adminStepUp);
 assert.equal((await access(aliceAuth,403)).code,'app_access_blocked');
 assert.equal((await request(alice,null,403)).code,'app_access_blocked');
 assert.equal((await request(null,{action:'delete-entry',id:editableWeight.id},403,'',aliceAuth)).code,'app_access_blocked');
 const blockedPage=await roster('appAccess=blocked');
 assert.deepEqual(blockedPage.items.map(member=>[member.id,member.status]),[[al.member.id,'active']]);
 assert.deepEqual({...db.prepare('SELECT previous_app_access_blocked,new_app_access_blocked FROM member_access_audit WHERE subject_member_id=?').get(al.member.id)},
  {previous_app_access_blocked:0,new_app_access_blocked:1});
 await request(null,memberEdit,200,'',adminStepUp);
 assert.equal((await access(aliceAuth,403)).code,'app_access_blocked','legacy edit preserves the manual flag');
 await request(null,{...memberEdit,badge_code:null,app_access_blocked:false},200,'',adminStepUp);
 assert.equal((await access(aliceAuth)).memberId,al.member.id);
 await request(null,{...bobEdit,badge_code:'t-001'},200,'',adminStepUp);
 await request(null,{action:'member',id:bo.member.id,name:'Atleta Bob',email:bob.email,role:'user',status:'suspended'},200,'',adminStepUp);await request(bob,null,403);await request(bob,{action:'exercise',name:'Tentativo',muscle:'Core'},403);
 const secondAdmin=await request(null,{action:'member',name:'Secondo amministratore',email:'secondadmin@example.test',role:'admin',status:'active'},200,'',adminStepUp);
 const secondStepUp=await recentGoogleSession(secondAdmin.id);
 const secondProfile={action:'member',id:secondAdmin.id,name:'Secondo amministratore',email:'secondadmin@example.test',role:'admin',status:'active'};
 await request(null,{...secondProfile,app_access_blocked:true},403,'',secondStepUp);
 await request(null,{...secondProfile,app_access_blocked:true},200,'',adminStepUp);
 assert.equal((await access(secondStepUp,403)).code,'app_access_blocked');
 await request(null,{...secondProfile,app_access_blocked:false},200,'',adminStepUp);
 const bulkRows=[
  {id:'expiry-subscription',subscription:dateOffset(-1),medical:null},
  {id:'expiry-certificate',subscription:null,medical:dateOffset(-1)},
  {id:'expiry-both',subscription:dateOffset(-1),medical:dateOffset(-1),status:'suspended'},
  {id:'expiry-today',subscription:date,medical:date},
  {id:'expiry-future',subscription:dateOffset(1),medical:dateOffset(7)},
  {id:'expiry-missing',subscription:null,medical:null},
  {id:'expiry-invalid',subscription:'0000-01-01',medical:'2026-02-31'},
  {id:'expiry-admin',subscription:dateOffset(-1),medical:dateOffset(-1),role:'admin'},
  {id:'expiry-already-blocked',subscription:dateOffset(-1),medical:null,blocked:1},
 ];
 const insertBulkFixture=db.prepare(`INSERT INTO members
  (id,name,email,role,status,created_at,subscription_expires_on,medical_certificate_expires_on,app_access_blocked)
  VALUES (?,?,?,?,?,?,?,?,?)`);
 for(const row of bulkRows){
  insertBulkFixture.run(row.id,row.id,row.id+'@example.test',row.role??'user',row.status??'active',
   date,row.subscription,row.medical,row.blocked??0);
 }
 const expiryPreview=async(headers,status=200)=>{
  const response=await api.GET(new Request('https://gym.test/api/gym?expiredBlock=1&query=missing',{headers}));
  assert.equal(response.status,status);
  return response.json();
 };
 assert.deepEqual(await expiryPreview(adminStepUp),{count:3},'preview ignores roster filters');
 await expiryPreview(aliceAuth,403);
 const bulkBlock={action:'block-expired-members',expectedCount:3};
 await request(null,bulkBlock,403,'',aliceAuth);
 await request(admin,bulkBlock,403);
 await request(null,{...bulkBlock,expectedCount:0},400,'',adminStepUp);
 await request(null,{...bulkBlock,expectedCount:2},409,'',adminStepUp);
 assert.deepEqual(await expiryPreview(adminStepUp),{count:3},'stale count leaves every flag untouched');
 const performBulkBlock=()=>api.POST(new Request('https://gym.test/api/gym',{method:'POST',
  headers:{...adminStepUp,'Content-Type':'application/json'},body:JSON.stringify(bulkBlock)}));
 binding.batch=async statements=>{
  if(statements.some(statement=>statement.sql.includes('UPDATE members SET app_access_blocked=1 WHERE'))){
   db.prepare("UPDATE members SET app_access_blocked=1 WHERE id=?").run(a.member.id);
  }
  return originalBatch(statements);
 };
 try{
  assert.equal((await performBulkBlock()).status,409,'permission loss at batch time cancels the action');
 }finally{
  binding.batch=originalBatch;
  db.prepare('UPDATE members SET app_access_blocked=0 WHERE id=?').run(a.member.id);
 }
 assert.deepEqual(await expiryPreview(adminStepUp),{count:3});
 const bulkResults=await Promise.all([performBulkBlock(),performBulkBlock()]);
 assert.deepEqual(bulkResults.map(result=>result.status).sort(),[200,409]);
 assert.deepEqual(await bulkResults.find(result=>result.ok).json(),{ok:true,count:3});
 const bulkAudit=db.prepare(`SELECT subject_member_id,actor_member_id,previous_app_access_blocked,new_app_access_blocked
  FROM member_access_audit WHERE subject_member_id LIKE 'expiry-%' ORDER BY subject_member_id`).all();
 assert.deepEqual(bulkAudit.map(row=>({...row})),['expiry-both','expiry-certificate','expiry-subscription'].map(id=>({
  subject_member_id:id,actor_member_id:a.member.id,previous_app_access_blocked:0,new_app_access_blocked:1,
 })));
 const bulkFlags=db.prepare("SELECT id,app_access_blocked FROM members WHERE id LIKE 'expiry-%'").all();
 for(const {id,app_access_blocked} of bulkFlags){
  assert.equal(app_access_blocked,Number(['expiry-subscription','expiry-certificate','expiry-both','expiry-already-blocked'].includes(id)),id);
 }
 assert.deepEqual(await expiryPreview(adminStepUp),{count:0});
 db.prepare("DELETE FROM members WHERE id LIKE 'expiry-%'").run();

 // Schedule permissions, versioning and receipts are independent from athlete progress and workout edits.
 const personalScheduleFixture={...official,official:false,title:'Dorso del lunedì'};
 const legacyOperation=crypto.randomUUID();
 const legacyWrite={...personalScheduleFixture,operationId:legacyOperation,expectedMemberId:al.member.id};
 const personalScheduled=await request(alice,legacyWrite,201);
 const legacyHash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(['workout',{
  memberId:al.member.id,official:false,title:personalScheduleFixture.title,description:personalScheduleFixture.description,items:personalScheduleFixture.items,
 }])))).toString('hex');
 assert.equal(db.prepare('SELECT payload_hash FROM gym_operations WHERE member_id=? AND operation_id=?').get(al.member.id,legacyOperation).payload_hash,legacyHash);
 assert.deepEqual(await request(alice,legacyWrite,201),personalScheduled);
 const getScheduledWorkout=async(user,workoutId,target='')=>(await request(user,null,200,target)).workouts.find(workout=>workout.id===workoutId);
 const originalPersonal=await getScheduledWorkout(alice,personalScheduled.id);
 assert.deepEqual(originalPersonal.schedule,{days:[],revision:null});
 const scheduleWrite={action:'workout-schedule',workoutId:personalScheduled.id,days:[5,1],expectedRevision:null,
  operationId:crypto.randomUUID(),expectedMemberId:al.member.id};
 await request(null,scheduleWrite,401);
 await request(alice,{...scheduleWrite,expectedMemberId:undefined},400);
 await request(alice,{...scheduleWrite,days:[0]},400);
 await request(alice,{...scheduleWrite,days:[1,1]},400);
 await request(admin,{...scheduleWrite,expectedMemberId:a.member.id},403);
 const personalSave=await request(alice,scheduleWrite);
 assert.deepEqual(personalSave,{ok:true,id:personalScheduled.id,schedule:{days:[1,5],revision:1}});
 assert.deepEqual(await request(alice,{...scheduleWrite,days:[1,5]}),personalSave);
 const savedPersonal=await getScheduledWorkout(alice,personalScheduled.id);
 assert.deepEqual(savedPersonal,{...originalPersonal,schedule:personalSave.schedule});
 assert.equal((await getScheduledWorkout(admin,personalScheduled.id,al.member.id)).schedule,undefined);
 assert.deepEqual((await request(alice,{...scheduleWrite,days:[3],operationId:crypto.randomUUID()},409)).currentSchedule,personalSave.schedule);

 const combinedEdit={...personalScheduleFixture,id:personalScheduled.id,version:originalPersonal.version,title:'Dorso aggiornato',
  items:[{...personalScheduleFixture.items[0],id:personalScheduled.itemIds[0],sets:4}],
  expectedMemberId:al.member.id,operationId:crypto.randomUUID(),schedule:{days:[7],expectedRevision:null}};
 const staleEditor=await request(alice,combinedEdit,409);
 assert.equal(staleEditor.code,'workout_schedule_conflict');
 assert.deepEqual(staleEditor.currentSchedule,personalSave.schedule);
 assert.deepEqual(await getScheduledWorkout(alice,personalScheduled.id),savedPersonal);
 assert.equal(db.prepare('SELECT sets FROM workout_items WHERE id=?').get(personalScheduled.itemIds[0]).sets,3);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM gym_operations WHERE operation_id=?').get(combinedEdit.operationId).n,0);
 const editorRequest={...combinedEdit,schedule:{days:[7],expectedRevision:1}};
 const editedSchedule=await request(alice,editorRequest);
 assert.deepEqual(editedSchedule.schedule,{days:[7],revision:2});
 assert.deepEqual(await request(alice,editorRequest),editedSchedule);
 assert.equal((await getScheduledWorkout(alice,personalScheduled.id)).title,combinedEdit.title);
 assert.equal(db.prepare('SELECT sets FROM workout_items WHERE id=?').get(personalScheduled.itemIds[0]).sets,4);
 const cleared=await request(alice,{...scheduleWrite,days:[],expectedRevision:2,operationId:crypto.randomUUID()});
 assert.deepEqual(cleared.schedule,{days:[],revision:3});
 assert.deepEqual(await request(alice,scheduleWrite),personalSave,'the original receipt survives newer writes');
 assert.deepEqual((await getScheduledWorkout(alice,personalScheduled.id)).schedule,cleared.schedule);

 const officialScheduled=await request(admin,{...official,title:'Gambe del venerdì',schedule:{days:[5],expectedRevision:null}},201);
 assert.deepEqual(officialScheduled.schedule,{days:[5],revision:1});
 assert.deepEqual((await getScheduledWorkout(alice,officialScheduled.id)).schedule,officialScheduled.schedule);
 const officialListResponse=await api.GET(new Request('https://gym.test/api/gym?adminList=official&query=gambe+del+venerd%C3%AC',
  {headers:{'oai-authenticated-user-id':admin.id,'oai-authenticated-user-email':admin.email}}));
 const officialList=await officialListResponse.json();
 assert.equal(officialListResponse.status,200);
 assert.deepEqual(officialList.items[0].schedule,officialScheduled.schedule);
 const officialScheduleWrite={...scheduleWrite,workoutId:officialScheduled.id,days:[6],expectedRevision:1,operationId:crypto.randomUUID()};
 await request(alice,officialScheduleWrite,403);
 const adminScheduleWrite={...officialScheduleWrite,expectedMemberId:a.member.id};
 const adminScheduleSave=await request(admin,adminScheduleWrite);
 assert.deepEqual(adminScheduleSave.schedule,{days:[6],revision:2});
 const guardedSchedule={...adminScheduleWrite,days:[2],expectedRevision:2,operationId:crypto.randomUUID()};
 binding.batch=async statements=>{
  if(statements[0]?.sql.includes('INSERT INTO workout_schedule'))db.prepare("UPDATE members SET role='user' WHERE id=?").run(a.member.id);
  return originalBatch(statements);
 };
 try{
  await request(admin,guardedSchedule,403);
 }finally{
  binding.batch=originalBatch;
  db.prepare("UPDATE members SET role='admin' WHERE id=?").run(a.member.id);
 }
 assert.deepEqual((await getScheduledWorkout(alice,officialScheduled.id)).schedule,adminScheduleSave.schedule);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM gym_operations WHERE operation_id=?').get(guardedSchedule.operationId).n,0);
 const scheduleVariant=await request(alice,{...personalScheduleFixture,title:'Variante pianificabile',variantOfWorkoutId:officialScheduled.id,
  operationId:crypto.randomUUID(),expectedMemberId:al.member.id},201);
 assert.deepEqual((await getScheduledWorkout(alice,scheduleVariant.id)).schedule,{days:[],revision:null});
 await request(admin,{action:'archive',id:officialScheduled.id,archived:true});
 assert.equal((await request(admin,{...adminScheduleWrite,expectedRevision:2,operationId:crypto.randomUUID()},409)).code,'workout_schedule_unavailable');
 await request(admin,{action:'archive',id:officialScheduled.id,archived:false});
 assert.deepEqual((await getScheduledWorkout(alice,officialScheduled.id)).schedule,adminScheduleSave.schedule);

 const demote=(headers,id,name,email)=>api.POST(new Request('https://gym.test/api/gym',{method:'POST',
  headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({action:'member',id,name,email,role:'user',status:'active'})}));
 let commits=0,release;
 const bothReady=new Promise(resolve=>{release=resolve;});
 binding.batch=async statements=>{
  if(statements.some(statement=>statement.sql.includes('UPDATE members SET name='))){
   if(++commits===2)release();
   await bothReady;
  }
  return originalBatch(statements);
 };
 try{
  const concurrentUpdates=[
   demote(adminStepUp,secondAdmin.id,'Secondo amministratore','secondadmin@example.test'),
   demote(secondStepUp,a.member.id,a.member.name,admin.email),
  ];
  const results=await Promise.all(concurrentUpdates.map(update=>update.finally(release)));
  assert.deepEqual(results.map(result=>result.status).sort(),[200,403]);
 }finally{binding.batch=originalBatch;}
 assert.equal(commits,1);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM members WHERE role='admin' AND status='active'").get().n,1);
 assert.deepEqual({...db.prepare("SELECT previous_role,new_role FROM member_access_audit WHERE previous_role='admin' AND new_role='user'").get()},
  {previous_role:'admin',new_role:'user'});
 await request(admin,{action:'member',id:a.member.id,name:'Admin',email:admin.email,role:'user',status:'active'},400);
 await request(admin,{action:'exercise',name:'Origine esterna',muscle:'Core'},403,'',{Origin:'https://attacker.test'});
 console.log(JSON.stringify({passed:checks,verified:['isolamento account','ruoli lato server','tipi e scadenze di abbonamento','scadenze certificati','filtri iscritti','badge univoci','blocco manuale WebApp','blocco cumulativo per scadenze','assegnazione e modifica schede','conflitti aggiornamenti','note separate dal trainer','progressioni persistenti e correggibili','archiviazione','record ricalcolati','esercizi personali','accessi sospesi','validazione dati','origini richieste','sincronizzazione e replay idempotente','varianti personali con numerazione concorrente','pianificazione settimanale con permessi, revisione e ricevute']}));
}finally{db.close();await rm(compiled,{force:true});}
