import type { CalendarException } from './workout-calendar';
import type { WorkoutSchedule } from './workout-schedule';

type SavedResult = {ok: true; id: string; version?: number; itemIds?: string[]; schedule?: WorkoutSchedule; occurrence?: CalendarException};
type GuardedWrite = (
  | {workoutId: string; mutationId: string}
  | {scheduleWorkoutId: string; mutationId: string}
  | {occurrenceWorkoutId: string; sourceDate: string; mutationId: string}
  | {sessionId: string; mutationId: string}
  | {entryId: string; rename?: true; assignment?: true}
) & {onConflict?: () => Promise<Response | undefined>};
type Commit = (
  statements: D1PreparedStatement[],
  result: SavedResult,
  status: number,
  write?: GuardedWrite
) => Promise<Response>;

function response(body: unknown, status: number) {
  return Response.json(body, {status, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});
}

// The caller passes the parsed Zod object. Its key order and defaults are stable
// even when the client serializes the original JSON with a different key order.
export async function saveGymOperation(
  db: D1Database, memberId: string, operationId: string | undefined,
  action: 'entry' | 'workout' | 'rename-time' | 'workout-schedule' | 'workout-occurrence' | 'session-start' | 'session-finish',
  payload: unknown, save: (commit: Commit) => Promise<Response>
) {
  let hash = '';
  if (operationId) {
    const input = new TextEncoder().encode(JSON.stringify([action, payload]));
    const digest = await crypto.subtle.digest('SHA-256', input);
    hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function replay() {
    if (!operationId) return null;
    const receipt = await db.prepare(
      'SELECT payload_hash, result_json, http_status FROM gym_operations WHERE member_id=? AND operation_id=?'
    ).bind(memberId, operationId).first<{payload_hash: string; result_json: string; http_status: number}>();
    if (!receipt) return null;
    if (receipt.payload_hash !== hash) return response({error: 'Questo identificativo è già associato a un’altra operazione.'}, 409);
    return response(JSON.parse(receipt.result_json), receipt.http_status);
  }

  const cached = await replay();
  if (cached) return cached;
  try {
    return await save(async (statements, result, status, write) => {
      if (operationId) {
        // Only record success when the guarded write and its receipt agree in this batch.
        let guard = '';
        let params: string[] = [];
        if (write && 'entryId' in write) {
          guard = ' WHERE EXISTS (SELECT 1 FROM entries WHERE id=? AND member_id=?' + (write.rename ? " AND kind='timed_set'" : '') + ')';
          params = [write.entryId, memberId];
        } else if (write && 'occurrenceWorkoutId' in write) {
          guard = ' WHERE EXISTS (SELECT 1 FROM workout_calendar_exceptions WHERE workout_id=? AND source_date=? AND mutation_id=?)';
          params = [write.occurrenceWorkoutId, write.sourceDate, write.mutationId];
        } else if (write && 'scheduleWorkoutId' in write) {
          guard = ' WHERE EXISTS (SELECT 1 FROM workout_schedule WHERE workout_id=? AND mutation_id=?)';
          params = [write.scheduleWorkoutId, write.mutationId];
        } else if (write && 'sessionId' in write) {
          guard = ' WHERE EXISTS (SELECT 1 FROM workout_sessions WHERE id=? AND member_id=? AND mutation_id=?)';
          params = [write.sessionId, memberId, write.mutationId];
        } else if (write) {
          guard = ' WHERE EXISTS (SELECT 1 FROM workouts WHERE id=? AND mutation_id=?)';
          params = [write.workoutId, write.mutationId];
        }
        statements.push(db.prepare(
          'INSERT INTO gym_operations (member_id,operation_id,payload_hash,result_json,http_status) SELECT ?,?,?,?,?' + guard
        ).bind(memberId, operationId, hash, JSON.stringify(result), status, ...params));
      }
      const results = await db.batch(statements);
      if (write && !results[0].meta.changes) {
        const explained = await replay() || await write.onConflict?.();
        if (explained) return explained;
        const error = 'entryId' in write
          ? write.rename ? 'Il tempo non è più disponibile.'
            : write.assignment ? 'La scheda, l’esercizio o l’accesso sono cambiati. Ricarica prima di riprovare.'
            : 'La scheda o la serie non è più disponibile. Il tempo resta sul dispositivo se salvato offline.'
          : 'sessionId' in write ? 'La sessione non è disponibile o è già conclusa.'
          : 'La scheda è stata aggiornata. Ricarica prima di modificarla.';
        return response({error}, 409);
      }
      return response(result, status);
    });
  } catch (error) {
    // Another request may have committed while this request was validating
    // the old version, or the acknowledgement of our own batch may be lost.
    const concurrent = await replay();
    if (concurrent) return concurrent;
    throw error;
  }
}
