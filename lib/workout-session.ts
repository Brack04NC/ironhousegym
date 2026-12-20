import type {WorkoutItemAdvanced} from './workout-advanced';
import type {ItemAliases} from './offline-model';

export class WorkoutAssignmentRemoved extends Error {}

export type TrainingExercise = {
  id: string;
  exerciseId: string;
  name: string;
  sets: number;
  reps: string;
  weight: number | null;
  logWeight: boolean;
  advanced?: WorkoutItemAdvanced | null;
  originalName?: string;
  alternative?: {exerciseId: string; name: string; startingWeight?: number | null};
  unavailable?: boolean;
};

export type WorkoutLap = {
  id: string;
  elapsed: number;
  seconds: number;
  itemId: string;
  position: number;
  exerciseId: string;
  name: string;
  label?: string;
  series: number;
  date: string;
  sessionId?: string;
  step?: number;
};

export type WorkoutSeriesLog = {
  id: string;
  itemId: string;
  exerciseId: string;
  name: string;
  series: number;
  date: string;
  sessionId?: string;
  step?: number;
  rpe?: number;
  rir?: number;
} & ({weight: number; reps: number; duration?: never} | {duration: number; weight?: never; reps?: never});

export type WorkoutSession = {
  id: string;
  itemId: string;
  position: number;
  exerciseId: string;
  series: number;
  elapsed: number;
  runningSince: number | null;
  previousLap: number;
  laps: WorkoutLap[];
  pending?: WorkoutLap;
  pendingSeries?: WorkoutSeriesLog;
  loggedSeries?: (Pick<WorkoutSeriesLog, 'itemId' | 'series' | 'step'> & Partial<WorkoutSeriesLog>)[];
  notifications: boolean;
  startedAt?: string;
  workoutVersion?: number;
  occurrenceDate?: string;
  registered?: boolean;
  finish?: {at: string; operationId: string; interrupted: boolean};
  planIndex?: number;
  planItems?: TrainingExercise[];
  recovery?: {until?: number; remaining?: number};
};

export function workoutItemKey(id: string, workoutId: string, aliases?: ItemAliases) {
  const alias = aliases?.[id];
  return alias?.workoutId === workoutId ? alias.itemId : id;
}

// Keep the frozen prescription, position, operation ids and checkpoint version.
// Only the workout row identifiers change after a locally created sheet syncs.
export function remapWorkoutSession(session: WorkoutSession, workoutId: string, aliases?: ItemAliases): WorkoutSession {
  if (!aliases) return session;
  const key = (id: string) => workoutItemKey(id, workoutId, aliases);
  const remap = <T extends {itemId: string}>(value: T) => ({...value, itemId: key(value.itemId)});
  return {
    ...remap(session),
    planItems: session.planItems?.map(item => ({...item, id: key(item.id)})),
    laps: session.laps.map(remap),
    loggedSeries: session.loggedSeries?.map(remap),
    pending: session.pending && remap(session.pending),
    pendingSeries: session.pendingSeries && remap(session.pendingSeries),
  };
}

export function workoutLapEntryId(owner: string, operationId: string) {
  return 'tempo:' + owner + ':' + operationId;
}

export function workoutSeriesEntryId(owner: string, operationId: string) {
  return 'serie:' + owner + ':' + operationId;
}

export function workoutSeriesMutation(series: WorkoutSeriesLog, workoutId: string, itemId: string) {
  const entry = {
    action: 'entry', workoutId, exerciseId: series.exerciseId, itemId,
    seriesNumber: series.series, sets: 1, note: '', date: series.date,
    sessionId: series.sessionId, step: series.step, rpe: series.rpe, rir: series.rir,
  } as const;
  return series.duration === undefined ? {...entry, kind: 'weight', weight: series.weight, reps: series.reps} as const
    : {...entry, kind: 'cardio', duration: series.duration, weight: 0, reps: 1, distance: null, speed: null} as const;
}

export const workoutTimeNameLimit = 100;

// Keep duration timestamps on the document's monotonic clock. The wall clock is
// still used separately to date a lap in the training history.
export function workoutClockNow() {
  return Math.floor(performance.timeOrigin + performance.now());
}

export function elapsedWorkout(session: WorkoutSession, now: number) {
  return session.elapsed + (session.runningSince === null ? 0 : Math.max(0, now - session.runningSince));
}

export function pauseWorkout(session: WorkoutSession, now: number): WorkoutSession {
  return {...session, elapsed: elapsedWorkout(session, now), runningSince: null};
}

export function formatWorkoutTime(milliseconds: number, precision = false) {
  const total = Math.floor(milliseconds / 1000);
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const normal = (hours ? hours + ':' : '') + two(Math.floor(total / 60) % 60) + ':' + two(total % 60);
  return precision ? normal + ',' + Math.floor(Math.round(milliseconds) % 1000 / 100) : normal;
}

export type WorkoutNotificationCommand = {
  sessionId: string;
  workoutId: string;
  action: 'open' | 'pause' | 'resume' | 'lap' | 'stop';
  commandId: string;
};

export function workoutNotificationCommand(input: unknown): WorkoutNotificationCommand | undefined {
  if (!input || typeof input !== 'object') return;
  const {sessionId, workoutId, action, commandId} = input as Partial<WorkoutNotificationCommand>;
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
  if (typeof sessionId !== 'string' || typeof workoutId !== 'string' || typeof commandId !== 'string' ||
      !uuid.test(sessionId) || !workoutId || !uuid.test(commandId) || !action || !['open','pause','resume','lap','stop'].includes(action)) return;
  return {sessionId, workoutId, action, commandId};
}
