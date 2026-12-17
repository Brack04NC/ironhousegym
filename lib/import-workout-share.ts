import {AuthError, hash} from './gym-auth';
import {database, rows} from './gym-db';
import {exerciseIdentity} from './gym-progress';
import {WARMUP_EXERCISE_ID} from './gym-types';
import type {Exercise} from './gym-types';
import {readWorkoutShare} from './workout-shares';

function importTitle(title: string, author: string) {
  const full = `Scheda ${title} di ${author}`;
  if (full.length <= 100) return full;
  const clip = (value: string, length: number) => value.slice(0, length).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
  const available = 100 - 'Scheda  di '.length;
  const authorPart = clip(author, Math.max(40, available - title.length));
  return `Scheda ${clip(title, available - authorPart.length)} di ${authorPart}`;
}

// Both the write and the receipt lookup recheck the link inside the D1 transaction.
const activeShare = `
  SELECT s.id FROM workout_shares s
  JOIN workouts source ON source.id=s.workout_id AND source.member_id=s.owner_id AND source.archived=0
  JOIN members author ON author.id=s.owner_id AND author.status='active'
  WHERE s.id=? AND s.token_hash=? AND s.revoked_at IS NULL
    AND EXISTS (SELECT 1 FROM members WHERE id=? AND status='active')
`;

// Keep a machine assignment only while that same catalogue machine remains usable.
// The prepared rows contain public prescriptions and IDs from the recipient's visible catalogue.
const resolvedRows = `
  WITH resolved AS (
    SELECT j.key AS position, j.value AS item,
      COALESCE(CASE WHEN e.equipment<>'machine' OR machine.id IS NOT NULL THEN e.id END,own.id) AS existing_id,
      machine.id AS machine_id, machine.name AS machine_name
    FROM json_each(?) j
    LEFT JOIN exercises e ON e.id=j.value->>'$.candidateId' AND e.archived=0
      AND (e.owner_id IS NULL OR e.owner_id=?) AND e.name=j.value->>'$.candidateName'
      AND e.muscle=j.value->>'$.candidateMuscle'
    LEFT JOIN machines machine ON machine.id=j.value->>'$.machineId'
      AND e.owner_id IS NULL AND machine.exercise_id=e.id AND machine.status='available'
    LEFT JOIN exercises own ON own.id=j.value->>'$.privateMatch' AND own.owner_id=? AND own.archived=0
  )
`;

export async function importWorkoutShare(token: string, memberId: string) {
  const share = await readWorkoutShare(token);
  if (!share) throw new AuthError(404, 'Scheda condivisa non disponibile.');
  const db = database();
  const visible = await rows<Exercise>(db, `
    SELECT id,owner_id,name,muscle,description,equipment FROM exercises
    WHERE archived=0 AND (owner_id IS NULL OR owner_id=?) ORDER BY owner_id IS NOT NULL,id
  `, memberId);
  const byId = new Map(visible.map(e => [e.id, e]));
  const byContent = new Map<string, Exercise>();
  const personal = new Map<string, string>();
  for (const exercise of visible) {
    const key = exerciseIdentity(exercise);
    // Older shared programs can contain a custom exercise with the same name.
    if (exercise.id !== WARMUP_EXERCISE_ID && !byContent.has(key)) byContent.set(key, exercise);
    if (exercise.owner_id === memberId && exercise.equipment !== 'machine') personal.set(key, exercise.id);
  }
  const prepared = share.items.map(item => {
    const identity = exerciseIdentity({...item, description: ''});
    const source = byId.get(item.exerciseId);
    const candidate = source && source.owner_id === null &&
      (source.id === WARMUP_EXERCISE_ID || (source.name === item.name && source.muscle === item.muscle))
      ? source : byContent.get(identity);
    return {
      name: item.name, muscle: item.muscle, machineId: item.machineId,
      sets: item.sets, reps: item.reps, weight: item.weight, advanced:item.advanced??null,
      rowId: crypto.randomUUID(), privateId: crypto.randomUUID(), privateKey: JSON.stringify([memberId, identity]),
      privateMatch: personal.get(identity),
      candidateId: candidate?.id, candidateName: candidate?.name, candidateMuscle: candidate?.muscle,
    };
  });
  const json = JSON.stringify(prepared);
  const tokenHash = await hash(token);
  const workoutId = crypto.randomUUID();
  const title = importTitle(share.title, share.authorName);
  const now = new Date().toISOString();
  const result = await db.batch([
    db.prepare(`
      INSERT INTO workouts (id,member_id,creator_id,title,created_at,updated_at)
      SELECT ?,?,?,?,?,? WHERE EXISTS (${activeShare}) AND NOT EXISTS (
        SELECT 1 FROM workout_share_imports WHERE share_id=? AND member_id=?
      )
    `).bind(workoutId, memberId, memberId, title, now, now, share.id, tokenHash, memberId, share.id, memberId),
    db.prepare(resolvedRows + `
      INSERT INTO exercises (id,owner_id,name,muscle,description,equipment,identity_key)
      SELECT item->>'$.privateId',?,item->>'$.name',item->>'$.muscle','','free',item->>'$.privateKey'
      FROM resolved WHERE existing_id IS NULL AND EXISTS (SELECT 1 FROM workouts WHERE id=?)
      ON CONFLICT(identity_key) DO NOTHING
    `).bind(json, memberId, memberId, memberId, workoutId),
    db.prepare(resolvedRows + `
      INSERT INTO workout_items (id,workout_id,exercise_id,machine_id,machine_name,position,sets,reps,target_weight,advanced_json)
      SELECT r.item->>'$.rowId',?,COALESCE(r.existing_id,personal.id),r.machine_id,COALESCE(r.machine_name,''),
        r.position,r.item->>'$.sets',r.item->>'$.reps',r.item->>'$.weight',
        CASE WHEN json_type(r.item,'$.advanced')='object' THEN r.item->>'$.advanced' END
      FROM resolved r LEFT JOIN exercises personal ON personal.identity_key=r.item->>'$.privateKey'
        AND personal.owner_id=? AND personal.archived=0
      WHERE EXISTS (SELECT 1 FROM workouts WHERE id=?)
    `).bind(json, memberId, memberId, workoutId, memberId, workoutId),
    db.prepare(`
      INSERT INTO workout_share_imports (share_id,member_id,workout_id,created_at)
      SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM workouts WHERE id=?)
    `).bind(share.id, memberId, workoutId, now, workoutId),
    db.prepare(`
      SELECT w.id AS workoutId,w.title FROM workout_share_imports i JOIN workouts w
        ON w.id=i.workout_id AND w.member_id=i.member_id
      WHERE i.share_id IN (${activeShare}) AND i.member_id=?
    `).bind(share.id, tokenHash, memberId, memberId),
  ]);
  const saved = result[4].results[0] as {workoutId: string; title: string} | undefined;
  if (!saved) throw new AuthError(404, 'Scheda condivisa non disponibile.');
  return {...saved, alreadySaved: saved.workoutId !== workoutId};
}
