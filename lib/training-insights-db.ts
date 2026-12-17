import {first, rows} from './gym-db';
import type {Entry} from './gym-types';
import {addCalendarDays, romeDate} from './member-expiry';
import {
  aggregateProgression, defaultProgressionPreference, exerciseGoal, goalCurrentWindow, goalWindows, romeDayStart, suggestedLoad,
  type ComparableSession, type GoalInput, type GoalKind, type GoalPeriod, type GoalWindow, type PersonalGoal,
  type Progression, type ProgressionPreference,
} from './training-insights';

type GoalRow = {
  id:string; kind:GoalKind; exercise_id:string|null; exercise_name:string|null;
  target:number; baseline:number; started_on:string; deadline:string|null;
  archived_on:string|null; revision:number; last_operation:string;
};
const goalFields = `SELECT g.id,g.kind,g.exercise_id,e.name exercise_name,g.target,g.baseline,g.started_on,g.deadline,
  g.archived_on,g.revision,g.last_operation FROM training_goals g LEFT JOIN exercises e ON e.id=g.exercise_id`;
const activeMember = `EXISTS (SELECT 1 FROM members a WHERE a.id=? AND a.status='active' AND a.app_access_blocked=0)`;
const maxActiveGoals = 20;

export class TrainingInsightsError extends Error {
  constructor(public status:number,message:string) { super(message); }
}

const conflict = () => new TrainingInsightsError(409,'L’altro dispositivo ha aggiornato questi dati. Ricarica e verifica prima di salvare.');
const incomplete = () => new TrainingInsightsError(403,'Esercizio non disponibile per questo account.');
const round = (value:number) => Number(value.toFixed(2));

export async function assertTrainingExercise(db:D1Database, memberId:string, exerciseId:string, activeOnly=false) {
  if (!await first(db,`SELECT id FROM exercises e WHERE e.id=? AND (e.owner_id IS NULL OR e.owner_id=?)
    AND (e.archived=0 OR (?=0 AND (
      EXISTS (SELECT 1 FROM entries r WHERE r.exercise_id=e.id AND r.member_id=?) OR
      EXISTS (SELECT 1 FROM training_goals g WHERE g.exercise_id=e.id AND g.member_id=?)
    )))`,exerciseId,memberId,Number(activeOnly),memberId,memberId)) throw incomplete();
}

type MetricRequest = GoalWindow & {kind:GoalKind; exerciseId:string|null};

async function metricValues(db:D1Database, memberId:string, requests:MetricRequest[]):Promise<number[]> {
  if (!requests.length) return [];
  const windows=requests.map(request=>({...request,
    start:exerciseGoal(request.kind)?null:romeDayStart(request.from),
    end:exerciseGoal(request.kind)?null:romeDayStart(addCalendarDays(request.through,1)),
  }));
  const result=await rows<{value:number|null}>(db,`WITH metrics AS (
    SELECT key idx,value->>'$.kind' kind,value->>'$.exerciseId' exercise_id,
      value->>'$.from' first_day,value->>'$.through' last_day,value->>'$.start' start_at,value->>'$.end' end_at,
      ? member_id FROM json_each(?)
  )
  SELECT CASE
    WHEN kind IN ('weekly_sessions','monthly_sessions','monthly_hours') THEN (
      SELECT CASE WHEN q.kind='monthly_hours' THEN SUM((julianday(s.finished_at)-julianday(s.started_at))*24) ELSE COUNT(*) END
      FROM workout_sessions s
      WHERE s.member_id=q.member_id AND s.status IN ('completed','partial') AND s.finished_at IS NOT NULL
        AND s.started_at>=q.start_at AND s.started_at<q.end_at
        AND EXISTS (SELECT 1 FROM entries r WHERE r.session_id=s.id AND r.member_id=q.member_id AND r.kind IN ('weight','cardio'))
    )
    ELSE (
      SELECT CASE q.kind WHEN 'weight' THEN MAX(r.weight) WHEN 'reps' THEN MAX(r.reps)
        WHEN 'monthly_volume' THEN SUM(r.weight*r.reps*r.sets) WHEN 'monthly_distance' THEN SUM(r.distance) END
      FROM entries r WHERE r.member_id=q.member_id AND r.performed_at BETWEEN q.first_day AND q.last_day
        AND r.kind=CASE q.kind WHEN 'monthly_distance' THEN 'cardio' ELSE 'weight' END
        AND (q.exercise_id IS NULL OR r.exercise_id=q.exercise_id)
    )
  END value FROM metrics q ORDER BY q.idx`,memberId,JSON.stringify(windows));
  return result.map(row=>round(row.value??0));
}

export async function readPersonalGoals(db:D1Database,memberId:string,today=romeDate(),includeHistory=true,goalId?:string):Promise<PersonalGoal[]> {
  const goals=goalId ? await rows<GoalRow>(db,`${goalFields} WHERE g.member_id=? AND g.id=?`,memberId,goalId)
    : await rows<GoalRow>(db,`${goalFields} WHERE g.member_id=? ${includeHistory ? '' : 'AND g.archived_on IS NULL'}
      ORDER BY g.archived_on IS NOT NULL,g.updated_at DESC,g.id DESC LIMIT ?`,memberId,includeHistory?40:maxActiveGoals);
  const periods:MetricRequest[]=[];
  const sets=goals.map(goal=>{
    const windows=goalWindows({kind:goal.kind,startedOn:goal.started_on,deadline:goal.deadline,archivedOn:goal.archived_on},today);
    const used=includeHistory ? [windows.current,...windows.history] : [windows.current];
    const start=periods.length;
    for (const window of used) periods.push({...window,kind:goal.kind,exerciseId:goal.exercise_id});
    return {start,used};
  });
  const values=await metricValues(db,memberId,periods);
  return goals.map((goal,index)=>{
    const {used,start}=sets[index];
    const [current,...history]=used.map<GoalPeriod>((window,offset)=>({...window,value:values[start+offset]}));
    return {id:goal.id,kind:goal.kind,exerciseId:goal.exercise_id,exerciseName:goal.exercise_name,
      target:goal.target, baseline:goal.baseline,startedOn:goal.started_on,deadline:goal.deadline,
      archivedOn:goal.archived_on,revision:goal.revision,current,history};
  });
}

export async function savePersonalGoal(
  db:D1Database, memberId:string, id:string, revision:number|null, operation:string,
  change:GoalInput | {archived:boolean}, now=new Date(), createdOn?:string,
) {
  const stored=await first<GoalRow>(db,`${goalFields} WHERE g.member_id=? AND g.id=?`,memberId,id);
  if (stored?.last_operation===operation) return stored.revision;
  const today=romeDate(now);
  const timestamp=now.toISOString();
  if (revision===null && !('archived' in change)) {
    if (stored) throw conflict();
    const startedOn=createdOn??today;
    if (startedOn>today || (change.deadline && change.deadline<startedOn)) {
      throw new TrainingInsightsError(400,'Controlla la data di creazione e la scadenza dell’obiettivo.');
    }
    if (change.exerciseId) await assertTrainingExercise(db,memberId,change.exerciseId,true);
    const [baseline]=await metricValues(db,memberId,[{...goalCurrentWindow(change.kind,startedOn),...change}]);
    const result=await db.prepare(`INSERT INTO training_goals
      (id,member_id,kind,exercise_id,target,baseline,started_on,deadline,revision,last_operation,updated_at)
      SELECT ?,?,?,?,?,?,?,?,1,?,?
      WHERE ${activeMember} AND (SELECT COUNT(*) FROM training_goals WHERE member_id=? AND archived_on IS NULL)<?
      ON CONFLICT(id) DO NOTHING`).bind(id,memberId,change.kind,change.exerciseId,change.target,
      baseline,startedOn,change.deadline,operation,timestamp,memberId,memberId,maxActiveGoals).run();
    if (result.meta.changes) return 1;
    const replay=await first<Pick<GoalRow,'last_operation'|'revision'>>(db,
      'SELECT last_operation,revision FROM training_goals WHERE id=? AND member_id=?',id,memberId);
    if (replay?.last_operation===operation) return replay.revision;
    if (replay) throw conflict();
    throw new TrainingInsightsError(409,'Non è possibile aggiungere altri obiettivi attivi. Archivia un obiettivo e riprova.');
  }
  if (!stored || stored.revision!==revision) throw conflict();
  const updateArgs = 'archived' in change ?
    {target:stored.target,deadline:stored.deadline,archived:change.archived ? stored.archived_on??today : null} :
    {target:change.target,deadline:change.deadline,archived:stored.archived_on};
  if (!('archived' in change) && (change.kind!==stored.kind || change.exerciseId!==stored.exercise_id)) {
    throw new TrainingInsightsError(400,'Per cambiare il tipo o l’esercizio, crea un nuovo obiettivo.');
  }
  if (updateArgs.deadline && updateArgs.deadline<stored.started_on) {
    throw new TrainingInsightsError(400,'La scadenza deve seguire la data di creazione dell’obiettivo.');
  }
  const result=await db.prepare(`UPDATE training_goals SET target=?,deadline=?,archived_on=?,revision=revision+1,last_operation=?,updated_at=?
    WHERE id=? AND member_id=? AND revision=? AND ${activeMember}
      AND (archived_on IS NULL OR ? IS NOT NULL OR (SELECT COUNT(*) FROM training_goals WHERE member_id=? AND archived_on IS NULL)<?)`)
    .bind(updateArgs.target,updateArgs.deadline,updateArgs.archived,operation,timestamp,id,memberId,revision,memberId,
      updateArgs.archived,memberId,maxActiveGoals).run();
  if (result.meta.changes) return stored.revision+1;
  const replay=await first<Pick<GoalRow,'last_operation'|'revision'>>(db,
    'SELECT last_operation,revision FROM training_goals WHERE id=? AND member_id=?',id,memberId);
  if (replay?.last_operation===operation) return replay.revision;
  throw conflict();
}

type PreferenceRow = {increment_kg:number; reference_kg:number|null; revision:number; last_operation:string};
const preferenceFields = 'SELECT increment_kg,reference_kg,revision,last_operation FROM training_progression_preferences WHERE member_id=? AND exercise_id=?';
export async function readProgressionReferences(db:D1Database,memberId:string):Promise<Record<string,number>> {
  const saved=await rows<{exercise_id:string;reference_kg:number}>(db,`SELECT exercise_id,reference_kg FROM training_progression_preferences
    WHERE member_id=? AND reference_kg IS NOT NULL`,memberId);
  return Object.fromEntries(saved.map(row=>[row.exercise_id,row.reference_kg]));
}
function toPreference(row:PreferenceRow|null):ProgressionPreference {
  return row ? {incrementKg:row.increment_kg,referenceKg:row.reference_kg,revision:row.revision} : defaultProgressionPreference;
}

export async function saveProgressionPreference(
  db:D1Database,memberId:string,exerciseId:string,change:ProgressionPreference,operation:string,
) {
  await assertTrainingExercise(db,memberId,exerciseId);
  const stored=await first<PreferenceRow>(db,preferenceFields,memberId,exerciseId);
  if (stored?.last_operation===operation) return toPreference(stored);
  if ((stored?.revision??null)!==change.revision) throw conflict();
  const result=await db.prepare(`INSERT INTO training_progression_preferences
    (member_id,exercise_id,increment_kg,reference_kg,revision,last_operation)
    SELECT ?,?,?,?,1,? WHERE ${activeMember}
    ON CONFLICT(member_id,exercise_id) DO UPDATE SET increment_kg=excluded.increment_kg, reference_kg=excluded.reference_kg,
      revision=training_progression_preferences.revision+1,last_operation=excluded.last_operation
    WHERE training_progression_preferences.revision=?`).bind(memberId,exerciseId,change.incrementKg,change.referenceKg,
    operation,memberId,change.revision).run();
  if (result.meta.changes) return {...change,revision:(change.revision??0)+1};
  const replay=await first<PreferenceRow>(db,preferenceFields,memberId,exerciseId);
  if (replay?.last_operation===operation) return toPreference(replay);
  throw conflict();
}

type SessionRow={id:string; workout_id:string; title:string; started_at:string; status:string; plan_json:string};
type ProgressionEntry=Entry & {session_id:string|null};

export async function readProgression(db:D1Database,memberId:string,exerciseId:string):Promise<Progression> {
  await assertTrainingExercise(db,memberId,exerciseId);
  const [sessions,manual,preferenceRow]=await Promise.all([
    rows<SessionRow>(db,`SELECT s.id,s.workout_id,s.title,s.started_at,s.status,s.plan_json FROM workout_sessions s
      WHERE s.member_id=? AND s.finished_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM entries e WHERE e.member_id=s.member_id AND e.session_id=s.id AND e.exercise_id=? AND e.kind='weight'
      ) ORDER BY s.started_at DESC,s.id DESC LIMIT 20`,memberId,exerciseId),
    rows<ProgressionEntry>(db,`SELECT * FROM entries WHERE member_id=? AND exercise_id=? AND kind='weight' AND session_id IS NULL
      ORDER BY performed_at DESC,created_at DESC,id DESC LIMIT 20`,memberId,exerciseId),
    first<PreferenceRow>(db,preferenceFields,memberId,exerciseId),
  ]);
  const linked=sessions.length ? await rows<ProgressionEntry>(db,`SELECT * FROM entries WHERE member_id=? AND exercise_id=? AND kind='weight'
    AND session_id IN (SELECT value FROM json_each(?))`,memberId,exerciseId,JSON.stringify(sessions.map(session=>session.id))) : [];
  const bySession=new Map<string,ProgressionEntry[]>();
  for (const entry of linked) {
    const collection=bySession.get(entry.session_id!)??[];
    collection.push(entry);
    bySession.set(entry.session_id!,collection);
  }
  const comparable:ComparableSession[]=[];
  const sessionPoints=sessions.flatMap(row=>{
    const entries=bySession.get(row.id);
    if (!entries?.length) return [];
    comparable.push({workoutId:row.workout_id,status:row.status,entries,plan:JSON.parse(row.plan_json)});
    const date=romeDate(new Date(row.started_at));
    return [{point:aggregateProgression({id:row.id,date,label:row.title,session:true},entries),createdAt:row.started_at}];
  });
  const manualPoints=manual.map(entry=>({
    point:aggregateProgression({id:entry.id,date:entry.performed_at,label:'Registrazione libera',session:false},[entry]),createdAt:entry.created_at,
  }));
  const points=[...sessionPoints,...manualPoints].sort((a,b)=>
    b.point.date.localeCompare(a.point.date)||b.createdAt.localeCompare(a.createdAt)||b.point.id.localeCompare(a.point.id))
    .slice(0,20).map(value=>value.point);
  const preference=toPreference(preferenceRow);
  const suggestedKg=points[0]?.session ? suggestedLoad(comparable,exerciseId,preference.incrementKg) : null;
  return {points,recent:sessionPoints[0]?.point??null,previous:sessionPoints[1]?.point??null,preference,suggestedKg};
}
