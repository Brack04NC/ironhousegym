import {addCalendarDays,romeDate} from './member-expiry';
import {defaultWorkoutReminderTime,reminderMinute} from './workout-calendar';
import {weekdayFromCalendarDate} from './workout-schedule';
import {pushSessionIsActive,pushVapid,sendReminder,type ReminderDevice} from './push-reminders';

const tickMinutes=2;
export const workoutReminderCron=`*/${tickMinutes} * * * *`;
const localTime=new Intl.DateTimeFormat('it-IT',{timeZone:'Europe/Rome',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
const tickMilliseconds=tickMinutes*60_000;
const graceMinutes=15;
const maxAttempts=3;
const maxPerTick=30;

type DueDevice=ReminderDevice&{workout_id:string;source_date:string;due_date:string};

export function workoutReminderWindows(time:number) {
  const date=romeDate(time);
  const minute=reminderMinute(localTime.format(time));
  const previous=localTime.format(time-tickMilliseconds);
  const springForward=date===romeDate(time-tickMilliseconds)&&minute-reminderMinute(previous)>tickMinutes;
  const cutoff=minute-graceMinutes-(springForward?60:0);
  const toTime=(minutes:number)=>String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
  return [
    {date,lower:toTime(Math.max(0,cutoff)),upper:toTime(minute)},
    ...(cutoff<0?[{date:addCalendarDays(date,-1),lower:toTime(1440+cutoff),upper:'23:59'}]:[]),
  ];
}

function candidates(time:number) {
  const windows=workoutReminderWindows(time);
  const next=workoutReminderWindows(time+tickMilliseconds);
  const params=windows.flatMap(({date,lower,upper})=>[
    date,1<<(weekdayFromCalendarDate(date)-1),lower,upper,next.find(window=>window.date===date)?.lower??'24:00',
  ]);
  const query=`WITH windows(due_date,day_mask,start_time,end_time,next_start) AS (
    VALUES ${windows.map(()=>'(?,?,?,?,?)').join(',')}
  ), planned(workout_id,source_date,due_date,chosen_time) AS (
    SELECT w.id,t.due_date,t.due_date,coalesce(source.reminder,o.time,a.time,?)
    FROM windows t JOIN workout_schedule r ON (r.weekday_mask & t.day_mask)<>0 JOIN workouts w ON w.id=r.workout_id
    LEFT JOIN workout_calendar_exceptions source ON source.workout_id=w.id AND source.source_date=t.due_date
    LEFT JOIN workout_reminder_overrides o ON o.workout_id=w.id
    LEFT JOIN workout_reminder_preferences a ON a.member_id=w.member_id
    WHERE w.archived=0 AND (source.source_date IS NULL OR source.target_date=t.due_date)
    UNION ALL
    SELECT w.id,x.source_date,x.target_date,coalesce(x.reminder,o.time,a.time,?)
    FROM windows t JOIN workout_calendar_exceptions x ON x.target_date=t.due_date JOIN workouts w ON w.id=x.workout_id
    LEFT JOIN workout_reminder_overrides o ON o.workout_id=w.id
    LEFT JOIN workout_reminder_preferences a ON a.member_id=w.member_id
    WHERE x.source_date<>x.target_date AND w.archived=0
  ), pending AS (
    SELECT p.endpoint,p.member_id,p.session_hash,p.auth,p.p256dh,p.morning,p.evening,c.workout_id,c.source_date,
      c.due_date,c.chosen_time,t.next_start,d.attempts,d.last_attempt,d.claim
    FROM planned c JOIN windows t ON c.due_date=t.due_date JOIN workouts w ON w.id=c.workout_id
    JOIN push_subscriptions p ON p.member_id=w.member_id JOIN members m ON m.id=w.member_id
    LEFT JOIN workout_reminder_dispatches d ON d.endpoint=p.endpoint AND d.workout_id=c.workout_id
      AND d.source_date=c.source_date AND d.due_date=c.due_date
    WHERE c.chosen_time<>'' AND c.chosen_time BETWEEN t.start_time AND t.end_time
      AND (d.endpoint IS NULL OR (d.session_hash=p.session_hash AND d.delivered=0))
      AND EXISTS(SELECT 1 FROM workout_items i WHERE i.workout_id=w.id)
      AND NOT EXISTS (SELECT 1 FROM workout_sessions s
        WHERE s.workout_id=w.id AND s.member_id=w.member_id AND s.occurrence_date=c.source_date)
      AND m.status='active' AND m.app_access_blocked=0 AND p.workout_reminders=1 AND ${pushSessionIsActive}
  ) `;
  return {query,params:[...params,defaultWorkoutReminderTime,defaultWorkoutReminderTime]};
}

export async function dispatchWorkoutReminders(env:Cloudflare.Env,time:number) {
  const db=env.DB;
  const vapid=pushVapid(env);
  if(!db||!vapid||env.AUTH_MODE!=='standalone')return;
  const {query,params}=candidates(time);
  const claim=crypto.randomUUID();
  const tick=Math.floor(time/tickMilliseconds);
  // One atomic reservation for both calendar dates, including overlapping cron invocations.
  // Never-attempted devices come first, followed by retries waiting the longest.
  await db.prepare(query+`INSERT INTO workout_reminder_dispatches
    (endpoint,workout_id,source_date,due_date,claim,session_hash,last_attempt,attempts,delivered)
    SELECT endpoint,workout_id,source_date,due_date,?,session_hash,?,1,0 FROM pending
    WHERE last_attempt IS NULL OR (attempts<? AND last_attempt<?)
    ORDER BY last_attempt,due_date,chosen_time,endpoint,workout_id,source_date
    LIMIT max(0,?-(SELECT count(*) FROM workout_reminder_dispatches WHERE last_attempt=?))
    ON CONFLICT(endpoint,workout_id,source_date,due_date) DO UPDATE SET
      claim=excluded.claim,last_attempt=excluded.last_attempt,attempts=workout_reminder_dispatches.attempts+1
    WHERE delivered=0 AND session_hash=excluded.session_hash AND last_attempt<excluded.last_attempt AND attempts<?`)
    .bind(...params,claim,tick,maxAttempts,tick,maxPerTick,tick,maxAttempts).run();
  const {results}=await db.prepare(query+'SELECT * FROM pending WHERE claim=?').bind(...params,claim).all<DueDevice>();
  const outcomes={sent:0,gone:0,retry:0};
  for(let i=0;i<results.length;i+=5){
    const changes=await Promise.all(results.slice(i,i+5).map(async device=>{
      const key=new TextEncoder().encode(JSON.stringify([device.workout_id,device.source_date,device.due_date]));
      const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',key));
      const tag=Array.from(digest.slice(0,10),byte=>byte.toString(16).padStart(2,'0')).join('');
      const status=await sendReminder(device,{kind:'workout',tag:'iron-reminder-workout-'+tag,topic:'workout-'+tag,
        title:'Allenamento in programma',body:'Apri il calendario di Iron House per vedere la tua scheda.'},vapid);
      outcomes[status]++;
      if(status==='gone')return db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND session_hash=? AND auth=?')
        .bind(device.endpoint,device.session_hash,device.auth);
      if(status==='sent')return db.prepare(`UPDATE workout_reminder_dispatches SET delivered=1
        WHERE endpoint=? AND workout_id=? AND source_date=? AND due_date=? AND claim=? AND session_hash=?`)
        .bind(device.endpoint,device.workout_id,device.source_date,device.due_date,claim,device.session_hash);
    }));
    const writes=changes.filter(statement=>statement!==undefined);
    if(writes.length)await db.batch(writes);
  }
  const remaining=await db.prepare(query+`SELECT
    count(*) FILTER (WHERE coalesce(attempts,0)<? AND chosen_time>=next_start) AS backlog,
    count(*) FILTER (WHERE coalesce(attempts,0)<? AND chosen_time<next_start) AS expired,
    count(*) FILTER (WHERE attempts>=? AND claim=?) AS exhausted FROM pending`)
    .bind(...params,maxAttempts,maxAttempts,maxAttempts,claim).first<{backlog:number;expired:number;exhausted:number}>();
  const summary={event:'iron.workout-reminders.dispatch',date:romeDate(time),...outcomes,...remaining};
  if(remaining?.expired||remaining?.exhausted)console.warn(summary);
  else if(results.length||remaining?.backlog)console.info(summary);
  if(Math.floor(time/60_000)%60===0)await db.prepare('DELETE FROM workout_reminder_dispatches WHERE due_date<?')
    .bind(addCalendarDays(romeDate(time),-7)).run();
  return summary;
}
