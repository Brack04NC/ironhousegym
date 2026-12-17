import { z } from 'zod';
import { first, rows } from './gym-db';
import { machineFromRow, type MachineRow } from './gym-machine-catalog';
import { WARMUP_EXERCISE_ID, type MachineStatus } from './gym-types';
import type { MachineIntervention } from './machine-availability';
import { isMemberExpiryDate, romeDate } from './member-expiry';
import { activeStaffSql } from './staff-roles';

const optionalDate = z.string().refine(isMemberExpiryDate, 'Indica una data valida.').nullable().default(null);
const identifier = z.string().trim().min(1).max(200);
export const machineAvailabilityInput = z.object({
  id: identifier,
  expectedRevision: z.number().int().min(0),
  status: z.enum(['available', 'maintenance', 'out_of_service', 'retired']),
  startedOn: optionalDate,
  expectedOn: optionalDate,
  alternativeExerciseId: identifier.nullable().default(null),
  alternativeMachineId: identifier.nullable().default(null),
  reason: z.string().trim().max(160).default(''),
  notes: z.string().trim().max(3000).default(''),
}).refine(value => !value.alternativeMachineId || value.alternativeExerciseId, 'Scegli un esercizio alternativo.')
  .refine(value => !value.expectedOn || !value.startedOn || value.expectedOn >= value.startedOn,
    'La data prevista di ripristino deve essere uguale o successiva all’inizio.');

type Change = z.infer<typeof machineAvailabilityInput>;

export async function machineInterventions(db: D1Database, machineId: string): Promise<MachineIntervention[]> {
  return rows<MachineIntervention>(db, `
    SELECT i.id, i.previous_status, i.status, i.started_on, i.expected_on, i.alternative_name,
      i.reason, i.notes, i.recorded_at, actor.name actor_name
    FROM machine_interventions i LEFT JOIN members actor ON actor.id=i.actor_member_id
    WHERE i.machine_id=? ORDER BY i.recorded_at DESC, i.id DESC LIMIT 50
  `, machineId);
}

// A session may have started against the downloaded catalog. Validate an
// offline substitution against the source machine's actual intervention log.
export async function publishedMachineAlternativesForSession(
  db: D1Database,
  machineIds: readonly string[],
): Promise<{machineId:string; exerciseId:string; name:string}[]> {
  if (!machineIds.length) return [];
  return rows(db, `
    SELECT machine_id AS machineId, alternative_exercise_id AS exerciseId, alternative_name AS name
    FROM (
      SELECT i.*, ROW_NUMBER() OVER (
        PARTITION BY i.machine_id,i.alternative_exercise_id ORDER BY i.recorded_at DESC,i.id DESC
      ) AS position
      FROM machine_interventions i JOIN exercises e ON e.id=i.alternative_exercise_id
      WHERE i.machine_id IN (SELECT value FROM json_each(?)) AND i.alternative_name IS NOT NULL AND e.owner_id IS NULL
    ) WHERE position=1
  `, JSON.stringify([...new Set(machineIds)]));
}

export function recordMachineIntervention(db: D1Database, fields: {
  mutationId: string;
  machineId: string;
  actorId: string;
  previousStatus: MachineStatus;
  status: MachineStatus;
  startedOn: string | null;
  expectedOn: string | null;
  alternativeExerciseId?: string | null;
  alternativeName: string | null;
  reason: string;
  notes: string;
  at: string;
}) {
  return db.prepare(`
    INSERT INTO machine_interventions (id,machine_id,actor_member_id,previous_status,status,
      started_on,expected_on,alternative_exercise_id,alternative_name,reason,notes,recorded_at)
    SELECT ?,machine.id,?,?,?,?,?,?,?,?,?,?
    FROM machines machine WHERE machine.id=? AND machine.availability_mutation_id=?
  `).bind(fields.mutationId, fields.actorId, fields.previousStatus, fields.status,
    fields.startedOn, fields.expectedOn, fields.alternativeExerciseId??null, fields.alternativeName, fields.reason, fields.notes,
    fields.at, fields.machineId, fields.mutationId);
}

// Keep this predicate aligned with resolveMachineAlternative, including the
// distinction between a resistance exercise and a cardio exercise.
const validAlternative = `
  SELECT COALESCE(target.name,e.name) AS name FROM exercises e
  LEFT JOIN machines target ON target.id=? AND target.exercise_id=e.id AND target.status='available'
  WHERE e.id=? AND e.id IS NOT ? AND e.id<>? AND e.owner_id IS NULL AND e.archived=0
    AND (e.muscle='Cardio')=?
    AND ((? IS NULL AND e.equipment<>'machine') OR target.id IS NOT NULL)
`;

export async function updateMachineAvailability(
  db: D1Database,
  previous: MachineRow,
  actorId: string,
  change: Change,
): Promise<{ok:true; machine:ReturnType<typeof machineFromRow>} | {ok:false; code:400|409; message:string}> {
  const unavailable = change.status !== 'available';
  const startedOn = unavailable ? change.startedOn ?? previous.maintenance_started_on ?? romeDate() : null;
  const expectedOn = unavailable && change.status !== 'retired' ? change.expectedOn : null;
  if (startedOn && expectedOn && expectedOn < startedOn) {
    return {ok:false, code:400, message:'La data prevista di ripristino precede l’inizio.'};
  }
  const alternativeExerciseId = unavailable ? change.alternativeExerciseId : null;
  const alternativeMachineId = unavailable ? change.alternativeMachineId : null;
  const alternativeParams = [alternativeMachineId, alternativeExerciseId, previous.exercise_id, WARMUP_EXERCISE_ID,
    Number(previous.muscle === 'Cardio'), alternativeMachineId];
  const alternative = alternativeExerciseId ? await first<{name:string}>(db, validAlternative, ...alternativeParams) : null;
  if (alternativeExerciseId && !alternative) {
    return {ok:false, code:400, message:'Scegli un’alternativa disponibile e compatibile con l’esercizio originale.'};
  }

  const mutationId = crypto.randomUUID();
  const update = db.prepare(`
    UPDATE machines
    SET status=?, availability_revision=availability_revision+1, availability_mutation_id=?,
      alternative_exercise_id=?, alternative_machine_id=?, maintenance_started_on=?, maintenance_expected_on=?
    WHERE id=? AND availability_revision=? AND exercise_id IS ? AND muscle=?
      AND EXISTS (SELECT 1 FROM members actor WHERE actor.id=? AND ${activeStaffSql('actor', 'catalog')})
      AND (? IS NULL OR EXISTS (${validAlternative}))
  `).bind(change.status, mutationId, alternativeExerciseId, alternativeMachineId, startedOn, expectedOn,
    previous.id, change.expectedRevision, previous.exercise_id, previous.muscle, actorId,
    alternativeExerciseId, ...alternativeParams);
  const audit = recordMachineIntervention(db, {
    mutationId, machineId:previous.id, actorId, previousStatus:previous.status, status:change.status,
    startedOn, expectedOn, alternativeExerciseId, alternativeName:alternative?.name ?? null, reason:change.reason, notes:change.notes,
    at:new Date().toISOString(),
  });
  const catalogue = db.prepare(`
    UPDATE exercises SET archived=CASE WHEN EXISTS (
      SELECT 1 FROM machines WHERE exercise_id=exercises.id AND status<>'retired'
    ) THEN 0 ELSE 1 END
    WHERE id=? AND EXISTS (SELECT 1 FROM machines WHERE id=? AND availability_mutation_id=?)
  `).bind(previous.exercise_id, previous.id, mutationId);
  const [written] = await db.batch([update, audit, catalogue]);
  if (!written.meta.changes) return {ok:false, code:409, message:'Il macchinario o l’alternativa sono cambiati. Ricarica il catalogo.'};
  const saved = await first<MachineRow>(db, 'SELECT * FROM machines WHERE id=?', previous.id);
  return {ok:true, machine:machineFromRow(saved!)};
}

// The runtime uses the immutable session snapshot. This extra lookup is for a
// manual log from a sheet, which has no session snapshot to validate against.
export const activeMachineAlternative = `EXISTS (
  SELECT 1 FROM machines source
  LEFT JOIN machines substitute ON substitute.id=source.alternative_machine_id
    AND substitute.exercise_id=e.id AND substitute.status='available'
  WHERE source.id=i.machine_id AND source.status<>'available' AND source.alternative_exercise_id=e.id
    AND e.id<>i.exercise_id AND e.id<>'cardio-warmup' AND (e.muscle='Cardio')=(source.muscle='Cardio')
    AND e.owner_id IS NULL AND e.archived=0
    AND ((source.alternative_machine_id IS NULL AND e.equipment<>'machine') OR substitute.id IS NOT NULL)
)`;
