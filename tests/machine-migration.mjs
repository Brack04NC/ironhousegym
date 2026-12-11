import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,readdir,mkdir,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const esbuildFolder=(await readdir('node_modules/.pnpm')).find(x=>x.startsWith('esbuild@'));
const {build}=await import(pathToFileURL(resolve('node_modules/.pnpm',esbuildFolder,'node_modules/esbuild/lib/main.js')).href);
const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
const migrations=(await readdir('drizzle')).filter(x=>x.endsWith('.sql')).sort();
for(const file of migrations.filter(f=>f<'0006'))db.exec(await readFile('drizzle/'+file,'utf8'));
db.exec(`INSERT INTO gym VALUES ('main','admin','2026-01-01');
INSERT INTO members VALUES ('member','admin','Admin','admin@example.test','admin','active','2026-01-01');
INSERT INTO exercises (id,name,muscle,description) VALUES ('chest','Chest press','Petto',''),('bench','Panca piana','Petto','');
INSERT INTO machines VALUES ('existing-rowing','Rowing','Dorso','','maintenance');
INSERT INTO workouts (id,member_id,creator_id,title,official,created_at,updated_at) VALUES ('old-sheet','member','member','Scheda precedente',1,'2026-01-01','2026-01-01');
INSERT INTO workout_items (id,workout_id,exercise_id,position,sets,reps,target_weight,notes,description,machine_id,machine_name) VALUES ('old-chest','old-sheet','chest',0,3,'8',50,'Indicazioni trainer','',NULL,''),('legacy-pair','old-sheet','bench',1,3,'8',60,'Nota precedente','','existing-rowing','Rowing');
INSERT INTO annotations VALUES ('member','old-chest',52.5,'Nota atleta','2026-01-01');
INSERT INTO entries (id,member_id,exercise_id,workout_id,weight,reps,sets,performed_at,created_at) VALUES ('old-pr','member','chest','old-sheet',55,8,3,'2026-01-01','2026-01-01');`);
for(const file of migrations.filter(f=>f>='0006'))db.exec(await readFile('drizzle/'+file,'utf8'));
class Statement{
 constructor(sql,params=[]){this.sql=sql;this.params=params;}
 bind(...params){return new Statement(this.sql,params);}
 async first(){return db.prepare(this.sql).get(...this.params)??null;}
 async all(){return {success:true,results:db.prepare(this.sql).all(...this.params)};}
}
const adapter={prepare:sql=>new Statement(sql),batch:async statements=>{db.exec('BEGIN');try{const results=[];for(const statement of statements)results.push(await statement.all());db.exec('COMMIT');return results;}catch(e){db.exec('ROLLBACK');throw e;}}};
await mkdir('.sites-runtime',{recursive:true});
await build({entryPoints:['lib/gym-machine-catalog.ts','lib/machine-settings.ts'],outdir:resolve('.sites-runtime/machine-migration'),bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'silent',plugins:[{name:'test-d1',setup(b){b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'test'}));b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const env={};',loader:'js'}));}}]});
try{
 const {ensureMachineCatalog}=await import(pathToFileURL(resolve('.sites-runtime/machine-migration/gym-machine-catalog.js')).href);
 const {mergeMachineSettings}=await import(pathToFileURL(resolve('.sites-runtime/machine-migration/machine-settings.js')).href);
 await ensureMachineCatalog(adapter);
 assert.equal(db.prepare("SELECT equipment FROM exercises WHERE id='chest'").get().equipment,'machine');
 assert.equal(db.prepare("SELECT equipment FROM exercises WHERE id='bench'").get().equipment,'free');
 const upgraded=db.prepare("SELECT * FROM workout_items WHERE id='old-chest'").get();assert.ok(upgraded.machine_id);assert.equal(upgraded.exercise_id,'chest');assert.equal(upgraded.target_weight,50);assert.equal(upgraded.notes,'Indicazioni trainer');
 assert.equal(db.prepare("SELECT weight FROM annotations WHERE item_id='old-chest'").get().weight,52.5);
 assert.equal(db.prepare("SELECT weight FROM entries WHERE id='old-pr'").get().weight,55);
 assert.equal(db.prepare("SELECT machine_id FROM workout_items WHERE id='legacy-pair'").get().machine_id,'existing-rowing');
 const rowing=db.prepare("SELECT * FROM machines WHERE id='existing-rowing'").get();assert.equal(rowing.status,'maintenance');assert.ok(rowing.exercise_id);assert.ok(JSON.parse(rowing.settings_json).some(f=>f.label==='Appoggio'));
 const before=db.prepare('SELECT COUNT(*) n FROM machines').get().n;await ensureMachineCatalog(adapter);assert.equal(db.prepare('SELECT COUNT(*) n FROM machines').get().n,before);
 // A database with the original machine catalogue adds warmup without resetting existing settings.
 db.exec("DELETE FROM exercises WHERE id='cardio-warmup'; UPDATE gym SET machine_catalog_version=1; UPDATE machines SET settings_json='[]' WHERE id='existing-rowing';");
 await ensureMachineCatalog(adapter);
 await ensureMachineCatalog(adapter);
 assert.deepEqual({...db.prepare("SELECT name,muscle,equipment FROM exercises WHERE id='cardio-warmup'").get()},
  {name:'Riscaldamento',muscle:'Cardio',equipment:'free'});
 assert.equal(db.prepare('SELECT machine_catalog_version FROM gym').get().machine_catalog_version,2);
 assert.equal(db.prepare("SELECT settings_json FROM machines WHERE id='existing-rowing'").get().settings_json,'[]');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM machines').get().n,before);
 const template=[{id:'seat',label:'Seduta',type:'number',value:'3'},{id:'support',label:'Appoggio',type:'number',value:'4'}],saved=[{...template[0],value:''},{id:'personal-mono',label:'Mono',type:'boolean',value:'yes'}];
 const merged=mergeMachineSettings(template,saved);assert.equal(merged[0].value,'');assert.equal(merged[1].value,'4');assert.equal(merged[2].value,'yes');
 const retained=mergeMachineSettings([],saved);assert.equal(retained.find(f=>f.label==='Seduta').id,'personal-seat');assert.equal(retained.find(f=>f.label==='Mono').id,'personal-mono');
 const booleanTemplate={...template[0],type:'boolean',value:'yes'};
 const changed=mergeMachineSettings([booleanTemplate],[{...template[0],value:'8'},{id:'personal-seat',label:'Seduta',type:'text',value:'Alta'}]);
 assert.deepEqual(changed,[booleanTemplate,
  {id:'personal-seat',label:'Seduta (precedente)',type:'text',value:'Alta'},
  {id:'personal-seat-2',label:'Seduta (precedente 2)',type:'number',value:'8'}]);
 console.log('Migrazione verificata: schede, annotazioni, record e macchinari precedenti conservati; valori personali e predefiniti corretti.');
}finally{db.close();await rm(resolve('.sites-runtime/machine-migration'),{recursive:true,force:true});}
