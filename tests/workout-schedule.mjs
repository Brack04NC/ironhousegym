import assert from 'node:assert/strict';
import { romeDate } from '../lib/member-expiry.ts';
import { weekdayFromCalendarDate, workoutScheduleChangeSchema } from '../lib/workout-schedule.ts';

const romeWeekday = instant => weekdayFromCalendarDate(romeDate(new Date(instant)));
for (let index = 0; index < 7; index++) {
  assert.equal(romeWeekday(`2026-03-${23 + index}T12:00:00Z`), index + 1);
}
assert.equal(romeWeekday('2026-03-29T21:59:59Z'), 7);
assert.equal(romeWeekday('2026-03-29T22:00:00Z'), 1, 'summer midnight in Rome');
assert.equal(romeWeekday('2026-10-25T22:59:59Z'), 7);
assert.equal(romeWeekday('2026-10-25T23:00:00Z'), 1, 'winter midnight in Rome');

assert.deepEqual(workoutScheduleChangeSchema.parse({days: [5, 1], expectedRevision: null}), {
  days: [1, 5], expectedRevision: null,
});
assert.deepEqual(workoutScheduleChangeSchema.parse({days: [], expectedRevision: 4}), {
  days: [], expectedRevision: 4,
});
for (const days of [[1, 1], [0], [8], ['1']]) {
  assert.equal(workoutScheduleChangeSchema.safeParse({days, expectedRevision: null}).success, false);
}
console.log('Pianificazione verificata sui sette giorni, ai cambi dell’ora e nella validazione.');
