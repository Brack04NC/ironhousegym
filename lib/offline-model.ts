import {calendarChangeSchema,occurrenceKey,projectedException,setCalendarException,type CalendarChange,type CalendarException} from './workout-calendar';
import {formatMemberExpiryDate,romeDate} from './member-expiry';
import { z } from './validation.mjs';
import {workoutSessionStartSchema, workoutSessionFinishSchema, workoutSessionEntryFields, type WorkoutSessionSummary} from './workout-session-history';
import {workoutLapEntryId, workoutSeriesEntryId, workoutTimeNameLimit, WorkoutAssignmentRemoved} from './workout-session';
import {compareEntriesNewest} from './gym-progress';
import {isWarmupRegistration,isWorkoutSeriesRegistration,WARMUP_EXERCISE_ID} from './gym-types';
import {resolveWorkoutMachine} from './machine-availability';
import type { Annotation, Entry, GymData, Workout, WorkoutItem } from './gym-types';
import {warmupMinutes} from './workout-duration';
import {workoutScheduleChangeSchema, workoutWeekdayLabels, type WorkoutSchedule, type WorkoutScheduleChange} from './workout-schedule';
import {completeWorkoutItems,incompleteWorkoutMessage,parseWorkoutAdvanced,unverifiedWorkoutBase,validateWorkoutProgram,workoutItemAdvancedSchema} from './workout-advanced';
import {
  goalCurrentWindow,goalLabels,isPersonalGoalChange,matchesPersonalGoalReceipt,
  personalGoalArchiveSchema,personalGoalChangeSchema,type PersonalGoal,
} from './training-insights';

const title = z.string().trim().min(2).max(100);
const description = z.string().trim().max(3000).default('');
const weight = z.number().finite().min(0).max(2000);
const item = z.object({
  id: z.string().optional(), exerciseId: z.string().min(1), machineId: z.string().nullable().optional(),
  sets: z.number().int().min(1).max(100), reps: z.string().trim().min(1).max(40),
  weight: weight.nullable(), notes: description, description,
  advanced:workoutItemAdvancedSchema.nullable().optional(),
});
const workout = z.object({
  action: z.literal('workout'), id: z.string().optional(), memberId: z.string().min(1), official: z.literal(false),
  title, description, version: z.number().int().min(1).optional(), items: z.array(item).min(1).max(60),
  variantOfWorkoutId: z.never().optional(), useDefaultVariantTitle: z.never().optional(),
  schedule: workoutScheduleChangeSchema.optional(),
  advancedFormat:z.literal(1).optional(),baseItemCount:z.number().int().positive().optional(),
});
const workoutSchedule = workoutScheduleChangeSchema.extend({
  action: z.literal('workout-schedule'), workoutId: z.string().min(1),
});
const entry = z.object({
  action: z.literal('entry'), kind: z.enum(['weight','cardio','stretch','contraction','timed_set']),
  exerciseId: z.string().min(1), workoutId: z.string().nullable(), itemId: z.string().optional(),
  weight, reps: z.number().int().min(1).max(1000), sets: z.number().int().min(1).max(100),
  note: description, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  duration: z.number().positive().max(86400).nullable().optional(),
  distance: z.number().positive().max(1000).nullable().optional(),
  speed: z.number().positive().max(200).nullable().optional(),
  seriesNumber: z.number().int().min(1).max(100).optional(),
  annotationRevision: z.string().min(1).max(100).nullable().optional(),
  ...workoutSessionEntryFields,
});
const renameTime = z.object({
  action: z.literal('rename-time'), lapId: z.uuid().toLowerCase(),
  name: z.string().trim().min(1).max(workoutTimeNameLimit),
});
const annotation = z.object({
  action: z.literal('annotation'), workoutId: z.string().min(1), itemId: z.string().min(1), exerciseId: z.string().min(1),
  weight: weight.nullable(), note: description, annotationRevision: z.string().min(1).max(100).nullable(),
});
export const mutationSchema = z.discriminatedUnion('action', [
  workout, workoutSchedule, calendarChangeSchema, entry, renameTime, annotation, workoutSessionStartSchema, workoutSessionFinishSchema,
  personalGoalChangeSchema, personalGoalArchiveSchema,
]);
export type Mutation = z.infer<typeof mutationSchema>;
export type Operation = {
  operationId: string; createdAt: string; body: Mutation;
  error?: { message: string; status: number; code?: string };
};
export type ItemAliases = Record<string, {workoutId: string; itemId: string}>;
export type Account = { ownerId: string; savedAt?: string; lastSyncAt?: string; snapshot: GymData; queue: Operation[]; itemAliases?: ItemAliases };

export const OFFLINE_HISTORY_LIMIT = 100;
const scheduleConflictCode = 'workout_schedule_conflict';
// Ten full 60-row sheets. An older unresolved selection needs explicit reselection.
const ITEM_ALIAS_LIMIT = 600;

function recentEntries(entries: Entry[]) {
  return entries.sort(compareEntriesNewest).slice(0, OFFLINE_HISTORY_LIMIT);
}

export function personalSnapshot(data: GymData): GymData | null {
  const member = data.member;
  if (!member || member.role !== 'user' || member.status !== 'active' || member.app_access_blocked || data.selectedMember?.id !== member.id) return null;
  const self = {
    id: member.id, name: member.name, email: '', role: member.role, status: member.status, created_at: '',
    subscription_expires_on: member.subscription_expires_on,
  };
  const workouts = data.workouts.filter(w => w.member_id === self.id && (!w.official || !w.archived)).map(
    ({ id, member_id, creator_id, title, description, official, archived, version, created_at, updated_at,
      variant_of_workout_id, variant_number, expires_on, schedule, item_count }) =>
      ({ id, member_id, creator_id, title, description, official, archived, version, created_at, updated_at,
        variant_of_workout_id, variant_number, expires_on, schedule, item_count }),
  );
  const ids = new Set(workouts.map(w => w.id));
  const items = data.items.filter(i => ids.has(i.workout_id));
  const savedItems = new Set(items.map(i => i.id));
  const machines = new Set(data.machines.map(m => m.id));
  const entries = recentEntries(data.entries.filter(e => e.member_id === self.id));
  return {
    initialized: true, identity: { name: self.name, email: '' }, member: self, selectedMember: self,
    members: [], adminWorkouts: [], workouts, items, entries, workoutCalendar:data.workoutCalendar,
    trainingSessions: data.trainingSessions && recentSessions(data.trainingSessions),
    personalGoals: data.personalGoals, progressionReferences: data.progressionReferences,
    annotations: data.annotations.filter(a => a.member_id === self.id && savedItems.has(a.item_id)),
    machineSettings: data.machineSettings.filter(s => s.member_id === self.id && machines.has(s.machine_id))
      .map(({ member_id, machine_id, fields, version, updated_at }) => ({ member_id, machine_id, fields, version, updated_at })),
    exercises: data.exercises.filter(e => !e.owner_id || e.owner_id === self.id).map(
      ({ id, owner_id, name, muscle, description, archived, equipment }) => ({ id, owner_id, name, muscle, description, archived, equipment }),
    ),
    machines: data.machines.map(({ id, exercise_id, name, muscle, description, status, settings,
      alternative_exercise_id, alternative_machine_id, maintenance_started_on, maintenance_expected_on }) =>
      ({ id, exercise_id, name, muscle, description, status, settings,
        alternative_exercise_id, alternative_machine_id, maintenance_started_on, maintenance_expected_on })),
  };
}

export function workoutId(op: Operation): string | null {
  const body = op.body;
  if (body.action === 'workout') return body.id || op.operationId;
  return body.action === 'rename-time' || body.action === 'session-finish' || isPersonalGoalChange(body) ? null : body.workoutId;
}
const localItemId = (operationId: string, index: number) => `device-${operationId}-${index}`;
export function itemIds(op: Operation): string[] {
  return op.body.action === 'workout' ? op.body.items.map((i, index) => i.id || localItemId(op.operationId, index)) : [];
}

function activeAnnotationItem(data: GymData, body: z.infer<typeof annotation>) {
  return data.workouts.some(w => w.id === body.workoutId && w.member_id === data.member?.id && !w.archived) &&
    data.items.some(i => i.id === body.itemId && i.workout_id === body.workoutId && i.exercise_id === body.exerciseId);
}

function matchesWorkoutEntry(data: GymData, item: WorkoutItem, exerciseId: string, itemId?: string) {
  if (itemId && item.id !== itemId) return false;
  return item.exercise_id === exerciseId || Boolean(itemId &&
    resolveWorkoutMachine(item, data.machines, data.exercises).alternative?.exerciseId === exerciseId);
}

function scheduleChange(body: Mutation): WorkoutScheduleChange | undefined {
  if (body.action === 'workout-schedule') return body;
  if (body.action === 'workout') return body.schedule;
}

function isScheduleConflict(op: Operation) {
  return op.error?.status === 409 && op.error.code === scheduleConflictCode && !!scheduleChange(op.body);
}

function activePersonalWorkout(data: GymData, id: string | null) {
  return data.workouts.find(w => w.id === id && w.member_id === data.member?.id && !w.archived && !w.official);
}

function projectedSchedule(change: WorkoutScheduleChange): WorkoutSchedule {
  return {days: change.days, revision: (change.expectedRevision ?? 0) + 1};
}

function setSchedule(data: GymData, id: string, schedule: WorkoutSchedule, confirmed = false) {
  const workout = activePersonalWorkout(data, id);
  if (workout && (!confirmed || (workout.schedule?.revision ?? 0) < (schedule.revision ?? 0))) {
    workout.schedule = schedule;
  }
}

function remapScheduleRevision(queue: Operation[], id: string, previous: number | null, next: number | null) {
  for (const op of queue) {
    if (workoutId(op) !== id) continue;
    const change = scheduleChange(op.body);
    if (!change || change.expectedRevision !== previous) continue;
    change.expectedRevision = next;
    previous = (previous ?? 0) + 1;
    next = (next ?? 0) + 1;
  }
}

function flagLaterSchedule(queue: Operation[], id: string) {
  const later = queue.find(op => workoutId(op) === id && scheduleChange(op.body));
  if (later && !later.error) {
    later.error = {status: 409, code: scheduleConflictCode, message: 'Controlla questa modifica ai giorni di allenamento.'};
  }
}

function scheduleDetails(days: WorkoutSchedule['days'] = []) {
  return [days.length ? days.map(day => workoutWeekdayLabels[day]).join(', ') : 'Nessun giorno pianificato'];
}

type OfflineReceipt = {id:string; itemIds?:string[]; version?:number; annotation?:Annotation; schedule?:WorkoutSchedule; occurrence?:CalendarException; goal?:PersonalGoal};

function remapAnnotationRevision(queue: Operation[], itemId: string, previous: string, next: string) {
  for (const {body} of queue) {
    if ((body.action === 'annotation' || body.action === 'entry') && body.itemId === itemId && body.annotationRevision === previous) {
      body.annotationRevision = next;
    }
  }
}

function noteDetails(value?: Pick<Annotation,'weight'|'note'>) {
  return [value?.note || 'Nessuna nota', value?.weight == null ? 'Peso di riferimento non indicato' : value.weight.toLocaleString('it-IT') + ' kg'];
}

function recentSessions(sessions: WorkoutSessionSummary[]) {
  let finished = 0;
  return [...sessions].sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id))
    .filter(session => session.status === 'in_progress' || ++finished <= 30);
}

function projectSession(data: GymData, session: WorkoutSessionSummary) {
  data.trainingSessions = recentSessions([session, ...(data.trainingSessions ?? []).filter(value => value.id !== session.id)]);
  // An old session may leave the recent list as soon as it is finished.
  // The calendar retains a lighter summary and must not keep showing it open.
  if (session.finishedAt && data.workoutCalendar?.sessions) {
    data.workoutCalendar.sessions = data.workoutCalendar.sessions.map(row =>
      row.id === session.id ? {...row, status: session.status} : row);
  }
}

function itemSeriesCount(item: WorkoutItem) {
  return item.sets + (parseWorkoutAdvanced(item.advanced_json)?.series?.reduce((sum, series) => sum + (series.drops?.length ?? 0), 0) ?? 0);
}

export function applyOperation(data: GymData, op: Operation, receipt?: OfflineReceipt) {
  const body = op.body;
  if (isPersonalGoalChange(body)) {
    const stored=data.personalGoals?.find(goal=>goal.id===body.id);
    if (receipt?.goal) {
      if (!stored || stored.revision<=receipt.goal.revision) {
        data.personalGoals=[receipt.goal,...(data.personalGoals??[]).filter(goal=>goal.id!==body.id)];
      }
      return;
    }
    const startedOn=romeDate(new Date(op.createdAt));
    const revision=(body.revision??0)+1;
    let projected:PersonalGoal;
    if (body.action==='archive-goal') {
      if (!stored) return;
      projected={...stored,archivedOn:body.archived?startedOn:null,revision,pending:true};
    } else {
      projected={
        baseline:0,startedOn,archivedOn:null,current:{...goalCurrentWindow(body.goal.kind,startedOn),value:0},history:[],
        ...stored,...body.goal,id:body.id,revision,pending:true,
        exerciseName:data.exercises.find(exercise=>exercise.id===body.goal.exerciseId)?.name??null,
      };
    }
    data.personalGoals=[projected,...(data.personalGoals??[]).filter(goal=>goal.id!==body.id)];
    return;
  }
  if (body.action === 'session-start') {
    const sheet = data.workouts.find(workout => workout.id === body.workoutId);
    if (!sheet || data.trainingSessions?.some(session => session.id === body.sessionId)) return;
    const items = data.items.filter(item => item.workout_id === sheet.id && (
      item.exercise_id === WARMUP_EXERCISE_ID || data.exercises.find(exercise => exercise.id === item.exercise_id)?.muscle !== 'Cardio'
    ));
    projectSession(data, {
      id: body.sessionId, workoutId: sheet.id, workoutVersion: body.workoutVersion, title: sheet.title,
      startedAt: body.startedAt, finishedAt: null, occurrenceDate: body.occurrenceDate ?? null, status: 'in_progress',
      durationMs: null, plannedExercises: items.length, completedExercises: 0,
      plannedSeries: items.reduce((total, item) => total + itemSeriesCount(item), 0),
      completedSeries: 0, volume: 0, durationSeconds: 0, lapCount: 0,
    });
    return;
  }
  if (body.action === 'session-finish') {
    const session = data.trainingSessions?.find(value => value.id === body.sessionId);
    if (!session || session.finishedAt) return;
    projectSession(data, {
      ...session, finishedAt: body.finishedAt, durationMs: Math.max(0, Date.parse(body.finishedAt) - Date.parse(session.startedAt)),
      status: body.interrupted || session.completedSeries === 0 ? 'interrupted'
        : session.completedSeries >= session.plannedSeries ? 'completed' : 'partial',
    });
    return;
  }
  if(body.action==='workout-occurrence'){
    data.workoutCalendar??={exceptions:[],periods:[],earliestDate:romeDate()};
    setCalendarException(data.workoutCalendar,receipt?.occurrence??projectedException(body),!receipt);
    return;
  }
  if (body.action === 'workout-schedule') {
    setSchedule(data, body.workoutId, receipt?.schedule ?? projectedSchedule(body), !!receipt);
    return;
  }
  if (body.action === 'annotation') {
    if (!activeAnnotationItem(data, body)) return;
    const previous = data.annotations.find(a => a.item_id === body.itemId);
    const sameWeight = previous?.weight === body.weight;
    const updated: Annotation = {
      member_id: data.member!.id, item_id: body.itemId, note: body.note, weight: body.weight,
      revision: op.operationId, updated_at: op.createdAt,
      source_entry_id: sameWeight ? previous.source_entry_id : null,
      weight_updated_at: sameWeight ? previous.weight_updated_at ?? previous.updated_at : op.createdAt,
    };
    data.annotations = [...data.annotations.filter(a => a.item_id !== body.itemId), updated];
    return;
  }
  if (body.action === 'rename-time') {
    const id = workoutLapEntryId(data.member!.id, body.lapId);
    data.entries = data.entries.map(entry => entry.id === id ? {...entry, note: body.name} : entry);
    return;
  }
  if (body.action === 'entry') {
    const owner = data.member!.id;
    const id = receipt?.id ?? (body.kind === 'timed_set' ? workoutLapEntryId(owner, op.operationId)
      : body.recoveredWorkoutId || isWorkoutSeriesRegistration(body) ? workoutSeriesEntryId(owner, op.operationId) : op.operationId);
    const previousEntry = data.entries.find(entry => entry.id === id);
    data.entries = [{
      id, member_id: data.member!.id, exercise_id: body.exerciseId, workout_id: body.workoutId,
      weight: body.weight, reps: body.reps, sets: body.sets, note: body.note, performed_at: body.date,
      created_at: op.createdAt, kind: body.kind, duration: body.duration, distance: body.distance, speed: body.speed,
      ...((body.kind === 'weight' || body.kind === 'timed_set' || body.exerciseId === WARMUP_EXERCISE_ID) && body.itemId
        ? {workout_item_id: body.itemId} : {}),
      ...(body.seriesNumber !== undefined ? {series_number: body.seriesNumber} : {}),
      ...(body.sessionId !== undefined ? {session_id: body.sessionId, series_step: body.step ?? 0} : {}),
      ...(body.rpe !== undefined ? {rpe: body.rpe} : {}),
      ...(body.rir !== undefined ? {rir: body.rir} : {}),
    }, ...data.entries.filter(e => e.id !== id)];
    const session = body.sessionId && data.trainingSessions?.find(value => value.id === body.sessionId);
    if (session && !previousEntry) {
      const lap = body.kind === 'timed_set';
      const completedForItem = data.entries.filter(entry => entry.session_id === body.sessionId &&
        entry.workout_item_id === body.itemId && entry.kind !== 'timed_set').length;
      const item = data.items.find(row => row.id === body.itemId);
      projectSession(data, {
        ...session, completedExercises: session.completedExercises + Number(!lap && !!item && completedForItem === itemSeriesCount(item)),
        completedSeries: session.completedSeries + Number(!lap), lapCount: session.lapCount + Number(lap),
        volume: session.volume + (body.kind === 'weight' ? body.weight * body.reps : 0),
        durationSeconds: session.durationSeconds + (body.kind === 'cardio' ? body.duration ?? 0 : 0),
      });
    }
    // A replayed receipt can refer to an entry outside the cached history.
    // Keep an authoritative annotation saved after this local operation.
    const savedAnnotation = data.annotations.find(a => a.item_id === body.itemId);
    const annotationRevision = savedAnnotation?.revision ?? savedAnnotation?.updated_at ?? null;
    const canApplyAnnotation = (body.annotationRevision ?? null) === annotationRevision;
    if (body.kind === 'weight' && body.seriesNumber === undefined && body.itemId && canApplyAnnotation && data.items.some(i =>
      i.id === body.itemId && i.workout_id === body.workoutId && i.exercise_id === body.exerciseId)) {
      data.annotations = [
        { member_id: data.member!.id, item_id: body.itemId, weight: body.weight, note: body.note, updated_at: op.createdAt,
          revision: op.operationId, source_entry_id: id, weight_updated_at: op.createdAt },
        ...data.annotations.filter(a => a.item_id !== body.itemId),
      ];
    }
    return;
  }
  const id = receipt?.id ?? workoutId(op)!;
  const previous = data.workouts.find(w => w.id === id);
  if (!receipt && body.id && previous?.archived) return;
  const w: Workout = {
    id, member_id: body.memberId, creator_id: body.memberId, title: body.title, description: body.description,
    official: 0, archived: 0, item_count:body.items.length, version: receipt?.version ?? (body.version ?? 0) + 1,
    expires_on:previous?.expires_on,
    created_at: previous?.created_at || op.createdAt, updated_at: op.createdAt,
    variant_of_workout_id: previous?.variant_of_workout_id, variant_number: previous?.variant_number,
    schedule: !receipt && body.schedule ? projectedSchedule(body.schedule) : previous?.schedule,
  };
  data.workouts = [w, ...data.workouts.filter(other => other.id !== id)];
  const ids = receipt?.itemIds ?? itemIds(op);
  const items = body.items.map((i, position): WorkoutItem => ({
    id: ids[position], workout_id: id, exercise_id: i.exerciseId, machine_id: i.machineId,
    machine_name: data.machines.find(m => m.id === i.machineId)?.name ?? '', position, sets: i.sets,
    reps: i.reps, target_weight: i.weight, notes: i.notes, description: i.description,
    advanced_json:i.advanced?JSON.stringify(i.advanced):null,
  }));
  const updatedExercises = new Map(items.map(i => [i.id, i.exercise_id]));
  const removedItems = new Set(data.items.filter(i =>
    i.workout_id === id && updatedExercises.get(i.id) !== i.exercise_id).map(i => i.id));
  data.annotations = data.annotations.filter(a => !removedItems.has(a.item_id));
  data.items = [...data.items.filter(i => i.workout_id !== id), ...items];
  if (receipt?.schedule) setSchedule(data, id, receipt.schedule, true);
}

function workoutDetails(data: GymData, description: string, items: Pick<WorkoutItem, 'exercise_id' | 'sets' | 'reps' | 'target_weight' | 'machine_id' | 'description' | 'notes' | 'advanced_json'>[]) {
  const lines = description ? [description] : [];
  for (const i of items) {
    const exercise = data.exercises.find(e => e.id === i.exercise_id);
    const machine = data.machines.find(m => m.id === i.machine_id);
    const advanced = parseWorkoutAdvanced(i.advanced_json);
    const block = advanced?.block;
    const line = [
      exercise?.name || 'Esercizio', machine?.name, i.sets + ' × ' + i.reps,
      i.target_weight != null ? i.target_weight.toLocaleString('it-IT') + ' kg' : 'Carico libero',
      block && (block.kind==='superset'?'Superset':'Circuito') + ' · ' + block.rounds + ' giri',
      i.description, i.notes,
    ].filter(Boolean).join(' · ');
    lines.push(line);
    for (const set of advanced?.series??[]) {
      for (const [step,current] of [set,...set.drops??[]].entries()) {
        const load=current.load?('kg' in current.load?current.load.kg+' kg':current.load.percent+'%'):null;
        lines.push([`Serie ${set.series}${step?' · Drop '+step:''}`,current.reps,load,
          current.rest===undefined?null:current.rest+' s di recupero'].filter(Boolean).join(' · '));
      }
    }
  }
  return lines;
}

const calendarConflictCode='calendar_occurrence_conflict';
function calendarException(data:GymData,body:Pick<CalendarChange,'workoutId'|'sourceDate'>){
  return data.workoutCalendar?.exceptions.find(ex=>ex.workoutId===body.workoutId&&ex.sourceDate===body.sourceDate);
}
function calendarDetails(value:CalendarChange|CalendarException){
  return [value.targetDate===null?'Allenamento saltato':formatMemberExpiryDate(value.targetDate),
    value.reminder===null?'Orario predefinito':value.reminder===''?'Promemoria disattivato':value.reminder];
}
export function matchesOccurrenceReceipt(body:CalendarChange,receipt?:CalendarException):receipt is CalendarException{
  return Boolean(receipt&&receipt.workoutId===body.workoutId&&receipt.sourceDate===body.sourceDate&&
    receipt.targetDate===body.targetDate&&receipt.reminder===body.reminder&&receipt.revision===(body.expectedRevision??0)+1);
}

export function assertCompleteSnapshot(data:GymData) {
  const rows=new Map<string,WorkoutItem[]>();
  for(const item of data.items) {
    const list=rows.get(item.workout_id)??[];
    list.push(item);
    rows.set(item.workout_id,list);
  }
  if(data.workouts.some(w=>!completeWorkoutItems(w,rows.get(w.id)??[])))throw new Error(incompleteWorkoutMessage);
}

function unsafeWorkoutEdit(data:GymData,body:Extract<Mutation,{action:'workout'}>) {
  if(!body.id)return false;
  const workout=data.workouts.find(w=>w.id===body.id);
  if(!workout)return false;
  const rows=data.items.filter(item=>item.workout_id===body.id);
  if(!completeWorkoutItems(workout,rows))return true;
  if(body.advancedFormat!==1 && rows.some(row=>row.advanced_json))return true;
  if(body.baseItemCount!==undefined && workout.version!==body.version)return false;
  const retained=body.items.filter(item=>rows.some(row=>row.id===item.id));
  return unverifiedWorkoutBase(rows,retained.length,body.baseItemCount);
}

// Run once per fresh, authenticated sync. A pending operation with a newer
// server version must still reach the API to recover a possibly lost receipt.
export function reconcileLegacyQueue(account:Account) {
  const today=romeDate();
  const pendingWorkouts=new Set<string>();
  for(const op of account.queue) {
    const body=op.body;
    if(body.action==='workout') {
      // Later edits may still refer to local row IDs awaiting reconciliation.
      if(body.id && !pendingWorkouts.has(body.id) && !op.error &&
        account.snapshot.workouts.some(w=>w.id===body.id&&w.version===body.version) &&
        unsafeWorkoutEdit(account.snapshot,body)) {
        op.error={status:409,code:'incomplete_workout_base',
          message:'La bozza è partita da una scheda incompleta. Conserva gli esercizi online o salva la bozza come copia separata.'};
      }
      pendingWorkouts.add(body.id??op.operationId);
    }
    if(body.action==='workout-occurrence' && op.error?.status===400 &&
      op.error.code==='calendar_occurrence_unavailable' && body.sourceDate<today && body.targetDate && body.targetDate>=today) {
      // Older Workers rejected moves when the source date had just passed.
      // Keep the original operation ID and revision for the server checks.
      op.error=undefined;
    }
  }
}

export function deviceState(account: Account) {
  const data = structuredClone(account.snapshot);
  const unsafeEdits=new Set<string>();
  for (const op of account.queue) {
    // Keep an old unverified draft for recovery as a copy. Never let it
    // conceal the recovered rows and annotations, even before the 409 arrives.
    if(op.body.action==='workout' && op.body.id && (unsafeEdits.has(op.body.id) ||
      op.error?.code==='incomplete_workout_base' || unsafeWorkoutEdit(data,op.body))) {
      unsafeEdits.add(op.body.id);
      continue;
    }
    applyOperation(data, op);
  }
  data.entries.sort(compareEntriesNewest);
  const issues = account.queue.filter(op => !!op.error).map(op => {
    const current = account.snapshot.workouts.find(w => w.id === workoutId(op));
    const note = op.body.action === 'annotation' ? op.body : undefined;
    const schedule = isScheduleConflict(op) || op.body.action === 'workout-schedule' ? scheduleChange(op.body) : undefined;
    const exercise = op.body.action === 'entry' || op.body.action === 'annotation' ? op.body.exerciseId : null;
    const remoteNote = note && account.snapshot.annotations.find(a => a.item_id === note.itemId);
    const occurrence=op.body.action==='workout-occurrence'?calendarException(data,op.body)??op.body:undefined;
    const remoteOccurrence=occurrence&&calendarException(account.snapshot,occurrence);
    const goalChange=isPersonalGoalChange(op.body)?op.body:undefined;
    const localGoal=goalChange&&data.personalGoals?.find(goal=>goal.id===goalChange.id);
    const onlineGoal=goalChange&&account.snapshot.personalGoals?.find(goal=>goal.id===goalChange.id);
    const goalDetails=(goal:PersonalGoal|undefined)=>goal ? [
      `${goal.target.toLocaleString('it-IT')} ${goalLabels[goal.kind].unit} · ${goal.archivedOn?'Archiviato':'Attivo'}`,
      goal.deadline?`Scadenza ${formatMemberExpiryDate(goal.deadline)}`:'Nessuna scadenza',
    ] : [];
    const isSessionStart = op.body.action === 'session-start';
    return {
      operationId: op.operationId, message: op.error!.message, isAnnotation: !!note, isSchedule: !!schedule, isOccurrence:!!occurrence,
      isGoal:!!goalChange, isSessionStart,
      localTitle: localGoal ? goalLabels[localGoal.kind].label : op.body.action === 'workout' ? op.body.title : op.body.action === 'rename-time' ? op.body.name :
        (schedule||occurrence||isSessionStart) ? current?.title ?? data.workouts.find(w => w.id === workoutId(op))?.title ??
         (isSessionStart ? 'Sessione di allenamento' : 'Giorni di allenamento') :
          data.exercises.find(e => e.id === exercise)?.name || 'Registrazione',
      serverTitle: current?.title,
      localDetails: goalChange?goalDetails(localGoal):occurrence?calendarDetails(occurrence):schedule ? scheduleDetails(schedule.days) : note ? noteDetails(note) : op.body.action === 'workout' ? workoutDetails(data, op.body.description, op.body.items.map(i => ({
        exercise_id: i.exerciseId, machine_id: i.machineId, sets: i.sets, reps: i.reps, target_weight: i.weight,
        description: i.description, notes: i.notes, advanced_json:i.advanced?JSON.stringify(i.advanced):null,
      }))) : [],
      serverDetails: goalChange?goalDetails(onlineGoal):occurrence?calendarDetails(remoteOccurrence??{...occurrence,targetDate:occurrence.sourceDate,reminder:null}):schedule ? scheduleDetails(current?.schedule?.days) : note ? noteDetails(remoteNote) : current ? workoutDetails(account.snapshot, current.description, account.snapshot.items
        .filter(i => i.workout_id === current.id).sort((a, b) => a.position - b.position)) : [],
      canDetach: op.body.action === 'entry' && (op.body.kind !== 'timed_set' || !!op.body.sessionId) &&
       !!op.body.workoutId && data.exercises.some(e => e.id === exercise),
      canKeepCopy: !schedule && op.body.action === 'workout' && op.error!.status === 409,
      canReapply: op.error!.status === 409 && (goalChange?!!onlineGoal && goalChange.revision!==null:occurrence?op.error!.code===calendarConflictCode&&!!current&&!current.archived:schedule ? !!activePersonalWorkout(account.snapshot, workoutId(op)) : note ? activeAnnotationItem(account.snapshot, note) :
        op.body.action === 'workout' && !!current && !current.archived && !unsafeEdits.has(current.id)),
    };
  });
  const itemAliases: ItemAliases = account.itemAliases ?? {};
  const pendingAnnotationItems = [...new Set(account.queue.flatMap(({body}) => body.action === 'annotation' ? [body.itemId] : []))];
  const pendingScheduleWorkoutIds = [...new Set(account.queue.flatMap(op => scheduleChange(op.body) ? [workoutId(op)!] : []))];
  const conflictedScheduleWorkoutIds = [...new Set(account.queue.flatMap(op => isScheduleConflict(op) ? [workoutId(op)!] : []))];
  const pendingOperations=account.queue.map(operation=>({
    id:operation.operationId,action:operation.body.action,at:operation.createdAt,error:operation.error?.message,
  }));
  return { ownerId: account.ownerId, savedAt: account.savedAt, lastSyncAt:account.lastSyncAt, data, pending: account.queue.length, pendingOperations, pendingAnnotationItems,
    pendingScheduleWorkoutIds, conflictedScheduleWorkoutIds, issues, itemAliases };
}
export type OfflineState = ReturnType<typeof deviceState>;

export function validateOwnership(data: GymData, body: Mutation) {
  if (isPersonalGoalChange(body)) {
    const stored=data.personalGoals?.find(goal=>goal.id===body.id);
    if (stored?.pending || (stored?.revision??null)!==body.revision) {
      throw new Error('L’obiettivo è già cambiato. Controlla la sincronizzazione prima di salvarlo.');
    }
    if (body.action==='goal' && body.goal.exerciseId &&
      !data.exercises.some(exercise=>exercise.id===body.goal.exerciseId && (!exercise.archived || !!stored))) {
      throw new Error('Esercizio non disponibile per questo obiettivo.');
    }
    return;
  }
  if (body.action === 'session-finish' || body.action === 'entry' && body.sessionId) {
    const session = data.trainingSessions?.find(value => value.id === body.sessionId);
    if (!session || session.finishedAt) throw new Error('Riapri una tua sessione in corso.');
    if (body.action === 'entry' && (body.workoutId !== session.workoutId || !body.itemId || !body.seriesNumber ||
      !data.exercises.some(exercise => exercise.id === body.exerciseId))) {
      throw new WorkoutAssignmentRemoved('L’esercizio non è disponibile nella sessione.');
    }
    return;
  }
  if (body.action === 'rename-time') {
    const id = workoutLapEntryId(data.member!.id, body.lapId);
    if (!data.entries.some(entry => entry.id === id && entry.kind === 'timed_set' && entry.member_id === data.member!.id)) {
      throw new Error('Il tempo non è disponibile sul dispositivo.');
    }
    return;
  }
  const id = body.action === 'workout' ? body.id : body.workoutId;
  const w = data.workouts.find(w => w.id === id);
  if (id && (!w || w.archived || w.member_id !== data.member?.id)) {
    throw new Error('Seleziona una tua scheda attiva.');
  }
  if (body.action === 'session-start') {
    if (!w || w.version !== body.workoutVersion) throw new Error('La scheda è cambiata. Riaprila per iniziare.');
    return;
  }
  const schedule = scheduleChange(body);
  if (schedule && (w?.official || schedule.expectedRevision !== (w?.schedule?.revision ?? null))) {
    throw new Error('I giorni di allenamento sono cambiati. Riapri la scheda prima di salvarli.');
  }
  if(body.action==='workout-occurrence'){
    if(body.expectedRevision!==(calendarException(data,body)?.revision??null))throw new Error('La data è già cambiata. Riapri il calendario.');
    return;
  }
  if (body.action === 'workout-schedule') return;
  if (body.action === 'annotation') {
    if (!activeAnnotationItem(data, body) || body.exerciseId === WARMUP_EXERCISE_ID && body.weight !== null) {
      throw new Error('La riga degli appunti non è disponibile nella tua scheda.');
    }
  } else if (body.action === 'workout') {
    if (w?.official) throw new Error('Il programma della scheda ufficiale è gestito dal trainer.');
    if (body.memberId !== data.member?.id || (id && w?.version !== body.version)) {
      throw new Error('La scheda è cambiata. Riaprila prima di salvare.');
    }
    if(unsafeWorkoutEdit(data,body))throw new Error(incompleteWorkoutMessage);
    if (body.items.some(i => !data.exercises.some(e => e.id === i.exerciseId))) {
      throw new Error('Seleziona gli esercizi dal catalogo disponibile sul dispositivo.');
    }
    const invalidProgram=validateWorkoutProgram(body.items,WARMUP_EXERCISE_ID);
    if(invalidProgram) throw new Error(invalidProgram);
    if (body.items.some(i => i.exerciseId === WARMUP_EXERCISE_ID &&
      (!warmupMinutes(i.reps) || i.sets !== 1 || i.weight !== null || i.machineId))) {
      throw new Error('Per Riscaldamento indica solo la durata in minuti.');
    }
  } else if (body.exerciseId === WARMUP_EXERCISE_ID && !isWarmupRegistration(body)) {
    throw new Error('Per Riscaldamento indica solo la durata in minuti.');
  } else if (body.kind === 'timed_set' && (!id || !body.itemId || !body.seriesNumber || !body.duration ||
    body.weight !== 0 || body.sets !== 1 || body.reps !== 1 || body.speed != null || body.distance != null ||
    !data.items.some(i => i.id === body.itemId && i.workout_id === id && i.exercise_id === body.exerciseId && i.sets >= body.seriesNumber!))) {
    throw new Error('La serie non è disponibile in questa scheda.');
  } else if (body.kind !== 'timed_set' && body.seriesNumber !== undefined &&
    (!isWorkoutSeriesRegistration(body) || !id || !body.itemId || body.sets !== 1 || !data.items.some(i =>
      i.workout_id === id && matchesWorkoutEntry(data,i,body.exerciseId,body.itemId) && i.sets >= body.seriesNumber!))) {
    throw new WorkoutAssignmentRemoved('L’esercizio o la serie non è più nella scheda.');
  } else if (!data.exercises.some(e => e.id === body.exerciseId)
    || ((id || body.itemId) && !data.items.some(i =>
      i.workout_id === id && matchesWorkoutEntry(data,i,body.exerciseId,body.itemId)))) {
    throw new Error('L’esercizio non è disponibile in questa scheda.');
  }
}

function fitsConfirmedWorkout(data: GymData, body: Mutation) {
  if (body.action !== 'entry' && body.action !== 'annotation') return false;
  try {
    validateOwnership(data, body);
    return true;
  } catch {
    return false;
  }
}

export function nextOperation(account: Account): Operation | undefined {
  const blockedWorkouts = new Set<string>();
  const blockedSchedules = new Set<string>();
  const blockedDrafts = new Set<string>();
  const blockedNotes = new Set<string>();
  const blockedSessions = new Set<string>();
  const blockedOccurrences = new Set<string>();
  const pendingLaps = new Set(account.queue.filter(op => op.body.action === 'entry' && op.body.kind === 'timed_set')
    .map(op => op.operationId));
  for (const op of account.queue) {
    const id = workoutId(op);
    const schedule = scheduleChange(op.body);
    const sessionId = 'sessionId' in op.body ? op.body.sessionId : undefined;
    if (sessionId && (op.error || id && (blockedWorkouts.has(id) || blockedDrafts.has(id)))) blockedSessions.add(sessionId);
    if (sessionId && blockedSessions.has(sessionId)) continue;
    if(op.body.action==='workout-occurrence'){
      const key=occurrenceKey(op.body.workoutId,op.body.sourceDate);
      if(op.error)blockedOccurrences.add(key);
      if(blockedOccurrences.has(key))continue;
    }
    if (id && op.error) {
      if (op.body.action === 'workout-schedule' || isScheduleConflict(op)) blockedSchedules.add(id);
      else if (op.body.action === 'workout') blockedWorkouts.add(id);
    }
    if (op.body.action === 'annotation') {
      if (op.error) blockedNotes.add(op.body.itemId);
      if (blockedNotes.has(op.body.itemId)) continue;
    }
    if (op.body.action === 'rename-time' && pendingLaps.has(op.body.lapId)) continue;
    if (id && blockedWorkouts.has(id)) continue;
    if (id && schedule && blockedSchedules.has(id)) {
      if (op.body.action === 'workout') blockedDrafts.add(id);
      continue;
    }
    // A schedule conflict withholds the accompanying program edit. Existing
    // rows can still accept registrations and notes against the server copy.
    if (id && blockedDrafts.has(id) && !fitsConfirmedWorkout(account.snapshot, op.body)) continue;
    if (!op.error) return op;
  }
}

function remapItems(queue: Operation[], sheet: string, oldIds: string[], newIds: string[]) {
  const ids = new Map(oldIds.map((id, index) => [id, newIds[index]]));
  for (const op of queue) {
    if (workoutId(op) !== sheet) continue;
    const body = op.body;
    if ((body.action === 'annotation' || body.action === 'entry') && body.itemId) body.itemId = ids.get(body.itemId) ?? body.itemId;
    if (body.action === 'workout') {
      for (const i of body.items) if (i.id) i.id = ids.get(i.id) ?? i.id;
    }
    if (body.action === 'session-start' && body.equipmentChoices) {
      for (const item of body.equipmentChoices) item.itemId = ids.get(item.itemId) ?? item.itemId;
    }
  }
}

// Once the athlete chooses the server version, later drafts of the same
// workout need a decision of their own. A log can continue automatically
// wherever the selected server workout still contains that exercise.
function reconcileLater(account: Account, index: number, id: string) {
  const current = account.snapshot.workouts.find(w => w.id === id && !w.archived);
  const items = account.snapshot.items.filter(i => i.workout_id === id);
  let hasLaterDraft = false;
  for (const later of account.queue.slice(index)) {
    if (workoutId(later) !== id) continue;
    if (later.body.action === 'workout') {
      if (!hasLaterDraft) {
        later.error = { status: 409, message: 'Questa modifica successiva include dati della scheda scartata. Scegli quale versione conservare.' };
      }
      hasLaterDraft = true;
      continue;
    }
    if (hasLaterDraft || later.body.action !== 'entry') continue;
    const log = later.body;
    const candidates = items.filter(i => i.exercise_id === log.exerciseId);
    if (!current || candidates.length === 0) {
      later.error = { status: 409, message: 'La registrazione è sul dispositivo. L’esercizio non è più disponibile in questa scheda.' };
    } else if (log.seriesNumber !== undefined && !candidates.some(i => i.id === log.itemId && i.sets >= log.seriesNumber!)) {
      later.error = { status: 409, message: 'La serie non è più disponibile nella scheda. La registrazione è sul dispositivo.' };
    } else if (log.itemId && !candidates.some(i => i.id === log.itemId)) {
      // The log itself keeps its notes and weights. Attach annotations to an
      // item only when the surviving exercise is unambiguous.
      log.itemId = candidates.length === 1 ? candidates[0].id : undefined;
    }
  }
}

export type ConflictChoice = 'server' | 'copy' | 'local' | 'detach';
export function resolveIssue(account: Account, operationId: string, choice: ConflictChoice) {
  const index = account.queue.findIndex(op => op.operationId === operationId && op.error);
  if (index < 0) throw new Error('Questa modifica è già stata gestita.');
  const op = account.queue[index];
  if (op.body.action === 'session-start') {
    if (choice !== 'server') throw new Error('Scelta non disponibile.');
    const sessionId = op.body.sessionId;
    account.queue = account.queue.filter(candidate => candidate !== op &&
      !(candidate.body.action === 'session-finish' && candidate.body.sessionId === sessionId));
    for (const candidate of account.queue) {
      if (candidate.body.action !== 'entry' || candidate.body.sessionId !== sessionId) continue;
      candidate.error = {
        status: 409, code: 'session_start_discarded',
        message: 'Registrazione ancora sul dispositivo. Puoi conservarla nello storico senza collegarla alla scheda.',
      };
    }
    return deviceState(account);
  }
  if (isPersonalGoalChange(op.body)) {
    const body=op.body;
    const current=account.snapshot.personalGoals?.find(goal=>goal.id===body.id);
    if (choice==='server') account.queue.splice(index,1);
    else if (choice==='local' && op.error?.status===409 && current && body.revision!==null) {
      account.queue.splice(index,1,{...op,operationId:crypto.randomUUID(),error:undefined,body:{...body,revision:current.revision}});
    } else throw new Error('Scelta non disponibile.');
    return deviceState(account);
  }
  if(op.body.action==='workout-occurrence'){
    const change=op.body;
    const matching=(candidate:Operation)=>candidate.body.action==='workout-occurrence'&&
      candidate.body.workoutId===change.workoutId&&candidate.body.sourceDate===change.sourceDate;
    if(choice==='server'){
      account.queue=account.queue.filter(candidate=>!matching(candidate));
    }else if(choice==='local'&&op.error?.code===calendarConflictCode){
      const latest=account.queue.findLast(matching)!;
      const body=latest.body as CalendarChange;
      account.queue=account.queue.filter(candidate=>!matching(candidate));
      account.queue.splice(index,0,{...latest,operationId:crypto.randomUUID(),error:undefined,
        body:{...body,expectedRevision:calendarException(account.snapshot,change)?.revision??null}});
    }else throw new Error('Scelta non disponibile.');
    return deviceState(account);
  }
  if (op.body.action === 'workout-schedule' || isScheduleConflict(op)) {
    const id = workoutId(op)!;
    const active = activePersonalWorkout(account.snapshot, id);
    const change = scheduleChange(op.body)!;
    const later = account.queue.slice(index + 1);
    if (choice === 'server') {
      if (op.body.action === 'workout-schedule') account.queue.splice(index, 1);
      else if (op.body.action === 'workout') {
        const previousItems = itemIds(op);
        op.body.schedule = undefined;
        op.operationId = crypto.randomUUID();
        op.error = undefined;
        remapItems(later, id, previousItems, itemIds(op));
      }
      flagLaterSchedule(later, id);
      return deviceState(account);
    }
    if (choice !== 'local' || !isScheduleConflict(op) || !active) throw new Error('Scelta non disponibile.');
    const previousItems = itemIds(op);
    const previousRevision = projectedSchedule(change).revision;
    change.expectedRevision = active.schedule?.revision ?? null;
    op.operationId = crypto.randomUUID();
    op.error = undefined;
    remapItems(later, id, previousItems, itemIds(op));
    remapScheduleRevision(later, id, previousRevision, projectedSchedule(change).revision);
    return deviceState(account);
  }
  if (choice === 'server') {
    account.queue.splice(index, 1);
    if (op.body.action === 'workout') {
      const id = workoutId(op)!;
      reconcileLater(account, index, id);
      if (op.body.schedule) flagLaterSchedule(account.queue.slice(index), id);
    }
    if (op.body.action === 'entry' && op.body.kind === 'timed_set') {
      account.queue = account.queue.filter(queued => queued.body.action !== 'rename-time' || queued.body.lapId !== op.operationId);
    }
    return deviceState(account);
  }
  if (choice === 'detach') {
    if (op.body.action !== 'entry' || !op.body.workoutId ||
      (op.body.kind === 'timed_set' && !op.body.sessionId)) throw new Error('Scelta non disponibile.');
    const previousOperationId = op.operationId;
    op.operationId = crypto.randomUUID();
    if (op.body.sessionId) {
      op.body.recoveredWorkoutId = op.body.workoutId;
      if (op.body.kind === 'timed_set') {
        for (const {body} of account.queue) {
          if (body.action === 'rename-time' && body.lapId === previousOperationId) body.lapId = op.operationId;
        }
      }
    } else {
      delete op.body.rpe;
      delete op.body.rir;
    }
    op.body.workoutId = null;
    delete op.body.sessionId;
    delete op.body.step;
    op.body.itemId = undefined;
    op.body.seriesNumber = undefined;
    op.error = undefined;
    return deviceState(account);
  }
  if (op.body.action === 'annotation' && choice === 'local' && op.error?.status === 409 && activeAnnotationItem(account.snapshot, op.body)) {
    const body = op.body;
    const remote = account.snapshot.annotations.find(a => a.item_id === body.itemId);
    const next = crypto.randomUUID();
    remapAnnotationRevision(account.queue.slice(index + 1), op.body.itemId, op.operationId, next);
    op.operationId = next;
    op.body.annotationRevision = remote?.revision ?? remote?.updated_at ?? null;
    op.error = undefined;
    return deviceState(account);
  }
  if (op.body.action !== 'workout' || op.error?.status !== 409) throw new Error('Scelta non disponibile.');
  const originalId = workoutId(op)!;
  const previousIds = itemIds(op);
  const server = account.snapshot.workouts.find(w => w.id === originalId);
  const serverItems = new Set(account.snapshot.items.filter(i => i.workout_id === originalId).map(i => i.id));
  if (choice === 'local' && (!server || server.archived)) throw new Error('La scheda sul server non è modificabile.');
  const create = choice === 'copy';
  if(!create && (op.error.code==='incomplete_workout_base'||unsafeWorkoutEdit(account.snapshot,op.body))) {
    throw new Error(incompleteWorkoutMessage);
  }
  const version = op.body.version ?? 0;
  const formerScheduleRevision = op.body.schedule ? projectedSchedule(op.body.schedule).revision : undefined;
  if (op.body.schedule) op.body.schedule.expectedRevision = create ? null : server?.schedule?.revision ?? null;
  op.operationId = crypto.randomUUID();
  op.error = undefined;
  op.body.id = create ? undefined : originalId;
  op.body.version = create ? undefined : server!.version;
  op.body.baseItemCount = create ? undefined : serverItems.size;
  if (create) op.body.title = (op.body.title.slice(0, 92) + ' (copia)').trim();
  for (const i of op.body.items) if (create || !serverItems.has(i.id ?? '')) i.id = undefined;
  const later = account.queue.slice(index + 1);
  remapItems(later, originalId, previousIds, itemIds(op));
  const laterSchedule = later.find(operation => workoutId(operation) === originalId && scheduleChange(operation.body));
  if (op.body.schedule) {
    remapScheduleRevision(later, originalId, formerScheduleRevision!, projectedSchedule(op.body.schedule).revision);
  } else if (create && laterSchedule) {
    remapScheduleRevision(later, originalId, scheduleChange(laterSchedule.body)!.expectedRevision, null);
  }
  for (const dependency of later.filter(o => workoutId(o) === originalId)) {
    if (dependency.body.action === 'entry' || dependency.body.action === 'annotation' || dependency.body.action === 'workout-schedule') {
      if (create) dependency.body.workoutId = op.operationId;
    } else if (dependency.body.action === 'workout') {
      if (create) dependency.body.id = op.operationId;
      if (dependency.body.version !== undefined) dependency.body.version += (op.body.version ?? 0) - version;
    }
  }
  return deviceState(account);
}

export function matchesAnnotationReceipt(owner: string, body: {itemId: string; weight: number | null; note: string},
  id: string | undefined, saved?: Annotation): saved is Annotation {
  return id === body.itemId && !!saved && saved.item_id === body.itemId && saved.member_id === owner &&
    saved.weight === body.weight && saved.note === body.note && typeof saved.updated_at === 'string' && saved.updated_at.length > 0;
}

export function acknowledge(account: Account, op: Operation, result: OfflineReceipt) {
  if (!account.queue.some(o => o.operationId === op.operationId)) return;
  if (isPersonalGoalChange(op.body)) {
    if (result.id!==op.body.id || !matchesPersonalGoalReceipt(op.body,result.goal)) {
      throw new Error('La conferma dell’obiettivo non corrisponde. La modifica resta in attesa.');
    }
    applyOperation(account.snapshot,op,result);
    account.queue=account.queue.filter(other=>other.operationId!==op.operationId);
    return;
  }
  if ((op.body.action === 'session-start' || op.body.action === 'session-finish') && result.id !== op.body.sessionId) {
    throw new Error('La conferma della sessione non corrisponde. Il salvataggio resta in attesa.');
  }
  const oldIds = itemIds(op);
  if (op.body.action === 'workout' && (result.id !== workoutId(op) || result.itemIds?.length !== oldIds.length)) {
    throw new Error('La conferma non corrisponde alla scheda. La modifica resta in attesa.');
  }
  const schedule = scheduleChange(op.body);
  if (schedule && (result.id !== workoutId(op) || !result.schedule || result.schedule.revision !== projectedSchedule(schedule).revision ||
      result.schedule.days.length !== schedule.days.length || result.schedule.days.some((day, i) => day !== schedule.days[i]))) {
    throw new Error('La conferma non corrisponde ai giorni di allenamento. La modifica resta in attesa.');
  }
  if (op.body.action === 'rename-time' && result.id !== workoutLapEntryId(account.ownerId, op.body.lapId)) {
    throw new Error('La conferma non corrisponde al tempo. Il nome resta in attesa.');
  }
  if (op.body.action === 'entry' && isWorkoutSeriesRegistration(op.body) &&
      result.id !== workoutSeriesEntryId(account.ownerId, op.operationId)) {
    throw new Error('La conferma non corrisponde alla serie. La registrazione resta in attesa.');
  }
  if (op.body.action === 'entry' && op.body.recoveredWorkoutId && result.id !==
      (op.body.kind === 'timed_set' ? workoutLapEntryId(account.ownerId, op.operationId) : workoutSeriesEntryId(account.ownerId, op.operationId))) {
    throw new Error('La conferma non corrisponde alla registrazione recuperata. Il salvataggio resta in attesa.');
  }
  if (op.body.action === 'annotation') {
    const saved = result.annotation;
    const body = op.body;
    if (!matchesAnnotationReceipt(account.ownerId, body, result.id, saved)) {
      throw new Error('La conferma non corrisponde agli appunti. La modifica resta in attesa.');
    }
    account.queue = account.queue.filter(o => o.operationId !== op.operationId);
    remapAnnotationRevision(account.queue, body.itemId, op.operationId, saved.revision ?? saved.updated_at);
    if (activeAnnotationItem(account.snapshot, body)) {
      const current = account.snapshot.annotations.find(a => a.item_id === body.itemId);
      if (!current || (current.revision ?? current.updated_at) === body.annotationRevision || current.updated_at <= saved.updated_at) {
        account.snapshot.annotations = [...account.snapshot.annotations.filter(a => a.item_id !== body.itemId), saved];
      }
    }
    return;
  }
  if(op.body.action==='workout-occurrence'){
    if(result.id!==op.body.workoutId||!matchesOccurrenceReceipt(op.body,result.occurrence))
      throw new Error('La conferma della data resta in attesa.');
    account.queue=account.queue.filter(o=>o.operationId!==op.operationId);
    applyOperation(account.snapshot,op,result);
    return;
  }
  account.queue = account.queue.filter(o => o.operationId !== op.operationId);
  if (op.body.action === 'workout-schedule') {
    applyOperation(account.snapshot, op, result);
    return;
  }
  if (op.body.action === 'workout') {
    // A lost acknowledgement can be replayed after another device has
    // edited the same workout. The original receipt still identifies the
    // items but its contents may already be stale.
    const currentVersion = account.snapshot.workouts.find(w => w.id === result.id)?.version;
    if (currentVersion === undefined || currentVersion < result.version!) {
      applyOperation(account.snapshot, op, result);
    }
    if (schedule && result.schedule) setSchedule(account.snapshot, result.id, result.schedule, true);
    const newIds = result.itemIds!;
    const aliases: ItemAliases = {...account.itemAliases};
    oldIds.forEach((previous, index) => {
      if (previous === localItemId(op.operationId, index) && previous !== newIds[index]) {
        aliases[previous] = {workoutId: result.id, itemId: newIds[index]};
      }
    });
    account.itemAliases = Object.fromEntries(Object.entries(aliases).slice(-ITEM_ALIAS_LIMIT));
    remapItems(account.queue, result.id, oldIds, newIds);
  } else if (op.body.action === 'rename-time') {
    applyOperation(account.snapshot, op, result);
  } else if (!account.snapshot.entries.some(e => e.id === result.id)) {
    // Keep confirmed entries available when the offline shell syncs and the
    // network drops before another snapshot. A repeated receipt already in
    // the snapshot must preserve any newer annotation on that item.
    applyOperation(account.snapshot, op, result);
    account.snapshot.entries = recentEntries(account.snapshot.entries);
  }
}
