type SavedResult = {ok: true; id: string; version?: number; itemIds?: string[]};
type WorkoutWrite = {workoutId: string; mutationId: string};
type Commit = (
  statements: D1PreparedStatement[],
  result: SavedResult,
  status: number,
  update?: WorkoutWrite
) => Promise<Response>;

function response(body: unknown, status: number) {
  return Response.json(body, {status, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});
}

// The caller passes the parsed Zod object. Its key order and defaults are stable
// even when the client serializes the original JSON with a different key order.
export async function saveGymOperation(
  db: D1Database, memberId: string, operationId: string | undefined,
  action: 'entry' | 'workout', payload: unknown, save: (commit: Commit) => Promise<Response>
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
    return await save(async (statements, result, status, update) => {
      if (operationId) {
        // A conflicting receipt rolls back the entire D1 batch. An update
        // which lost its version race must never record a successful receipt.
        const guard = update ? ' WHERE EXISTS (SELECT 1 FROM workouts WHERE id=? AND mutation_id=?)' : '';
        statements.push(db.prepare(
          'INSERT INTO gym_operations (member_id,operation_id,payload_hash,result_json,http_status) SELECT ?,?,?,?,?' + guard
        ).bind(memberId, operationId, hash, JSON.stringify(result), status, ...(update ? [update.workoutId, update.mutationId] : [])));
      }
      const results = await db.batch(statements);
      if (update && !results[0].meta.changes) {
        const concurrent = await replay();
        return concurrent || response({error: 'La scheda è stata aggiornata. Ricarica prima di modificarla.'}, 409);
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
