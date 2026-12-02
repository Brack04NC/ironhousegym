import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,readdir,mkdir,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const esbuildFolder=(await readdir('node_modules/.pnpm')).find(x=>x.startsWith('esbuild@'));
const {build}=await import(pathToFileURL(resolve('node_modules/.pnpm',esbuildFolder,'node_modules/esbuild/lib/main.js')).href);
const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
for(const file of (await readdir('drizzle')).filter(x=>x.endsWith('.sql')).sort())db.exec(await readFile('drizzle/'+file,'utf8'));
class Statement{
 constructor(sql,params=[]){this.sql=sql;this.params=params;}
 bind(...params){return new Statement(this.sql,params);}
 async first(){return db.prepare(this.sql).get(...this.params)??null;}
 async all(){const result=db.prepare(this.sql).all(...this.params);return {success:true,results:result,meta:{changes:/^\s*SELECT/i.test(this.sql)?0:Number(db.prepare('SELECT changes() n').get().n)}};}
 async run(){const result=db.prepare(this.sql).run(...this.params);return {success:true,results:[],meta:{changes:Number(result.changes)}};}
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
 const req=new Request('https://gym.test/api/gym'+(memberId?'?member='+memberId:''),{method:body?'POST':'GET',headers:{...(user?{'oai-authenticated-user-id':user.id,'oai-authenticated-user-email':user.email}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
 const response=await (body?api.POST(req):api.GET(req));const data=await response.json();assert.equal(response.status,expected,JSON.stringify(data));checks++;return data;
}
try{
 await request(null,null,401);let a=await request(admin,null);assert.equal(a.initialized,false);
 await request(admin,{action:'setup',name:'Amministratore test',examples:true},201);await request(admin,{action:'setup',name:'Secondo account',examples:false},409);
 a=await request(admin,null);assert.equal(a.exercises.length,26);assert.equal(a.exercises.find(e=>e.id==='chest').equipment,'machine');assert.equal(a.exercises.find(e=>e.id==='incline').equipment,'free');assert.ok(a.machines.some(m=>m.name==='Chest press inclinata'));assert.ok(a.items.filter(i=>['lat','legcurl'].includes(i.exercise_id)).every(i=>i.machine_id));assert.equal(a.workouts.length,2);assert.equal(a.entries.length,0);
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
 await request(alice,{action:'annotation',itemId:item.id,weight:42.5,note:'Nota atleta'});await request(bob,{action:'annotation',itemId:item.id,weight:999,note:'Manomissione'},403);
 al=await request(alice,null);assert.equal(al.annotations[0].weight,42.5);assert.equal(al.items[0].notes,'Nota trainer');assert.equal(al.entries.length,0);
 const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const log={action:'entry',exerciseId:'bench',workoutId:w.id,itemId:item.id,weight:45,reps:8,sets:3,note:'Progressione vera',date};
 await request(alice,{...log,date:'2026-02-30'},400);await request(alice,{...log,date:'2099-01-01'},400);await request(alice,{...log,weight:-1},400);await request(bob,log,403);
 await request(alice,log,201);await request(alice,{...log,weight:47.5},201);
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
 await request(admin,{action:'delete-machine',id:machine.id});inventory=await request(admin,null);assert.equal(inventory.machines.length,initialMachineCount-1);
 al=await request(alice,null);assert.equal(al.items.find(i=>i.id===personalMachineItem.id).machine_id,null);assert.equal(al.items.find(i=>i.id===personalMachineItem.id).machine_name,'Pressa 45°');assert.ok(al.workouts.some(w=>w.id===machinePersonal.id));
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
 await request(admin,{action:'delete-machine',id:chest.id});al=await request(alice,null);assert.equal(al.machineSettings.some(s=>s.machine_id===chest.id),false);assert.equal(al.exercises.find(e=>e.id==='chest').archived,1);
 const afterDeletion=await request(alice,null);assert.equal(afterDeletion.machines.some(m=>m.id===chest.id),false); // catalog upgrades never recreate deleted machines
 await request(alice,{action:'exercise',id:'bench',name:'Tentativo',muscle:'Petto',shared:false},403);
 await request(admin,{action:'exercise',id:'bench',name:'Panca piana',muscle:'Petto',description:'Indicazioni trainer',shared:true});
 await request(admin,{action:'delete-exercise',id:'bench'},409);
 const shared=await request(admin,{action:'exercise',name:'Nuovo condiviso',muscle:'Core',shared:true},201);
 await request(alice,{action:'delete-exercise',id:shared.id},403);
 await request(admin,{action:'delete-exercise',id:shared.id});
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
   body:JSON.stringify({...queuedEntry,weight,operationId:collisionId,note:'collisione concorrente'})
 }));
 const collision = await Promise.all([postCollision(32),postCollision(64)]);
 assert.deepEqual(collision.map(r=>r.status).sort(),[201,409]);
 const committedEntries=db.prepare('SELECT weight FROM entries WHERE note=?').all('collisione concorrente');
 assert.equal(committedEntries.length,1);
 assert.equal(db.prepare('SELECT weight FROM annotations WHERE member_id=? AND item_id=?')
   .get(al.member.id,createdOffline.itemIds[0]).weight,committedEntries[0].weight);
 checks++;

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

 await request(admin,{action:'member',id:bo.member.id,name:'Atleta Bob',email:bob.email,role:'user',status:'suspended'});await request(bob,null,403);await request(bob,{action:'exercise',name:'Tentativo',muscle:'Core'},403);
 await request(admin,{action:'member',id:a.member.id,name:'Admin',email:admin.email,role:'user',status:'active'},400);
 await request(admin,{action:'exercise',name:'Origine esterna',muscle:'Core'},403,'',{Origin:'https://attacker.test'});
 console.log(JSON.stringify({passed:checks,verified:['isolamento account','ruoli lato server','tipi di abbonamento','assegnazione e modifica schede','conflitti aggiornamenti','note separate dal trainer','progressioni persistenti','archiviazione','record ricalcolati','esercizi personali','accessi sospesi','validazione dati','origini richieste','sincronizzazione e replay idempotente','varianti personali con numerazione concorrente']}));
}finally{db.close();await rm(compiled,{force:true});}
