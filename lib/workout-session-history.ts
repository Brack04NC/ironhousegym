import {z} from './validation.mjs';
import type {Entry} from './gym-types';
import {expandWorkoutPlan, workoutAdvancedSteps, type WorkoutItemAdvanced} from './workout-advanced';
import type {TrainingExercise, WorkoutLap, WorkoutSeriesLog, WorkoutSession} from './workout-session';

const sessionId = z.uuid().toLowerCase();
const timestamp = z.iso.datetime().transform(value => new Date(value).toISOString());
const itemId = z.string().min(1).max(200);
const equipmentChoices = z.array(z.object({itemId, exerciseId: itemId, unavailable: z.boolean().optional()}))
  .max(60).refine(items => new Set(items.map(item => item.itemId)).size === items.length);

export const workoutSessionStartSchema = z.object({
  action: z.literal('session-start'),
  sessionId,
  workoutId: z.string().min(1).max(200),
  workoutVersion: z.number().int().positive(),
  startedAt: timestamp,
  occurrenceDate: z.iso.date().optional(),
  equipmentChoices: equipmentChoices.optional(),
});

export const workoutSessionFinishSchema = z.object({
  action: z.literal('session-finish'),
  sessionId,
  finishedAt: timestamp,
  interrupted: z.boolean().optional(),
});

export const workoutSessionEntryFields = {
  sessionId: sessionId.optional(),
  recoveredWorkoutId: itemId.optional(),
  step: z.number().int().min(0).max(20).optional(),
  rpe: z.number().min(6).max(10).multipleOf(0.5).optional(),
  rir: z.number().int().min(0).max(10).optional(),
};

export type WorkoutSessionPlanItem = {
  id: string;
  exerciseId: string;
  name: string;
  sets: number;
  reps: string;
  targetWeight: number | null;
  advanced: WorkoutItemAdvanced | null;
  registration: 'weight' | 'duration' | 'none';
  plannedSteps?: number;
  originalExerciseId?: string;
  originalName?: string;
  unavailable?: boolean;
};

export type WorkoutSessionStatus = 'in_progress' | 'completed' | 'partial' | 'interrupted';

export type WorkoutSessionSummary = {
  id: string;
  workoutId: string;
  workoutVersion: number;
  title: string;
  startedAt: string;
  finishedAt: string | null;
  occurrenceDate: string | null;
  status: WorkoutSessionStatus;
  durationMs: number | null;
  plannedExercises: number;
  completedExercises: number;
  plannedSeries: number;
  completedSeries: number;
  volume: number;
  durationSeconds: number;
  lapCount: number;
};

export type WorkoutSessionRecord = {
  exerciseId: string;
  name: string;
  weight: number;
  previousWeight: number | null;
};

export type WorkoutSessionDetail = WorkoutSessionSummary & {
  plan: WorkoutSessionPlanItem[];
  entries: Entry[];
  records: WorkoutSessionRecord[];
};

export type WorkoutSessionCursor = {before: string; beforeId: string};
export type WorkoutSessionHistoryPage = {sessions: WorkoutSessionSummary[]; next: WorkoutSessionCursor | null};

/** Rebuild from the immutable server plan when this browser has no checkpoint.
 * The server doesn't store the stopwatch, so restore it paused at zero. */
export function restoreWorkoutSession(detail: WorkoutSessionDetail): WorkoutSession {
  if (detail.status !== 'in_progress' || detail.finishedAt) throw new Error('Questa sessione è già terminata.');
  const items = detail.plan.map((item): TrainingExercise => ({
    id: item.id, exerciseId: item.originalExerciseId ?? item.exerciseId, name: item.originalName ?? item.name,
    sets: item.sets, reps: item.reps, weight: item.targetWeight, logWeight: item.registration === 'weight',
    advanced: item.advanced, unavailable: item.unavailable, originalName: item.originalName,
    alternative: item.originalExerciseId ? {exerciseId: item.exerciseId, name: item.name} : undefined,
  }));
  const laps: WorkoutLap[] = [];
  const loggedSeries: WorkoutSeriesLog[] = [];
  const recorded = new Set<string>();
  const positions = new Map(items.map((item, index) => [item.id, index]));
  for (const entry of detail.entries) {
    const position = entry.workout_item_id ? positions.get(entry.workout_item_id) : undefined;
    if (position === undefined || !entry.series_number || entry.session_id !== detail.id) continue;
    const item = detail.plan[position];
    const base = {
      id: entry.id.slice(entry.id.lastIndexOf(':') + 1), itemId: item.id, exerciseId: entry.exercise_id,
      sessionId: detail.id, series: entry.series_number, step: entry.series_step ?? 0, name: item.name, date: entry.performed_at,
    };
    if (entry.kind === 'timed_set') {
      laps.push({...base, seconds: entry.duration ?? 0, elapsed: 0, position, label: entry.note || undefined});
    } else if (entry.kind === 'weight' || entry.kind === 'cardio') {
      recorded.add(slot(entry));
      loggedSeries.push(entry.kind === 'weight'
        ? {...base, weight: entry.weight, reps: entry.reps, rpe: entry.rpe ?? undefined, rir: entry.rir ?? undefined}
        : {...base, duration: entry.duration ?? 0});
    }
  }
  const plan = expandWorkoutPlan(items);
  const next = plan.findIndex(({item, series, step}) => {
    const row = detail.plan[positions.get(item.id)!];
    return row.registration !== 'none' && !row.unavailable && !recorded.has([item.id, series, step].join(':'));
  });
  const planIndex = next < 0 ? plan.length - 1 : next;
  const selected = plan[planIndex];
  if (!selected) throw new Error('Il programma della sessione non è disponibile.');
  return {
    id: detail.id, startedAt: detail.startedAt, workoutVersion: detail.workoutVersion,
    occurrenceDate: detail.occurrenceDate ?? undefined, registered: true, notifications: false,
    elapsed: 0, previousLap: 0, runningSince: null, laps, loggedSeries, planItems: items, planIndex,
    itemId: selected.item.id, exerciseId: selected.item.exerciseId,
    position: positions.get(selected.item.id)!, series: selected.series,
  };
}

export function parseWorkoutSessionHistory(params: URLSearchParams) {
  const cursor = params.has('before') || params.has('beforeId');
  return {
    workoutId: z.string().min(1).max(200).optional().parse(params.get('workoutId') ?? undefined),
    activeOnly: params.get('activeOnly') === '1',
    completedOnly: params.get('completedOnly') === '1',
    before: cursor ? timestamp.parse(params.get('before')) : undefined,
    beforeId: cursor ? sessionId.parse(params.get('beforeId')) : undefined,
  };
}

export function workoutSessionComparison(session: WorkoutSessionDetail, previous: WorkoutSessionDetail) {
  const previousEntries = new Map(previous.entries
    .filter(entry => entry.kind === 'weight')
    .map(entry => [slot(entry), entry]));
  return session.entries.flatMap(entry => {
    if (entry.kind !== 'weight') return [];
    const comparable = previousEntries.get(slot(entry));
    if (!comparable || comparable.exercise_id !== entry.exercise_id) return [];
    const currentItem = session.plan.find(item => item.id === entry.workout_item_id);
    const previousItem = previous.plan.find(item => item.id === comparable.workout_item_id);
    if (!currentItem || !previousItem || !entry.series_number ||
        !sameSeriesTechnique(currentItem.advanced, previousItem.advanced, entry.series_number)) return [];
    return [{
      entry,
      previous: comparable,
      name: currentItem.name,
      weightDifference: entry.weight - comparable.weight,
      repsDifference: entry.reps - comparable.reps,
    }];
  });
}

function slot(entry: Entry) {
  return [entry.workout_item_id, entry.series_number, entry.series_step ?? 0].join(':');
}

export function sameSeriesTechnique(
  current: WorkoutItemAdvanced | null | undefined, previous: WorkoutItemAdvanced | null | undefined, series: number,
) {
  return current?.block?.kind === previous?.block?.kind &&
    workoutAdvancedSteps(current, series) === workoutAdvancedSteps(previous, series);
}
