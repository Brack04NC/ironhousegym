import {z} from 'zod';
import type {Entry} from './gym-types';
import type {WorkoutItemAdvanced} from './workout-advanced';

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

export function parseWorkoutSessionHistory(params: URLSearchParams) {
  const cursor = params.has('before') || params.has('beforeId');
  return {
    workoutId: z.string().min(1).max(200).optional().parse(params.get('workoutId') ?? undefined),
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
    if (!currentItem || !previousItem || technique(currentItem) !== technique(previousItem)) return [];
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

function technique(item: WorkoutSessionPlanItem) {
  const advanced = item.advanced;
  return JSON.stringify([advanced?.block?.kind ?? 'single', advanced?.series?.map(set => set.drops?.length ?? 0) ?? []]);
}
