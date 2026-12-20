import {z} from 'zod';
import {first, rows} from './gym-db';
import {saveGymOperation} from './gym-operation';
import {machineFromRow, type MachineRow} from './gym-machine-catalog';
import {publishedMachineAlternativesForSession} from './gym-machine-availability';
import {isWarmupRegistration, WARMUP_EXERCISE_ID, type Entry, type Exercise, type WorkoutItem} from './gym-types';
import {romeDate} from './member-expiry';
import {resolveWorkoutMachine} from './machine-availability';
import {parseWorkoutAdvanced, workoutAdvancedSteps} from './workout-advanced';
import {workoutLapEntryId, workoutSeriesEntryId} from './workout-session';
import {
  parseWorkoutSessionHistory,
  workoutSessionFinishSchema,
  workoutSessionStartSchema,
  type WorkoutSessionDetail,
  type WorkoutSessionHistoryPage,
  type WorkoutSessionPlanItem,
  type WorkoutSessionRecord,
  type WorkoutSessionStatus,
  type WorkoutSessionSummary,
} from './workout-session-history';

export class WorkoutSessionProblem extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

type SessionRow = {
  id: string;
  workout_id: string;
  workout_version: number;
  title: string;
  started_at: string;
  finished_at: string | null;
  occurrence_date: string | null;
  status: WorkoutSessionStatus;
  plan_json: string;
  planned_steps: number;
  completed_steps: number;
  completed_exercises: number;
  volume: number;
  duration_seconds: number;
  lap_count: number;
};

const memberCanWrite = `EXISTS (
  SELECT 1 FROM members m WHERE m.id=? AND m.status='active' AND m.app_access_blocked=0
)`;

const sessionPlanChanged = () => Response.json({
  error: 'Il programma della scheda è cambiato. Le registrazioni sul dispositivo restano disponibili per il recupero.',
  code: 'session_plan_changed',
}, {status: 409, headers: {'Cache-Control': 'no-store'}});

export async function saveWorkoutSessionStart(db: D1Database, memberId: string, operationId: string, body: unknown) {
  const request = workoutSessionStartSchema.parse(body);
  return saveGymOperation(db, memberId, operationId, 'session-start', request, async commit => {
    const [workouts, items, machines, exercises] = await db.batch([
      db.prepare(`SELECT w.title,w.version FROM workouts w
        WHERE w.id=? AND w.member_id=? AND w.archived=0`).bind(request.workoutId, memberId),
      db.prepare(`SELECT i.* FROM workout_items i JOIN workouts w ON w.id=i.workout_id
        WHERE w.id=? AND w.member_id=? AND w.archived=0 ORDER BY i.position,i.id`).bind(request.workoutId, memberId),
      db.prepare('SELECT * FROM machines'),
      db.prepare('SELECT * FROM exercises WHERE owner_id IS NULL OR owner_id=?').bind(memberId),
    ]);
    const workout = workouts.results[0] as {title: string; version: number} | undefined;
    if (!workout || workout.version !== request.workoutVersion || !items.results.length) return sessionPlanChanged();
    const catalogue = (machines.results as MachineRow[]).map(machineFromRow);
    const exerciseList = exercises.results as Exercise[];
    const exerciseIndex = new Map(exerciseList.map(exercise => [exercise.id, exercise]));
    const assignedItems = items.results as (WorkoutItem & {advanced_json?: string | null})[];
    const choices = new Map(request.equipmentChoices?.map(choice => [choice.itemId, choice]));
    const historyMachineIds = assignedItems.flatMap(item => {
      const choice = choices.get(item.id);
      return item.machine_id && choice && choice.exerciseId !== item.exercise_id ? [item.machine_id] : [];
    });
    const historicalAlternatives = historyMachineIds.length
      ? await publishedMachineAlternativesForSession(db, historyMachineIds) : [];
    const plan = assignedItems.map(item => {
      const resolved = resolveWorkoutMachine(item, catalogue, exerciseList);
      const choice = choices.get(item.id);
      const knownAlternate = choice && (
        resolved.alternative?.exerciseId === choice.exerciseId ? resolved.alternative
          : historicalAlternatives.find(row => row.machineId === item.machine_id && row.exerciseId === choice.exerciseId)
      );
      if (choice && choice.exerciseId !== item.exercise_id && !knownAlternate) {
        throw new WorkoutSessionProblem(409, 'L’alternativa non corrisponde al programma. Le registrazioni locali restano disponibili.', 'session_plan_changed');
      }
      const alternative = choice ? knownAlternate : resolved.alternative;
      const exerciseId = choice ? alternative?.exerciseId ?? item.exercise_id : resolved.exerciseId;
      const name = choice ? alternative?.name ?? resolved.originalName : resolved.name;
      const unavailable = choice ? choice.unavailable : resolved.unavailable;
      const savedItem: WorkoutSessionPlanItem = {
        id: item.id,
        exerciseId,
        name,
        sets: exerciseId === WARMUP_EXERCISE_ID ? 1 : item.sets,
        reps: item.reps,
        targetWeight: alternative ? null : item.target_weight,
        advanced: parseWorkoutAdvanced(item.advanced_json),
        registration: exerciseId === WARMUP_EXERCISE_ID ? 'duration'
          : exerciseIndex.get(exerciseId)?.muscle === 'Cardio' ? 'none' : 'weight',
        ...(alternative ? {originalExerciseId: item.exercise_id, originalName: resolved.originalName} : {}),
        ...(unavailable && !alternative ? {unavailable: true} : {}),
      };
      return {...savedItem, plannedSteps: countPlannedSteps(savedItem)};
    });
    const plannedSteps = plan.reduce((total, item) => total + item.plannedSteps, 0);
    const insert = db.prepare(`
      INSERT INTO workout_sessions (id,member_id,workout_id,workout_version,title,started_at,occurrence_date,plan_json,planned_steps,mutation_id)
      SELECT ?,w.member_id,w.id,w.version,w.title,?,?,?,?,? FROM workouts w
      WHERE w.id=? AND w.version=? AND w.member_id=? AND w.archived=0 AND ${memberCanWrite}
      ON CONFLICT(id) DO NOTHING
    `).bind(request.sessionId, request.startedAt, request.occurrenceDate ?? null, JSON.stringify(plan), plannedSteps, operationId,
      request.workoutId, request.workoutVersion, memberId, memberId);
    return commit([insert], {ok: true, id: request.sessionId}, 201, {
      sessionId: request.sessionId, mutationId: operationId, onConflict: async () => sessionPlanChanged(),
    });
  });
}

function countPlannedSteps(item: WorkoutSessionPlanItem) {
  if (item.registration === 'none') return 0;
  return Array.from({length: item.sets}, (_, index) => workoutAdvancedSteps(item.advanced, index + 1))
    .reduce((sum, steps) => sum + steps, 0);
}

const recordedSlots = `
  SELECT e.workout_item_id,e.series_number,e.series_step
  FROM entries e
  WHERE e.session_id=s.id AND e.member_id=s.member_id AND e.kind IN ('cardio','weight')
`;

export async function saveWorkoutSessionFinish(db: D1Database, memberId: string, operationId: string, body: unknown) {
  const request = workoutSessionFinishSchema.parse(body);
  return saveGymOperation(db, memberId, operationId, 'session-finish', request, async commit => {
    const update = db.prepare(`
      UPDATE workout_sessions AS s SET
        finished_at=?,mutation_id=?,
        status=CASE WHEN ?=1 OR NOT EXISTS (${recordedSlots}) THEN 'interrupted'
                    WHEN (SELECT count(*) FROM (${recordedSlots}))=s.planned_steps THEN 'completed'
                    ELSE 'partial' END
      WHERE s.id=? AND s.member_id=? AND s.status='in_progress' AND s.started_at<=? AND ${memberCanWrite}
    `).bind(request.finishedAt, operationId, Number(!!request.interrupted), request.sessionId, memberId, request.finishedAt, memberId);
    return commit([update], {ok: true, id: request.sessionId}, 200, {
      sessionId: request.sessionId, mutationId: operationId,
    });
  });
}

type SessionEntryInput = {
  sessionId?: string;
  recoveredWorkoutId?: string;
  kind: 'weight' | 'cardio' | 'timed_set' | 'stretch' | 'contraction';
  workoutId: string | null;
  itemId?: string;
  exerciseId: string;
  seriesNumber?: number;
  step?: number;
  rpe?: number;
  rir?: number;
  weight: number;
  reps: number;
  sets: number;
  note: string;
  date: string;
  duration?: number | null;
  distance?: number | null;
  speed?: number | null;
};

export async function workoutSessionEntry(
  db: D1Database, memberId: string, operationId: string | undefined, request: SessionEntryInput
) {
  const {sessionId, workoutId, itemId, exerciseId, seriesNumber, kind} = request;
  const step = request.step ?? 0;
  if (!operationId || !sessionId || !workoutId || !itemId || seriesNumber === undefined || request.sets !== 1) {
    throw new WorkoutSessionProblem(400, 'Identifica la sessione, la serie e l’esercizio da registrare.');
  }
  const existing = await first<{plan_json: string}>(db,`
    SELECT plan_json FROM workout_sessions WHERE id=? AND member_id=? AND workout_id=? AND status='in_progress'
  `, sessionId, memberId, workoutId);
  if (!existing) throw new WorkoutSessionProblem(409, 'La sessione non è disponibile o è già conclusa.', 'session_unavailable');
  const item = (JSON.parse(existing.plan_json) as WorkoutSessionPlanItem[]).find(candidate => candidate.id === itemId);
  if (!item || item.unavailable || item.exerciseId !== exerciseId || seriesNumber > item.sets ||
    step >= workoutAdvancedSteps(item.advanced, seriesNumber)) {
    throw new WorkoutSessionProblem(409, 'Questo passaggio non corrisponde al programma salvato per la sessione.', 'session_series_changed');
  }

  const validWeight = kind === 'weight' && item.registration === 'weight';
  const validDuration = kind === 'cardio' && item.registration === 'duration' && isWarmupRegistration(request);
  const validLap = kind === 'timed_set' && request.weight === 0 && request.reps === 1;
  if (!validWeight && !validDuration && !validLap) throw new WorkoutSessionProblem(400, 'Il tipo di registrazione non corrisponde all’esercizio.');
  if ((request.rpe !== undefined && request.rir !== undefined) ||
      (!validWeight && (request.rpe !== undefined || request.rir !== undefined))) {
    throw new WorkoutSessionProblem(400, 'Per una serie di forza puoi indicare RPE oppure RIR.');
  }
  const entryId = validLap ? workoutLapEntryId(memberId, operationId) : workoutSeriesEntryId(memberId, operationId);
  const insert = db.prepare(`
    INSERT INTO entries (id,member_id,exercise_id,workout_id,weight,reps,sets,note,performed_at,created_at,
      kind,duration,workout_item_id,series_number,session_id,series_step,rpe,rir)
    SELECT ?,s.member_id,?,s.workout_id,?,?,1,?,?,?,?,?,?,?,?,?,?,?
    FROM workout_sessions s
    WHERE s.id=? AND s.member_id=? AND s.workout_id=? AND s.status='in_progress' AND ${memberCanWrite}
    ON CONFLICT DO NOTHING
  `).bind(entryId, exerciseId, request.weight, request.reps, request.note, request.date, new Date().toISOString(),
    kind, validWeight ? null : request.duration!, itemId, seriesNumber, sessionId, step, request.rpe ?? null,
    request.rir ?? null, sessionId, memberId, workoutId, memberId);
  return {entryId, insert};
}

export function recoveredWorkoutSessionEntry(
  db: D1Database, memberId: string, operationId: string | undefined, request: SessionEntryInput
) {
  const {kind, workoutId, itemId, sessionId, step, seriesNumber, recoveredWorkoutId} = request;
  if (!operationId || !recoveredWorkoutId || workoutId || itemId || sessionId || step !== undefined ||
      seriesNumber !== undefined || request.sets !== 1) {
    throw new WorkoutSessionProblem(400, 'Identifica la registrazione da recuperare senza scheda.');
  }
  if (kind !== 'weight' && kind !== 'timed_set' && !(request.exerciseId === WARMUP_EXERCISE_ID && isWarmupRegistration(request))) {
    throw new WorkoutSessionProblem(400, 'Il tipo di registrazione non può essere recuperato dalla sessione.');
  }
  if (kind === 'timed_set' && (request.weight !== 0 || request.reps !== 1)) {
    throw new WorkoutSessionProblem(400, 'Il tempo richiede una durata valida.');
  }
  if ((request.rpe !== undefined && request.rir !== undefined) ||
      (kind !== 'weight' && (request.rpe !== undefined || request.rir !== undefined))) {
    throw new WorkoutSessionProblem(400, 'Per una serie di forza puoi indicare RPE oppure RIR.');
  }
  const entryId = kind === 'timed_set' ? workoutLapEntryId(memberId, operationId) : workoutSeriesEntryId(memberId, operationId);
  const insert = db.prepare(`
    INSERT INTO entries (id,member_id,exercise_id,weight,reps,sets,note,performed_at,created_at,kind,duration,rpe,rir)
    SELECT ?,w.member_id,e.id,?,?,1,?,?,?,?,?,?,?
    FROM workouts w JOIN exercises e ON e.id=? AND (e.owner_id IS NULL OR e.owner_id=w.member_id)
    WHERE w.id=? AND w.member_id=? AND ${memberCanWrite} AND (e.archived=0
      OR EXISTS(SELECT 1 FROM entries previous WHERE previous.member_id=w.member_id AND previous.exercise_id=e.id)
      OR EXISTS(SELECT 1 FROM workout_items i JOIN workouts assigned ON assigned.id=i.workout_id
        WHERE assigned.member_id=w.member_id AND i.exercise_id=e.id))
  `).bind(entryId, request.weight, request.reps, request.note, request.date, new Date().toISOString(), kind,
    kind === 'weight' ? null : request.duration!, request.rpe ?? null, request.rir ?? null, request.exerciseId,
    recoveredWorkoutId, memberId, memberId);
  return {entryId, insert};
}

const historyColumns = `s.*,
  (SELECT count(*) FROM (${recordedSlots})) AS completed_steps,
  (SELECT count(*) FROM json_each(s.plan_json) item
    WHERE item.value ->> '$.registration'<>'none'
      AND (SELECT count(*) FROM (${recordedSlots}) done WHERE done.workout_item_id=item.value ->> '$.id')
      =COALESCE(item.value ->> '$.plannedSteps',item.value ->> '$.sets')) AS completed_exercises,
  (SELECT COALESCE(SUM(e.weight*e.reps*e.sets),0) FROM entries e WHERE e.session_id=s.id AND e.kind='weight') AS volume,
  (SELECT COALESCE(SUM(e.duration),0) FROM entries e WHERE e.session_id=s.id AND e.kind='cardio') AS duration_seconds,
  (SELECT count(*) FROM entries e WHERE e.session_id=s.id AND e.kind='timed_set') AS lap_count`;

function sessionSummary(row: SessionRow): WorkoutSessionSummary {
  const plan = JSON.parse(row.plan_json) as WorkoutSessionPlanItem[];
  return {
    id: row.id,
    workoutId: row.workout_id,
    workoutVersion: row.workout_version,
    title: row.title,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    occurrenceDate: row.occurrence_date,
    status: row.status,
    durationMs: row.finished_at ? Date.parse(row.finished_at) - Date.parse(row.started_at) : null,
    plannedExercises: plan.filter(item => item.registration !== 'none').length,
    completedExercises: row.completed_exercises,
    plannedSeries: row.planned_steps,
    completedSeries: row.completed_steps,
    volume: row.volume,
    durationSeconds: row.duration_seconds,
    lapCount: row.lap_count,
  };
}

// The compact snapshot must retain every open session, even when it predates
// the history page. Offline registration and finish both depend on this list.
export async function readRecentWorkoutSessions(db: D1Database, memberId: string) {
  const result = await rows<SessionRow>(db,`SELECT ${historyColumns} FROM workout_sessions s
    WHERE s.member_id=? AND (s.status='in_progress' OR s.id IN (
      SELECT id FROM workout_sessions WHERE member_id=? AND status<>'in_progress'
      ORDER BY started_at DESC,id DESC LIMIT 30
    )) ORDER BY s.started_at DESC,s.id DESC`, memberId, memberId);
  return result.map(sessionSummary);
}

export async function readWorkoutSessionHistory(
  db: D1Database, memberId: string, filter: Partial<ReturnType<typeof parseWorkoutSessionHistory>> = {}, pageSize = 30,
): Promise<WorkoutSessionHistoryPage> {
  const conditions = ['s.member_id=?'];
  const params = [memberId];
  if (filter.activeOnly) conditions.push("s.status='in_progress'");
  if (filter.completedOnly) conditions.push("s.status IN ('completed','partial')");
  if (filter.workoutId) {
    conditions.push('s.workout_id=?');
    params.push(filter.workoutId);
  }
  if (filter.before && filter.beforeId) {
    conditions.push('(s.started_at,s.id)<(?,?)');
    params.push(filter.before, filter.beforeId);
  }
  const result = await rows<SessionRow>(db,`SELECT ${historyColumns} FROM workout_sessions s
    WHERE ${conditions.join(' AND ')} ORDER BY s.started_at DESC,s.id DESC LIMIT ?`, ...params, pageSize + 1);
  const sessions = result.slice(0, pageSize).map(sessionSummary);
  const last = sessions.at(-1);
  return {sessions, next: last && result.length > pageSize ? {before: last.startedAt, beforeId: last.id} : null};
}

async function sessionDetail(db: D1Database, memberId: string, row: SessionRow): Promise<WorkoutSessionDetail> {
  const plan = JSON.parse(row.plan_json) as WorkoutSessionPlanItem[];
  const entries = await rows<Entry>(db, `SELECT * FROM entries WHERE member_id=? AND session_id=?
    ORDER BY created_at,id`, memberId, row.id);
  const weighted = new Map<string, number>();
  for (const entry of entries) {
    if (entry.kind === 'weight' && entry.weight > (weighted.get(entry.exercise_id) ?? 0)) weighted.set(entry.exercise_id, entry.weight);
  }
  const date = romeDate(Date.parse(row.started_at));
  const baseline = weighted.size ? await rows<{exercise_id: string;weight: number}>(db, `
    SELECT e.exercise_id,MAX(e.weight) weight FROM entries e
    LEFT JOIN workout_sessions previous ON previous.id=e.session_id AND previous.member_id=e.member_id
    JOIN json_each(?) used ON used.value=e.exercise_id
    WHERE e.member_id=? AND e.kind='weight' AND (
      previous.finished_at<? OR (e.session_id IS NULL AND (e.performed_at<? OR (e.performed_at=? AND e.created_at<?)))
    ) GROUP BY e.exercise_id
  `, JSON.stringify([...weighted.keys()]), memberId, row.started_at, date, date, row.started_at) : [];
  const priorLoads = new Map(baseline.map(entry => [entry.exercise_id, entry.weight]));
  const records: WorkoutSessionRecord[] = [];
  for (const [exerciseId, weight] of weighted) {
    const previousWeight = priorLoads.get(exerciseId) ?? null;
    if (previousWeight === null || weight > previousWeight) {
      records.push({exerciseId, name: plan.find(item => item.exerciseId === exerciseId)?.name ?? 'Esercizio', weight, previousWeight});
    }
  }
  return {...sessionSummary(row), plan, entries, records};
}

export async function readWorkoutSessionDetail(db: D1Database, memberId: string, sessionId: string) {
  const id = z.uuid().toLowerCase().parse(sessionId);
  const row = await first<SessionRow>(db, `SELECT ${historyColumns} FROM workout_sessions s WHERE s.id=? AND s.member_id=?`, id, memberId);
  if (!row) throw new WorkoutSessionProblem(404, 'Sessione non disponibile.');
  const previous = await first<SessionRow>(db, `SELECT ${historyColumns} FROM workout_sessions s
    WHERE s.member_id=? AND s.workout_id=? AND (s.started_at,s.id)<(?,?)
      AND s.status IN ('completed','partial') ORDER BY s.started_at DESC,s.id DESC LIMIT 1`,
    memberId, row.workout_id, row.started_at, row.id);
  const [detail, previousDetail] = await Promise.all([
    sessionDetail(db, memberId, row),
    previous ? sessionDetail(db, memberId, previous) : null,
  ]);
  return {session: detail, previous: previousDetail};
}
