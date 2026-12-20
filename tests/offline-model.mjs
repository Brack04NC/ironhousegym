import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const packages = await readdir('node_modules/.pnpm');
const folder = packages.find(name => name.startsWith('esbuild@'));
const {build} = await import(pathToFileURL(resolve('node_modules/.pnpm', folder, 'node_modules/esbuild/lib/main.js')).href);
const compiled = await build({entryPoints: ['lib/offline-model.ts'], bundle: true, write: false, format: 'esm', platform: 'node'});
const {acknowledge, assertCompleteSnapshot, deviceState, mutationSchema, nextOperation, personalSnapshot, reconcileLegacyQueue, resolveIssue, validateOwnership, OFFLINE_HISTORY_LIMIT} =
  await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));

const owner = 'athlete';
const athlete = {id: owner, role: 'user', status: 'active', name: 'Atleta', email: 'privata@example.test'};
const item = {exerciseId: 'bench', sets: 3, reps: '8', weight: 20, notes: '', description: ''};
const saved = {id:'w', member_id:owner, official:0, archived:0, version:7, title:'Server'};
const official = {...saved, id:'official', creator_id:'trainer', official:1, title:'Scheda assegnata'};
const seat = {id:'seat',label:'Sedile',type:'number',value:'3'};
const annotation = {member_id:owner,item_id:'official-item',note:'Nota personale',weight:18,updated_at:'2026-01-01'};
const settings = {member_id:owner,machine_id:'machine',version:2,updated_at:'2026-01-01',fields:[{...seat,value:'5'}]};
const history = Array.from({length:OFFLINE_HISTORY_LIMIT+7}, (_, i) => ({
  id:'entry-'+i,member_id:owner,workout_id:'official',exercise_id:'bench',performed_at:'2025-12-01',
  created_at:new Date(Date.UTC(2025,11,1,0,i)).toISOString(),note:'Storico personale',
}));
const snapshot = personalSnapshot({
  member: athlete, selectedMember: athlete, workouts:[saved,official,{...official,id:'archived',archived:1},{...official,id:'other',member_id:'another'}],
  items:[{workout_id:'w',id:'server-item',exercise_id:'bench'},{workout_id:'official',id:'official-item',exercise_id:'bench'},{workout_id:'other',id:'other-item'}],
  exercises:[{id:'bench',owner_id:null},{id:'private',owner_id:'another'}], machines:[{id:'machine',settings:[seat]}],
  entries:[...history,{...history[0],member_id:'another',performed_at:'2099-12-01'}],
  annotations:[annotation,{...annotation,member_id:'another'},{...annotation,item_id:'other-item'}],
  machineSettings:[{...settings,fields_json:'duplicate DB column'},{...settings,member_id:'another'},{...settings,machine_id:'removed'}],
  members:[{}],adminWorkouts:[{}],
});
assert.equal(snapshot.member.email,'');
assert.deepEqual(snapshot.workouts.map(w=>w.id),['w','official']);
assert.deepEqual(snapshot.items.map(i=>i.id),['server-item','official-item']);
assert.deepEqual(snapshot.exercises.map(e=>e.id),['bench']);
assert.deepEqual(snapshot.entries,history.slice(7).reverse());
assert.deepEqual(snapshot.annotations,[annotation]);
assert.deepEqual(snapshot.machineSettings,[settings]);
assert.deepEqual(snapshot.machines[0].settings,[seat]);
assert.deepEqual(snapshot.members,[]);
assert.equal(personalSnapshot({...snapshot,member:{...athlete,role:'admin'}}),null);
const memberWithDeadlines = {...athlete, badge_code:'PROVA-1', badge_active:1, subscription_expires_on:'2026-03-01',
  medical_certificate_expires_on:'2026-03-02', app_access_blocked:0};
const offlineMember = personalSnapshot({...snapshot, member:memberWithDeadlines}).member;
assert.equal(offlineMember.subscription_expires_on, '2026-03-01');
for (const field of ['badge_code','badge_active','medical_certificate_expires_on','app_access_blocked']) {
  assert.equal(Object.hasOwn(offlineMember,field), false);
}
assert.equal(personalSnapshot({...snapshot,member:{...memberWithDeadlines,app_access_blocked:1}}),null);

{
  const cached=personalSnapshot({...snapshot,
    exercises:[{id:'bench',owner_id:null,muscle:'Petto',equipment:'machine'},
      {id:'alternate',owner_id:null,muscle:'Petto',equipment:'free'}],
    machines:[{id:'machine',exercise_id:'bench',muscle:'Petto',status:'maintenance',settings:[seat],
      alternative_exercise_id:'alternate',reason:'Nota riservata alla palestra'}],
    items:snapshot.items.map(row=>row.id==='official-item'?{...row,machine_id:'machine',sets:3}:row),
  });
  assert.equal(cached.machines[0].alternative_exercise_id,'alternate');
  assert.equal(Object.hasOwn(cached.machines[0],'reason'),false);
  const body=mutationSchema.parse({action:'entry',kind:'weight',workoutId:'official',itemId:'official-item',
    exerciseId:'alternate',weight:20,sets:3,reps:8,note:'',date:'2026-01-03'});
  validateOwnership(cached,body);
  const changed=deviceState({ownerId:owner,snapshot:cached,queue:[{
    operationId:'alternate-log',createdAt:'2026-01-03T10:00:00Z',body,
  }]});
  assert.equal(changed.data.entries.find(entry=>entry.id==='alternate-log')?.exercise_id,'alternate');
  assert.deepEqual(changed.data.annotations,[annotation],'an alternative never updates the original reference load');
}

const draft = (id, title, version) => ({
  operationId:id,createdAt:'2026-01-01',body:{action:'workout',id:'w',memberId:owner,official:false,title,description:'',items:[{...item}],version},
});
const log = {
  operationId:'log',createdAt:'2026-01-02',body:{action:'entry',workoutId:'w',itemId:'device-first-0',exerciseId:'bench',
    weight:21,sets:2,reps:8,kind:'weight',note:'appunto',date:'2026-01-02'},
};
const first = draft('first','Dispositivo',3);
first.error = {status:409,message:'Versione cambiata'};
const later = draft('later','Modifica successiva',4);
later.body.items[0].id = 'device-first-0';
const account = () => structuredClone({ownerId:owner,snapshot,queue:[first,later,log]});

{
  const advanced=structuredClone(snapshot);
  advanced.workouts[0].item_count=2;
  advanced.items[0].advanced_json=JSON.stringify({version:1,series:[{series:1,drops:[{reps:'12'}]}]});
  advanced.items.push({...advanced.items[0],id:'second'});
  advanced.annotations.push({...annotation,item_id:'server-item'});
  assertCompleteSnapshot(advanced);
  const missing={...advanced,items:advanced.items.slice(0,2)};
  assert.throws(()=>assertCompleteSnapshot(missing),/Scheda incompleta/);
  assert.throws(()=>assertCompleteSnapshot({...advanced,items:[]}),/Scheda incompleta/);
  const stale=draft('old','Bozza incompleta',7);
  stale.body.advancedFormat=1;
  assert.throws(()=>validateOwnership(missing,stale.body),/Scheda incompleta/);
  assert.throws(()=>validateOwnership(advanced,stale.body),/Scheda incompleta/);
  assert.throws(()=>validateOwnership(advanced,{...stale.body,items:[{...item,id:'second'}]}),/Scheda incompleta/);
  const intended=mutationSchema.parse({...stale.body,baseItemCount:2});
  assert.equal(intended.baseItemCount,2);
  validateOwnership(advanced,intended);
  const pending={ownerId:owner,snapshot:advanced,queue:[stale]};
  assert.deepEqual(deviceState(pending).data.items,advanced.items);
  assert.deepEqual(deviceState(pending).data.annotations,advanced.annotations);
  const replay=structuredClone(pending);
  replay.snapshot.workouts[0].version++;
  reconcileLegacyQueue(replay);
  assert.equal(nextOperation(replay).operationId,'old');
  reconcileLegacyQueue(pending);
  assert.equal(stale.error.code,'incomplete_workout_base');
  assert.equal(nextOperation(pending),undefined);
  assert.equal(deviceState(pending).issues[0].canReapply,false);
  assert.equal(deviceState(pending).issues[0].canKeepCopy,true);
  assert.throws(()=>resolveIssue(pending,'old','local'),/Scheda incompleta/);
  const recovered=resolveIssue(pending,'old','copy');
  assert.equal(recovered.pending,1);
  assert.equal(recovered.data.items.filter(row=>row.workout_id==='w').length,2);
  assert.deepEqual(recovered.data.annotations,advanced.annotations);
  assert.equal(nextOperation(pending).body.id,undefined);
  assert.equal(nextOperation(pending).body.baseItemCount,undefined);
}

const scheduledSnapshot = () => structuredClone({...snapshot,
  workouts:[{...saved,schedule:{days:[1],revision:2}},{...official,schedule:{days:[5],revision:4}}],
  items:snapshot.items.map(row=>({...row,sets:3})),
});
const changeSchedule = (operationId, days, expectedRevision, workoutId = 'w') => ({
  operationId,createdAt:'2026-01-03T08:00:00Z',
  body:mutationSchema.parse({action:'workout-schedule',workoutId,days,expectedRevision}),
});
const scheduleConflict = {status:409,code:'workout_schedule_conflict',message:'Giorni cambiati altrove'};

{
  const cached = personalSnapshot(scheduledSnapshot());
  assert.deepEqual(cached.workouts[1].schedule,{days:[5],revision:4},'offline snapshots retain trainer days for assigned sheets');
  const firstSchedule = changeSchedule('schedule-1',[5,3],2);
  validateOwnership(cached,firstSchedule.body);
  assert.throws(()=>validateOwnership(cached,changeSchedule('official-schedule',[2],4,'official').body));
  assert.throws(()=>validateOwnership(cached,changeSchedule('stale-schedule',[2],1).body));
  const local = {ownerId:owner,snapshot:cached,queue:[firstSchedule]};
  let state = deviceState(local);
  assert.deepEqual(state.pendingScheduleWorkoutIds,['w']);
  assert.deepEqual(state.data.workouts[0].schedule,{days:[3,5],revision:3});
  const clear = changeSchedule('schedule-2',[],3);
  validateOwnership(state.data,clear.body);
  local.queue.push(clear);
  assert.deepEqual(deviceState(local).data.workouts[0].schedule,{days:[],revision:4});
  assert.throws(()=>acknowledge(local,firstSchedule,{id:'different-sheet',schedule:{days:[3,5],revision:3}}));
  assert.throws(()=>acknowledge(local,firstSchedule,{id:'w',schedule:{days:[3,5],revision:2}}));
  assert.equal(local.queue.length,2,'invalid receipts leave all writes queued');
  acknowledge(local,firstSchedule,{id:'w',schedule:{days:[3,5],revision:3}});
  assert.equal(nextOperation(local),clear);
  acknowledge(local,clear,{id:'w',schedule:{days:[],revision:4}});
  assert.deepEqual(local.snapshot.workouts[0].schedule,{days:[],revision:4},'clearing retains a revision');
  local.queue.push(firstSchedule);
  acknowledge(local,firstSchedule,{id:'w',schedule:{days:[3,5],revision:3}});
  assert.deepEqual(local.snapshot.workouts[0].schedule,{days:[],revision:4},'a replay cannot replace the newer clear');
  const edit = draft('old-editor-replay','Titolo nuovo',saved.version);
  local.queue.push(edit);
  acknowledge(local,edit,{id:'w',version:saved.version+1,itemIds:['server-item']});
  assert.deepEqual(local.snapshot.workouts[0].schedule,{days:[],revision:4},'program-only saves leave days and revision alone');

  const creation = draft('new-workout','Nuova scheda');
  delete creation.body.id;
  creation.body.schedule = {days:[6],expectedRevision:null};
  local.queue.push(creation,changeSchedule('after-creation',[7],1,creation.operationId));
  const creationState = deviceState(local);
  assert.deepEqual(creationState.data.workouts[0].schedule,{days:[7],revision:2});
  acknowledge(local,creation,{id:creation.operationId,version:1,itemIds:['new-item'],schedule:{days:[6],revision:1}});
  assert.deepEqual(local.snapshot.workouts[0].schedule,{days:[6],revision:1});
  assert.equal(nextOperation(local).operationId,'after-creation');

  const archived = scheduledSnapshot();
  archived.workouts[0].archived = 1;
  const awaitingEdit = draft('archived-edit','Nome modificato offline',saved.version);
  awaitingEdit.body.schedule = {days:[6],expectedRevision:2};
  const awaiting = deviceState({ownerId:owner,snapshot:archived,queue:[awaitingEdit]});
  assert.equal(awaiting.data.workouts.find(w=>w.id==='w').archived,1,'an offline draft cannot make an archived sheet active again');
}

{
  const composite = draft('schedule-composite','Esercizi e giorni',saved.version);
  composite.body.items = [{...item,id:'server-item'},{...item}];
  composite.body.schedule = {days:[2],expectedRevision:1};
  composite.error = scheduleConflict;
  const pendingLog = structuredClone(log);
  pendingLog.body.itemId = 'device-schedule-composite-1';
  const existingLog = {...structuredClone(log),operationId:'confirmed-log'};
  existingLog.body.itemId = 'server-item';
  const existingNote = {operationId:'confirmed-note',createdAt:'2026-01-03',body:{action:'annotation',
    workoutId:'w',itemId:'server-item',exerciseId:'bench',annotationRevision:null,weight:19,note:'Serie completata'}};
  const local = {ownerId:owner,snapshot:scheduledSnapshot(),queue:[composite,pendingLog,existingLog,existingNote]};
  assert.equal(nextOperation(local),existingLog,'the conflict permits a log on a confirmed workout item');
  acknowledge(local,existingLog,{id:'synced-confirmed-log'});
  assert.equal(nextOperation(local),existingNote);
  acknowledge(local,existingNote,{id:'server-item',annotation:{member_id:owner,item_id:'server-item',weight:19,
    note:'Serie completata',revision:'note-saved',updated_at:'2026-01-03'}});
  assert.equal(nextOperation(local),undefined,'a log on an unsaved workout item waits for the draft');
  const state = deviceState(local);
  assert.deepEqual(state.conflictedScheduleWorkoutIds,['w']);
  assert.deepEqual(state.issues[0].localDetails,['Martedì']);
  assert.deepEqual(state.issues[0].serverDetails,['Lunedì']);
  assert.equal(state.issues[0].canKeepCopy,false);
  const originalOperationId = composite.operationId;
  resolveIssue(local,originalOperationId,'server');
  assert.notEqual(composite.operationId,originalOperationId);
  assert.equal(composite.body.schedule,undefined,'keeping the online days retains the local program save');
  assert.equal(composite.body.version,saved.version,'changing the choice of days cannot force stale program edits');
  assert.equal(pendingLog.body.itemId,'device-'+composite.operationId+'-1');
  assert.equal(nextOperation(local),composite);
  acknowledge(local,composite,{id:'w',version:saved.version+1,itemIds:['server-item','server-new-item']});
  assert.equal(nextOperation(local),pendingLog);
  assert.equal(pendingLog.body.itemId,'server-new-item');
  assert.deepEqual(local.snapshot.workouts[0].schedule,{days:[1],revision:2});
}

{
  const earlier = changeSchedule('schedule-conflict',[2],1);
  earlier.error = scheduleConflict;
  const later = changeSchedule('later-schedule',[4],2);
  const confirmedLog = {...structuredClone(log),operationId:'confirmed-log'};
  confirmedLog.body.itemId = 'server-item';
  const local = {ownerId:owner,snapshot:scheduledSnapshot(),queue:[earlier,later,confirmedLog]};
  assert.equal(nextOperation(local),confirmedLog,'a later schedule cannot overtake the conflicting local change');
  const server = structuredClone(local);
  resolveIssue(server,earlier.operationId,'server');
  assert.equal(server.queue[0].error.code,scheduleConflict.code,'choosing online never silently applies the following change');
  assert.equal(nextOperation(server).operationId,confirmedLog.operationId);
  resolveIssue(local,earlier.operationId,'local');
  assert.equal(earlier.body.expectedRevision,2);
  assert.equal(later.body.expectedRevision,3,'reapplying days updates the base of the next local edit');
  assert.equal(nextOperation(local),earlier);
  acknowledge(local,earlier,{id:'w',schedule:{days:[2],revision:3}});
  assert.equal(nextOperation(local),later);
}

{
  const provenance = {variant_of_workout_id: official.id, variant_number: 2};
  const variant = {...saved, ...provenance};
  const variantSnapshot = personalSnapshot({...snapshot, workouts:[variant]});
  const edit = draft('variant-edit','Variante rinominata',variant.version);
  assert.equal(variantSnapshot.workouts[0].variant_of_workout_id,provenance.variant_of_workout_id);
  assert.equal(variantSnapshot.workouts[0].variant_number,provenance.variant_number);
  validateOwnership(variantSnapshot,mutationSchema.parse(edit.body));
  assert.equal(mutationSchema.safeParse({...edit.body,id:undefined,variantOfWorkoutId:official.id}).success,false,
    'variant creation must stay online');

  const local = {ownerId:owner,snapshot:variantSnapshot,queue:[edit]};
  const optimistic = deviceState(local).data.workouts[0];
  assert.equal(optimistic.title,'Variante rinominata');
  assert.equal(optimistic.variant_of_workout_id,provenance.variant_of_workout_id);
  assert.equal(optimistic.variant_number,provenance.variant_number);
  acknowledge(local,edit,{id:variant.id,version:variant.version+1,itemIds:['variant-item']});
  assert.deepEqual(local.snapshot.workouts[0],optimistic,'sync retains the variant badge and source');

  const conflict = draft('variant-conflict','Una copia locale',variant.version);
  conflict.error = {status:409,message:'Versione cambiata'};
  local.queue = [conflict];
  const {workouts} = resolveIssue(local,conflict.operationId,'copy').data;
  assert.equal(workouts.find(w=>w.id===variant.id).variant_of_workout_id,official.id);
  assert.equal(workouts.find(w=>w.id!==variant.id).variant_of_workout_id,undefined);
}

{
  const assignedLog=structuredClone(log);
  assignedLog.body.workoutId='official';
  assignedLog.body.itemId='official-item';
  assignedLog.body.annotationRevision=annotation.updated_at;
  const a=structuredClone({ownerId:owner,snapshot,queue:[assignedLog]});
  assert.equal(deviceState(a).savedAt,undefined,'old snapshots have no known refresh time');
  a.savedAt='2026-01-03T10:00:00.000Z';
  assert.equal(deviceState(a).savedAt,a.savedAt);
  validateOwnership(snapshot,assignedLog.body);
  assert.throws(()=>validateOwnership(snapshot,{...assignedLog.body,itemId:'server-item'}));
  assert.throws(()=>validateOwnership(snapshot,{...assignedLog.body,workoutId:'other'}));
  assert.throws(()=>validateOwnership(snapshot,{...first.body,id:'official',version:official.version}));
  assert.throws(()=>validateOwnership({...snapshot,workouts:[{...official,archived:1}]},assignedLog.body));
  const view=deviceState(a).data;
  assert.equal(view.workouts[1].official,1);
  assert.equal(view.entries.length,OFFLINE_HISTORY_LIMIT+1,'pending entries remain visible beyond history limit');
  assert.equal(view.entries[0].workout_item_id,'official-item');
  assert.equal(view.annotations.find(i=>i.item_id==='official-item').weight,21);
  assert.equal(view.annotations.find(i=>i.item_id==='official-item').revision,assignedLog.operationId);
  const receipt={id:'server-log'};
  acknowledge(a,assignedLog,receipt);
  assert.equal(a.queue.length,0);
  assert.equal(a.snapshot.entries.length,OFFLINE_HISTORY_LIMIT);
  assert.equal(a.snapshot.entries[0].id,'server-log');
  assert.equal(a.snapshot.entries[0].workout_item_id,'official-item');
  assert.equal(a.snapshot.annotations[0].weight,21);
  a.snapshot.annotations[0].note='Più recente';
  a.queue.push(assignedLog);
  acknowledge(a,assignedLog,receipt);
  assert.equal(a.snapshot.annotations[0].note,'Più recente','late receipt does not overwrite the latest annotation');
  assert.equal(a.snapshot.entries.filter(e=>e.id===receipt.id).length,1);
}
{
  const januaryLog = {
    ...structuredClone(log), createdAt:'2026-01-02T10:00:00.000Z',
    body:{...log.body,workoutId:'official',itemId:'official-item',weight:50},
  };
  const a = structuredClone({ownerId:owner,snapshot,queue:[januaryLog]});
  const marchAnnotation = {...annotation,weight:60,note:'Nota di marzo',updated_at:'2026-03-01T10:00:00.000Z'};
  a.snapshot.annotations = [marchAnnotation];
  a.snapshot.entries = a.snapshot.entries.map(e => ({...e,performed_at:'2026-03-01'}));
  const projected = deviceState(a).data;
  assert.deepEqual(projected.annotations,[marchAnnotation]);
  assert.equal(projected.entries.at(-1).id,januaryLog.operationId,'backdated pending entries stay below newer entries');
  acknowledge(a,januaryLog,{id:'confirmed-old'});
  assert.equal(a.queue.length,0);
  assert.equal(a.snapshot.entries.length,OFFLINE_HISTORY_LIMIT);
  assert.equal(a.snapshot.entries.some(e=>e.id==='confirmed-old'),false);
  assert.deepEqual(a.snapshot.annotations,[marchAnnotation],'old receipt outside recent history preserves newer annotation');

  const newLog = {...januaryLog,operationId:'new-backdated',createdAt:'2026-04-01T10:00:00.000Z',
    body:{...januaryLog.body,annotationRevision:marchAnnotation.updated_at}};
  a.queue.push(newLog);
  acknowledge(a,newLog,{id:'new-entry'});
  assert.equal(a.snapshot.annotations[0].weight,50,'new recording updates the annotation even for an old workout date');
  assert.equal(a.snapshot.annotations[0].note,newLog.body.note);
}
{
  const staleLog={...structuredClone(log),error:{status:403,message:'Scheda archiviata'}};
  staleLog.body.workoutId='official';
  staleLog.body.itemId='official-item';
  const a=structuredClone({ownerId:owner,snapshot,queue:[staleLog]});
  a.snapshot.workouts.find(w=>w.id==='official').archived=1;
  const [issue]=deviceState(a).issues;
  assert.equal(issue.canDetach,true);
  assert.equal(issue.canReapply,false);
  resolveIssue(a,staleLog.operationId,'detach');
  assert.equal(a.queue[0].body.workoutId,null);
  assert.equal(a.queue[0].body.itemId,undefined);
  assert.equal(a.queue[0].body.note,log.body.note);
  assert.deepEqual(deviceState(a).data.annotations,[annotation]);
}
{
  const a = account();
  assert.equal(deviceState(a).data.workouts[0].title,'Modifica successiva');
  assert.equal(a.snapshot.workouts[0].title,'Server');
  assert.throws(() => validateOwnership(snapshot,{...first.body,memberId:'other'}));
  resolveIssue(a,'first','copy');
  const copy = a.queue[0], copyId = copy.operationId;
  assert.notEqual(copyId,'first');
  assert.equal(copy.body.id,undefined);
  assert.equal(a.queue[1].body.id,copyId);
  assert.equal(a.queue[1].body.version,1);
  assert.equal(a.queue[2].body.workoutId,copyId);
  acknowledge(a,copy,{id:copyId,version:1,itemIds:['new-item']});
  assert.equal(a.queue[0].body.items[0].id,'new-item');
  assert.equal(a.queue[1].body.itemId,'new-item');
  assert.equal(a.snapshot.workouts.find(w=>w.id==='w').title,'Server');
}
{
  const a=account();
  a.snapshot.annotations.push({...annotation,item_id:'server-item'});
  const edited=deviceState(a).data;
  assert.equal(edited.annotations.some(a=>a.item_id==='server-item'),false,'a removed personal item loses its annotation');
  assert.deepEqual(edited.annotations.find(a=>a.item_id==='official-item'),annotation);
}
{
  const a = account();
  resolveIssue(a,'first','local');
  assert.equal(a.queue[0].body.version,7);
  assert.equal(a.queue[1].body.version,8);
  assert.equal(a.snapshot.workouts[0].title,'Server');
}
{
  const a = account();
  resolveIssue(a,'first','server');
  assert.equal(a.queue.length,2);
  assert.equal(a.queue[0].error.status,409);
  resolveIssue(a,'later','server');
  assert.equal(a.queue[0].body.itemId,'server-item');
  assert.equal(a.queue[0].body.note,'appunto');
}
{
  const a = account();
  a.snapshot.items = [];
  resolveIssue(a,'first','server');
  resolveIssue(a,'later','server');
  assert.equal(deviceState(a).issues[0].canDetach,true);
  resolveIssue(a,'log','detach');
  assert.equal(a.queue[0].body.workoutId,null);
  assert.equal(a.queue[0].body.note,'appunto');
  assert.notEqual(a.queue[0].operationId,'log');
}
{
  const a = account();
  // The server has already acknowledged the local revision at v4, then advanced
  // to v7 while the offline client's acknowledgement was lost.
  acknowledge(a,a.queue[0],{id:'w',version:4,itemIds:['real-item']});
  assert.equal(a.snapshot.workouts[0].version,7);
  assert.equal(a.snapshot.workouts[0].title,'Server');
  assert.equal(a.queue[0].body.items[0].id,'real-item');
  assert.equal(a.queue[1].body.itemId,'real-item');
}
{
  const timed={...structuredClone(log),body:{...log.body,kind:'timed_set',duration:12.4,seriesNumber:2,weight:0,reps:1,sets:1}};
  const a=account();
  a.snapshot.items[0].sets=3;
  const atServer={...timed.body,itemId:'server-item'};
  validateOwnership(a.snapshot,atServer);
  for(const change of [{workoutId:null},{seriesNumber:4},{weight:20},{sets:3},{speed:10}]){
    assert.throws(()=>validateOwnership(a.snapshot,{...atServer,...change}));
  }
  a.queue=[a.queue[0],timed];
  resolveIssue(a,'first','server');
  assert.equal(a.queue[0].error.status,409);
  assert.equal(a.queue[0].body.itemId,timed.body.itemId,'do not attach a lap to a replacement row with the same exercise');
  assert.equal(deviceState(a).issues[0].canDetach,false);
  assert.throws(()=>resolveIssue(a,'log','detach'));
  const unrelated={...structuredClone(timed),operationId:'unrelated',body:{...timed.body,workoutId:'official'}};
  const b=account();
  b.queue.push(unrelated);
  assert.deepEqual(deviceState(b).itemAliases,{},'existing profiles start with no mapping');
  assert.throws(()=>acknowledge(b,b.queue[0],{id:'official',version:4,itemIds:['real-item']}));
  assert.equal(b.queue[0].operationId,'first','a receipt for another workout does not dequeue the operation');
  b.itemAliases=Object.fromEntries(Array.from({length:600},(_,i)=>['device-old-'+i,{workoutId:'official',itemId:'old-'+i}]));
  acknowledge(b,b.queue[0],{id:'w',version:4,itemIds:['real-item']});
  assert.equal(unrelated.body.itemId,'device-first-0','a receipt remaps only dependencies of its own workout');
  const {itemAliases}=deviceState(b);
  assert.deepEqual(itemAliases['device-first-0'],{workoutId:'w',itemId:'real-item'});
  assert.equal(Object.keys(itemAliases).length,600);
  assert.equal(itemAliases['device-old-0'],undefined);
  assert.deepEqual(deviceState(account()).itemAliases,{},'the receipt is scoped to the cached account');
}
{
  const lapId=crypto.randomUUID();
  const timed={...structuredClone(log),operationId:lapId,body:{...log.body,kind:'timed_set',duration:12.4,seriesNumber:2,weight:0,reps:1,sets:1}};
  const rename={operationId:crypto.randomUUID(),createdAt:'2026-01-02',body:{action:'rename-time',lapId,name:'Intervallo in bici'}};
  const a=account();
  a.queue=[timed];
  assert.throws(()=>validateOwnership(a.snapshot,rename.body));
  validateOwnership(deviceState(a).data,rename.body);
  a.queue.push(rename);
  const entryId=`tempo:${owner}:${lapId}`;
  assert.equal(deviceState(a).data.entries.find(entry=>entry.id===entryId).note,rename.body.name);
  const rejected=structuredClone(a);
  rejected.queue[0].error={status:409,message:'Serie non disponibile'};
  assert.equal(resolveIssue(rejected,lapId,'server').pending,0);
  acknowledge(a,timed,{id:entryId});
  assert.throws(()=>acknowledge(a,rename,{id:'wrong-entry'}));
  acknowledge(a,rename,{id:entryId});
  assert.equal(a.queue.length,0);
  assert.equal(a.snapshot.entries.find(entry=>entry.id===entryId).note,rename.body.name);
}
{
  const series = {
    operationId: crypto.randomUUID(), createdAt: '2026-01-02T10:00:00Z',
    body: {...log.body, workoutId: 'official', itemId: 'official-item', seriesNumber: 2, sets: 1, weight: 45, note: ''},
  };
  const state = structuredClone({ownerId: owner, snapshot, queue: [series]});
  state.snapshot.items.find(row => row.id === 'official-item').sets = 3;
  validateOwnership(state.snapshot, series.body);
  assert.throws(() => validateOwnership(state.snapshot, {...series.body, seriesNumber: 4}));
  const entryId = `serie:${owner}:${series.operationId}`;
  assert.equal(deviceState(state).data.entries.find(row => row.id === entryId).series_number, 2);
  assert.deepEqual(deviceState(state).data.annotations, [annotation]);
  assert.throws(() => acknowledge(state, series, {id: 'wrong-entry'}));
  assert.equal(state.queue.length, 1);
  acknowledge(state, series, {id: entryId});
  assert.equal(state.snapshot.entries.find(row => row.id === entryId).weight, 45);
  assert.deepEqual(state.snapshot.annotations, [annotation]);
}
{
  const warmup = {
    operationId: crypto.randomUUID(), createdAt: '2026-01-02T10:00:00Z',
    body: {...log.body, workoutId:'official', itemId:'warmup-item', exerciseId:'cardio-warmup',
      kind:'cardio', seriesNumber:1, sets:1, weight:0, reps:1, duration:450, distance:null, speed:null},
  };
  const state = structuredClone({ownerId:owner, snapshot, queue:[warmup]});
  state.snapshot.exercises.push({id:'cardio-warmup', owner_id:null});
  state.snapshot.items.push({id:'warmup-item', workout_id:'official', exercise_id:'cardio-warmup', sets:1});
  validateOwnership(state.snapshot, warmup.body);
  assert.throws(() => validateOwnership(state.snapshot, {...warmup.body, distance:1}));
  const entryId = `serie:${owner}:${warmup.operationId}`;
  const pending = deviceState(state).data.entries.find(row => row.id === entryId);
  assert.deepEqual([pending.kind,pending.duration,pending.workout_item_id],['cardio',450,'warmup-item']);
  assert.throws(() => acknowledge(state, warmup, {id:'wrong-entry'}));
  assert.equal(state.queue.length,1);
  acknowledge(state, warmup, {id:entryId});
  assert.equal(state.queue.length,0);
  assert.equal(state.snapshot.entries.find(row => row.id === entryId).duration,450);
  assert.deepEqual(state.snapshot.annotations,[annotation]);
}
{
  const base = {action:'annotation', workoutId:'official', itemId:'official-item', exerciseId:'bench',
    annotationRevision:annotation.updated_at, note:'Prima bozza', weight:0};
  const firstNote = {operationId:crypto.randomUUID(), createdAt:'2026-02-01', body:base};
  const secondNote = {operationId:crypto.randomUUID(), createdAt:'2026-02-02',
    body:{...base, annotationRevision:firstNote.operationId, note:'Seconda bozza'}};
  const state = {...account(), queue:[firstNote,secondNote]};
  validateOwnership(state.snapshot, mutationSchema.parse(base));
  assert.throws(()=>validateOwnership(state.snapshot,{...base, exerciseId:'other'}));
  assert.throws(()=>validateOwnership(state.snapshot,{...base, workoutId:'other'}));
  const device = deviceState(state);
  assert.deepEqual(device.pendingAnnotationItems,['official-item']);
  assert.equal(device.data.annotations[0].note,'Seconda bozza');
  assert.equal(device.data.entries.length,state.snapshot.entries.length);
  const saved = {...annotation, weight:0, note:base.note, revision:'already-saved', updated_at:firstNote.createdAt};
  for(const receipt of [{id:'official-item'}, {id:'another-item',annotation:saved},
    {id:'official-item',annotation:{...saved,member_id:'another'}}, {id:'official-item',annotation:{...saved,item_id:'another-item'}},
    {id:'official-item',annotation:{...saved,note:'Altra bozza'}}, {id:'official-item',annotation:{...saved,weight:null}}]){
    assert.throws(()=>acknowledge(state,firstNote,receipt));
  }
  assert.equal(state.queue.length,2);
  acknowledge(state,firstNote,{id:'official-item',annotation:saved});
  assert.equal(state.snapshot.annotations[0].revision,'already-saved');
  assert.equal(secondNote.body.annotationRevision,'already-saved');
  secondNote.error = {status:409,message:'Conflitto'};
  state.snapshot.annotations[0] = {...saved,note:'Salvata altrove',revision:'altro-dispositivo'};
  const issue = deviceState(state).issues[0];
  assert.ok(issue.localDetails.includes(secondNote.body.note));
  assert.ok(issue.serverDetails.includes('Salvata altrove'));
  const discard = structuredClone(state);
  assert.equal(resolveIssue(discard,secondNote.operationId,'server').data.annotations[0].note,'Salvata altrove');
  assert.equal(resolveIssue(state,secondNote.operationId,'local').pending,1);
  assert.equal(secondNote.body.annotationRevision,'altro-dispositivo');
  assert.equal(secondNote.error,undefined);
  const invalid = structuredClone(state);
  invalid.snapshot.items=[];
  invalid.queue[0].error={status:409,message:'Riga rimossa'};
  assert.equal(deviceState(invalid).issues[0].canReapply,false);
  assert.throws(()=>resolveIssue(invalid,invalid.queue[0].operationId,'local'));
}
{
  const sessionId=crypto.randomUUID();
  const make=(body,error)=>({operationId:crypto.randomUUID(),createdAt:'2026-03-20T08:03:00.000Z',
    body:mutationSchema.parse(body),error});
  const begin=make({action:'session-start',sessionId,workoutId:'official',workoutVersion:official.version,
    startedAt:'2026-03-20T08:03:00.000Z'}, {status:409,code:'session_plan_changed',message:'Scheda cambiata'});
  const lifting={action:'entry',kind:'weight',sessionId,workoutId:'official',itemId:'official-item',exerciseId:'bench',
    seriesNumber:1,step:0,weight:25,reps:8,sets:1,note:'',date:'2026-03-20',rpe:8.5};
  const series=make(lifting);
  const lap=make({...lifting,kind:'timed_set',weight:0,reps:1,duration:20,rpe:undefined});
  const finish=make({action:'session-finish',sessionId,finishedAt:'2026-03-20T08:20:00.000Z'});
  const rename=make({action:'rename-time',lapId:lap.operationId,name:'Ultima ripetizione'});
  const state={...account(), queue:[begin,series,lap,rename,finish]};
  assert.equal(nextOperation(state),undefined);
  const recovered=resolveIssue(state,begin.operationId,'server');
  assert.deepEqual(recovered.issues.map(issue=>issue.canDetach),[true,true]);
  assert.equal(recovered.pending,3);
  assert.equal(nextOperation(state),undefined);
  resolveIssue(state,series.operationId,'detach');
  resolveIssue(state,lap.operationId,'detach');
  assert.equal(series.body.recoveredWorkoutId,'official');
  assert.equal(series.body.rpe,8.5);
  assert.equal(series.body.sessionId,undefined);
  assert.equal(lap.body.duration,20);
  assert.equal(rename.body.lapId,lap.operationId);
  acknowledge(state,series,{id:`serie:${owner}:${series.operationId}`});
  acknowledge(state,lap,{id:`tempo:${owner}:${lap.operationId}`});
  assert.equal(nextOperation(state),rename);
  acknowledge(state,rename,{id:`tempo:${owner}:${lap.operationId}`});
  assert.equal(state.queue.length,0);
  assert.equal(state.snapshot.entries.find(entry=>entry.id===`tempo:${owner}:${lap.operationId}`).note,'Ultima ripetizione');
}
console.log('OK: isolamento della copia locale, ID riconciliati, conflitti, recupero delle registrazioni e replay tardivo.');
