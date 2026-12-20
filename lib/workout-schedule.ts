import { z } from './validation.mjs';

export const workoutWeekdays = [1, 2, 3, 4, 5, 6, 7] as const;
export type WorkoutWeekday = typeof workoutWeekdays[number];

export const workoutWeekdayLabels: Record<WorkoutWeekday, string> = {
  1: 'Lunedì',
  2: 'Martedì',
  3: 'Mercoledì',
  4: 'Giovedì',
  5: 'Venerdì',
  6: 'Sabato',
  7: 'Domenica',
};

export const workoutScheduleDaysSchema = z.array(z.literal(workoutWeekdays)).max(workoutWeekdays.length)
  .refine(days => new Set(days).size === days.length, 'Ogni giorno va selezionato una sola volta.')
  .transform(days => [...days].sort((a, b) => a - b));

const revision = z.number().int().positive().nullable();

export const workoutScheduleSchema = z.object({days: workoutScheduleDaysSchema, revision});
export const workoutScheduleChangeSchema = z.object({days: workoutScheduleDaysSchema, expectedRevision: revision});
export type WorkoutSchedule = z.infer<typeof workoutScheduleSchema>;
export type WorkoutScheduleChange = z.infer<typeof workoutScheduleChangeSchema>;

export function weekdayFromCalendarDate(isoDate: string): WorkoutWeekday {
  // The input is already the calendar date in Rome. Read it in UTC so the
  // browser's local time zone cannot shift the weekday.
  return (new Date(isoDate + 'T00:00:00Z').getUTCDay() || 7) as WorkoutWeekday;
}

export function sameWorkoutDays(a: readonly WorkoutWeekday[], b: readonly WorkoutWeekday[]): boolean {
  return a.length === b.length && a.every(day => b.includes(day));
}
