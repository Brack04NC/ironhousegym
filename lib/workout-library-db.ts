import {z} from 'zod';
import {first, rows} from './gym-db';
import {activeStaffSql} from './staff-roles';
import {isWarmupRegistration, WARMUP_EXERCISE_ID} from './gym-types';
import {validateWorkoutProgram} from './workout-advanced';
import {warmupMinutes} from './workout-duration';
import {hash} from './gym-auth';
import {templateItemSchema, type WorkoutTemplateSummary} from './workout-library';

export class WorkoutLibraryError extends Error {
  constructor(readonly status: number, message: string) {super(message);}
}

const actorCanWrite = `EXISTS (SELECT 1 FROM members actor WHERE id=? AND ${activeStaffSql('actor', 'workouts')})`;
const validCatalog = `NOT EXISTS (
  SELECT 1 FROM json_each(?) AS j
  LEFT JOIN exercises e ON e.id=j.value->>'$.exerciseId'
  LEFT JOIN machines m ON m.id=j.value->>'$.machineId'
  WHERE e.id IS NULL OR e.owner_id IS NOT NULL OR e.archived<>0
    OR (j.value->>'$.machineId' IS NULL AND e.equipment='machine')
    OR (j.value->>'$.machineId' IS NOT NULL AND (m.id IS NULL OR m.status<>'available' OR m.exercise_id IS NOT e.id))
)`;

export async function readWorkoutLibrary(db: D1Database, templateId: string | null, before: string | null = null) {
  if (templateId && templateId !== '1') {
    const row = await first<{id:string;title:string;description:string;revision:number;program_json:string}>(
      db, 'SELECT id,title,description,revision,program_json FROM workout_templates WHERE id=?', z.uuid().parse(templateId));
    if (!row) throw new WorkoutLibraryError(404, 'Modello non trovato.');
    const {program_json, ...template} = row;
    return {template: {...template, items: z.array(templateItemSchema).parse(JSON.parse(program_json))}};
  }
  const cursor = before === null ? null : z.tuple([z.string().min(1).max(64),z.string().min(1).max(200)])
    .parse(JSON.parse(z.string().max(512).parse(before)));
  const list = await rows<WorkoutTemplateSummary & {updated_at:string}>(db,
    `SELECT id,title,description,revision,updated_at,json_array_length(program_json) AS count FROM workout_templates
    ${cursor?'WHERE (updated_at,id)<(?,?)':''} ORDER BY updated_at DESC,id DESC LIMIT 101`, ...(cursor??[]));
  const last = list[99];
  return {templates:list.slice(0,100), next:list.length>100 ? JSON.stringify([last.updated_at,last.id]) : null};
}

const revision = z.number().int().positive();
const expiry = z.iso.date().nullable();
const payload = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('template-save'), id: z.uuid(), expectedRevision: revision.nullable(),
    title: z.string().trim().min(2).max(100), description: z.string().trim().max(3000),
    items: z.array(templateItemSchema).min(1).max(60),
  }),
  z.object({
    action: z.literal('template-assign'), id: z.uuid(), expectedRevision: revision, assignmentId: z.uuid(),
    memberIds: z.array(z.string().min(1).max(200)).min(1).max(10).refine(ids => new Set(ids).size === ids.length),
  }),
  z.object({
    action: z.literal('template-delete'), id: z.uuid(), expectedRevision: revision,
  }),
  z.object({
    action: z.literal('workout-expiry'), id: z.string().min(1).max(200), expiresOn: expiry, expectedExpiry: expiry,
  }),
]);

export async function writeWorkoutLibrary(db: D1Database, actor: string, input: unknown) {
  const change = payload.parse(input);
  const date = new Date().toISOString();
  if (change.action === 'workout-expiry') {
    const result = await db.prepare(`UPDATE workouts SET expires_on=? WHERE id=? AND official=1 AND archived=0
      AND expires_on IS ? AND ${actorCanWrite}`).bind(change.expiresOn, change.id, change.expectedExpiry, actor).run();
    if (!result.meta.changes) throw new WorkoutLibraryError(409, 'Scheda o scadenza aggiornata altrove. Riapri la scheda.');
    return {ok: true, id: change.id};
  }
  if (change.action === 'template-delete') {
    const result = await db.prepare(`DELETE FROM workout_templates WHERE id=? AND revision=? AND ${actorCanWrite}`)
      .bind(change.id, change.expectedRevision, actor).run();
    if (!result.meta.changes) throw new WorkoutLibraryError(409, 'Il modello è cambiato. Aggiorna l’elenco.');
    return {ok: true, id: change.id};
  }
  if (change.action === 'template-save') {
    const invalid = validateWorkoutProgram(change.items, WARMUP_EXERCISE_ID);
    if (invalid) throw new WorkoutLibraryError(400, invalid);
    const items = change.items.map(item => {
      if (item.exerciseId !== WARMUP_EXERCISE_ID) return item;
      const minutes = Number(warmupMinutes(item.reps));
      if (item.machineId || item.weight !== null || !isWarmupRegistration({
        kind:'cardio', exerciseId:item.exerciseId, sets:item.sets, duration:minutes * 60, weight:0, reps:1,
      })) throw new WorkoutLibraryError(400, 'Per Riscaldamento indica solo la durata in minuti.');
      return {...item, reps:minutes+' min'};
    });
    const data = JSON.stringify(items);
    const next = (change.expectedRevision ?? 0) + 1;
    const result = change.expectedRevision === null
      ? await db.prepare(`INSERT INTO workout_templates (id,creator_id,title,description,program_json,revision,updated_at)
        SELECT ?,?,?,?,?,1,? WHERE ${actorCanWrite} AND ${validCatalog} ON CONFLICT(id) DO NOTHING`)
        .bind(change.id, actor, change.title, change.description, data, date, actor, data).run()
      : await db.prepare(`UPDATE workout_templates SET title=?,description=?,program_json=?,revision=?,updated_at=?
        WHERE id=? AND revision=? AND ${actorCanWrite} AND ${validCatalog}`)
        .bind(change.title, change.description, data, next, date, change.id, change.expectedRevision, actor, data).run();
    if (!result.meta.changes) throw new WorkoutLibraryError(409, 'Controlla catalogo e versione del modello, poi riprova.');
    return {ok: true, id: change.id, revision: next};
  }

  const recipients = JSON.stringify(change.memberIds.sort());
  const digest = await hash(JSON.stringify(change));
  const readReceipt = () => first<{payload_hash:string;result_json:string}>(db,
    'SELECT payload_hash,result_json FROM gym_operations WHERE member_id=? AND operation_id=?', actor, change.assignmentId);
  const replay = async () => {
    const saved = await readReceipt();
    if (!saved) return null;
    if (saved.payload_hash !== digest) throw new WorkoutLibraryError(409, 'Questa assegnazione usa un altro gruppo di destinatari.');
    return JSON.parse(saved.result_json) as {ok:true;id:string;count:number};
  };
  const duplicate = await replay();
  if (duplicate) return duplicate;
  const source = await first<{id:string;program_json:string}>(db,
    'SELECT id,program_json FROM workout_templates WHERE id=? AND revision=?', change.id, change.expectedRevision);
  if (!source) throw new WorkoutLibraryError(409, 'Il modello è cambiato. Aggiorna l’elenco.');
  const result = {ok:true as const, id:change.id, count:change.memberIds.length};
  const guard = "w.mutation_id=? AND w.creator_id=? AND w.id=?||':'||w.member_id";
  try {
    const batch = await db.batch([
      db.prepare(`INSERT INTO workouts (id,member_id,creator_id,title,description,official,created_at,updated_at,mutation_id)
        SELECT ?||':'||recipient.value,recipient.value,?,t.title,t.description,1,?,?,?
        FROM workout_templates t CROSS JOIN json_each(?) recipient
        WHERE t.id=? AND t.revision=? AND ${actorCanWrite} AND ${validCatalog}
          AND NOT EXISTS (SELECT 1 FROM json_each(?) r LEFT JOIN members m ON m.id=r.value
            WHERE m.id IS NULL OR m.status<>'active')
          AND NOT EXISTS (SELECT 1 FROM gym_operations WHERE member_id=? AND operation_id=?)`)
        .bind(change.assignmentId, actor, date, date, change.assignmentId, recipients, change.id, change.expectedRevision,
          actor, source.program_json, recipients, actor, change.assignmentId),
      db.prepare(`INSERT INTO workout_items (id,workout_id,exercise_id,machine_id,machine_name,position,sets,reps,target_weight,notes,description,advanced_json)
        SELECT lower(hex(randomblob(16))),w.id,item.value->>'$.exerciseId',m.id,coalesce(m.name,''),item.key,
          item.value->>'$.sets',item.value->>'$.reps',item.value->>'$.weight',item.value->>'$.notes',item.value->>'$.description',
          item.value->>'$.advanced' FROM workouts w CROSS JOIN json_each(?) item
          LEFT JOIN machines m ON m.id=item.value->>'$.machineId'
        WHERE ${guard} AND NOT EXISTS (SELECT 1 FROM gym_operations WHERE member_id=? AND operation_id=?)`)
        .bind(source.program_json, change.assignmentId, actor, change.assignmentId, actor, change.assignmentId),
      db.prepare(`INSERT INTO gym_operations(member_id,operation_id,payload_hash,result_json,http_status)
        SELECT ?,?,?,?,201 WHERE (SELECT COUNT(*) FROM workouts w WHERE ${guard})=?
        ON CONFLICT DO NOTHING`).bind(actor, change.assignmentId, digest, JSON.stringify(result),
        change.assignmentId, actor, change.assignmentId, change.memberIds.length),
    ]);
    if (batch[0].meta.changes === change.memberIds.length) return result;
    const saved = await replay();
    if (saved) return saved;
    throw new WorkoutLibraryError(409, 'Controlla che modello, catalogo e destinatari siano ancora disponibili.');
  } catch (reason) {
    const saved = await replay();
    if (saved) return saved;
    throw reason;
  }
}
