import assert from 'node:assert/strict';
import {readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const esbuildFolder=(await readdir('node_modules/.pnpm')).find(x=>x.startsWith('esbuild@'));
const {build}=await import(pathToFileURL(resolve('node_modules/.pnpm',esbuildFolder,'node_modules/esbuild/lib/main.js')).href);
const compiled=await build({entryPoints:['lib/gym-progress.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {historyEntries,cardioSpeed,exerciseIdentity}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const entries=[{id:'legacy'},{id:'w',kind:'weight'},{id:'s',kind:'stretch'},{id:'c',kind:'contraction'},{id:'cardio',kind:'cardio'}];
assert.deepEqual(historyEntries(entries,'weight').map(e=>e.id),['legacy','w']);
assert.deepEqual(historyEntries(entries,'stretch').map(e=>e.id),['s']);
assert.deepEqual(historyEntries(entries,'contraction').map(e=>e.id),['c']);
assert.deepEqual(historyEntries(entries,'cardio').map(e=>e.id),['cardio']);
assert.equal(historyEntries(entries,'all').length,5);
assert.equal(cardioSpeed({kind:'cardio',distance:5,duration:1800}),10);
assert.equal(cardioSpeed({kind:'cardio',speed:8,distance:5,duration:1800}),8);
assert.equal(cardioSpeed({kind:'cardio',duration:1800}),null);
assert.equal(cardioSpeed({kind:'cardio',distance:5,duration:0}),null);
assert.equal(cardioSpeed({kind:'weight',speed:10}),null);
assert.equal(exerciseIdentity({name:' Élevazioni  laterali ',muscle:'Spalle',description:' Due\nmanubri '}),exerciseIdentity({name:'élevazioni laterali',muscle:'SPALLE',description:'due manubri'}));
console.log('11 controlli su filtri, velocità e identità esercizi superati');
const {cardioChartPoints,trainingDays,trainingMonths}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const sessions=[
 {id:'second',kind:'cardio',performed_at:'2026-01-02',created_at:'2026-01-02T20:00:00Z',duration:900,speed:8},
 {id:'weight',kind:'weight',performed_at:'2026-01-01',created_at:'2026-01-01T20:00:00Z',weight:100},
 {id:'first',kind:'cardio',performed_at:'2026-01-02',created_at:'2026-01-02T19:00:00Z',duration:1800,distance:5},
 {id:'missing',kind:'cardio',performed_at:'2026-01-03',created_at:'2026-01-03T20:00:00Z',duration:1200},
];
assert.deepEqual(cardioChartPoints(sessions,'speed').map(p=>[p.id,p.value]),[['first',10],['second',8],['missing',null]]);
assert.deepEqual(cardioChartPoints(sessions,'duration').map(p=>p.value),[30,15,20]);
assert.deepEqual(cardioChartPoints(sessions,'distance').map(p=>p.value),[5,null,null]);
assert.equal(sessions[0].id,'second');
assert.deepEqual(cardioChartPoints([],'speed'),[]);
console.log('5 controlli grafico cardio superati');
const days=trainingDays(sessions);
assert.deepEqual(days,[
 {date:'2026-01-03',registrations:1},
 {date:'2026-01-02',registrations:2},
 {date:'2026-01-01',registrations:1},
]);
assert.deepEqual(trainingMonths(days,'2026-02-01').map(month=>[month.date,month.days]),[
 ['2025-09-01',0],['2025-10-01',0],['2025-11-01',0],
 ['2025-12-01',0],['2026-01-01',3],['2026-02-01',0],
]);
console.log('Statistiche allenamento verificate fra giorni condivisi e cambio anno');
