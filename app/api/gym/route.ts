import {changeWorkoutOccurrence,readCalendarSessions,readWorkoutCalendar,readWorkoutReminderSettings,saveWorkoutReminderSettings} from '@/lib/workout-calendar-db';
import { z } from 'zod';
import {readWorkoutLibrary, writeWorkoutLibrary, WorkoutLibraryError} from '@/lib/workout-library-db';
import { database, rows, first } from '@/lib/gym-db';
import {exerciseIdentity} from '@/lib/gym-progress';
import {CARDIO_EXERCISES,isWarmupRegistration,isWorkoutSeriesRegistration,WARMUP_EXERCISE_ID} from '@/lib/gym-types';
import type { Annotation,Member,Exercise,Machine,MachineField,MachineSettings } from '@/lib/gym-types';
import {ensureMachineCatalog,machineFromRow,type MachineRow} from '@/lib/gym-machine-catalog';
import {activeMachineAlternative,machineAvailabilityInput,machineInterventions,recordMachineIntervention,updateMachineAvailability} from '@/lib/gym-machine-availability';
import {defaultMachineFields,machineTemplateKey,mergeMachineSettings,personalMachineFieldLimit,validFieldValue} from '@/lib/machine-settings';
import {appAccessBlockedError,AuthError,requireGymIdentity,requireSameOrigin,type GymIdentity} from '@/lib/gym-auth';
import {readLimitedJson} from '@/lib/auth-request';
import {saveGymOperation} from '@/lib/gym-operation';
import {workoutLapEntryId,workoutSeriesEntryId,workoutTimeNameLimit} from '@/lib/workout-session';
import {parseWorkoutSessionHistory,workoutSessionEntryFields} from '@/lib/workout-session-history';
import {readRecentWorkoutSessions,readWorkoutSessionDetail,readWorkoutSessionHistory,recoveredWorkoutSessionEntry,saveWorkoutSessionFinish,saveWorkoutSessionStart,WorkoutSessionProblem,workoutSessionEntry} from '@/lib/workout-session-db';
import {warmupMinutes} from '@/lib/workout-duration';
import {workoutVariantSourceTitle} from '@/lib/workout-variant-title';
import {workoutScheduleChangeSchema,type WorkoutScheduleChange} from '@/lib/workout-schedule';
import {incompleteWorkoutMessage,unverifiedWorkoutBase,validateWorkoutProgram,workoutItemAdvancedSchema} from '@/lib/workout-advanced';
import {scheduleColumns,scheduleFromColumns,weekdayMask,workoutFromScheduleRow,type WorkoutScheduleColumns,type WorkoutScheduleRow} from '@/lib/workout-schedule-db';
import {bestExerciseEntry,entriesForMember,exerciseChartSeries,legacyAnnotationMatchesEntry,newestEntryOrder,parseHistoryFilter,readHistoryPage,recentHistorySize,summarizeHistory,variantLoadHistory} from '@/lib/gym-history';
import {confirmMemberAccessChange} from '@/lib/password-access';
import {adminListKind,readAdminDashboard,readAdminList,readLegacyAdminLists} from '@/lib/gym-admin-lists';
import {isMemberExpiryDate,romeDate} from '@/lib/member-expiry';
import {membersWithCoverage} from '@/lib/membership-coverage';
import {memberProfile,type MemberProfileField} from '@/lib/member-profile';
import {readPersonalGoals,readProgressionReferences} from '@/lib/training-insights-db';
import {activeStaffSql,effectiveStaffRoleSql,hasStaffCapability,ownerIdentitySql,staffRoleSql,type StaffCapability} from '@/lib/staff-roles';
export const dynamic='force-dynamic';
class Problem extends Error{constructor(public status:number,message:string,public code?:string){super(message);}}
const now=()=>new Date().toISOString(),id=()=>crypto.randomUUID();
const clean=z.string().trim(),text=clean.max(3000),weight=z.number().finite().min(0).max(2000);
const memberExpiry=clean.refine(isMemberExpiryDate,'Indica una data valida.').nullable();
const memberProfileInput=z.object({
 name:clean.min(2).max(100),
 email:clean.email().max(200).transform(value=>value.toLowerCase()),
 role:z.enum(['admin','user']),
 status:z.enum(['active','suspended']),
 subscription_type:clean.max(80,'Il tipo di abbonamento può contenere al massimo 80 caratteri.').nullable().transform(value=>value||null),
 subscription_expires_on:memberExpiry,
 medical_certificate_expires_on:memberExpiry,
 badge_code:clean.max(64).refine(value=>!/\p{Cc}/u.test(value),'Il codice badge contiene caratteri non validi.').nullable().transform(value=>value||null),
 badge_active:z.boolean(),
 app_access_blocked:z.boolean(),
});
const legacyMemberInput=memberProfileInput.partial({
 subscription_type:true,subscription_expires_on:true,medical_certificate_expires_on:true,
 badge_code:true,badge_active:true,app_access_blocked:true,
}).extend({id:clean.optional(),currentPassword:z.string().max(128).default('')});
const memberPatchInput=z.object({
 id:clean.min(1),changes:memberProfileInput.partial().strict(),
 expected:z.object({
  name:z.string(),email:z.string(),role:memberProfileInput.shape.role,status:memberProfileInput.shape.status,
  subscription_type:z.string().nullable(),subscription_expires_on:z.string().nullable(),medical_certificate_expires_on:z.string().nullable(),
  badge_code:z.string().nullable(),badge_active:z.boolean(),app_access_blocked:z.boolean(),
 }),
 currentPassword:z.string().max(128).default(''),
});
const memberAccessFields=['role','status','app_access_blocked'] as const;
const memberBadgeFields=['badge_code','badge_active'] as const;
const memberChanged=()=>new Problem(409,'L’anagrafica è stata aggiornata. Chiudi e riapri la scheda per verificare i dati prima di salvare.','member_changed');
const memberColumnValue=(value:string|boolean|null)=>typeof value==='boolean'?Number(value):value;
const activeAdmin=`EXISTS (SELECT 1 FROM members a WHERE a.id=? AND ${activeStaffSql('a','bulkAccess')})`;
const activeMemberEditor=`EXISTS (SELECT 1 FROM members a WHERE a.id=? AND ${activeStaffSql('a','members')})`;
const memberAccessAuditFields='(id,actor_member_id,subject_member_id,previous_role,new_role,previous_status,new_status,previous_app_access_blocked,new_app_access_blocked,created_at)';
const expiredMemberScope=`id IN (SELECT id FROM ${membersWithCoverage("role='user'")} WHERE app_access_blocked=0 AND (
 (effective_expires_on<? AND effective_expires_on>='0001-01-01' AND date(effective_expires_on,'+0 days')=effective_expires_on) OR
 (medical_certificate_expires_on<? AND medical_certificate_expires_on>='0001-01-01' AND date(medical_certificate_expires_on,'+0 days')=medical_certificate_expires_on)
))`;
const expiredMemberCount=`SELECT COUNT(*) FROM members WHERE ${expiredMemberScope}`;
const entryWeight=z.object({weight,reps:z.number().int().min(1).max(1000),sets:z.number().int().min(1).max(100),note:text});
const entryCardio=z.object({
 duration:z.number().positive().max(86400),
 distance:z.number().positive().max(1000).nullable(),
 speed:z.number().positive().max(200).nullable(),
 note:text,
});
const entryEdit=z.discriminatedUnion('kind',[
 z.object({id:clean.min(1).max(200),kind:z.literal('weight'),
  expected:z.object({weight:z.number(),reps:z.number(),sets:z.number(),note:z.string()}),changes:entryWeight}),
 z.object({id:clean.min(1).max(200),kind:z.literal('cardio'),
  expected:z.object({duration:z.number().nullable(),distance:z.number().nullable(),speed:z.number().nullable(),note:z.string()}),
  changes:entryCardio}),
]);
const annotationRevision=clean.min(1).max(100).nullable().optional();
const annotationMatches=`(SELECT COALESCE(a.revision,a.updated_at) FROM annotations a
 WHERE a.member_id=m.id AND a.item_id=i.id) IS ?`;
const accountFields=`id,name,email,role,status,created_at,app_access_blocked,${effectiveStaffRoleSql('members')} AS staff_role`;
const publicMemberFields=`${accountFields},effective_subscription_type AS subscription_type,
 effective_expires_on AS subscription_expires_on,subscription_starts_on,medical_certificate_expires_on`;
const currentMemberFields=publicMemberFields+', EXISTS(SELECT 1 FROM member_profile_photos WHERE member_id=members.id) AS has_profile_photo';
const machineField=z.object({id:clean.min(1).max(100),label:clean.min(1).max(60),type:z.enum(['text','number','boolean']),value:clean.max(200).default('')});
const machineState='id=? AND exercise_id IS ? AND name=? AND muscle=? AND description=? AND status=? AND settings_json=? AND availability_revision=?';
function machineStateParams(machine:MachineRow){
 return [machine.id,machine.exercise_id,machine.name,machine.muscle,machine.description,machine.status,machine.settings_json,machine.availability_revision??0];
}
function checkFields(fields:MachineField[]){
 if(new Set(fields.map(f=>f.id)).size!==fields.length||new Set(fields.map(f=>f.label.normalize('NFKC').toLocaleLowerCase('it-IT'))).size!==fields.length)throw new Problem(400,'Ogni parametro deve avere un nome distinto.');
 if(fields.some(f=>!validFieldValue(f)))throw new Problem(400,'Controlla i valori dei parametri: usa un numero valido oppure Sì / No.');
}
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function failure(e:unknown,syncing=false){
 if(e instanceof AuthError)return reply({error:e.message,code:e.code,memberId:e.memberId},e.status);
 if(e instanceof WorkoutLibraryError)return reply({error:e.message},e.status);
 if(e instanceof Problem||e instanceof WorkoutSessionProblem)return reply({error:e.message,...e.code?{code:e.code}:{}},e.status);
 if(e instanceof z.ZodError)return reply({error:'Controlla i campi: '+e.issues[0]?.message},400);
 if(e instanceof SyntaxError)return reply({error:'Richiesta non valida.'},400);
 console.error({event:syncing?'iron.sync.request_failed':'iron.gym.request_failed'});
 return reply({error:'Impossibile completare l’operazione. I dati inseriti sono ancora disponibili: riprova.'},503);
}
async function current(db:D1Database,who:GymIdentity,day?:string):Promise<Member>{
 const selector=who.provider==='password'?'id=?':who.provider==='google'?'id=? AND google_subject=?':'auth_id=?';
 const args=who.provider==='password'?[who.memberId!]:who.provider==='google'?[who.memberId!,who.authId]:[who.authId];
 const lookup=()=>day
  ?first<Member>(db,`SELECT ${currentMemberFields} FROM ${membersWithCoverage(selector)} AS members`,day,...args)
  :first<Member>(db,`SELECT ${accountFields} FROM members WHERE ${selector}`,...args);
 let m=await lookup();
 if(!m&&who.provider==='chatgpt'){const invited=await first<Member&{auth_id:string|null}>(db,'SELECT * FROM members WHERE email=?',who.email);
  if(invited&&!invited.auth_id&&invited.status==='active'){
   if(invited.app_access_blocked)throw appAccessBlockedError(invited.id);
   await db.prepare("UPDATE members SET auth_id=? WHERE id=? AND auth_id IS NULL AND status='active' AND app_access_blocked=0").bind(who.authId,invited.id).run();
   m=await lookup();
  }}
 if(!m)throw new Problem(403,'La tua email non è ancora abilitata. Chiedi alla palestra di aggiungerti agli iscritti.');
 if(m.status!=='active')throw new Problem(403,'Il tuo accesso è sospeso. Contatta la palestra.');
 if(m.app_access_blocked)throw appAccessBlockedError(m.id);
 return m;
}
const requireStaff=(m:Member,capability:StaffCapability)=>{
 if(!hasStaffCapability(m,capability))throw new Problem(403,'Il tuo ruolo non consente questa operazione.');
};
async function permittedWorkout(db:D1Database,m:Member,wid:string,edit=false){
 const w=await first<{id:string;member_id:string;official:number;archived:number;version:number}>(db,'SELECT * FROM workouts WHERE id=?',wid);
 if(!w)throw new Problem(404,'Scheda non trovata.');
 if(edit){if(w.official)requireStaff(m,'workouts');else if(w.member_id!==m.id)throw new Problem(403,'Puoi modificare soltanto le tue schede personali.');}
 else if(w.member_id!==m.id&&(!w.official||!hasStaffCapability(m,'workouts')))throw new Problem(403,'Scheda non accessibile.');
 return w;
}
const activeScheduleActor=`actor.status='active' AND actor.app_access_blocked=0`;
const canWriteSchedule=`${activeScheduleActor} AND ((w.official=0 AND w.member_id=actor.id) OR (w.official=1 AND ${staffRoleSql('actor','workouts')}))`;
const currentScheduleRevision='(SELECT s.revision FROM workout_schedule s WHERE s.workout_id=w.id) IS ?';
// Keep the revision even when every day is cleared so a stale edit cannot match an empty schedule again.
const updateSchedule=`ON CONFLICT(workout_id) DO UPDATE SET
 weekday_mask=excluded.weekday_mask,revision=excluded.revision,mutation_id=excluded.mutation_id`;
const scheduleUnavailable=()=>reply({error:'La scheda è archiviata. Ripristinala prima di cambiare i giorni.',code:'workout_schedule_unavailable'},409);
async function workoutScheduleConflict(db:D1Database,actorId:string,workoutId:string,expectedRevision:WorkoutScheduleChange['expectedRevision']){
 const row=await first<WorkoutScheduleColumns&{archived:number}>(db,`SELECT w.archived,${scheduleColumns}
  FROM workouts w LEFT JOIN workout_schedule s ON s.workout_id=w.id JOIN members actor ON actor.id=?
  WHERE w.id=? AND ${canWriteSchedule}`,actorId,workoutId);
 if(!row)return reply({error:'I permessi per modificare la pianificazione sono cambiati.'},403);
 if(row.archived)return scheduleUnavailable();
 if(row.schedule_revision!==expectedRevision){
  return reply({error:'I giorni di allenamento sono stati modificati su un altro dispositivo.',code:'workout_schedule_conflict',
   currentSchedule:scheduleFromColumns(row)},409);
 }
}
const catalog=[['bench','Panca piana con bilanciere','Petto'],['incline','Panca inclinata con manubri','Petto'],['chest','Chest press','Petto'],['fly','Croci ai cavi','Petto'],['lat','Lat machine','Dorso'],['row','Rematore con bilanciere','Dorso'],['pulley','Pulley basso','Dorso'],['pullup','Trazioni','Dorso'],['squat','Squat con bilanciere','Gambe'],['legpress','Pressa','Gambe'],['legcurl','Leg curl','Gambe'],['legext','Leg extension','Gambe'],['rdl','Stacco rumeno','Gambe'],['deadlift','Stacco da terra','Full body'],['ohp','Military press','Spalle'],['lateral','Alzate laterali','Spalle'],['curl','Curl con manubri','Bicipiti'],['pushdown','Pushdown ai cavi','Tricipiti'],['crunch','Crunch','Core']];
export async function GET(req:Request){try{
 const who=await requireGymIdentity(req.headers),db=database();const initialized=!!await first(db,'SELECT id FROM gym WHERE id=?','main');
 const base={initialized,identity:{name:who.name,email:who.email},members:[],exercises:[],workouts:[],items:[],annotations:[],entries:[],adminWorkouts:[],machines:[],machineSettings:[]};
 if(!initialized)return reply(base);
 const today=romeDate(),m=await current(db,who,today),params=new URL(req.url).searchParams,selected=params.get('member')||m.id;
 if(params.has('templates')){
  requireStaff(m,'workouts');
  return reply(await readWorkoutLibrary(db,params.get('templates'),params.get('before')));
 }
 if(params.get('access')==='1')return reply({memberId:m.id,subscriptionExpiresOn:m.subscription_expires_on??null,
  subscriptionStartsOn:m.subscription_starts_on??undefined,subscriptionType:m.subscription_type??undefined});
 if(params.get('expiredBlock')==='1'){
  requireStaff(m,'bulkAccess');
  const eligible=await first<{count:number}>(db,`SELECT (${expiredMemberCount}) AS count`,today,today,today);
  return reply({count:eligible?.count??0});
 }
 if(params.has('machineHistory')){
  requireStaff(m,'catalog');
  const machineId=clean.min(1).max(200).parse(params.get('machineHistory'));
  if(!await first(db,'SELECT id FROM machines WHERE id=?',machineId))throw new Problem(404,'Macchinario non trovato.');
  return reply({interventions:await machineInterventions(db,machineId)});
 }
 if(params.has('adminList')){
  const list=adminListKind(params);
  requireStaff(m,list==='members'||list==='invite'?'members':'workouts');
  return reply(await readAdminList(db,params,list));
 }
 const ownData=selected===m.id;
 if(params.has('sessionHistory')||params.has('sessionDetail')){
  if(!ownData)throw new Problem(403,'Lo storico delle sessioni è disponibile solo al tuo account.');
  const sessionId=params.get('sessionDetail');
  if(sessionId!==null)return reply(await readWorkoutSessionDetail(db,m.id,sessionId));
  return reply(await readWorkoutSessionHistory(db,m.id,parseWorkoutSessionHistory(params)));
 }
 if(!ownData)requireStaff(m,'workouts');
 const manageOther=hasStaffCapability(m,'staff');
 const restrictedTrainer=!ownData&&!manageOther;
 if(params.has('calendarReminders')){
  if(!ownData)throw new Problem(403,'I promemoria sono personali.');
  return reply(await readWorkoutReminderSettings(db,m.id));
 }
 const target=ownData?{...m,has_profile_photo:undefined}:restrictedTrainer
  ?await first<Member>(db,'SELECT id,name,email,role,status,created_at FROM members WHERE id=?',selected)
  :await first<Member>(db,`SELECT ${publicMemberFields} FROM ${membersWithCoverage('id=?')} AS members`,today,selected);
 if(!target)throw new Problem(404,'Iscritto non trovato.');
 if(params.has('variant')){
  if(!ownData)throw new Problem(403,'I carichi personali sono disponibili solo al tuo account.');
  const source=z.string().min(1).max(200).parse(params.get('variant'));
  const workout=await permittedWorkout(db,m,source);
  if(workout.member_id!==m.id||!workout.official||workout.archived)throw new Problem(404,'Scheda ufficiale attiva non disponibile.');
  return reply({entries:await variantLoadHistory(db,selected,source)});
 }
 if(params.has('history')){
  if(restrictedTrainer)throw new Problem(403,'Lo storico è visibile all’atleta.');
  const filter=parseHistoryFilter(params);
  const [page,record,charts]=await Promise.all([
   readHistoryPage(db,selected,ownData,filter),
   ownData&&filter.exercise&&!filter.after?bestExerciseEntry(db,selected,filter.exercise):undefined,
   filter.exercise&&!filter.after?exerciseChartSeries(db,selected,filter.exercise,ownData):undefined,
  ]);
  return reply({...page,record,...charts});
 }
 const compact=params.get('compact')==='1';
 await ensureMachineCatalog(db);
 const workoutItemFields=ownData?'i.*':`i.id,i.workout_id,i.exercise_id,i.machine_id,i.machine_name,i.position,
  i.sets,i.reps,CASE WHEN w.official=1 THEN i.target_weight END AS target_weight,
  CASE WHEN w.official=1 THEN i.advanced_json END AS advanced_json,i.notes,i.description`;
 const compatibleItems=params.get('advanced')==='1'?'':`AND NOT EXISTS (
   SELECT 1 FROM workout_items advanced_item WHERE advanced_item.workout_id=w.id AND advanced_item.advanced_json IS NOT NULL)`;
 const entryQuery=`${entriesForMember(ownData)} ORDER BY ${newestEntryOrder}${compact?' LIMIT '+recentHistorySize:''}`;
 const [exercises,workouts,items,entries,annotations,machineSettings]=await db.batch([
  db.prepare('SELECT * FROM exercises WHERE owner_id IS NULL OR owner_id=? ORDER BY name').bind(restrictedTrainer?null:selected),
  db.prepare(`SELECT w.*,${scheduleColumns},(SELECT COUNT(*) FROM workout_items wi WHERE wi.workout_id=w.id) AS item_count FROM workouts w
   LEFT JOIN workout_schedule s ON s.workout_id=w.id AND (?=1 OR w.official=1)
   WHERE w.member_id=? AND (?=0 OR w.official=1) ORDER BY w.archived,w.updated_at DESC`).bind(ownData?1:0,selected,Number(restrictedTrainer)),
  db.prepare(`SELECT ${workoutItemFields} FROM workout_items i JOIN workouts w ON w.id=i.workout_id WHERE w.member_id=? AND (?=0 OR w.official=1) ${compatibleItems} ORDER BY i.position`).bind(selected,Number(restrictedTrainer)),
  db.prepare(entryQuery).bind(restrictedTrainer?null:selected),
  ...(ownData?[
   db.prepare('SELECT * FROM annotations WHERE member_id=?').bind(selected),
   db.prepare('SELECT * FROM machine_settings WHERE member_id=?').bind(selected),
  ]:[]),
 ]);
 // Only the owner's snapshot can replace the personal offline copy. Staff also
 // request a compact snapshot to match CSV rows against a recipient's catalog.
 if(ownData && params.get('snapshot')==='1' && (workouts.results as WorkoutScheduleRow[]).reduce((sum,w)=>sum+(w.item_count??0),0)!==items.results.length){
  throw new Problem(409,incompleteWorkoutMessage,'advanced_workout_requires_update');
 }
 const [personalGoals,progressionReferences]=ownData&&compact ? await Promise.all([
  readPersonalGoals(db,m.id,romeDate(),true),readProgressionReferences(db,m.id),
 ]) : [];
 const [adminData,historySummary,workoutCalendar,calendarSessions,trainingSessions]=await Promise.all([
  m.role==='admin'?compact?(params.get('admin')==='1'?readAdminDashboard(db,m):undefined):readLegacyAdminLists(db,m):undefined,
  compact&&!restrictedTrainer&&params.get('snapshot')!=='1'?summarizeHistory(db,selected,ownData):undefined,
  ownData?readWorkoutCalendar(db,m.id):undefined,
  ownData?readCalendarSessions(db,m.id):undefined,
  // Calendar data and session history share ownership across every access path.
  ownData&&compact?readRecentWorkoutSessions(db,m.id):undefined,
 ]);
 return reply({...base,...adminData,member:m,selectedMember:target,personalGoals,progressionReferences,
  machines:(await rows<MachineRow>(db,'SELECT * FROM machines ORDER BY name')).map(machineFromRow),exercises:exercises.results,
  workouts:(workouts.results as WorkoutScheduleRow[]).map(row=>workoutFromScheduleRow(row,ownData||row.official===1)),
  items:items.results,annotations:annotations?.results??[],entries:entries.results,machineSettings:((machineSettings?.results??[]) as (Omit<MachineSettings,'fields'>&{fields_json:string})[]).map(s=>({...s,fields:JSON.parse(s.fields_json)})),historySummary,trainingSessions,workoutCalendar:workoutCalendar?{...workoutCalendar,sessions:calendarSessions}:undefined});
}catch(e){return failure(e);}}
export async function POST(req:Request){
 let syncing=false;
 try{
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
 if(action==='block-expired-members'){
  requireStaff(m,'bulkAccess');
  const {currentPassword,expectedCount}=z.object({
   currentPassword:z.string().max(128).default(''),expectedCount:z.int().positive(),
  }).parse(body);
  await confirmMemberAccessChange(req,who,currentPassword);
  const today=romeDate();
  const scope=`${expiredMemberScope} AND ${activeAdmin} AND (${expiredMemberCount})=?`;
  const conditions=[today,today,today,m.id,today,today,today,expectedCount];
  // Both writes in the transaction check the reviewed count and the actor's current access.
  const [authority,,updated]=await db.batch([
   db.prepare(`SELECT ${activeAdmin} AS allowed,(${expiredMemberCount}) AS count`).bind(m.id,today,today,today),
   db.prepare(`INSERT INTO member_access_audit ${memberAccessAuditFields}
    SELECT ?||':'||id,?,id,role,role,status,status,app_access_blocked,1,?
    FROM members WHERE ${scope}`).bind(id(),m.id,now(),...conditions),
   db.prepare(`UPDATE members SET app_access_blocked=1 WHERE ${scope}`).bind(...conditions),
  ]);
  const gate=authority.results[0] as {allowed:number;count:number}|undefined;
  if(!gate?.allowed){
   throw new Problem(409,'I permessi dell’amministratore sono cambiati. Ricarica prima di riprovare.');
  }
  if(gate.count!==expectedCount){
   throw new Problem(409,'Il numero degli atleti da bloccare è cambiato. Controlla il nuovo totale prima di riprovare.');
  }
  return reply({ok:true,count:updated.meta.changes});
 }
 const sessionAction=action==='session-start'||action==='session-finish';
 if(action==='template-save'||action==='template-assign'||action==='template-delete'||action==='workout-expiry'){
  requireStaff(m,'workouts');
  return reply(await writeWorkoutLibrary(db,m.id,body));
 }
 const offlineAction=sessionAction||action==='workout'||action==='entry'||action==='rename-time'||action==='annotation'||action==='workout-schedule'||action==='workout-occurrence';
 syncing=offlineAction&&body.operationId!==undefined&&body.interactiveSave!==true;
 if(offlineAction&&body.operationId!==undefined&&body.expectedMemberId===undefined)throw new Problem(400,'Per sincronizzare occorre identificare l’iscritto attivo.');
 if(offlineAction&&body.expectedMemberId!==undefined&&body.expectedMemberId!==m.id)return reply({error:'L’account attivo è cambiato. Riapri la sessione corretta per salvare.',code:'account_changed'},403);
 const operationId=offlineAction?z.string().uuid().optional().parse(body.operationId)?.toLowerCase():undefined;
 await ensureMachineCatalog(db);
 if(sessionAction){
  if(!operationId)throw new Problem(400,'Identifica l’operazione della sessione.');
  return await (action==='session-start'?saveWorkoutSessionStart:saveWorkoutSessionFinish)(db,m.id,operationId,body);
 }
 if(action==='member'){
  requireStaff(m,'members');
  const canEditStaff=hasStaffCapability(m,'staff');
  const patch=body.changes!==undefined||body.expected!==undefined?memberPatchInput.parse(body):undefined;
  const legacy=patch?undefined:legacyMemberInput.parse(body);
  const {id:legacyId,currentPassword:legacyPassword,...legacyChanges}=legacy??{};
  const targetId=patch?.id??legacyId;
  const currentPassword=patch?.currentPassword??legacyPassword??'';
  const changes:Partial<ReturnType<typeof memberProfile>>=patch?.changes??legacyChanges;
  const changedFields=(Object.keys(changes) as MemberProfileField[]).filter(field=>changes[field]!==undefined);
  const memberId=targetId||id();
  const availableBadge=`NOT EXISTS (SELECT 1 FROM members b WHERE b.badge_code=? COLLATE NOCASE AND b.id<>?)`;
  const badgeArgs=[changes.badge_code??null,memberId];
  if(changes.badge_code&&await first(db,'SELECT id FROM members WHERE badge_code=? COLLATE NOCASE AND id<>?',...badgeArgs)){
   throw new Problem(409,'Questo badge è già assegnato a un altro iscritto.');
  }
  const auditAt=now();
  if(targetId){
   const target=await first<Member&{auth_id:string|null;google_subject:string|null}>(db,'SELECT * FROM members WHERE id=?',targetId);
   if(!target)throw new Problem(404,'Iscritto non trovato.');
   if(!canEditStaff&&(target.role==='admin'||changes.role==='admin'))throw new Problem(403,'Solo il proprietario può aggiornare i profili dello staff.');
   if(!changedFields.length)return reply({ok:true,id:memberId});
   const previous=memberProfile(target);
   const expected=patch?.expected??previous;
   const comparedFields=patch?new Set<MemberProfileField>(changedFields):new Set(Object.keys(previous) as MemberProfileField[]);
   // Badge assignment and access changes each use a consistent snapshot of their related fields.
   for(const group of [memberBadgeFields,memberAccessFields]){
    if(group.some(field=>comparedFields.has(field)))for(const field of group)comparedFields.add(field);
   }
   if([...comparedFields].some(field=>previous[field]!==expected[field]))throw memberChanged();
   const next={...previous,...changes};
   const membershipChanged=next.subscription_type!==previous.subscription_type||next.subscription_expires_on!==previous.subscription_expires_on;
   const unmanagedMembership="NOT EXISTS (SELECT 1 FROM membership_periods p WHERE p.member_id=members.id AND p.actor_id IS NOT NULL)";
   if(membershipChanged&&!await first(db,`SELECT 1 FROM members WHERE id=? AND ${unmanagedMembership}`,targetId)){
    throw new Problem(409,'Usa lo storico Abbonamenti per registrare un rinnovo o una rettifica.');
   }
   const emailChanged=next.email!==previous.email;
   if(emailChanged&&(target.auth_id||target.google_subject||await first(db,'SELECT member_id FROM member_credentials WHERE member_id=?',targetId))){
    throw new Problem(400,'L’email di un account già attivato non può essere cambiata.');
   }
   if(targetId===m.id&&(next.role!=='admin'||next.status!=='active'||next.app_access_blocked)){
    throw new Problem(400,'Mantieni attivo il tuo account amministratore.');
   }
   if(emailChanged&&await first(db,'SELECT id FROM members WHERE email=? AND id<>?',next.email,targetId)){
    throw new Problem(409,'Questa email è già presente tra gli iscritti.');
   }
   const accessChanged=memberAccessFields.some(field=>next[field]!==previous[field]);
   if(accessChanged)await confirmMemberAccessChange(req,who,currentPassword);
   const removesActiveAdmin=previous.role==='admin'&&previous.status==='active'&&!previous.app_access_blocked&&
    (next.role!=='admin'||next.status!=='active'||next.app_access_blocked);
   const editable=`id=? AND ${[...comparedFields].map(field=>field+' IS ?').join(' AND ')}
    AND (${activeMemberEditor})
    AND ${canEditStaff?`(NOT ${ownerIdentitySql('members')} OR (?='admin' AND ?='active' AND ?=0))`:"role='user'"}
    AND (?=0 OR EXISTS (SELECT 1 FROM members other WHERE other.id<>members.id AND other.role='admin' AND other.status='active' AND other.app_access_blocked=0))
    AND ${availableBadge}
    ${membershipChanged?'AND '+unmanagedMembership:''}
    ${emailChanged?`AND auth_id IS NULL AND google_subject IS NULL
     AND NOT EXISTS (SELECT 1 FROM member_credentials WHERE member_id=members.id)
     AND NOT EXISTS (SELECT 1 FROM members other WHERE other.email=? AND other.id<>members.id)`:''}`;
   const params=[targetId,...[...comparedFields].map(field=>memberColumnValue(expected[field])),m.id,
    ...(canEditStaff?[next.role,next.status,Number(next.app_access_blocked)]:[]),Number(removesActiveAdmin),...badgeArgs];
   if(emailChanged)params.push(next.email);
   const eligibleMember=`SELECT id FROM members WHERE ${editable}`;
   const updates:D1PreparedStatement[]=[];
   const suspend=next.status==='suspended'&&(!patch||changes.status==='suspended');
   if(emailChanged||suspend){
    updates.push(db.prepare(`DELETE FROM password_setup_tokens WHERE member_id IN (${eligibleMember})`).bind(...params));
    updates.push(db.prepare(`UPDATE member_invitations SET revoked_at=? WHERE member_id IN (${eligibleMember}) AND accepted_at IS NULL AND revoked_at IS NULL`).bind(now(),...params));
   }
   if(suspend)updates.push(db.prepare(`DELETE FROM google_sessions WHERE member_id IN (${eligibleMember})`).bind(...params));
   if(accessChanged)updates.push(db.prepare(`INSERT INTO member_access_audit ${memberAccessAuditFields}
     SELECT ?,?,id,role,?,status,?,app_access_blocked,?,? FROM members WHERE ${editable}`)
    .bind(id(),m.id,next.role,next.status,Number(next.app_access_blocked),auditAt,...params));
   const assignments=changedFields.map(field=>field+'=?').join(',')+(next.role!==previous.role?',staff_role=NULL':'');
   updates.push(db.prepare(`UPDATE members SET ${assignments} WHERE ${editable}`)
    .bind(...changedFields.map(field=>memberColumnValue(next[field])),...params));
   const result=await db.batch(updates);
   if(!result[result.length-1].meta.changes)throw memberChanged();
  }else{
   const {name,email,role,status,subscription_type,badge_code,badge_active,subscription_expires_on,medical_certificate_expires_on,app_access_blocked}={...memberProfile({}),...changes};
   if(role==='admin'&&!canEditStaff)throw new Problem(403,'Solo il proprietario può aggiungere membri dello staff.');
   if(await first(db,'SELECT id FROM members WHERE email=?',email))throw new Problem(409,'Questa email è già presente tra gli iscritti.');
   const accessChanged=role!=='user'||status!=='active'||app_access_blocked;
   if(accessChanged)await confirmMemberAccessChange(req,who,currentPassword);
   const updates=[db.prepare(`INSERT INTO members (id,name,email,role,status,created_at,subscription_type,
     badge_code,badge_active,subscription_expires_on,medical_certificate_expires_on,app_access_blocked)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${role==='admin'?activeAdmin:activeMemberEditor} AND ${availableBadge}`)
    .bind(memberId,name,email,role,status,auditAt,subscription_type,badge_code,Number(badge_active),subscription_expires_on,
     medical_certificate_expires_on,Number(app_access_blocked),m.id,...badgeArgs)];
   if(accessChanged)updates.push(db.prepare(`INSERT INTO member_access_audit ${memberAccessAuditFields}
     SELECT ?,?,id,NULL,role,NULL,status,NULL,app_access_blocked,? FROM members WHERE id=?`).bind(id(),m.id,auditAt,memberId));
   const [created]=await db.batch(updates);
   if(!created.meta.changes)throw new Problem(409,'I permessi dell’amministratore sono cambiati. Ricarica prima di riprovare.');
  }
  return reply({ok:true,id:memberId});
 }
 if(action==='machine'){
  requireStaff(m,'catalog');const p=z.object({id:clean.optional(),name:clean.min(2).max(100),muscle:clean.min(1).max(60),description:text.default(''),
   status:z.enum(['available','maintenance']).optional(),expectedRevision:z.number().int().min(0).optional(),
   settings:z.array(machineField).max(24).optional()}).parse(body);
  const previous=p.id?await first<MachineRow>(db,'SELECT * FROM machines WHERE id=?',p.id):null;if(p.id&&!previous)throw new Problem(404,'Macchinario non trovato.');
  if(previous?.status==='retired')throw new Problem(409,'Riattiva il macchinario prima di modificarne i dati.');
  if(p.expectedRevision!==undefined&&p.expectedRevision!==(previous?.availability_revision??0)){
   throw new Problem(409,'Il macchinario è stato aggiornato altrove. Ricarica il catalogo.');
  }
  const status=previous?.status==='out_of_service'?previous.status:p.status??previous?.status??'available';
  const legacyAvailabilityChanged=!!previous&&status!==previous.status;
  if(legacyAvailabilityChanged&&previous.availability_mutation_id&&p.expectedRevision===undefined){
   throw new Problem(409,'Apri Gestisci disponibilità per aggiornare lo stato del macchinario.');
  }
  const settings=p.settings??(previous?machineFromRow(previous).settings:defaultMachineFields(p.name));checkFields(settings);
  if(settings.some(f=>f.id.startsWith('personal-')))throw new Problem(400,'I parametri di base devono avere identificativi distinti da quelli personali.');
  const shared=await rows<Exercise>(db,'SELECT * FROM exercises WHERE owner_id IS NULL AND archived=0'),match=shared.find(e=>exerciseIdentity(e)===exerciseIdentity(p));
  const currentExercise=shared.find(e=>e.id===previous?.exercise_id),links=currentExercise?await first<{n:number}>(db,'SELECT COUNT(*) n FROM machines WHERE exercise_id=?',currentExercise.id):null;
  const reused=!match&&currentExercise&&links?.n===1?currentExercise:null;
  const target=match??reused,eid=target?.id??id(),mid=p.id||id(),key=JSON.stringify(['shared',exerciseIdentity(p)]);
  const availabilityMutation=legacyAvailabilityChanged?id():previous?.availability_mutation_id??null;
  const expected=previous?machineStateParams(previous):[];
  const guard=previous?`EXISTS (SELECT 1 FROM machines WHERE ${machineState})`:'1';
  const stillExclusive=reused?'NOT EXISTS (SELECT 1 FROM machines WHERE exercise_id=? AND id<>?)':'1';
  const exclusivityParams=reused?[eid,mid]:[];
  const liveTarget=`EXISTS (SELECT 1 FROM exercises WHERE id=? AND owner_id IS NULL AND archived=0
   AND equipment='machine' AND name=? AND muscle=? AND description=?)`;
  const targetParams=[eid,p.name,p.muscle,p.description];
  const statements=[target
   ? db.prepare(`UPDATE exercises SET name=?,muscle=?,description=?,identity_key=?,equipment='machine'
    WHERE id=? AND owner_id IS NULL AND archived=0 AND name=? AND muscle=? AND description=? AND ${guard} AND ${stillExclusive}`)
    .bind(p.name,p.muscle,p.description,key,eid,target.name,target.muscle,target.description,...expected,...exclusivityParams)
   : db.prepare(`INSERT INTO exercises (id,name,muscle,description,identity_key,equipment) SELECT ?,?,?,?,?,? WHERE ${guard}`)
    .bind(eid,p.name,p.muscle,p.description,key,'machine',...expected)];
  // Existing uses of an exercise converted by the admin keep their stable exercise ID.
  const linkExistingItems=db.prepare(`UPDATE workout_items SET machine_id=?,machine_name=?
   WHERE exercise_id=? AND machine_id IS NULL AND machine_name='' AND ${guard} AND ${stillExclusive} AND ${liveTarget}`)
   .bind(mid,p.name,eid,...expected,...exclusivityParams,...targetParams);
  if(previous){
   statements.push(linkExistingItems);
   if(previous.exercise_id&&previous.exercise_id!==eid)statements.push(db.prepare(`UPDATE exercises SET archived=1,identity_key=NULL
    WHERE id=? AND ${guard} AND ${liveTarget} AND NOT EXISTS (SELECT 1 FROM machines WHERE exercise_id=? AND id<>?)`)
    .bind(previous.exercise_id,...expected,...targetParams,previous.exercise_id,mid));
   statements.push(db.prepare(`UPDATE machines SET exercise_id=?,name=?,muscle=?,description=?,status=?,settings_json=?,
    availability_revision=availability_revision+1,availability_mutation_id=?,
    alternative_exercise_id=CASE WHEN ?='available' THEN NULL ELSE alternative_exercise_id END,
    alternative_machine_id=CASE WHEN ?='available' THEN NULL ELSE alternative_machine_id END,
    maintenance_started_on=CASE WHEN ?='available' THEN NULL WHEN status='available' THEN ? ELSE maintenance_started_on END,
    maintenance_expected_on=CASE WHEN ?='available' THEN NULL ELSE maintenance_expected_on END
    WHERE ${machineState} AND ${stillExclusive} AND ${liveTarget}`)
    .bind(eid,p.name,p.muscle,p.description,status,JSON.stringify(settings),availabilityMutation,status,status,status,romeDate(),status,
     ...expected,...exclusivityParams,...targetParams));
   if(legacyAvailabilityChanged&&availabilityMutation)statements.push(recordMachineIntervention(db,{
    mutationId:availabilityMutation,machineId:mid,actorId:m.id,previousStatus:previous.status,status,
    startedOn:status==='available'?null:previous.maintenance_started_on??romeDate(),expectedOn:null,
    alternativeName:null,reason:'',notes:'',at:now(),
   }));
  }else{
   statements.push(db.prepare(`INSERT INTO machines (id,exercise_id,name,muscle,description,status,settings_json)
    SELECT ?,?,?,?,?,?,? WHERE ${liveTarget}`)
    .bind(mid,eid,p.name,p.muscle,p.description,status,JSON.stringify(settings),...targetParams),linkExistingItems);
  }
  try{
   const results=await db.batch(statements);
   const machineWrite=previous?results.at(legacyAvailabilityChanged?-2:-1):results[1];
   if(!machineWrite?.meta.changes)throw new Problem(409,'Il catalogo dei macchinari è stato aggiornato altrove. Ricaricalo prima di riprovare.');
  }catch(e){if(/unique constraint.*exercises|idx_exercises_identity/i.test(e instanceof Error?e.message:''))throw new Problem(409,'Il catalogo è stato aggiornato: ricarica e scegli il macchinario presente.');throw e;}
  return reply({ok:true,id:mid,exerciseId:eid});
 }
 if(action==='machine-settings'){
  const p=z.object({machineId:clean.min(1),memberId:clean.optional(),version:z.number().int().min(0),templateKey:z.string().regex(/^[a-f0-9]{64}$/).optional(),fields:z.array(machineField)}).parse(body);
  if(p.memberId&&p.memberId!==m.id)throw new Problem(403,'Puoi modificare soltanto i tuoi settaggi personali.');
  const machine=await first<MachineRow>(db,'SELECT * FROM machines WHERE id=?',p.machineId);if(!machine)throw new Problem(404,'Macchinario non trovato.');
  const template=machineFromRow(machine).settings,defaults=new Map(template.map(f=>[f.id,f]));
  if(p.templateKey&&p.templateKey!==await machineTemplateKey(template))throw new Problem(409,'I settaggi sono stati aggiornati altrove. Ricarica prima di modificarli.');
  const previous=await first<{fields_json:string;version:number}>(db,'SELECT fields_json,version FROM machine_settings WHERE member_id=? AND machine_id=?',m.id,p.machineId);
  if((previous?.version??0)!==p.version)throw new Problem(409,'I settaggi sono stati aggiornati altrove. Ricarica prima di modificarli.');
  const previousFields=previous?JSON.parse(previous.fields_json) as MachineField[]:[];
  const saved=new Map(previousFields.map(f=>[f.id,f]));
  const retainedPersonal=new Set(mergeMachineSettings(template,previousFields).filter(f=>!defaults.has(f.id)).map(f=>f.id));
  if(p.fields.some(f=>{
   const standard=defaults.get(f.id);
   return standard?standard.type!==f.type:!f.id.startsWith('personal-')&&saved.has(f.id);
  }))throw new Problem(409,'I settaggi sono stati aggiornati altrove. Ricarica prima di modificarli.');
  const personal=p.fields.filter(f=>!defaults.has(f.id));
  if(personal.some(f=>!f.id.startsWith('personal-')))throw new Problem(400,'Identificativo del parametro personale non valido.');
  if(personal.length>personalMachineFieldLimit&&personal.some(f=>!retainedPersonal.has(f.id))){
   throw new Problem(400,'Riduci i parametri personali a 24 prima di aggiungerne altri.');
  }
  const normalized=p.fields.map(f=>defaults.has(f.id)?{...defaults.get(f.id)!,value:f.value}:f);checkFields(normalized);
  const fields=normalized.filter(f=>{
   const standard=defaults.get(f.id),override=saved.get(f.id);
   return !standard||f.value!==standard.value||(override&&validFieldValue({...standard,value:override.value}));
  }),updatedAt=now();
  const result=await db.prepare(`INSERT INTO machine_settings (member_id,machine_id,fields_json,version,updated_at)
   SELECT ?,?,?,1,? WHERE EXISTS (SELECT 1 FROM machines WHERE id=? AND settings_json=?)
   AND (?=0 OR EXISTS (SELECT 1 FROM machine_settings WHERE member_id=? AND machine_id=?))
   ON CONFLICT(member_id,machine_id) DO UPDATE SET fields_json=excluded.fields_json,version=machine_settings.version+1,updated_at=excluded.updated_at
   WHERE machine_settings.version=?`)
   .bind(m.id,p.machineId,JSON.stringify(fields),updatedAt,p.machineId,machine.settings_json,p.version,m.id,p.machineId,p.version).run();
  if(!result.meta.changes)throw new Problem(409,'I settaggi sono stati aggiornati altrove. Ricarica prima di modificarli.');
  return reply({ok:true,settings:{member_id:m.id,machine_id:p.machineId,fields,version:p.version+1,updated_at:updatedAt}});
 }
 if(action==='machine-lifecycle'||action==='delete-machine'){
  requireStaff(m,'catalog');
  const machineId=clean.min(1).max(200).parse(body.id);
  const machine=await first<MachineRow>(db,'SELECT * FROM machines WHERE id=?',machineId);
  if(!machine)throw new Problem(404,'Macchinario non trovato.');
  if(action==='delete-machine'&&machine.status==='retired')return reply({ok:true,machine:machineFromRow(machine)});
  const p=machineAvailabilityInput.parse(action==='delete-machine'
   ?{id:machineId,status:'retired',expectedRevision:machine.availability_revision??0}:body);
  const result=await updateMachineAvailability(db,machine,m.id,p);
  if(!result.ok)throw new Problem(result.code,result.message);
  return reply(result);
 }
 if(action==='delete-exercise'){
  const p=z.object({id:clean}).parse(body),e=await first<Exercise>(db,'SELECT * FROM exercises WHERE id=?',p.id);
  if(!e)throw new Problem(404,'Esercizio non trovato.');
  if(e.owner_id!==m.id){if(e.owner_id!==null)throw new Problem(403,'Puoi eliminare soltanto i tuoi esercizi personali.');requireStaff(m,'catalog');}
  if(e.equipment==='machine')throw new Problem(409,'Gestisci questo elemento dalla sezione Macchinari.');
  if(CARDIO_EXERCISES.some(e=>e.id===p.id))throw new Problem(409,'Le attività cardio di base possono essere modificate ma non eliminate.');
  const archived=await db.prepare(`UPDATE exercises SET archived=1,identity_key=NULL
   WHERE id=? AND owner_id IS ? AND equipment<>'machine'`).bind(p.id,e.owner_id).run();
  if(!archived.meta.changes)throw new Problem(409,'L’esercizio è stato modificato. Ricarica il catalogo.');
  return reply({ok:true});
 }
 if(action==='exercise'){
  const p=z.object({id:clean.optional(),name:clean.min(2).max(100),muscle:clean.min(1).max(60),description:text.default(''),shared:z.boolean().default(false)}).parse(body);if(p.shared)requireStaff(m,'catalog');
  if(p.id){requireStaff(m,'catalog');const e=await first<Exercise>(db,'SELECT * FROM exercises WHERE id=? AND owner_id IS NULL',p.id);if(!e)throw new Problem(403,'Puoi gestire soltanto gli esercizi del catalogo palestra.');if(e.equipment==='machine')throw new Problem(409,'Modifica questo elemento dalla sezione Macchinari.');}
  const identityKey=exerciseIdentity(p),key=JSON.stringify([p.id||p.shared?'shared':m.id,identityKey]),visible=await rows<Exercise>(db,'SELECT * FROM exercises WHERE archived=0 AND (owner_id IS NULL OR owner_id=?)',m.id);
  if(visible.some(e=>e.id!==p.id&&exerciseIdentity(e)===identityKey))throw new Problem(409,'Esiste già un esercizio con lo stesso nome, gruppo e descrizione. Seleziona quello presente nel catalogo.');
  const eid=p.id||id();try{
   if(p.id){
    const updated=await db.prepare(`UPDATE exercises SET name=?,muscle=?,description=?,identity_key=?
     WHERE id=? AND owner_id IS NULL AND archived=0 AND equipment<>'machine'`).bind(p.name,p.muscle,p.description,key,p.id).run();
    if(!updated.meta.changes)throw new Problem(409,'L’esercizio è stato ritirato o modificato. Ricarica il catalogo.');
   }
   else await db.prepare('INSERT INTO exercises (id,owner_id,name,muscle,description,identity_key) VALUES (?,?,?,?,?,?)').bind(eid,p.shared?null:m.id,p.name,p.muscle,p.description,key).run();
  }catch(e){if(/unique constraint.*exercises|idx_exercises_identity/i.test(e instanceof Error?e.message:''))throw new Problem(409,'Esiste già un esercizio con lo stesso nome, gruppo e descrizione.');throw e;}
  return reply({ok:true,id:eid},p.id?200:201);
 }
 if(action==='workout-occurrence'){
  if(!operationId)throw new Problem(400,'Identifica la modifica del calendario.');
  return await changeWorkoutOccurrence(db,m.id,operationId,body);
 }
 if(action==='workout-reminder-settings'){
  if(body.expectedMemberId!==m.id)throw new Problem(403,'Riapri l’account corretto prima di salvare.');
  return await saveWorkoutReminderSettings(db,m.id,body);
 }
 if(action==='workout-schedule'){
  if(!operationId)throw new Problem(400,'Identifica l’operazione di pianificazione.');
  const workoutId=clean.min(1).max(200).parse(body.workoutId);
  const p={workoutId,...workoutScheduleChangeSchema.parse({days:body.days,expectedRevision:body.expectedRevision})};
  const workout=await permittedWorkout(db,m,workoutId,true);
  return saveGymOperation(db,m.id,operationId,'workout-schedule',p,async commit=>{
   if(workout.archived)return scheduleUnavailable();
   const mutationId=id(),schedule={days:p.days,revision:(p.expectedRevision??0)+1};
   const statement=db.prepare(`INSERT INTO workout_schedule (workout_id,weekday_mask,revision,mutation_id)
    SELECT w.id,?,?,? FROM workouts w JOIN members actor ON actor.id=?
    WHERE w.id=? AND w.archived=0 AND ${canWriteSchedule} AND ${currentScheduleRevision}
    ${updateSchedule}`).bind(weekdayMask(p.days),schedule.revision,mutationId,m.id,workoutId,p.expectedRevision);
   return commit([statement],{ok:true,id:workoutId,schedule},200,{scheduleWorkoutId:workoutId,mutationId,
    onConflict:()=>workoutScheduleConflict(db,m.id,workoutId,p.expectedRevision)});
  });
 }
 if(action==='workout'){
  const p=z.object({id:clean.optional(),version:z.number().int().optional(),memberId:clean,official:z.boolean(),title:clean.min(2).max(100),description:text.default(''),
   variantOfWorkoutId:clean.min(1).max(100).optional(),useDefaultVariantTitle:z.boolean().optional(),
   items:z.array(z.object({id:clean.optional(),sourceItemId:clean.min(1).optional(),exerciseId:clean,machineId:clean.min(1).nullable().optional(),sets:z.number().int().min(1).max(100),reps:clean.min(1).max(40),weight:weight.nullable(),notes:text.default(''),description:text.default(''),advanced:workoutItemAdvancedSchema.nullable().optional()})).min(1,'Aggiungi almeno un esercizio.').max(60),
   advancedFormat:z.literal(1).optional(),baseItemCount:z.number().int().positive().optional(),
   schedule:workoutScheduleChangeSchema.optional(),
  }).parse(body);
  if(p.official)requireStaff(m,'workouts');if(!p.official&&p.memberId!==m.id)throw new Problem(403,'Le schede personali possono essere create solo per te.');
  if(p.variantOfWorkoutId&&(p.id||p.official||p.version!==undefined||!operationId)){
   throw new Problem(400,'Una variante deve essere una nuova scheda personale con un identificativo di operazione.');
  }
  if(p.useDefaultVariantTitle&&!p.variantOfWorkoutId)throw new Problem(400,'Seleziona la scheda ufficiale di origine.');
  if(!p.id&&p.schedule?.expectedRevision!=null)throw new Problem(400,'Una nuova scheda può indicare i giorni senza una revisione precedente.');
  return await saveGymOperation(db,m.id,operationId,'workout',p,async commit=>{
   const recipient=await first<{status:string}>(db,'SELECT status FROM members WHERE id=?',p.memberId);
   if(!recipient)throw new Problem(404,'Iscritto non trovato.');
   if(p.official&&!p.id&&recipient.status!=='active')throw new Problem(409,'Seleziona un iscritto attivo.');
   const variantSource=p.variantOfWorkoutId
    ? await first<{title:string;version:number}>(db,'SELECT title,version FROM workouts WHERE id=? AND member_id=? AND official=1 AND archived=0',p.variantOfWorkoutId,m.id)
    : null;
   if(p.variantOfWorkoutId&&!variantSource)throw new Problem(404,'Scheda ufficiale attiva non disponibile.');
   let version=1;if(p.id){const w=await permittedWorkout(db,m,p.id,true);if(w.member_id!==p.memberId||Boolean(w.official)!==p.official)throw new Problem(400,'Non è possibile cambiare proprietario o tipo di una scheda.');if(w.archived){if(p.schedule)return scheduleUnavailable();throw new Problem(400,'Ripristina la scheda prima di modificarla.');}if(p.version!==w.version)throw new Problem(409,'La scheda è stata aggiornata. Ricarica prima di modificarla.');version=w.version+1;}
   const allowed=await rows<Exercise>(db,'SELECT * FROM exercises WHERE owner_id IS NULL OR owner_id=?',p.memberId);
   const exerciseMap=new Map(allowed.map(e=>[e.id,e]));
   const wid=p.id||operationId||id(),date=now(),mutationId=id();
   type ExistingItem={id:string;exercise_id:string;machine_id:string|null;machine_name:string;advanced_json:string|null};
   const readItems=(workoutId:string)=>rows<ExistingItem>(db,'SELECT id,exercise_id,machine_id,machine_name,advanced_json FROM workout_items WHERE workout_id=?',workoutId);
   const old=p.id?await readItems(wid):[],oldMap=new Map(old.map(x=>[x.id,x.exercise_id]));
   const known=p.items.flatMap(i=>i.id?[i.id]:[]);if(new Set(known).size!==known.length||known.some(i=>!oldMap.has(i)))throw new Problem(400,'Esercizi della scheda non validi.');
   const sourceItems=new Map((variantSource?await readItems(p.variantOfWorkoutId!):[]).map(item=>[item.id,item]));
   if(p.advancedFormat!==1&&(old.some(item=>item.advanced_json)||[...sourceItems.values()].some(item=>item.advanced_json)||p.items.some(item=>item.advanced))){
    throw new Problem(409,'Aggiorna l’app per salvare questa scheda avanzata.','advanced_workout_requires_update');
   }
   const invalidProgram=validateWorkoutProgram(p.items,WARMUP_EXERCISE_ID);
   if(invalidProgram)throw new Problem(400,invalidProgram);
   const inherited=p.items.flatMap(item=>item.sourceItemId?[item.sourceItemId]:[]);
   if(new Set(inherited).size!==inherited.length||inherited.some(sourceId=>!sourceItems.has(sourceId)))throw new Problem(409,'La scheda di origine è stata aggiornata. Riapri la variante.');
   if(p.id&&unverifiedWorkoutBase(old,known.length,p.baseItemCount) ||
      variantSource&&unverifiedWorkoutBase([...sourceItems.values()],inherited.length,p.baseItemCount)){
    throw new Problem(409,incompleteWorkoutMessage,'incomplete_workout_base');
   }
   const machineList=await rows<Machine>(db,'SELECT * FROM machines'),machineMap=new Map(machineList.map(machine=>[machine.id,machine])),oldItems=new Map(old.map(item=>[item.id,item]));
   const itemsWithMachines=p.items.map(item=>{
    const previous=item.id?oldItems.get(item.id):item.sourceItemId?sourceItems.get(item.sourceItemId):undefined;
    const exercise=exerciseMap.get(item.exerciseId);
    const sameExercise=previous?.exercise_id===item.exerciseId;
    if(!exercise||(exercise.archived&&!sameExercise))throw new Problem(400,'Uno degli esercizi non è disponibile per questo iscritto.');
    let machineId=item.machineId===undefined?previous?.machine_id??null:item.machineId;
    // A draft made before machine retirement can still carry the previous ID.
    if(machineId&&!machineMap.has(machineId)&&sameExercise&&previous.machine_id===null&&previous.machine_name)machineId=null;
    const machine=machineId?machineMap.get(machineId):undefined;
    const legacy=sameExercise&&previous.machine_id===machineId;
    if(item.exerciseId===WARMUP_EXERCISE_ID){
     const minutes=warmupMinutes(item.reps);
     if(!minutes||item.sets!==1||item.weight!==null||machineId)throw new Problem(400,'Per Riscaldamento indica solo la durata in minuti.');
     return {...item,reps:minutes+' min',machineId:null,machineName:'',legacy};
    }
    if(machineId&&!machine)throw new Problem(400,'Il macchinario selezionato non è più disponibile. Scegline un altro.');
    if(machine&&machine.status!=='available'&&!legacy)throw new Problem(400,'Il macchinario selezionato non è disponibile.');
    if(machine&&machine.exercise_id!==item.exerciseId&&!legacy)throw new Problem(400,'Seleziona direttamente il macchinario, oppure un esercizio senza macchina.');
    if(!machine&&exercise.equipment==='machine'&&!legacy)throw new Problem(400,'Questo esercizio richiede un macchinario: selezionalo nella sezione Macchinari.');
    return {...item,machineId,machineName:machine?.name||(legacy?previous.machine_name:'')||'',legacy};
   });
   const catalogRows=JSON.stringify(itemsWithMachines.map(({exerciseId,machineId,legacy})=>({exerciseId,machineId,legacy})));
   const catalogCurrent=`NOT EXISTS (
    SELECT 1 FROM json_each(?) row
    LEFT JOIN exercises e ON e.id=row.value->>'$.exerciseId'
    LEFT JOIN machines m ON m.id=row.value->>'$.machineId'
    WHERE e.id IS NULL OR ((row.value->>'$.legacy')=0 AND
      (e.archived=1 OR (e.equipment='machine' AND m.id IS NULL)
        OR (m.id IS NOT NULL AND (m.status<>'available' OR m.exercise_id IS NOT e.id))))
      OR (row.value->>'$.machineId' IS NOT NULL AND m.id IS NULL)
   )`;
   const statements:D1PreparedStatement[]=[];
   // The workout's mutation ID gates both the exercise updates and the schedule write.
   const editorScheduleGuard=p.schedule?` AND w.archived=0 AND ${currentScheduleRevision}
    AND EXISTS (SELECT 1 FROM members actor WHERE actor.id=? AND ${canWriteSchedule})`:'';
   if(p.id)statements.push(db.prepare(`UPDATE workouts AS w SET title=?,description=?,version=?,updated_at=?,mutation_id=?
    WHERE w.id=? AND w.version=? AND ${catalogCurrent}${editorScheduleGuard}`).bind(
    p.title,p.description,version,date,mutationId,wid,p.version!,catalogRows,...(p.schedule?[p.schedule.expectedRevision,m.id]:[])));
   else if(variantSource)statements.push(db.prepare(`
    INSERT INTO workouts (id,member_id,creator_id,title,description,official,archived,version,created_at,updated_at,mutation_id,variant_of_workout_id,variant_number)
    SELECT ?,source.member_id,?,
      CASE WHEN ? THEN printf('Variante %d - %s',ordinal.number,?) ELSE ? END,
      ?,0,0,1,?,?,?,source.id,ordinal.number
    FROM workouts source
    JOIN members athlete ON athlete.id=source.member_id AND athlete.status='active' AND athlete.app_access_blocked=0
    JOIN (SELECT COALESCE(MAX(variant_number),0)+1 AS number FROM workouts WHERE variant_of_workout_id=?) ordinal
    WHERE source.id=? AND source.member_id=? AND source.official=1 AND source.archived=0 AND source.version=? AND ${catalogCurrent}
    ON CONFLICT(id) DO NOTHING
   `).bind(wid,m.id,p.useDefaultVariantTitle?1:0,workoutVariantSourceTitle(variantSource.title),p.title,p.description,date,date,mutationId,
    p.variantOfWorkoutId,p.variantOfWorkoutId,m.id,variantSource.version,catalogRows));
   else {
    const creationActorGuard=p.schedule?` AND EXISTS (SELECT 1 FROM members actor WHERE actor.id=? AND ${activeScheduleActor}
     AND (?=0 OR ${staffRoleSql('actor','workouts')}))`:'';
    statements.push(db.prepare(`
    INSERT INTO workouts (id,member_id,creator_id,title,description,official,archived,version,created_at,updated_at,mutation_id)
    SELECT ?,recipient.id,?,?,?,?,0,1,?,?,? FROM members recipient
    WHERE recipient.id=? AND (recipient.status='active' OR ?=0) AND ${catalogCurrent}${creationActorGuard} ON CONFLICT(id) DO NOTHING
   `).bind(wid,m.id,p.title,p.description,p.official?1:0,date,date,mutationId,p.memberId,p.official?1:0,catalogRows,
     ...(p.schedule?[m.id,p.official?1:0]:[])));
   }
   const scheduleChange=p.schedule;
   const schedule=scheduleChange?{days:scheduleChange.days,revision:(scheduleChange.expectedRevision??0)+1}:undefined;
   if(schedule)statements.push(db.prepare(`INSERT INTO workout_schedule (workout_id,weekday_mask,revision,mutation_id)
    SELECT id,?,?,? FROM workouts WHERE id=? AND mutation_id=? ${updateSchedule}
   `).bind(weekdayMask(schedule.days),schedule.revision,mutationId,wid,mutationId));
   for(const o of old)if(!p.items.some(i=>i.id===o.id))statements.push(db.prepare('DELETE FROM workout_items WHERE id=? AND EXISTS (SELECT id FROM workouts WHERE id=? AND version=? AND updated_at=? AND mutation_id=?)').bind(o.id,wid,version,date,mutationId));
   const itemIds=itemsWithMachines.map(i=>i.id||id());
   itemsWithMachines.forEach((i,index)=>{
    if(i.id&&oldMap.get(i.id)!==i.exerciseId)statements.push(db.prepare('DELETE FROM annotations WHERE item_id=? AND EXISTS (SELECT id FROM workouts WHERE id=? AND version=? AND updated_at=? AND mutation_id=?)').bind(i.id,wid,version,date,mutationId));
    statements.push(db.prepare(`INSERT INTO workout_items
     (id,workout_id,exercise_id,position,sets,reps,target_weight,notes,description,machine_id,machine_name,advanced_json)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT id FROM workouts WHERE id=? AND version=? AND updated_at=? AND mutation_id=?)
     ON CONFLICT(id) DO UPDATE SET exercise_id=excluded.exercise_id,position=excluded.position,sets=excluded.sets,
      reps=excluded.reps,target_weight=excluded.target_weight,notes=excluded.notes,description=excluded.description,
      machine_id=excluded.machine_id,machine_name=excluded.machine_name,advanced_json=excluded.advanced_json`
    ).bind(itemIds[index],wid,i.exerciseId,index,i.sets,i.reps,i.weight,i.notes,i.description,i.machineId,i.machineName,
     i.advanced?JSON.stringify(i.advanced):null,wid,version,date,mutationId));
   });
   return commit(statements,{ok:true,id:wid,version,itemIds,...(schedule?{schedule}:{})},p.id?200:201,{workoutId:wid,mutationId,
    onConflict:p.id&&scheduleChange ? ()=>workoutScheduleConflict(db,m.id,wid,scheduleChange.expectedRevision) : undefined});
  });
 }
 if(action==='archive'){
  const p=z.object({id:clean,archived:z.boolean()}).parse(body);await permittedWorkout(db,m,p.id,true);const changedAt=now();
  const updates=[db.prepare('UPDATE workouts SET archived=?,updated_at=?,version=version+1 WHERE id=?').bind(p.archived?1:0,changedAt,p.id)];
  if(p.archived)updates.push(db.prepare("UPDATE workout_shares SET revoked_at=?,snapshot_json='[]' WHERE workout_id=? AND revoked_at IS NULL").bind(changedAt,p.id));
  await db.batch(updates);return reply({ok:true});
 }
 if(action==='annotation'){
  const p=z.object({itemId:clean,workoutId:clean.optional(),exerciseId:clean.optional(),annotationRevision,weight:weight.nullable(),note:text}).parse(body);
  const i=await first<{workout_id:string}>(db,'SELECT workout_id FROM workout_items WHERE id=?',p.itemId);
  if(!i)throw new Problem(404,'Esercizio non trovato.');
  const w=await permittedWorkout(db,m,i.workout_id);if(w.member_id!==m.id||w.archived)throw new Problem(403,'Puoi annotare soltanto le tue schede attive.');
  if(p.annotationRevision===undefined||!p.workoutId||!p.exerciseId)throw new Problem(409,'Ricarica la scheda prima di salvare gli appunti.');
  if(p.exerciseId===WARMUP_EXERCISE_ID&&p.weight!==null)throw new Problem(400,'Per Riscaldamento indica solo la durata in minuti.');
  const updatedAt=now();
  const activeAssignment=`m.id=? AND m.status='active' AND m.app_access_blocked=0
    AND w.id=? AND w.archived=0 AND i.id=? AND i.exercise_id=?`;
  const assignment=[m.id,p.workoutId,p.itemId,p.exerciseId];
  const saved=await db.prepare(`
   INSERT INTO annotations AS a (member_id,item_id,weight,note,updated_at,revision,source_entry_id,weight_updated_at)
   SELECT m.id,i.id,?,?,?,?,NULL,?
   FROM workout_items i JOIN workouts w ON w.id=i.workout_id JOIN members m ON m.id=w.member_id
   WHERE ${activeAssignment} AND w.version=? AND ${annotationMatches}
   ON CONFLICT(member_id,item_id) DO UPDATE SET weight=excluded.weight,note=excluded.note,
    updated_at=excluded.updated_at,revision=excluded.revision,
    source_entry_id=CASE WHEN a.weight IS excluded.weight THEN COALESCE(a.source_entry_id,(
     SELECT e.id FROM entries e WHERE e.member_id=a.member_id AND e.workout_id=? AND e.kind='weight'
      AND e.exercise_id=? AND ${legacyAnnotationMatchesEntry}
     ORDER BY e.created_at DESC,e.id DESC LIMIT 1
    )) ELSE NULL END,
    weight_updated_at=CASE WHEN a.weight IS excluded.weight THEN COALESCE(a.weight_updated_at,a.updated_at) ELSE excluded.weight_updated_at END
   WHERE a.revision IS NOT excluded.revision AND (a.weight IS NOT excluded.weight OR a.note IS NOT excluded.note)
   RETURNING *
  `).bind(p.weight,p.note,updatedAt,operationId??id(),updatedAt,...assignment,w.version,p.annotationRevision,p.workoutId,p.exerciseId).first<Annotation>();
  if(saved)return reply({ok:true,id:p.itemId,annotation:saved});
  // A retry can find the requested values already stored, including after a lost response.
  const current=await first<Annotation|{item_id:null}>(db,`
   SELECT a.* FROM workout_items i JOIN workouts w ON w.id=i.workout_id JOIN members m ON m.id=w.member_id
    LEFT JOIN annotations a ON a.item_id=i.id AND a.member_id=m.id
   WHERE ${activeAssignment}
  `,...assignment);
  const error='La scheda o gli appunti sono cambiati. Ricarica prima di riprovare.';
  if(!current)throw new Problem(409,error);
  const currentAnnotation=current.item_id===null?null:current;
  if(currentAnnotation&&currentAnnotation.weight===p.weight&&currentAnnotation.note===p.note){
   return reply({ok:true,id:p.itemId,annotation:currentAnnotation});
  }
  return reply({error,currentAnnotation},409);
 }
 if(action==='entry'){
  const p=z.object({kind:z.enum(['weight','stretch','contraction','cardio','timed_set']).default('weight'),duration:z.number().finite().positive().max(86400).nullable().optional(),distance:z.number().finite().positive().max(1000).nullable().optional(),speed:z.number().finite().positive().max(200).nullable().optional(),exerciseId:clean,workoutId:clean.nullable(),itemId:clean.optional(),annotationRevision,weight,reps:z.number().int().min(1).max(1000),sets:z.number().int().min(1).max(100),note:text.default(''),date:clean.regex(/^\d{4}-\d{2}-\d{2}$/),seriesNumber:z.number().int().min(1).max(100).optional(),...workoutSessionEntryFields}).parse(body),parsed=new Date(p.date+'T12:00:00Z');
  return await saveGymOperation(db,m.id,operationId,'entry',p,async commit=>{
   const warmup=p.exerciseId===WARMUP_EXERCISE_ID;
   if(warmup&&!isWarmupRegistration(p))throw new Problem(400,'Per Riscaldamento indica solo la durata in minuti.');
   if(p.kind!=='weight'&&!p.duration)throw new Problem(400,'Inserisci una durata maggiore di zero.');
   if(p.kind!=='cardio'&&p.speed!=null)throw new Problem(400,'La velocità è prevista solo per il cardio.');
   if(p.kind!=='cardio'&&p.distance!=null)throw new Problem(400,'La distanza è prevista solo per il cardio.');
   const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
   if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==p.date||p.date>today)throw new Problem(400,'Inserisci una data valida, non futura.');
   if(p.recoveredWorkoutId){
    const {entryId,insert}=recoveredWorkoutSessionEntry(db,m.id,operationId,p);
    return commit([insert],{ok:true,id:entryId},201,{entryId,assignment:true});
   }
   if(p.sessionId){
    const {entryId,insert}=await workoutSessionEntry(db,m.id,operationId,p);
    return commit([insert],{ok:true,id:entryId},201,{entryId,assignment:true});
   }
   if(p.rpe!==undefined||p.rir!==undefined){
    if(p.kind!=='weight'||!p.seriesNumber||(p.rpe!==undefined&&p.rir!==undefined)){
     throw new Problem(400,'Per una serie di forza puoi indicare RPE oppure RIR.');
    }
   }
   if(p.step)throw new Problem(400,'Identifica la sessione per registrare il passaggio.');
   if(p.seriesNumber&&p.workoutId&&await first(db,`
    SELECT 1 FROM workout_items i JOIN workouts w ON w.id=i.workout_id
    WHERE w.id=? AND w.member_id=? AND i.advanced_json IS NOT NULL LIMIT 1
   `,p.workoutId,m.id)){
    throw new Problem(409,'Aggiorna l’app per registrare le serie di questa scheda avanzata.','advanced_workout_requires_update');
   }
   if(!await first(db,`SELECT id FROM exercises e WHERE id=? AND (owner_id IS NULL OR owner_id=?)
    AND (archived=0 OR ? IS NOT NULL OR EXISTS (SELECT 1 FROM entries WHERE exercise_id=e.id AND member_id=?)
      OR EXISTS (SELECT 1 FROM workout_items i JOIN workouts w ON w.id=i.workout_id WHERE i.exercise_id=e.id AND w.member_id=?))`,
    p.exerciseId,m.id,p.workoutId,m.id,m.id))throw new Problem(403,'Esercizio non accessibile.');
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
      WHERE w.id=? AND w.member_id=? AND w.archived=0 AND m.status='active' AND m.app_access_blocked=0
        AND i.id=? AND i.exercise_id=? AND i.sets>=? AND (e.owner_id IS NULL OR e.owner_id=m.id)
    `).bind(entryId,p.note,p.date,now(),p.duration!,p.seriesNumber,p.workoutId,m.id,p.itemId,p.exerciseId,p.seriesNumber);
    return commit([insert],{ok:true,id:entryId},201,{entryId});
   }
   const w=p.workoutId?await permittedWorkout(db,m,p.workoutId):null;
   if(w&&(w.member_id!==m.id||w.archived))throw new Problem(403,'Seleziona una tua scheda attiva.');
   const requestedItemId=p.itemId??null;
   const itemId=p.kind==='weight'||warmup?requestedItemId:null;
   const series=p.seriesNumber??null;
   if(series!==null&&(!isWorkoutSeriesRegistration(p)||!w||!itemId||p.sets!==1||!operationId))throw new Problem(400,'Indica una serie della tua scheda.');
   if(itemId&&!w)throw new Problem(400,'Seleziona una scheda per questo esercizio.');
   const assigned=w?await first<{id:string;exercise_id:string}>(db,`
    SELECT i.id,i.exercise_id FROM workout_items i JOIN exercises e ON e.id=?
    WHERE i.workout_id=? AND (? IS NULL OR i.id=?) AND i.sets>=?
      AND (i.exercise_id=e.id OR (? IS NOT NULL AND ${activeMachineAlternative}))
    LIMIT 1`,p.exerciseId,w.id,requestedItemId,requestedItemId,series??1,requestedItemId):null;
   if(w&&!assigned){
    throw new Problem(400,'L’esercizio o la serie non è più nella scheda.','workout_assignment_removed');
   }
   const alternative=!!assigned&&assigned.exercise_id!==p.exerciseId;
   const entryId=series!==null&&operationId?workoutSeriesEntryId(m.id,operationId):id(),date=now();
   const statements=[db.prepare(`
    INSERT INTO entries (id,member_id,exercise_id,workout_id,weight,reps,sets,note,performed_at,created_at,kind,duration,distance,speed,workout_item_id,series_number,rpe,rir)
    SELECT ?,m.id,e.id,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
    FROM members m JOIN exercises e ON e.id=? AND (e.owner_id IS NULL OR e.owner_id=m.id)
    WHERE m.id=? AND m.status='active' AND m.app_access_blocked=0 AND (? IS NOT NULL OR e.archived=0
      OR EXISTS (SELECT 1 FROM entries WHERE exercise_id=e.id AND member_id=m.id)
      OR EXISTS (SELECT 1 FROM workout_items i JOIN workouts w ON w.id=i.workout_id WHERE i.exercise_id=e.id AND w.member_id=m.id))
     AND (? IS NULL OR EXISTS (
     SELECT 1 FROM workouts w JOIN workout_items i ON i.workout_id=w.id
     WHERE w.id=? AND w.member_id=m.id AND w.archived=0 AND w.version=? AND (? IS NULL OR i.id=?) AND i.sets>=?
       AND (i.exercise_id=e.id OR (? IS NOT NULL AND ${activeMachineAlternative}))
    ))
   `).bind(entryId,p.workoutId,p.weight,p.reps,p.sets,p.note,p.date,date,p.kind,
    p.kind==='weight'?null:p.duration!,p.kind==='cardio'?p.distance??null:null,p.kind==='cardio'?p.speed??null:null,alternative?requestedItemId:itemId,series,p.rpe??null,p.rir??null,
    p.exerciseId,m.id,p.workoutId,p.workoutId,p.workoutId,w?.version??null,requestedItemId,requestedItemId,series??1,requestedItemId)];
   if(p.kind==='weight'&&itemId&&series===null&&!alternative){
    // Older queued operations carry no base revision. Their history remains valid,
    // but they can only initialize an annotation that nobody has created meanwhile.
    statements.push(db.prepare(`
     INSERT INTO annotations (member_id,item_id,weight,note,updated_at,revision,source_entry_id,weight_updated_at)
     SELECT m.id,i.id,r.weight,r.note,r.created_at,?,r.id,r.created_at
     FROM entries r JOIN members m ON m.id=r.member_id JOIN workout_items i ON i.id=r.workout_item_id
     WHERE r.id=? AND ${annotationMatches}
     ON CONFLICT(member_id,item_id) DO UPDATE SET weight=excluded.weight,note=excluded.note,
      updated_at=excluded.updated_at,revision=excluded.revision,source_entry_id=excluded.source_entry_id,
      weight_updated_at=excluded.weight_updated_at
    `).bind(operationId??id(),entryId,p.annotationRevision??null));
   }
   return commit(statements,{ok:true,id:entryId},201,{entryId,assignment:true});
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
 if(action==='edit-entry'){
  const p=entryEdit.parse(body);
  if(p.kind==='cardio'&&(p.changes.distance!==null||p.changes.speed!==null)&&
     await first(db,"SELECT id FROM entries WHERE id=? AND member_id=? AND kind='cardio' AND exercise_id=?",p.id,m.id,WARMUP_EXERCISE_ID)){
   throw new Problem(400,'Per Riscaldamento indica solo la durata in minuti.');
  }
  const editable=`e.id=? AND e.member_id=? AND e.kind=? AND EXISTS (
    SELECT 1 FROM members m WHERE m.id=e.member_id AND m.status='active' AND m.app_access_blocked=0
  )`;
  const criteria=[p.id,m.id,p.kind];
  const isWeight=p.kind==='weight';
  const fields=isWeight?['weight','reps','sets','note']:['duration','distance','speed','note'];
  const seriesGuard=isWeight&&p.changes.sets!==p.expected.sets?' AND e.series_number IS NULL':'';
  const snapshot=fields.map(field=>'e.'+field+' IS ?').join(' AND ');
  const updates=fields.map(field=>field+'=?').join(',');
  const previous=isWeight?[p.expected.weight,p.expected.reps,p.expected.sets,p.expected.note]
   :[p.expected.duration,p.expected.distance,p.expected.speed,p.expected.note];
  const next=isWeight?[p.changes.weight,p.changes.reps,p.changes.sets,p.changes.note]
   :[p.changes.duration,p.changes.distance,p.changes.speed,p.changes.note];
  const statements:D1PreparedStatement[]=[];
  if(isWeight&&p.changes.weight!==p.expected.weight){
   // Follow a corrected load only when the reference is still sourced from this entry.
   statements.push(db.prepare(`UPDATE annotations AS a
    SET weight=?, revision=?, weight_updated_at=COALESCE(a.weight_updated_at,a.updated_at), updated_at=?, source_entry_id=?
    WHERE a.member_id=? AND EXISTS (
     SELECT 1 FROM entries e WHERE ${editable} AND ${snapshot}${seriesGuard} AND a.item_id=e.workout_item_id
      AND (a.source_entry_id=e.id OR (${legacyAnnotationMatchesEntry}))
    )`).bind(p.changes.weight,id(),now(),p.id,m.id,...criteria,...previous));
  }
  statements.push(db.prepare(`UPDATE entries AS e SET ${updates} WHERE ${editable} AND ${snapshot}${seriesGuard}`)
   .bind(...next,...criteria,...previous));
  const results=await db.batch(statements);
  if(!results.at(-1)?.meta.changes){
   const current=await first<{matches:number}>(db,`SELECT (${snapshot}) matches FROM entries e WHERE ${editable}`,
    ...next,...criteria);
   if(!current)throw new Problem(404,'Registrazione non disponibile.');
   // A previous attempt can have saved the same values before losing its response.
   if(!current.matches)throw new Problem(409,'La registrazione è cambiata. Chiudi il modulo e aggiorna la pagina prima di riprovare.');
  }
  return reply({ok:true,id:p.id});
 }
 if(action==='delete-entry'){
  const p=z.object({id:clean}).parse(body),e=await first<{member_id:string}>(db,'SELECT member_id FROM entries WHERE id=?',p.id);if(!e)throw new Problem(404,'Registrazione non trovata.');if(e.member_id!==m.id)throw new Problem(403,'Puoi eliminare soltanto le tue registrazioni.');await db.prepare('DELETE FROM entries WHERE id=? AND member_id=?').bind(p.id,m.id).run();return reply({ok:true});
 }
 throw new Problem(400,'Operazione non riconosciuta.');
}catch(e){return failure(e,syncing);}}
