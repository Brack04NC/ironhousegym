import { z } from 'zod';
import { database, rows, first } from '@/lib/gym-db';
import {exerciseIdentity} from '@/lib/gym-progress';
import {CARDIO_EXERCISES} from '@/lib/gym-types';
import type { Member,Exercise,Machine,MachineField,MachineSettings } from '@/lib/gym-types';
import {ensureMachineCatalog,machineFromRow,type MachineRow} from '@/lib/gym-machine-catalog';
import {defaultMachineFields,validFieldValue} from '@/lib/machine-settings';
import {AuthError,requireGymIdentity,requireSameOrigin,type GymIdentity} from '@/lib/gym-auth';
import {readLimitedJson} from '@/lib/auth-request';
import {saveGymOperation} from '@/lib/gym-operation';
import {workoutLapEntryId,workoutTimeNameLimit} from '@/lib/workout-session';
import {workoutVariantSourceTitle} from '@/lib/workout-variant-title';
export const dynamic='force-dynamic';
class Problem extends Error{constructor(public status:number,message:string){super(message);}}
const now=()=>new Date().toISOString(),id=()=>crypto.randomUUID();
const clean=z.string().trim(),text=clean.max(3000),weight=z.number().finite().min(0).max(2000);
const publicMemberFields='id,name,email,role,status,created_at,subscription_type';
const currentMemberFields=publicMemberFields+', EXISTS(SELECT 1 FROM member_profile_photos WHERE member_id=members.id) AS has_profile_photo';
const machineField=z.object({id:clean.min(1).max(100),label:clean.min(1).max(60),type:z.enum(['text','number','boolean']),value:clean.max(200).default('')});
function checkFields(fields:MachineField[]){
 if(new Set(fields.map(f=>f.id)).size!==fields.length||new Set(fields.map(f=>f.label.normalize('NFKC').toLocaleLowerCase('it-IT'))).size!==fields.length)throw new Problem(400,'Ogni parametro deve avere un nome distinto.');
 if(fields.some(f=>!validFieldValue(f)))throw new Problem(400,'Controlla i valori dei parametri: usa un numero valido oppure Sì / No.');
}
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function failure(e:unknown){
 if(e instanceof Problem||e instanceof AuthError)return reply({error:e.message},e.status);
 if(e instanceof z.ZodError)return reply({error:'Controlla i campi: '+e.issues[0]?.message},400);
 if(e instanceof SyntaxError)return reply({error:'Richiesta non valida.'},400);
 console.error('Gym request failed',e instanceof Error?e.message:'unknown');
 return reply({error:'Impossibile completare l’operazione. I dati inseriti sono ancora disponibili: riprova.'},503);
}
async function current(db:D1Database,who:GymIdentity):Promise<Member>{
 let m=who.provider==='password'?await first<Member>(db,'SELECT '+currentMemberFields+' FROM members WHERE id=?',who.memberId!):who.provider==='google'?await first<Member>(db,'SELECT '+currentMemberFields+' FROM members WHERE id=? AND google_subject=?',who.memberId!,who.authId):await first<Member>(db,'SELECT '+currentMemberFields+' FROM members WHERE auth_id=?',who.authId);
 if(!m&&who.provider==='chatgpt'){const invited=await first<Member&{auth_id:string|null}>(db,'SELECT * FROM members WHERE email=?',who.email);
  if(invited&&!invited.auth_id&&invited.status==='active'){await db.prepare('UPDATE members SET auth_id=? WHERE id=? AND auth_id IS NULL').bind(who.authId,invited.id).run();m=await first<Member>(db,'SELECT '+currentMemberFields+' FROM members WHERE auth_id=?',who.authId);}}
 if(!m)throw new Problem(403,'La tua email non è ancora abilitata. Chiedi alla palestra di aggiungerti agli iscritti.');
 if(m.status!=='active')throw new Problem(403,'Il tuo accesso è sospeso. Contatta la palestra.');return m;
}
const admin=(m:Member)=>{if(m.role!=='admin')throw new Problem(403,'Questa operazione è riservata all’amministratore.');};
async function permittedWorkout(db:D1Database,m:Member,wid:string,edit=false){
 const w=await first<{id:string;member_id:string;official:number;archived:number;version:number}>(db,'SELECT * FROM workouts WHERE id=?',wid);
 if(!w)throw new Problem(404,'Scheda non trovata.');
 if(edit){if(w.official)admin(m);else if(w.member_id!==m.id)throw new Problem(403,'Puoi modificare soltanto le tue schede personali.');}
 else if(w.member_id!==m.id&&m.role!=='admin')throw new Problem(403,'Scheda non accessibile.');return w;
}
const catalog=[['bench','Panca piana con bilanciere','Petto'],['incline','Panca inclinata con manubri','Petto'],['chest','Chest press','Petto'],['fly','Croci ai cavi','Petto'],['lat','Lat machine','Dorso'],['row','Rematore con bilanciere','Dorso'],['pulley','Pulley basso','Dorso'],['pullup','Trazioni','Dorso'],['squat','Squat con bilanciere','Gambe'],['legpress','Pressa','Gambe'],['legcurl','Leg curl','Gambe'],['legext','Leg extension','Gambe'],['rdl','Stacco rumeno','Gambe'],['deadlift','Stacco da terra','Full body'],['ohp','Military press','Spalle'],['lateral','Alzate laterali','Spalle'],['curl','Curl con manubri','Bicipiti'],['pushdown','Pushdown ai cavi','Tricipiti'],['crunch','Crunch','Core']];
export async function GET(req:Request){try{
 const who=await requireGymIdentity(req.headers),db=database();const initialized=!!await first(db,'SELECT id FROM gym WHERE id=?','main');
 const base={initialized,identity:{name:who.name,email:who.email},members:[],exercises:[],workouts:[],items:[],annotations:[],entries:[],adminWorkouts:[],machines:[],machineSettings:[]};
 if(!initialized)return reply(base);
 const m=await current(db,who),selected=new URL(req.url).searchParams.get('member')||m.id;
 const ownData=selected===m.id;
 if(!ownData)admin(m);
 await ensureMachineCatalog(db);
 const target=await first<Member>(db,'SELECT '+publicMemberFields+' FROM members WHERE id=?',selected);if(!target)throw new Problem(404,'Iscritto non trovato.');
 const workoutItemFields=ownData?'i.*':`i.id,i.workout_id,i.exercise_id,i.machine_id,i.machine_name,i.position,
  i.sets,i.reps,CASE WHEN w.official=1 THEN i.target_weight END AS target_weight,i.notes,i.description`;
 const entryFields=ownData?'*':`id,member_id,kind,duration,distance,speed,exercise_id,workout_id,workout_item_id,
  series_number,0 AS weight,reps,sets,'' AS note,performed_at,created_at`;
 const entryScope=ownData?'':" AND kind IN ('stretch','contraction','cardio','timed_set')";
 const [exercises,workouts,items,entries,annotations,machineSettings]=await db.batch([
  db.prepare('SELECT * FROM exercises WHERE owner_id IS NULL OR owner_id=? ORDER BY name').bind(selected),
  db.prepare('SELECT * FROM workouts WHERE member_id=? ORDER BY archived,updated_at DESC').bind(selected),
  db.prepare(`SELECT ${workoutItemFields} FROM workout_items i JOIN workouts w ON w.id=i.workout_id WHERE w.member_id=? ORDER BY i.position`).bind(selected),
  db.prepare(`SELECT ${entryFields} FROM entries WHERE member_id=?${entryScope} ORDER BY performed_at DESC,created_at DESC`).bind(selected),
  ...(ownData?[
   db.prepare('SELECT * FROM annotations WHERE member_id=?').bind(selected),
   db.prepare('SELECT * FROM machine_settings WHERE member_id=?').bind(selected),
  ]:[]),
 ]);
 const ms=m.role==='admin'?await rows(db,`SELECT m.id,m.name,m.email,m.role,m.status,m.created_at,m.subscription_type,
  (SELECT COUNT(*) FROM workouts w WHERE w.member_id=m.id AND w.official=1 AND w.archived=0) workout_count,
  (SELECT COUNT(*) FROM entries e WHERE e.member_id=m.id) entry_count,
  (SELECT MAX(performed_at) FROM entries e WHERE e.member_id=m.id) last_entry,
  (SELECT CASE WHEN i.accepted_at IS NOT NULL THEN 'accepted'
               WHEN i.revoked_at IS NOT NULL THEN 'revoked'
               WHEN i.expires_at <= unixepoch() THEN 'expired'
               ELSE 'pending' END
   FROM member_invitations i WHERE i.member_id=m.id
   ORDER BY i.created_at DESC,i.rowid DESC LIMIT 1) last_invitation_status
  FROM members m ORDER BY m.created_at DESC`):[];
 const all=m.role==='admin'?await rows(db,'SELECT w.*,m.name member_name FROM workouts w JOIN members m ON m.id=w.member_id WHERE w.official=1 ORDER BY w.archived,w.updated_at DESC'):[];
 return reply({...base,member:m,selectedMember:target,members:ms,machines:(await rows<MachineRow>(db,'SELECT * FROM machines ORDER BY name')).map(machineFromRow),exercises:exercises.results,workouts:workouts.results,items:items.results,annotations:annotations?.results??[],entries:entries.results,machineSettings:((machineSettings?.results??[]) as (Omit<MachineSettings,'fields'>&{fields_json:string})[]).map(s=>({...s,fields:JSON.parse(s.fields_json)})),adminWorkouts:all});
}catch(e){return failure(e);}}
export async function POST(req:Request){try{
 const origin=req.headers.get('origin');if(origin&&origin!==new URL(req.url).origin)throw new Problem(403,'Origine della richiesta non consentita.');
 if(Number(req.headers.get('content-length')||0)>150000)throw new Problem(413,'La richiesta è troppo grande.');
 const who=await requireGymIdentity(req.headers);if(who.provider!=='chatgpt')requireSameOrigin(req);
 const db=database(),body=z.record(z.string(),z.unknown()).parse(await readLimitedJson(req,150000)),action=z.string().parse(body.action);
 if(action==='setup'){
  if(who.provider!=='chatgpt')throw new Problem(403,'La configurazione iniziale richiede l’account del proprietario.');
  const p=z.object({name:clean.min(2).max(100),examples:z.boolean().default(true)}).parse(body);
  if(await first(db,'SELECT id FROM gym WHERE id=?','main'))throw new Problem(409,'La palestra è già configurata.');
  const mid=id(),date=now();const statements=[db.prepare('INSERT INTO gym (id,owner_auth_id,created_at) VALUES (?,?,?)').bind('main',who.authId,date),db.prepare('INSERT INTO members (id,auth_id,name,email,role,status,created_at) VALUES (?,?,?,?,?,?,?)').bind(mid,who.authId,p.name,who.email,'admin','active',date)];
  for(const [eid,name,muscle]of catalog)statements.push(db.prepare('INSERT INTO exercises (id,name,muscle,description) VALUES (?,?,?,?)').bind(eid,name,muscle,''));
  if(p.examples)for(const [title,official,ids]of [['Upper · esempio',1,['bench','lat','ohp','curl']],['Lower · esempio personale',0,['squat','rdl','legcurl','crunch']]] as [string,number,string[]][]){
   const wid=id();statements.push(db.prepare('INSERT INTO workouts (id,member_id,creator_id,title,description,official,archived,version,created_at,updated_at) VALUES (?,?,?,?,?,?,0,1,?,?)').bind(wid,mid,mid,title,'Scheda di esempio. Personalizza le indicazioni con il trainer prima di utilizzarla.',official,date,date));
   ids.forEach((eid,i)=>statements.push(db.prepare('INSERT INTO workout_items (id,workout_id,exercise_id,position,sets,reps,notes,description) VALUES (?,?,?,?,?,?,?,?)').bind(id(),wid,eid,i,3,'8–12','','')));
  }
  await db.batch(statements);await ensureMachineCatalog(db);return reply({ok:true,id:mid},201);
 }
 const m=await current(db,who);
 const offlineAction=action==='workout'||action==='entry'||action==='rename-time';
 if(offlineAction&&body.operationId!==undefined&&body.expectedMemberId===undefined)throw new Problem(400,'Per sincronizzare occorre identificare l’iscritto attivo.');
 if(offlineAction&&body.expectedMemberId!==undefined&&body.expectedMemberId!==m.id)return reply({error:'L’account attivo è cambiato. Riapri la sessione corretta per sincronizzare.',code:'account_changed'},403);
 const operationId=offlineAction?z.string().uuid().optional().parse(body.operationId)?.toLowerCase():undefined;
 await ensureMachineCatalog(db);
 if(action==='member'){
  admin(m);const p=z.object({
   id:clean.optional(),name:clean.min(2).max(100),email:clean.email().max(200),
   role:z.enum(['admin','user']),status:z.enum(['active','suspended']),
   subscription_type:clean.max(80,'Il tipo di abbonamento può contenere al massimo 80 caratteri.').nullable().optional(),
  }).parse(body);
  const memberId=p.id||id();
  const subscriptionType=p.subscription_type||null;
  if(p.id){const t=await first<Member&{auth_id:string|null;google_subject:string|null}>(db,'SELECT * FROM members WHERE id=?',p.id);if(!t)throw new Problem(404,'Iscritto non trovato.');
   if((t.auth_id||t.google_subject||await first(db,'SELECT member_id FROM member_credentials WHERE member_id=?',t.id))&&p.email.toLowerCase()!==t.email)throw new Problem(400,'L’email di un account già attivato non può essere cambiata.');
   if(p.id===m.id&&(p.role!=='admin'||p.status!=='active'))throw new Problem(400,'Mantieni attivo il tuo account amministratore.');
   if(await first(db,'SELECT id FROM members WHERE email=? AND id<>?',p.email.toLowerCase(),p.id))throw new Problem(409,'Questa email è già presente tra gli iscritti.');
   const email=p.email.toLowerCase();
   // Every statement checks the same pre-update account state inside the D1 transaction.
   const editable=`id=? AND email=? AND (email=? OR (auth_id IS NULL AND google_subject IS NULL
     AND NOT EXISTS (SELECT 1 FROM member_credentials WHERE member_id=members.id)))`;
   const params=[p.id,t.email,email];
   const eligibleMember=`SELECT id FROM members WHERE ${editable}`;
   const updates:D1PreparedStatement[]=[];
   if(email!==t.email||p.status==='suspended'){
    updates.push(db.prepare(`DELETE FROM password_setup_tokens WHERE member_id IN (${eligibleMember})`).bind(...params));
    updates.push(db.prepare(`UPDATE member_invitations SET revoked_at=? WHERE member_id IN (${eligibleMember}) AND accepted_at IS NULL AND revoked_at IS NULL`).bind(now(),...params));
   }
   if(p.status==='suspended')updates.push(db.prepare(`DELETE FROM google_sessions WHERE member_id IN (${eligibleMember})`).bind(...params));
   updates.push(db.prepare(`UPDATE members SET name=?,email=?,role=?,status=?,
     subscription_type=CASE WHEN ?=1 THEN ? ELSE subscription_type END WHERE ${editable}`)
    .bind(p.name,email,p.role,p.status,p.subscription_type===undefined?0:1,subscriptionType,...params));
   const result=await db.batch(updates);
   if(!result[result.length-1].meta.changes)throw new Problem(409,'L’iscritto è stato aggiornato. Ricarica il profilo prima di riprovare.');
  }else{
   const email=p.email.toLowerCase();
   if(await first(db,'SELECT id FROM members WHERE email=?',email))throw new Problem(409,'Questa email è già presente tra gli iscritti.');
   await db.prepare('INSERT INTO members (id,name,email,role,status,created_at,subscription_type) VALUES (?,?,?,?,?,?,?)')
    .bind(memberId,p.name,email,p.role,p.status,now(),subscriptionType).run();
  }
  return reply({ok:true,id:memberId});
 }
 if(action==='machine'){
  admin(m);const p=z.object({id:clean.optional(),name:clean.min(2).max(100),muscle:clean.min(1).max(60),description:text.default(''),status:z.enum(['available','maintenance']),settings:z.array(machineField).max(24).optional()}).parse(body);
  const previous=p.id?await first<MachineRow>(db,'SELECT * FROM machines WHERE id=?',p.id):null;if(p.id&&!previous)throw new Problem(404,'Macchinario non trovato.');
  const settings=p.settings??(previous?machineFromRow(previous).settings:defaultMachineFields(p.name));checkFields(settings);
  if(settings.some(f=>f.id.startsWith('personal-')))throw new Problem(400,'I parametri di base devono avere identificativi distinti da quelli personali.');
  const shared=await rows<Exercise>(db,'SELECT * FROM exercises WHERE owner_id IS NULL AND archived=0'),match=shared.find(e=>exerciseIdentity(e)===exerciseIdentity(p));
  const currentExercise=shared.find(e=>e.id===previous?.exercise_id),links=currentExercise?await first<{n:number}>(db,'SELECT COUNT(*) n FROM machines WHERE exercise_id=?',currentExercise.id):null;
  const eid=match?.id||(currentExercise&&links?.n===1?currentExercise.id:id()),mid=p.id||id(),exists=shared.some(e=>e.id===eid),key=JSON.stringify(['shared',exerciseIdentity(p)]);
  const statements=[exists?db.prepare("UPDATE exercises SET name=?,muscle=?,description=?,identity_key=?,equipment='machine' WHERE id=?").bind(p.name,p.muscle,p.description,key,eid):db.prepare('INSERT INTO exercises (id,name,muscle,description,identity_key,equipment) VALUES (?,?,?,?,?,?)').bind(eid,p.name,p.muscle,p.description,key,'machine')];
  if(previous)statements.push(db.prepare('UPDATE machines SET exercise_id=?,name=?,muscle=?,description=?,status=?,settings_json=? WHERE id=?').bind(eid,p.name,p.muscle,p.description,p.status,JSON.stringify(settings),mid));
  else statements.push(db.prepare('INSERT INTO machines (id,exercise_id,name,muscle,description,status,settings_json) VALUES (?,?,?,?,?,?,?)').bind(mid,eid,p.name,p.muscle,p.description,p.status,JSON.stringify(settings)));
  if(previous?.exercise_id&&previous.exercise_id!==eid)statements.push(db.prepare('UPDATE exercises SET archived=1,identity_key=NULL WHERE id=? AND NOT EXISTS (SELECT 1 FROM machines WHERE exercise_id=?)').bind(previous.exercise_id,previous.exercise_id));
  // Existing uses of an exercise converted by the admin keep their stable exercise ID.
  statements.push(db.prepare("UPDATE workout_items SET machine_id=?,machine_name=? WHERE exercise_id=? AND machine_id IS NULL AND machine_name=''").bind(mid,p.name,eid));
  try{await db.batch(statements);}catch(e){if(/unique constraint.*exercises|idx_exercises_identity/i.test(e instanceof Error?e.message:''))throw new Problem(409,'Il catalogo è stato aggiornato: ricarica e scegli il macchinario presente.');throw e;}
  return reply({ok:true,id:mid,exerciseId:eid});
 }
 if(action==='machine-settings'){
  const p=z.object({machineId:clean.min(1),memberId:clean.optional(),version:z.number().int().min(0),fields:z.array(machineField).max(48)}).parse(body);
  if(p.memberId&&p.memberId!==m.id)throw new Problem(403,'Puoi modificare soltanto i tuoi settaggi personali.');
  const machine=await first<MachineRow>(db,'SELECT * FROM machines WHERE id=?',p.machineId);if(!machine)throw new Problem(404,'Macchinario non trovato.');
  const template=machineFromRow(machine).settings,defaults=new Map(template.map(f=>[f.id,f]));
  const previous=await first<{fields_json:string;version:number}>(db,'SELECT fields_json,version FROM machine_settings WHERE member_id=? AND machine_id=?',m.id,p.machineId);
  if((previous?.version??0)!==p.version)throw new Problem(409,'I settaggi sono stati aggiornati altrove. Ricarica prima di modificarli.');
  const personal=p.fields.filter(f=>!defaults.has(f.id));if(personal.length>24||personal.some(f=>!f.id.startsWith('personal-')))throw new Problem(400,'Usa al massimo 24 parametri personali.');
  const normalized=p.fields.map(f=>defaults.has(f.id)?{...defaults.get(f.id)!,value:f.value}:f);checkFields(normalized);
  const saved=new Set((previous?JSON.parse(previous.fields_json) as MachineField[]:[]).map(f=>f.id));
  const fields=normalized.filter(f=>!defaults.has(f.id)||saved.has(f.id)||f.value!==defaults.get(f.id)!.value),updatedAt=now();
  const result=await db.prepare('INSERT INTO machine_settings (member_id,machine_id,fields_json,version,updated_at) SELECT ?,?,?,1,? WHERE ?=0 OR EXISTS (SELECT 1 FROM machine_settings WHERE member_id=? AND machine_id=?) ON CONFLICT(member_id,machine_id) DO UPDATE SET fields_json=excluded.fields_json,version=machine_settings.version+1,updated_at=excluded.updated_at WHERE machine_settings.version=?').bind(m.id,p.machineId,JSON.stringify(fields),updatedAt,p.version,m.id,p.machineId,p.version).run();
  if(!result.meta.changes)throw new Problem(409,'I settaggi sono stati aggiornati altrove. Ricarica prima di modificarli.');
  return reply({ok:true,settings:{member_id:m.id,machine_id:p.machineId,fields,version:p.version+1,updated_at:updatedAt}});
 }
 if(action==='delete-machine'){
  admin(m);const p=z.object({id:clean}).parse(body),machine=await first<MachineRow>(db,'SELECT * FROM machines WHERE id=?',p.id);if(!machine)throw new Problem(404,'Macchinario non trovato.');
  await db.batch([db.prepare('DELETE FROM machines WHERE id=?').bind(p.id),db.prepare('UPDATE exercises SET archived=1,identity_key=NULL WHERE id=? AND NOT EXISTS (SELECT 1 FROM machines WHERE exercise_id=?)').bind(machine.exercise_id,machine.exercise_id)]);return reply({ok:true});
 }
 if(action==='delete-exercise'){
  const p=z.object({id:clean}).parse(body),e=await first<Exercise>(db,'SELECT * FROM exercises WHERE id=?',p.id);
  if(!e)throw new Problem(404,'Esercizio non trovato.');
  if(e.owner_id!==m.id){if(e.owner_id!==null)throw new Problem(403,'Puoi eliminare soltanto i tuoi esercizi personali.');admin(m);}
  if(e.equipment==='machine')throw new Problem(409,'Gestisci questo elemento dalla sezione Macchinari.');
  if(CARDIO_EXERCISES.some(e=>e.id===p.id))throw new Problem(409,'Le attività cardio di base possono essere modificate ma non eliminate.');
  if(e.owner_id===null){const result=await db.prepare('DELETE FROM exercises WHERE id=? AND owner_id IS NULL AND NOT EXISTS (SELECT 1 FROM workout_items WHERE exercise_id=?) AND NOT EXISTS (SELECT 1 FROM entries WHERE exercise_id=?)').bind(p.id,p.id,p.id).run();if(!result.meta.changes)throw new Problem(409,'L’esercizio è utilizzato in una scheda o nello storico: puoi modificarlo, ma non eliminarlo.');}
  else await db.prepare('UPDATE exercises SET archived=1,identity_key=NULL WHERE id=? AND owner_id=?').bind(p.id,m.id).run();
  return reply({ok:true});
 }
 if(action==='exercise'){
  const p=z.object({id:clean.optional(),name:clean.min(2).max(100),muscle:clean.min(1).max(60),description:text.default(''),shared:z.boolean().default(false)}).parse(body);if(p.shared)admin(m);
  if(p.id){admin(m);const e=await first<Exercise>(db,'SELECT * FROM exercises WHERE id=? AND owner_id IS NULL',p.id);if(!e)throw new Problem(403,'Puoi gestire soltanto gli esercizi del catalogo palestra.');if(e.equipment==='machine')throw new Problem(409,'Modifica questo elemento dalla sezione Macchinari.');}
  const identityKey=exerciseIdentity(p),key=JSON.stringify([p.id||p.shared?'shared':m.id,identityKey]),visible=await rows<Exercise>(db,'SELECT * FROM exercises WHERE archived=0 AND (owner_id IS NULL OR owner_id=?)',m.id);
  if(visible.some(e=>e.id!==p.id&&exerciseIdentity(e)===identityKey))throw new Problem(409,'Esiste già un esercizio con lo stesso nome, gruppo e descrizione. Seleziona quello presente nel catalogo.');
  const eid=p.id||id();try{
   if(p.id)await db.prepare('UPDATE exercises SET name=?,muscle=?,description=?,identity_key=? WHERE id=? AND owner_id IS NULL').bind(p.name,p.muscle,p.description,key,p.id).run();
   else await db.prepare('INSERT INTO exercises (id,owner_id,name,muscle,description,identity_key) VALUES (?,?,?,?,?,?)').bind(eid,p.shared?null:m.id,p.name,p.muscle,p.description,key).run();
  }catch(e){if(/unique constraint.*exercises|idx_exercises_identity/i.test(e instanceof Error?e.message:''))throw new Problem(409,'Esiste già un esercizio con lo stesso nome, gruppo e descrizione.');throw e;}
  return reply({ok:true,id:eid},p.id?200:201);
 }
 if(action==='workout'){
  const p=z.object({id:clean.optional(),version:z.number().int().optional(),memberId:clean,official:z.boolean(),title:clean.min(2).max(100),description:text.default(''),
   variantOfWorkoutId:clean.min(1).max(100).optional(),useDefaultVariantTitle:z.boolean().optional(),
   items:z.array(z.object({id:clean.optional(),exerciseId:clean,machineId:clean.min(1).nullable().optional(),sets:z.number().int().min(1).max(100),reps:clean.min(1).max(40),weight:weight.nullable(),notes:text.default(''),description:text.default('')})).min(1,'Aggiungi almeno un esercizio.').max(60)}).parse(body);
  if(p.official)admin(m);if(!p.official&&p.memberId!==m.id)throw new Problem(403,'Le schede personali possono essere create solo per te.');
  if(p.variantOfWorkoutId&&(p.id||p.official||p.version!==undefined||!operationId)){
   throw new Problem(400,'Una variante deve essere una nuova scheda personale con un identificativo di operazione.');
  }
  if(p.useDefaultVariantTitle&&!p.variantOfWorkoutId)throw new Problem(400,'Seleziona la scheda ufficiale di origine.');
  return await saveGymOperation(db,m.id,operationId,'workout',p,async commit=>{
   const recipient=await first<{status:string}>(db,'SELECT status FROM members WHERE id=?',p.memberId);
   if(!recipient)throw new Problem(404,'Iscritto non trovato.');
   if(p.official&&!p.id&&recipient.status!=='active')throw new Problem(409,'Seleziona un iscritto attivo.');
   const variantSource=p.variantOfWorkoutId
    ? await first<{title:string}>(db,'SELECT title FROM workouts WHERE id=? AND member_id=? AND official=1 AND archived=0',p.variantOfWorkoutId,m.id)
    : null;
   if(p.variantOfWorkoutId&&!variantSource)throw new Problem(404,'Scheda ufficiale attiva non disponibile.');
   let version=1;if(p.id){const w=await permittedWorkout(db,m,p.id,true);if(w.member_id!==p.memberId||Boolean(w.official)!==p.official)throw new Problem(400,'Non è possibile cambiare proprietario o tipo di una scheda.');if(w.archived)throw new Problem(400,'Ripristina la scheda prima di modificarla.');if(p.version!==w.version)throw new Problem(409,'La scheda è stata aggiornata. Ricarica prima di modificarla.');version=w.version+1;}
   const allowed=await rows<Exercise>(db,'SELECT * FROM exercises WHERE (owner_id IS NULL OR owner_id=?) AND (archived=0 OR id IN (SELECT exercise_id FROM workout_items WHERE workout_id=?))',p.memberId,p.id||''),set=new Set(allowed.map(e=>e.id)),exerciseMap=new Map(allowed.map(e=>[e.id,e]));if(p.items.some(i=>!set.has(i.exerciseId)))throw new Problem(400,'Uno degli esercizi non è disponibile per questo iscritto.');
   const wid=p.id||operationId||id(),date=now(),mutationId=id(),old=p.id?await rows<{id:string;exercise_id:string;machine_id:string|null;machine_name:string}>(db,'SELECT id,exercise_id,machine_id,machine_name FROM workout_items WHERE workout_id=?',wid):[],oldMap=new Map(old.map(x=>[x.id,x.exercise_id]));
   const known=p.items.flatMap(i=>i.id?[i.id]:[]);if(new Set(known).size!==known.length||known.some(i=>!oldMap.has(i)))throw new Problem(400,'Esercizi della scheda non validi.');
   const machineList=await rows<Machine>(db,'SELECT * FROM machines'),machineMap=new Map(machineList.map(machine=>[machine.id,machine])),oldItems=new Map(old.map(item=>[item.id,item]));
   const itemsWithMachines=p.items.map(item=>{const previous=item.id?oldItems.get(item.id):undefined,machineId=item.machineId===undefined?previous?.machine_id??null:item.machineId,machine=machineId?machineMap.get(machineId):undefined;
    if(machineId&&!machine)throw new Problem(400,'Il macchinario selezionato non è più disponibile. Scegline un altro.');
    if(machine?.status==='maintenance'&&previous?.machine_id!==machineId)throw new Problem(400,'Il macchinario selezionato è in manutenzione.');
    const legacy=previous?.exercise_id===item.exerciseId&&previous?.machine_id===machineId;
    if(machine&&machine.exercise_id!==item.exerciseId&&!legacy)throw new Problem(400,'Seleziona direttamente il macchinario, oppure un esercizio senza macchina.');
    if(!machine&&exerciseMap.get(item.exerciseId)?.equipment==='machine'&&!legacy)throw new Problem(400,'Questo esercizio richiede un macchinario: selezionalo nella sezione Macchinari.');
    return {...item,machineId,machineName:machine?.name||(legacy?previous?.machine_name:'')||''};
   });
   const statements:D1PreparedStatement[]=[];
   if(p.id)statements.push(db.prepare('UPDATE workouts SET title=?,description=?,version=?,updated_at=?,mutation_id=? WHERE id=? AND version=?').bind(p.title,p.description,version,date,mutationId,wid,p.version!));
   else if(variantSource)statements.push(db.prepare(`
    INSERT INTO workouts (id,member_id,creator_id,title,description,official,archived,version,created_at,updated_at,mutation_id,variant_of_workout_id,variant_number)
    SELECT ?,source.member_id,?,
      CASE WHEN ? THEN printf('Variante %d - %s',ordinal.number,?) ELSE ? END,
      ?,0,0,1,?,?,?,source.id,ordinal.number
    FROM workouts source
    JOIN members athlete ON athlete.id=source.member_id AND athlete.status='active'
    JOIN (SELECT COALESCE(MAX(variant_number),0)+1 AS number FROM workouts WHERE variant_of_workout_id=?) ordinal
    WHERE source.id=? AND source.member_id=? AND source.official=1 AND source.archived=0
    ON CONFLICT(id) DO NOTHING
   `).bind(wid,m.id,p.useDefaultVariantTitle?1:0,workoutVariantSourceTitle(variantSource.title),p.title,p.description,date,date,mutationId,
    p.variantOfWorkoutId,p.variantOfWorkoutId,m.id));
   else statements.push(db.prepare(`
    INSERT INTO workouts (id,member_id,creator_id,title,description,official,archived,version,created_at,updated_at,mutation_id)
    SELECT ?,recipient.id,?,?,?,?,0,1,?,?,? FROM members recipient
    WHERE recipient.id=? AND (recipient.status='active' OR ?=0) ON CONFLICT(id) DO NOTHING
   `).bind(wid,m.id,p.title,p.description,p.official?1:0,date,date,mutationId,p.memberId,p.official?1:0));
   for(const o of old)if(!p.items.some(i=>i.id===o.id))statements.push(db.prepare('DELETE FROM workout_items WHERE id=? AND EXISTS (SELECT id FROM workouts WHERE id=? AND version=? AND updated_at=? AND mutation_id=?)').bind(o.id,wid,version,date,mutationId));
   const itemIds=itemsWithMachines.map(i=>i.id||id());
   itemsWithMachines.forEach((i,index)=>{
    if(i.id&&oldMap.get(i.id)!==i.exerciseId)statements.push(db.prepare('DELETE FROM annotations WHERE item_id=? AND EXISTS (SELECT id FROM workouts WHERE id=? AND version=? AND updated_at=? AND mutation_id=?)').bind(i.id,wid,version,date,mutationId));
    statements.push(db.prepare('INSERT INTO workout_items (id,workout_id,exercise_id,position,sets,reps,target_weight,notes,description,machine_id,machine_name) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT id FROM workouts WHERE id=? AND version=? AND updated_at=? AND mutation_id=?) ON CONFLICT(id) DO UPDATE SET exercise_id=excluded.exercise_id,position=excluded.position,sets=excluded.sets,reps=excluded.reps,target_weight=excluded.target_weight,notes=excluded.notes,description=excluded.description,machine_id=excluded.machine_id,machine_name=excluded.machine_name').bind(itemIds[index],wid,i.exerciseId,index,i.sets,i.reps,i.weight,i.notes,i.description,i.machineId,i.machineName,wid,version,date,mutationId));
   });
   return commit(statements,{ok:true,id:wid,version,itemIds},p.id?200:201,{workoutId:wid,mutationId});
  });
 }
 if(action==='archive'){
  const p=z.object({id:clean,archived:z.boolean()}).parse(body);await permittedWorkout(db,m,p.id,true);const changedAt=now();
  const updates=[db.prepare('UPDATE workouts SET archived=?,updated_at=?,version=version+1 WHERE id=?').bind(p.archived?1:0,changedAt,p.id)];
  if(p.archived)updates.push(db.prepare("UPDATE workout_shares SET revoked_at=?,snapshot_json='[]' WHERE workout_id=? AND revoked_at IS NULL").bind(changedAt,p.id));
  await db.batch(updates);return reply({ok:true});
 }
 if(action==='annotation'){
  const p=z.object({itemId:clean,weight:weight.nullable(),note:text}).parse(body),i=await first<{workout_id:string}>(db,'SELECT workout_id FROM workout_items WHERE id=?',p.itemId);if(!i)throw new Problem(404,'Esercizio non trovato.');
  const w=await permittedWorkout(db,m,i.workout_id);if(w.member_id!==m.id||w.archived)throw new Problem(403,'Puoi annotare soltanto le tue schede attive.');
  await db.prepare('INSERT INTO annotations (member_id,item_id,weight,note,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(member_id,item_id) DO UPDATE SET weight=excluded.weight,note=excluded.note,updated_at=excluded.updated_at').bind(m.id,p.itemId,p.weight,p.note,now()).run();return reply({ok:true});
 }
 if(action==='entry'){
  const p=z.object({kind:z.enum(['weight','stretch','contraction','cardio','timed_set']).default('weight'),duration:z.number().finite().positive().max(86400).nullable().optional(),distance:z.number().finite().positive().max(1000).nullable().optional(),speed:z.number().finite().positive().max(200).nullable().optional(),exerciseId:clean,workoutId:clean.nullable(),itemId:clean.optional(),weight,reps:z.number().int().min(1).max(1000),sets:z.number().int().min(1).max(100),note:text.default(''),date:clean.regex(/^\d{4}-\d{2}-\d{2}$/),seriesNumber:z.number().int().min(1).max(100).optional()}).parse(body),parsed=new Date(p.date+'T12:00:00Z');
  return await saveGymOperation(db,m.id,operationId,'entry',p,async commit=>{
   if(p.kind!=='weight'&&!p.duration)throw new Problem(400,'Inserisci una durata maggiore di zero.');
   if(p.kind!=='cardio'&&p.speed!=null)throw new Problem(400,'La velocità è prevista solo per il cardio.');
   if(p.kind!=='cardio'&&p.distance!=null)throw new Problem(400,'La distanza è prevista solo per il cardio.');
   const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
   if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==p.date||p.date>today)throw new Problem(400,'Inserisci una data valida, non futura.');
   if(!await first(db,'SELECT id FROM exercises WHERE id=? AND (owner_id IS NULL OR owner_id=?)',p.exerciseId,m.id))throw new Problem(403,'Esercizio non accessibile.');
   if(p.kind==='timed_set'){
    if(!operationId||!p.workoutId||!p.itemId||!p.seriesNumber||p.weight!==0||p.reps!==1||p.sets!==1)throw new Problem(400,'Indica la scheda, l’esercizio e la serie del tempo.');
    const w=await permittedWorkout(db,m,p.workoutId);
    if(w.member_id!==m.id)throw new Problem(403,'Puoi cronometrare soltanto le tue schede.');
    const entryId=workoutLapEntryId(m.id,operationId);
    // Validate the assignment and series inside the write so a concurrent sheet edit
    // cannot leave a lap (or its replay receipt) attached to a different exercise.
    const insert=db.prepare(`
      INSERT INTO entries (id,member_id,exercise_id,workout_id,weight,reps,sets,note,performed_at,created_at,kind,duration,workout_item_id,series_number)
      SELECT ?,w.member_id,i.exercise_id,w.id,0,1,1,?,?,?,'timed_set',?,i.id,?
      FROM workout_items i JOIN workouts w ON w.id=i.workout_id
      JOIN members m ON m.id=w.member_id JOIN exercises e ON e.id=i.exercise_id
      WHERE w.id=? AND w.member_id=? AND w.archived=0 AND m.status='active'
        AND i.id=? AND i.exercise_id=? AND i.sets>=? AND (e.owner_id IS NULL OR e.owner_id=m.id)
    `).bind(entryId,p.note,p.date,now(),p.duration!,p.seriesNumber,p.workoutId,m.id,p.itemId,p.exerciseId,p.seriesNumber);
    return commit([insert],{ok:true,id:entryId},201,{entryId});
   }else if(p.workoutId){const w=await permittedWorkout(db,m,p.workoutId);if(w.member_id!==m.id||w.archived)throw new Problem(403,'Seleziona una tua scheda attiva.');if(!await first(db,'SELECT id FROM workout_items WHERE workout_id=? AND exercise_id=?',p.workoutId,p.exerciseId))throw new Problem(400,'L’esercizio non appartiene alla scheda.');}
   const entryId=id();
   const statements=[db.prepare('INSERT INTO entries (id,member_id,exercise_id,workout_id,weight,reps,sets,note,performed_at,created_at,kind,duration,distance,speed,workout_item_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(entryId,m.id,p.exerciseId,p.workoutId,p.weight,p.reps,p.sets,p.note,p.date,now(),p.kind,p.kind==='weight'?null:p.duration!,p.kind==='cardio'?p.distance??null:null,p.kind==='cardio'?p.speed??null:null,p.kind==='weight'?p.itemId??null:null)];
   if(p.itemId&&p.kind==='weight'){if(!await first(db,'SELECT i.id FROM workout_items i JOIN workouts w ON w.id=i.workout_id WHERE i.id=? AND i.exercise_id=? AND w.id=? AND w.member_id=?',p.itemId,p.exerciseId,p.workoutId,m.id))throw new Problem(400,'Esercizio della scheda non valido.');statements.push(db.prepare('INSERT INTO annotations (member_id,item_id,weight,note,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(member_id,item_id) DO UPDATE SET weight=excluded.weight,note=excluded.note,updated_at=excluded.updated_at').bind(m.id,p.itemId,p.weight,p.note,now()));}
   return commit(statements,{ok:true,id:entryId},201);
  });
 }
 if(action==='rename-time'){
  const p=z.object({lapId:z.uuid().toLowerCase(),name:clean.min(1).max(workoutTimeNameLimit)}).parse(body);
  if(!operationId)throw new Problem(400,'Identifica l’operazione del tempo.');
  const entryId=workoutLapEntryId(m.id,p.lapId);
  return saveGymOperation(db,m.id,operationId,'rename-time',p,commit=>{
   const update=db.prepare("UPDATE entries SET note=? WHERE id=? AND member_id=? AND kind='timed_set'").bind(p.name,entryId,m.id);
   return commit([update],{ok:true,id:entryId},200,{entryId,rename:true});
  });
 }
 if(action==='delete-entry'){
  const p=z.object({id:clean}).parse(body),e=await first<{member_id:string}>(db,'SELECT member_id FROM entries WHERE id=?',p.id);if(!e)throw new Problem(404,'Registrazione non trovata.');if(e.member_id!==m.id)throw new Problem(403,'Puoi eliminare soltanto le tue registrazioni.');await db.prepare('DELETE FROM entries WHERE id=? AND member_id=?').bind(p.id,m.id).run();return reply({ok:true});
 }
 throw new Problem(400,'Operazione non riconosciuta.');
}catch(e){return failure(e);}}
