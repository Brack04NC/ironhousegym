import {database, first} from './gym-db';
import {WARMUP_EXERCISE_ID} from './gym-types';
import {AuthError, gymIdentity, hash, secret} from './gym-auth';
import {redactWorkoutAdvanced,type WorkoutItemAdvanced} from './workout-advanced';

import {workoutShareToken} from './workout-share-link';
export {workoutShareToken} from './workout-share-link';

export type SharedWorkoutItem = {
  exerciseId: string;
  name: string;
  muscle: string;
  equipment: 'free'|'machine';
  machineId: string | null;
  machineName: string;
  sets: number;
  reps: string;
  weight: number | null;
  advanced?:WorkoutItemAdvanced|null;
};

export type InternalWorkoutShare = {
  id: string;
  owner_id: string;
  workout_id: string;
  title: string;
  authorName: string;
  items: SharedWorkoutItem[];
};

type ShareMember = {id:string; name:string; role:'user'|'admin'; username:string|null};

export async function getActiveShareMember(headers: Headers): Promise<ShareMember | undefined> {
  const identity = await gymIdentity(headers);
  if (!identity) return;
  const key = identity.memberId ? 'm.id' : 'm.auth_id';
  return await first<ShareMember>(database(), `
    SELECT m.id,m.name,m.role,c.username FROM members m
    LEFT JOIN member_credentials c ON c.member_id=m.id
    WHERE ${key}=? AND m.status='active'
  `, identity.memberId ?? identity.authId) ?? undefined;
}

export async function requireActiveShareMember(headers: Headers) {
  const member = await getActiveShareMember(headers);
  if (!member) throw new AuthError(401,'Accedi con un account attivo per continuare.');
  return member;
}

export async function readWorkoutShare(token: string): Promise<InternalWorkoutShare | undefined> {
  if (!workoutShareToken.test(token)) return;
  const row = await first<{
    id:string; owner_id:string; workout_id:string; title:string; author_name:string; snapshot_json:string; include_weights:number;
  }>(database(), `
    SELECT s.id,s.owner_id,s.workout_id,s.title,s.author_name,s.snapshot_json,s.include_weights FROM workout_shares s
    JOIN workouts w ON w.id=s.workout_id AND w.member_id=s.owner_id
    JOIN members m ON m.id=s.owner_id
    WHERE s.token_hash=? AND s.revoked_at IS NULL AND w.archived=0 AND m.status='active'
  `, await hash(token));
  if (!row) return;
  const items = JSON.parse(row.snapshot_json) as SharedWorkoutItem[];
  return {id:row.id,owner_id:row.owner_id,workout_id:row.workout_id,title:row.title,
    authorName:row.author_name,items:row.include_weights === 1 ? items : items.map(item => ({
      ...item,weight:null,...(item.advanced?{advanced:redactWorkoutAdvanced(item.advanced)}:{}),
    }))};
}

export async function workoutShareStatus(member:ShareMember, workoutId:string) {
  const row = await first<{share_id:string|null; include_weights:number|null}>(database(), `
    SELECT s.id AS share_id,s.include_weights FROM workouts w
    LEFT JOIN workout_shares s ON s.workout_id=w.id AND s.revoked_at IS NULL
    WHERE w.id=? AND w.member_id=? AND w.archived=0
  `, workoutId, member.id);
  if (!row) throw new AuthError(404,'Scheda attiva non disponibile.');
  return {active: !!row.share_id, includeWeights: row.include_weights === 1, attribution: member.username ?? member.name};
}

export async function createWorkoutShare(member:ShareMember, workoutId:string, includeWeights = false) {
  const db = database();
  const id = crypto.randomUUID();
  const token = secret();
  const createdAt = new Date().toISOString();
  const shareWeights = includeWeights ? 1 : 0;
  const results = await db.batch([
    db.prepare(`UPDATE workout_shares SET revoked_at=?,snapshot_json='[]'
      WHERE workout_id=? AND owner_id=? AND revoked_at IS NULL
        AND EXISTS(SELECT 1 FROM workouts w JOIN members m ON m.id=w.member_id
          WHERE w.id=workout_shares.workout_id AND w.archived=0 AND m.status='active')
        AND EXISTS(SELECT 1 FROM workout_items i WHERE i.workout_id=workout_shares.workout_id)
    `).bind(createdAt, workoutId, member.id),
    db.prepare(`INSERT INTO workout_shares (id,token_hash,workout_id,owner_id,title,author_name,snapshot_json,include_weights,created_at)
      SELECT ?,?,w.id,m.id,w.title,coalesce(c.username,m.name),(
        SELECT json_group_array(json_object(
          'exerciseId',visible.exercise_id,'name',visible.name,'muscle',visible.muscle,'equipment',visible.equipment,
          'machineId',visible.machine_id,'machineName',visible.machine_name,'sets',visible.sets,'reps',visible.reps,
          'weight',CASE WHEN ? = 1 THEN visible.target_weight ELSE NULL END,
          'advanced',json(CASE WHEN ?=1 OR json_type(visible.advanced_json,'$.series') IS NULL THEN visible.advanced_json
            ELSE json_set(visible.advanced_json,'$.series',json((
              SELECT json_group_array(json(CASE WHEN json_type(series.value,'$.drops') IS NULL
                THEN json_remove(series.value,'$.load')
                ELSE json_set(json_remove(series.value,'$.load'),'$.drops',json((
                  SELECT json_group_array(json(json_remove(drop_step.value,'$.load'))) FROM json_each(series.value,'$.drops') drop_step
                )))
              END)) FROM json_each(visible.advanced_json,'$.series') series
            )))
          END)
        ))
        FROM (
          SELECT i.exercise_id,e.name,e.muscle,e.equipment,i.machine_id,
            coalesce(a.name,i.machine_name,'') AS machine_name,i.sets,i.reps,i.target_weight,i.advanced_json
          FROM workout_items i JOIN exercises e ON e.id=i.exercise_id
          LEFT JOIN machines a ON a.id=i.machine_id
          WHERE i.workout_id=w.id ORDER BY i.position,i.id
        ) visible
      ),?,?
      FROM workouts w JOIN members m ON m.id=w.member_id LEFT JOIN member_credentials c ON c.member_id=m.id
      WHERE w.id=? AND w.member_id=? AND w.archived=0 AND m.status='active'
        AND EXISTS(SELECT 1 FROM workout_items i WHERE i.workout_id=w.id)
    `).bind(id, await hash(token), shareWeights, shareWeights, shareWeights, createdAt, workoutId, member.id),
  ]);
  if (!results[1].meta.changes) throw new AuthError(404,'Serve una scheda attiva con almeno un esercizio.');
  return token;
}

export async function revokeWorkoutShare(member:ShareMember, workoutId:string) {
  const db = database();
  const owned = await first<{id:string}>(db,'SELECT id FROM workouts WHERE id=? AND member_id=?',workoutId,member.id);
  if (!owned) throw new AuthError(404,'Scheda non disponibile.');
  await db.prepare(`UPDATE workout_shares SET revoked_at=?,snapshot_json='[]'
    WHERE workout_id=? AND owner_id=? AND revoked_at IS NULL`).bind(new Date().toISOString(), workoutId, member.id).run();
}

export function publicWorkoutShare(share: InternalWorkoutShare) {
  return {
    title: share.title,
    authorName: share.authorName,
    items: share.items.map(({exerciseId,name,machineName,sets,reps,weight,advanced})=>({
      name,machineName,sets,reps,weight,...(advanced?{advanced}:{}),...(exerciseId===WARMUP_EXERCISE_ID?{durationOnly:true}:{}),
    })),
  };
}
