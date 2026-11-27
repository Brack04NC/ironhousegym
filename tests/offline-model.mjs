import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const packages = await readdir('node_modules/.pnpm');
const folder = packages.find(name => name.startsWith('esbuild@'));
const {build} = await import(pathToFileURL(resolve('node_modules/.pnpm', folder, 'node_modules/esbuild/lib/main.js')).href);
const compiled = await build({entryPoints: ['lib/offline-model.ts'], bundle: true, write: false, format: 'esm', platform: 'node'});
const {acknowledge, deviceState, personalSnapshot, resolveIssue, validateOwnership} =
  await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));

const owner = 'athlete';
const athlete = {id: owner, role: 'user', status: 'active', name: 'Atleta', email: 'privata@example.test'};
const item = {exerciseId: 'bench', sets: 3, reps: '8', weight: 20, notes: '', description: ''};
const saved = {id:'w', member_id:owner, official:0, archived:0, version:7, title:'Server'};
const snapshot = personalSnapshot({
  member: athlete, selectedMember: athlete, workouts:[saved,{...saved,id:'official',official:1},{...saved,id:'other',member_id:'another'}],
  items:[{workout_id:'w', id:'server-item', exercise_id:'bench'},{workout_id:'other'}],
  exercises:[{id:'bench',owner_id:null},{id:'private',owner_id:'another'}], machines:[],
  entries:[{note:'storico'}], annotations:[{}], members:[{}], adminWorkouts:[{}],
});
assert.equal(snapshot.member.email,'');
assert.deepEqual(snapshot.workouts.map(w=>w.id),['w']);
assert.deepEqual(snapshot.items.map(i=>i.id),['server-item']);
assert.deepEqual(snapshot.exercises.map(e=>e.id),['bench']);
assert.deepEqual(snapshot.entries,[]);
assert.deepEqual(snapshot.members,[]);
assert.equal(personalSnapshot({...snapshot,member:{...athlete,role:'admin'}}),null);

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
console.log('OK: isolamento della copia locale, ID riconciliati, conflitti, recupero delle registrazioni e replay tardivo.');
