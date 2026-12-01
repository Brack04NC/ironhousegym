import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../lib/workout-session.ts', import.meta.url), 'utf8');
const compiled = ts.transpile(source, {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext});
const {elapsedWorkout, pauseWorkout, workoutClockNow} = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled).toString('base64')
);

test('La durata sopravvive al salto di orario e ai callback sospesi, con la pausa conservata alla riapertura', t => {
  const origin = Date.UTC(2026, 11, 1, 10);
  let monotonic = 100;
  let wall = origin + monotonic;
  t.mock.getter(globalThis, 'performance', () => ({timeOrigin: origin, now: () => monotonic}));
  t.mock.method(Date, 'now', () => wall);

  const running = {elapsed: 0, runningSince: workoutClockNow()};
  monotonic += 5_000;
  wall -= 3_600_000;
  assert.equal(elapsedWorkout(running, workoutClockNow()), 5_000);

  // No ticks are delivered while the live document is in the background.
  monotonic += 600_000;
  wall += 7_200_000;
  assert.equal(elapsedWorkout(running, workoutClockNow()), 605_000);

  const saved = structuredClone(pauseWorkout(running, workoutClockNow()));
  monotonic += 60_000;
  assert.equal(saved.runningSince, null);
  assert.equal(elapsedWorkout(saved, workoutClockNow()), 605_000);

  const resumed = {...saved, runningSince: workoutClockNow()};
  monotonic += 1_500;
  assert.equal(elapsedWorkout(resumed, workoutClockNow()), 606_500);
});
