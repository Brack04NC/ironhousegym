import {first,rows} from './gym-db';
import {exerciseIdentity} from './gym-progress';
import {CARDIO_EXERCISES,warmupExercise,type Exercise,type Machine,type MachineField} from './gym-types';
import {defaultMachineFields} from './machine-settings';

export type MachineRow=Omit<Machine,'settings'>&{settings_json:string;availability_mutation_id?:string|null};
export const machineFromRow=(m:MachineRow):Machine=>{
 const {settings_json,availability_mutation_id:mutationId,...machine}=m;
 void mutationId;
 return {...machine,settings:JSON.parse(settings_json) as MachineField[]};
};

const currentCatalogVersion = 2;
const seedCardioExercise = (db:D1Database, exercise:{id:string;name:string}) =>
 db.prepare("INSERT INTO exercises (id,name,muscle,description) VALUES (?,?,'Cardio','') ON CONFLICT(id) DO NOTHING")
  .bind(exercise.id,exercise.name);
const markCatalogUpgraded = (db:D1Database) =>
 db.prepare("UPDATE gym SET machine_catalog_version=? WHERE id='main' AND machine_catalog_version<?")
  .bind(currentCatalogVersion,currentCatalogVersion);

// Keep the initial machine upgrade separate from later catalogue additions.
export async function ensureMachineCatalog(db:D1Database){
 const gym=await first<{machine_catalog_version:number}>(db,"SELECT machine_catalog_version FROM gym WHERE id='main'");
 if(!gym||gym.machine_catalog_version>=currentCatalogVersion)return;
 if(gym.machine_catalog_version===1){
  await db.batch([seedCardioExercise(db,warmupExercise),markCatalogUpgraded(db)]);
  return;
 }
 const exercises=await rows<Exercise>(db,'SELECT * FROM exercises WHERE owner_id IS NULL AND archived=0');
 const machines=await rows<MachineRow>(db,'SELECT * FROM machines');
 const statements:D1PreparedStatement[]=[];
 for(const e of CARDIO_EXERCISES)if(!exercises.some(x=>x.id===e.id)){
  exercises.push({id:e.id,owner_id:null,name:e.name,muscle:'Cardio',description:'',equipment:'free'});
  statements.push(seedCardioExercise(db,e));
 }
 for(const [eid,name,muscle] of [['machine-chest-incline-exercise','Chest press inclinata','Petto'],['machine-rowing-exercise','Rowing','Dorso']]){
  if(exercises.some(e=>exerciseIdentity(e)===exerciseIdentity({name,muscle,description:''})))continue;
  exercises.push({id:eid,owner_id:null,name,muscle,description:'',equipment:'machine'});
  statements.push(db.prepare('INSERT OR IGNORE INTO exercises (id,name,muscle,description,equipment) VALUES (?,?,?,?,?)').bind(eid,name,muscle,'','machine'));
 }
 for(const machine of machines){
  let e=exercises.find(e=>e.id===machine.exercise_id)||exercises.find(e=>exerciseIdentity(e)===exerciseIdentity(machine));
  if(!e){e={id:'machine-exercise-'+machine.id,owner_id:null,name:machine.name,muscle:machine.muscle,description:machine.description,equipment:'machine'};exercises.push(e);statements.push(db.prepare('INSERT OR IGNORE INTO exercises (id,name,muscle,description,equipment) VALUES (?,?,?,?,?)').bind(e.id,e.name,e.muscle,e.description,'machine'));}
  machine.exercise_id=e.id;e.equipment='machine';
  statements.push(db.prepare('UPDATE machines SET exercise_id=?,settings_json=? WHERE id=?').bind(e.id,JSON.stringify(defaultMachineFields(machine.name)),machine.id));
 }
 const equipmentNames=/chest\s*press|lat\s*machine|leg\s*(press|curl|extension)|pressa|croci ai cavi|pulley|pushdown|rowing|tapis|ellittica|cyclette|stair|scale mobili/i;
 for(const e of exercises){
  if(e.equipment!=='machine'&&!equipmentNames.test(e.name))continue;
  statements.push(db.prepare("UPDATE exercises SET equipment='machine' WHERE id=?").bind(e.id));
  let machine=machines.find(m=>m.exercise_id===e.id);
  if(!machine){machine={id:'catalog-machine-'+e.id,exercise_id:e.id,name:e.name,muscle:e.muscle,description:e.description,status:'available',settings_json:JSON.stringify(defaultMachineFields(e.name))};machines.push(machine);statements.push(db.prepare('INSERT OR IGNORE INTO machines (id,exercise_id,name,muscle,description,status,settings_json) VALUES (?,?,?,?,?,?,?)').bind(machine.id,e.id,e.name,e.muscle,e.description,'available',machine.settings_json));}
  statements.push(db.prepare("UPDATE workout_items SET machine_id=?,machine_name=? WHERE exercise_id=? AND machine_id IS NULL AND machine_name=''").bind(machine.id,machine.name,e.id));
 }
 statements.push(markCatalogUpgraded(db));
 await db.batch(statements);
}
