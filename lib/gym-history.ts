import {z} from 'zod';
import {first, rows} from './gym-db';
import type {Entry, ExerciseHistorySummary, HistoryCursor, HistoryPage, HistorySummary} from './gym-types';

export const recentHistorySize = 100;
const pageSize = 50;
export const newestEntryOrder = 'performed_at DESC,created_at DESC,id DESC';
const visibleFields = `id,member_id,kind,duration,distance,speed,exercise_id,workout_id,workout_item_id,
  series_number,0 AS weight,reps,sets,'' AS note,performed_at,created_at`;
const activityOnly = " AND kind IN ('stretch','contraction','cardio','timed_set')";
const weightEntry = "kind='weight'";
export const legacyAnnotationMatchesEntry = `a.revision IS NULL AND a.item_id=e.workout_item_id
  AND a.weight=e.weight AND a.note=e.note
  AND unixepoch(a.updated_at,'subsec')-unixepoch(e.created_at,'subsec') BETWEEN 0 AND 0.0105`;

export function entriesForMember(own: boolean) {
  const fields = own ? '*' : visibleFields;
  return `SELECT ${fields} FROM entries WHERE member_id=?${own ? '' : activityOnly}`;
}

export function parseHistoryFilter(params: URLSearchParams) {
  const id = z.string().min(1).max(200);
  return z.object({
    exercise: id.optional(), workout: id.optional(),
    kind: z.enum(['all','weight','stretch','contraction','cardio','timed_set']).default('all'),
    after: z.object({date:z.iso.date(),created:id,id}).optional(),
  }).refine(filter => !!filter.exercise !== !!filter.workout).parse({
    exercise:params.get('exercise') ?? undefined,
    workout:params.get('workout') ?? undefined,
    kind:params.get('kind') ?? undefined,
    after:params.has('beforeDate') || params.has('beforeCreated') || params.has('beforeId')
      ? {date:params.get('beforeDate'),created:params.get('beforeCreated'),id:params.get('beforeId')}
      : undefined,
  });
}

export async function summarizeHistory(db: D1Database, memberId: string, own: boolean): Promise<HistorySummary> {
  const scope = `FROM entries WHERE member_id=?${own ? '' : activityOnly}`;
  const [byDay, byExercise] = await db.batch([
    db.prepare(`SELECT performed_at date,COUNT(*) registrations ${scope} GROUP BY performed_at ORDER BY performed_at DESC`).bind(memberId),
    db.prepare(`SELECT exercise_id id, COUNT(*) entryCount, MAX(performed_at) recent,
      ${own ? `MAX(CASE WHEN ${weightEntry} THEN weight END)` : 'NULL'} record,
      MAX(CASE WHEN kind='stretch' THEN duration END) stretch,
      MAX(CASE WHEN kind='contraction' THEN duration END) contraction,
      MAX(CASE WHEN kind='cardio' THEN duration END) cardio,
      MAX(CASE WHEN kind='cardio' THEN distance END) distance
      ${scope} GROUP BY exercise_id`).bind(memberId),
  ]);
  const days = byDay.results as HistorySummary['days'];
  const exercises = byExercise.results as ExerciseHistorySummary[];
  return {
    days, exercises, total: days.reduce((total,row) => total + row.registrations,0),
    recordedExerciseIds: exercises.map(row => row.id),
    recordExerciseIds: exercises.filter(row => row.record !== null).map(row => row.id),
  };
}

export async function readHistoryPage(db: D1Database, memberId: string, own: boolean, filter: ReturnType<typeof parseHistoryFilter>): Promise<Omit<HistoryPage,'record'>> {
  const scope = `${entriesForMember(own)} AND ${filter.exercise ? 'exercise_id=?' : 'workout_id=?'}`;
  const target = filter.exercise ?? filter.workout!;
  const byKind = filter.kind === 'all' ? '' : ' AND kind=?';
  const args = filter.kind === 'all' ? [memberId,target] : [memberId,target,filter.kind];
  const {after} = filter;
  const cursorClause = after ? ' AND (performed_at,created_at,id) < (?,?,?)' : '';
  const [page, count] = await Promise.all([
    rows<Entry>(db,`${scope}${byKind}${cursorClause} ORDER BY ${newestEntryOrder} LIMIT ?`,
      ...args, ...(after ? [after.date,after.created,after.id] : []), pageSize+1),
    after ? null : first<{total:number}>(db,`SELECT COUNT(*) total FROM (${scope}${byKind})`,...args),
  ]);
  const entries = page.slice(0,pageSize);
  const end = entries.at(-1);
  const next: HistoryCursor|null = end && page.length>pageSize ? {date:end.performed_at,created:end.created_at,id:end.id} : null;
  return {entries,next,...(count ? {total:count.total} : {})};
}

export async function bestExerciseEntry(db: D1Database, memberId: string, exerciseId: string) {
  return first<Entry>(db,`SELECT * FROM entries WHERE member_id=? AND exercise_id=? AND ${weightEntry}
    ORDER BY weight DESC,${newestEntryOrder} LIMIT 1`,memberId,exerciseId);
}

export async function exerciseChartSeries(db: D1Database, memberId: string, exerciseId: string, own: boolean) {
  const [weightDays,cardioEntries] = await Promise.all([
    own ? rows<{performed_at:string;weight:number}>(db,`
      SELECT performed_at,MAX(weight) weight FROM entries
      WHERE member_id=? AND exercise_id=? AND ${weightEntry} GROUP BY performed_at ORDER BY performed_at
    `,memberId,exerciseId) : [],
    rows<Entry>(db,`${entriesForMember(own)} AND exercise_id=? AND kind='cardio'
      ORDER BY ${newestEntryOrder} LIMIT ?`,memberId,exerciseId,recentHistorySize),
  ]);
  return {weightDays,cardioEntries};
}

export async function variantLoadHistory(db: D1Database, memberId: string, workoutId: string) {
  return rows<Entry>(db,`
    WITH eligible AS (
      SELECT e.*, ROW_NUMBER() OVER (
        PARTITION BY e.workout_item_id,e.exercise_id ORDER BY e.performed_at DESC,e.created_at DESC,e.id DESC
      ) AS position
      FROM entries e JOIN workouts w ON w.id=e.workout_id
      WHERE e.member_id=? AND e.workout_id=? AND e.kind='weight'
        AND COALESCE(e.series_step,0)=0
        AND w.member_id=e.member_id AND w.official=1 AND w.archived=0
        AND (coalesce(e.workout_item_id,'')='' OR EXISTS (
          SELECT 1 FROM workout_items i WHERE i.id=e.workout_item_id
            AND i.workout_id=e.workout_id AND i.exercise_id=e.exercise_id
        ))
    )
    SELECT * FROM eligible e WHERE position=1 OR EXISTS (
      SELECT 1 FROM annotations a JOIN workout_items i ON i.id=a.item_id
      WHERE a.member_id=e.member_id AND i.workout_id=e.workout_id
        AND (a.source_entry_id=e.id OR (${legacyAnnotationMatchesEntry}))
    )
    ORDER BY ${newestEntryOrder}`,memberId,workoutId);
}
