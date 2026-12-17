import type { Workout } from './gym-types';
import { workoutWeekdays, type WorkoutSchedule } from './workout-schedule';

export type WorkoutScheduleColumns = {
  schedule_mask: number | null;
  schedule_revision: number | null;
};

export type WorkoutScheduleRow = Workout & WorkoutScheduleColumns;

export const scheduleColumns = 's.weekday_mask AS schedule_mask,s.revision AS schedule_revision';

export function weekdayMask(days: WorkoutSchedule['days']) {
  return days.reduce((mask, day) => mask | (1 << (day - 1)), 0);
}

export function scheduleFromColumns(columns: WorkoutScheduleColumns): WorkoutSchedule {
  const mask = columns.schedule_mask ?? 0;
  return { days: workoutWeekdays.filter(day => Boolean(mask & (1 << (day - 1)))), revision: columns.schedule_revision };
}

export function workoutFromScheduleRow(row: WorkoutScheduleRow, canReadSchedule = true): Workout {
  const { schedule_mask, schedule_revision, ...workout } = row;
  return canReadSchedule ? { ...workout, schedule: scheduleFromColumns({ schedule_mask, schedule_revision }) } : workout;
}
