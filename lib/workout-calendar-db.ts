import {z} from 'zod';
import {first,rows} from './gym-db';
import {saveGymOperation} from './gym-operation';
import {addCalendarDays,romeDate} from './member-expiry';
import {romeDayStart} from './training-insights';
import {calendarChangeSchema,calendarReminderOverride,calendarReminderTime,defaultWorkoutReminderTime,projectedException,
  type CalendarException,type CalendarPeriod,type CalendarSession,type WorkoutCalendarState,type WorkoutReminderSettings} from './workout-calendar';

const calendarColumns='x.workout_id AS workoutId,x.source_date AS sourceDate,x.target_date AS targetDate,x.reminder,x.revision';
const snapshotDays=100;
const visibleSince=()=>addCalendarDays(romeDate(),-snapshotDays);
const currentAthlete=`EXISTS (SELECT 1 FROM members a WHERE a.id=w.member_id AND a.status='active' AND a.app_access_blocked=0)`;

export async function readWorkoutCalendar(db:D1Database,memberId:string):Promise<WorkoutCalendarState> {
  const earliestDate=visibleSince();
  const bound=addCalendarDays(earliestDate,-1)+'T00:00:00.000Z';
  const [exceptions, periods] = await Promise.all([
    rows<CalendarException>(db,`SELECT ${calendarColumns} FROM workout_calendar_exceptions x JOIN workouts w ON w.id=x.workout_id
      WHERE w.member_id=? AND (x.source_date>=? OR x.target_date>=?)`,memberId,earliestDate,earliestDate),
    rows<CalendarPeriod>(db,`SELECT p.workout_id AS workoutId,p.revision,p.since,p.weekday_mask AS weekdayMask
      FROM workout_schedule_periods p JOIN workouts w ON w.id=p.workout_id
      WHERE w.member_id=? AND (p.since>=? OR p.revision=(SELECT max(prior.revision) FROM workout_schedule_periods prior
        WHERE prior.workout_id=p.workout_id AND prior.since<?))`,memberId,bound,bound),
  ]);
  return {exceptions,periods:periods.map(period=>({...period,since:romeDate(new Date(period.since))})),earliestDate};
}

export async function readCalendarSessions(db:D1Database,memberId:string):Promise<CalendarSession[]> {
  return rows<CalendarSession>(db,`SELECT id,workout_id AS workoutId,title,occurrence_date AS occurrenceDate,
    started_at AS startedAt,status FROM workout_sessions
    WHERE member_id=? AND (started_at>=? OR status='in_progress')
    ORDER BY started_at DESC LIMIT 1000`,memberId,addCalendarDays(visibleSince(),-1));
}

function calendarReply(data:unknown,status=200) {
  return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}

export function changeWorkoutOccurrence(db:D1Database,memberId:string,operationId:string,body:unknown) {
  const p=calendarChangeSchema.parse(body);
  const today=romeDate();
  return saveGymOperation(db,memberId,operationId,'workout-occurrence',p,async commit=>{
    const restoring=p.targetDate===p.sourceDate;
    if(p.targetDate!==null&&!restoring&&p.targetDate<today) {
      return calendarReply({error:'Scegli una nuova data da oggi in poi.',code:'calendar_occurrence_unavailable'},400);
    }
    // A queued move may arrive after midnight. Check the original slot
    // against the same end-of-day schedule used by the Italian calendar.
    const historical=p.sourceDate<today;
    const mask=historical?`(SELECT p.weekday_mask FROM workout_schedule_periods p
      WHERE p.workout_id=w.id AND p.since<? ORDER BY p.since DESC,p.revision DESC LIMIT 1)`:'r.weekday_mask';
    const periodEnd=historical?[romeDayStart(addCalendarDays(p.sourceDate,1))]:[];
    const weekdayShift="((CAST(strftime('%w',?) AS INTEGER)+6)%7)";
    const mutationId=crypto.randomUUID();
    const occurrence=projectedException(p);
    const statement=db.prepare(`INSERT INTO workout_calendar_exceptions (workout_id,source_date,target_date,reminder,revision,mutation_id)
      SELECT w.id,?,?,?,?,? FROM workouts w
      LEFT JOIN workout_schedule r ON r.workout_id=w.id
      LEFT JOIN workout_calendar_exceptions x ON x.workout_id=w.id AND x.source_date=?
      WHERE w.id=? AND w.member_id=? AND w.archived=0 AND ${currentAthlete}
        AND x.revision IS ?
        AND (x.workout_id IS NOT NULL OR (${mask} & (1 << ${weekdayShift}))<>0)
        AND EXISTS(SELECT 1 FROM workout_items i WHERE i.workout_id=w.id)
        AND NOT EXISTS (SELECT 1 FROM workout_sessions s
          WHERE s.workout_id=w.id AND s.member_id=w.member_id AND s.occurrence_date=?)
      ON CONFLICT(workout_id,source_date) DO UPDATE SET target_date=excluded.target_date,
        reminder=excluded.reminder,revision=excluded.revision,mutation_id=excluded.mutation_id`)
      .bind(p.sourceDate,p.targetDate,p.reminder,occurrence.revision,mutationId,p.sourceDate,p.workoutId,memberId,
        p.expectedRevision,...periodEnd,p.sourceDate,p.sourceDate);
    return commit([statement],{ok:true,id:p.workoutId,occurrence},200,{
      occurrenceWorkoutId:p.workoutId,sourceDate:p.sourceDate,mutationId,
      onConflict:async ()=>{
        const remote=await first<CalendarException>(db,`SELECT ${calendarColumns}
          FROM workout_calendar_exceptions x JOIN workouts w ON w.id=x.workout_id WHERE w.member_id=? AND x.workout_id=? AND x.source_date=?`,
          memberId,p.workoutId,p.sourceDate);
        if((remote?.revision??null)!==p.expectedRevision)return calendarReply({
          error:'Questa data è stata modificata su un altro dispositivo.',code:'calendar_occurrence_conflict',occurrence:remote??null,
        },409);
        return calendarReply({error:'L’allenamento è già iniziato o la data non è più disponibile.',code:'calendar_occurrence_unavailable'},409);
      },
    });
  });
}

export async function readWorkoutReminderSettings(db:D1Database,memberId:string):Promise<WorkoutReminderSettings> {
  const [defaultTime,overrides]=await Promise.all([
    first<{time:string}>(db,'SELECT time FROM workout_reminder_preferences WHERE member_id=?',memberId),
    rows<{id:string;time:string}>(db,`SELECT w.id,r.time FROM workout_reminder_overrides r JOIN workouts w ON w.id=r.workout_id
      WHERE w.member_id=? AND w.archived=0`,memberId),
  ]);
  return {time:defaultTime?.time??defaultWorkoutReminderTime,workouts:Object.fromEntries(overrides.map(r=>[r.id,r.time]))};
}

export async function saveWorkoutReminderSettings(db:D1Database,memberId:string,body:unknown) {
  const p=z.union([
    z.object({scope:z.literal('account'),time:calendarReminderTime}),
    z.object({scope:z.literal('workout'),workoutId:z.string().min(1).max(200),time:calendarReminderOverride}),
  ]).parse(body);
  if(p.scope==='account') {
    await db.prepare(`INSERT INTO workout_reminder_preferences (member_id,time) VALUES (?,?)
      ON CONFLICT(member_id) DO UPDATE SET time=excluded.time`).bind(memberId,p.time).run();
  } else {
    const active=await first(db,`SELECT w.id FROM workouts w
      WHERE w.id=? AND w.member_id=? AND w.archived=0 AND ${currentAthlete}`,p.workoutId,memberId);
    if(!active)return calendarReply({error:'Scegli una tua scheda attiva.'},404);
    if(p.time===null) {
      await db.prepare(`DELETE FROM workout_reminder_overrides WHERE workout_id IN (
        SELECT w.id FROM workouts w WHERE w.id=? AND w.member_id=? AND ${currentAthlete})`).bind(p.workoutId,memberId).run();
    } else {
      await db.prepare(`INSERT INTO workout_reminder_overrides (workout_id,time)
        SELECT w.id,? FROM workouts w WHERE w.id=? AND w.member_id=? AND w.archived=0 AND ${currentAthlete}
        ON CONFLICT(workout_id) DO UPDATE SET time=excluded.time`).bind(p.time,p.workoutId,memberId).run();
    }
  }
  return calendarReply({ok:true,id:p.scope==='workout'?p.workoutId:memberId,...await readWorkoutReminderSettings(db,memberId)});
}
