import { romeDate } from './member-expiry';
import { pushSessionIsActive, pushVapid, sendReminder, type ReminderDevice } from './push-reminders';

type Delivery=ReminderDevice&{announcement_id:string};

export async function dispatchGymAnnouncements(env:Cloudflare.Env,time:number) {
 const db=env.DB,vapid=pushVapid(env);
 if(!db||!vapid||env.AUTH_MODE!=='standalone')return;
 const day=romeDate(time),attempt=Math.floor(time/300_000);
 const after=new Date(time-86_400_000).toISOString();
 const available=`n.archived_at IS NULL AND n.notify_at IS NOT NULL AND n.starts_on<=?
  AND (n.ends_on IS NULL OR n.ends_on>=?) AND (n.starts_on=? OR n.notify_at>=?)`;
 const subscribed=`p.gym_announcements=1 AND m.status='active' AND m.app_access_blocked=0 AND ${pushSessionIsActive}`;
 const period=[day,day,day,after];
 const {results}=await db.prepare(`SELECT n.id AS announcement_id,p.endpoint,p.member_id,p.session_hash,p.auth,p.p256dh,p.morning,p.evening
  FROM gym_announcements n CROSS JOIN push_subscriptions p JOIN members m ON m.id=p.member_id
  LEFT JOIN gym_announcement_push d ON d.announcement_id=n.id AND d.endpoint=p.endpoint
  WHERE ${available} AND ${subscribed}
   AND (d.announcement_id IS NULL OR (d.session_hash=p.session_hash AND d.delivered=0 AND d.attempts<3 AND d.last_attempt<?))
  ORDER BY (d.last_attempt IS NOT NULL),d.last_attempt,n.created_at,p.endpoint LIMIT 20`).bind(...period,attempt).all<Delivery>();
 for(let index=0;index<results.length;index+=5){
  await Promise.all(results.slice(index,index+5).map(async item=>{
   const claimed=await db.prepare(`INSERT INTO gym_announcement_push (announcement_id,endpoint,session_hash,last_attempt)
    SELECT n.id,p.endpoint,p.session_hash,? FROM gym_announcements n JOIN push_subscriptions p ON p.endpoint=?
    JOIN members m ON m.id=p.member_id WHERE n.id=? AND p.session_hash=? AND ${available} AND ${subscribed}
    ON CONFLICT(announcement_id,endpoint) DO UPDATE SET last_attempt=excluded.last_attempt,attempts=attempts+1
    WHERE gym_announcement_push.session_hash=excluded.session_hash
     AND gym_announcement_push.delivered=0 AND gym_announcement_push.attempts<3 AND gym_announcement_push.last_attempt<excluded.last_attempt`)
    .bind(attempt,item.endpoint,item.announcement_id,item.session_hash,...period).run();
   if(!claimed.meta.changes)return;
   const result=await sendReminder(item,{kind:'gym-announcement',title:'Iron House Gym',
    body:'C’è una nuova comunicazione della palestra.',tag:'iron-reminder-announcement-'+item.announcement_id,
    topic:item.announcement_id.replaceAll('-','')},vapid);
   if(result==='sent'){
    await db.prepare(`UPDATE gym_announcement_push SET delivered=1 WHERE announcement_id=? AND endpoint=?
     AND session_hash=? AND last_attempt=?`).bind(item.announcement_id,item.endpoint,item.session_hash,attempt).run();
   }else if(result==='gone'){
    await db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND session_hash=? AND auth=?')
     .bind(item.endpoint,item.session_hash,item.auth).run();
   }
  }));
 }
}
