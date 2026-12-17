import {addCalendarDays,romeDate} from './member-expiry';
import {defaultWorkoutReminderTime,reminderMinute} from './workout-calendar';
import {weekdayFromCalendarDate} from './workout-schedule';
import {pushSessionIsActive,pushVapid,sendReminder,type ReminderDevice} from './push-reminders';

export const workoutReminderCron='*/5 * * * *';
const localTime=new Intl.DateTimeFormat('it-IT',{timeZone:'Europe/Rome',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
const tickMilliseconds=5*60_000;
const graceMinutes=15;

type DueDevice=ReminderDevice&{workout_id:string;source_date:string};
function candidateQuery() {
  return `WITH planned(workout_id,source_date,chosen_time) AS (
    SELECT w.id,?,coalesce(source.reminder,o.time,a.time,?)
    FROM workouts w JOIN workout_schedule r ON r.workout_id=w.id
    LEFT JOIN workout_calendar_exceptions source ON source.workout_id=w.id AND source.source_date=?
    LEFT JOIN workout_reminder_overrides o ON o.workout_id=w.id
    LEFT JOIN workout_reminder_preferences a ON a.member_id=w.member_id
    WHERE w.archived=0 AND (r.weekday_mask & ?)<>0 AND (source.source_date IS NULL OR source.target_date=?)
    UNION ALL
    SELECT w.id,x.source_date,coalesce(x.reminder,o.time,a.time,?)
    FROM workout_calendar_exceptions x JOIN workouts w ON w.id=x.workout_id
    LEFT JOIN workout_reminder_overrides o ON o.workout_id=w.id
    LEFT JOIN workout_reminder_preferences a ON a.member_id=w.member_id
    WHERE x.target_date=? AND x.source_date<>x.target_date AND w.archived=0
  ), due AS (
    SELECT p.endpoint,p.member_id,p.session_hash,p.auth,p.p256dh,p.morning,p.evening,c.workout_id,c.source_date
    FROM planned c JOIN workouts w ON w.id=c.workout_id
    JOIN push_subscriptions p ON p.member_id=w.member_id JOIN members m ON m.id=w.member_id
    WHERE c.chosen_time<>'' AND c.chosen_time BETWEEN ? AND ?
      AND EXISTS(SELECT 1 FROM workout_items i WHERE i.workout_id=w.id)
      AND NOT EXISTS (SELECT 1 FROM workout_sessions s
        WHERE s.workout_id=w.id AND s.member_id=w.member_id AND s.occurrence_date=c.source_date)
      AND m.status='active' AND m.app_access_blocked=0 AND p.workout_reminders=1 AND ${pushSessionIsActive}
  )`;
}

export function workoutReminderWindows(time:number) {
  const date=romeDate(time);
  const minute=reminderMinute(localTime.format(time));
  const previous=localTime.format(time-tickMilliseconds);
  const springForward=date===romeDate(time-tickMilliseconds)&&minute-reminderMinute(previous)>5;
  const cutoff=minute-graceMinutes-(springForward?60:0);
  const toTime=(minutes:number)=>String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
  return [
    {date,lower:toTime(Math.max(0,cutoff)),upper:toTime(minute)},
    ...(cutoff<0?[{date:addCalendarDays(date,-1),lower:toTime(1440+cutoff),upper:'23:59'}]:[]),
  ];
}

export async function dispatchWorkoutReminders(env:Cloudflare.Env,time:number) {
  const db=env.DB;
  const vapid=pushVapid(env);
  if(!db||!vapid||env.AUTH_MODE!=='standalone')return;
  for(const {date,lower,upper} of workoutReminderWindows(time)) {
    const claim=crypto.randomUUID();
    const dayMask=1<<(weekdayFromCalendarDate(date)-1);
    const params=[date,defaultWorkoutReminderTime,date,dayMask,date,defaultWorkoutReminderTime,date,lower,upper];
    await db.prepare(candidateQuery()+`INSERT OR IGNORE INTO workout_reminder_dispatches (endpoint,workout_id,source_date,due_date,claim)
      SELECT d.endpoint,d.workout_id,d.source_date,?,? FROM due d
      WHERE NOT EXISTS (SELECT 1 FROM workout_reminder_dispatches existing
        WHERE existing.endpoint=d.endpoint AND existing.workout_id=d.workout_id AND existing.source_date=d.source_date AND existing.due_date=?)
      ORDER BY d.endpoint,d.workout_id,d.source_date LIMIT 30`).bind(...params,date,claim,date).run();
    const {results}=await db.prepare(candidateQuery()+`SELECT d.* FROM due d JOIN workout_reminder_dispatches a
      ON a.endpoint=d.endpoint AND a.workout_id=d.workout_id AND a.source_date=d.source_date AND a.due_date=? AND a.claim=?`)
      .bind(...params,date,claim).all<DueDevice>();
    const outcomes={sent:0,gone:0,retry:0};
    for(let i=0;i<results.length;i+=5)await Promise.all(results.slice(i,i+5).map(async device=>{
      const key=new TextEncoder().encode(JSON.stringify([device.workout_id,device.source_date,date]));
      const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',key));
      const tag=Array.from(digest.slice(0,10),byte=>byte.toString(16).padStart(2,'0')).join('');
      const status=await sendReminder(device,{kind:'workout',tag:'iron-reminder-workout-'+tag,topic:'workout-'+tag,
        title:'Allenamento in programma',body:'Apri il calendario di Iron House per vedere la tua scheda.'},vapid);
      outcomes[status]++;
      if(status==='gone')await db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND session_hash=? AND auth=?')
        .bind(device.endpoint,device.session_hash,device.auth).run();
      if(status==='retry')await db.prepare(`DELETE FROM workout_reminder_dispatches
        WHERE endpoint=? AND workout_id=? AND source_date=? AND due_date=? AND claim=?`)
        .bind(device.endpoint,device.workout_id,device.source_date,date,claim).run();
    }));
    if(results.length)console.info({event:'iron.workout-reminders.dispatch',date,...outcomes});
  }
  // Old claims only need to cover the possible retry window.
  if(Math.floor(time/60_000)%60===0)await db.prepare('DELETE FROM workout_reminder_dispatches WHERE due_date<?')
    .bind(addCalendarDays(romeDate(time),-7)).run();
}
