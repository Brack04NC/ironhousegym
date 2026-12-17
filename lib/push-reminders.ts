import {buildPushPayload} from '@block65/webcrypto-web-push';
import {activeStaffSql} from './staff-roles';

const rome = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', hourCycle: 'h23', weekday: 'short',
});

const morningMessages: Record<string, string> = {
  Mon: 'Scegli un obiettivo piccolo e concreto per questa settimana.',
  Tue: 'Comincia con il riscaldamento. Poi concentrati sulla prima serie.',
  Wed: 'Hai poco tempo? Anche una sessione breve può trovare spazio nella tua giornata.',
  Thu: 'Oggi cura il movimento e prenditi il tempo per recuperare tra le serie.',
  Fri: 'Ripensa a un esercizio che hai migliorato questa settimana. Il progresso si costruisce così.',
  Sat: 'Scegli come muoverti oggi. Una camminata o la tua scheda, secondo le energie che hai.',
  Sun: 'Prenditi un momento per scegliere quando allenarti la prossima settimana.',
};
export const testReminder = {
  kind: 'test',
  title: 'Notifiche Iron House',
  body: 'Questo dispositivo è pronto a ricevere i promemoria.',
  tag: 'iron-reminder-test',
} as const;

export function scheduledReminder(time: number) {
  const values = rome.formatToParts(time);
  const part = (type: Intl.DateTimeFormatPartTypes) => values.find(value => value.type === type)?.value ?? '';
  const hour = part('hour');
  if (hour !== '08' && hour !== '22') return null;
  const kind = hour === '08' ? 'morning' : 'evening';
  const date = [part('year'), part('month'), part('day')].join('-');
  return {
    kind, date, tag: 'iron-reminder-' + kind + '-' + date,
    title: kind === 'morning' ? 'Buongiorno da Iron House' : 'È ora di recuperare',
    body: kind === 'morning' ? morningMessages[part('weekday')] : 'Chiudi la giornata con calma. Il riposo fa parte dell’allenamento.',
  } as const;
}

export function validPushEndpoint(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    const provider = (host === 'fcm.googleapis.com' && url.pathname.startsWith('/fcm/send/')) ||
      host === 'updates.push.services.mozilla.com' || host === 'web.push.apple.com' ||
      host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com');
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash &&
      provider && url.pathname.length > 1 && value.length <= 2048;
  } catch {
    return false;
  }
}

export function pushVapid(env: Pick<Cloudflare.Env,'PUBLIC_APP_URL'|'WEB_PUSH_PUBLIC_KEY'|'WEB_PUSH_PRIVATE_KEY'|'WEB_PUSH_SUBJECT'>) {
  const publicKey = env.WEB_PUSH_PUBLIC_KEY?.trim();
  const privateKey = env.WEB_PUSH_PRIVATE_KEY?.trim();
  const subject = env.WEB_PUSH_SUBJECT?.trim() || env.PUBLIC_APP_URL?.trim();
  if (!publicKey?.match(/^B[A-Za-z0-9_-]{86}$/) || !privateKey?.match(/^[A-Za-z0-9_-]{43}$/) ||
    !subject?.match(/^(https:\/\/[^\s]+|mailto:[^@\s]+@[^@\s]+)$/)) return null;
  return {publicKey, privateKey, subject};
}

export type ReminderDevice = {
  endpoint: string;
  member_id: string;
  session_hash: string;
  auth: string;
  p256dh: string;
  morning: number;
  evening: number;
};
const inviteRequestNotice = {kind: 'invite-requests'} as const;
type WorkoutReminder = {kind:'workout'; title:string; body:string; tag:string; topic:string};
type Reminder = WorkoutReminder | (Omit<WorkoutReminder,'kind'>&{kind:'gym-announcement'})
  | typeof testReminder | NonNullable<ReturnType<typeof scheduledReminder>> | typeof inviteRequestNotice;
type Vapid = NonNullable<ReturnType<typeof pushVapid>>;

export async function sendReminder(device: ReminderDevice, message: Reminder, vapid: Vapid) {
  if (!validPushEndpoint(device.endpoint)) return 'gone';
  try {
    const payload = await buildPushPayload({
      data: message.kind === 'invite-requests' ? {type: 'IRON_INVITE_REQUEST'} :
        {type: 'IRON_REMINDER', title: message.title, body: message.body, tag: message.tag},
      options: {ttl: message.kind === 'test' ? 120 : message.kind === 'workout' ? 900 : 3600,
        urgency: 'normal', topic: 'topic' in message ? message.topic : 'iron-' + message.kind},
    }, {endpoint: device.endpoint, expirationTime: null, keys: {auth: device.auth, p256dh: device.p256dh}}, vapid);
    const response = await fetch(device.endpoint, {...payload, redirect: 'error', signal: AbortSignal.timeout(6000)});
    await response.body?.cancel();
    return response.ok ? 'sent' : response.status === 404 || response.status === 410 ? 'gone' : 'retry';
  } catch {
    return 'retry';
  }
}

export const pushSessionIsActive = `EXISTS (
  SELECT 1 FROM google_sessions s
  WHERE s.token_hash=p.session_hash AND s.member_id=p.member_id AND s.expires_at>unixepoch()
)`;

export async function removeInactivePushSubscriptions(db: D1Database) {
  await db.prepare(`DELETE FROM push_subscriptions AS p WHERE NOT ${pushSessionIsActive}`).run();
}

export async function notifyAdminInviteRequests(env: Cloudflare.Env) {
  const db = env.DB;
  const vapid = pushVapid(env);
  if (!db || !vapid || env.AUTH_MODE !== 'standalone') return;
  const {results} = await db.prepare(`
    SELECT p.endpoint,p.member_id,p.session_hash,p.auth,p.p256dh,p.morning,p.evening
    FROM push_subscriptions p JOIN members m ON m.id=p.member_id
    WHERE ${activeStaffSql('m','members')} AND p.invite_requests=1 AND ${pushSessionIsActive}
  `).all<ReminderDevice>();
  const expired: D1PreparedStatement[] = [];
  for (let index = 0; index < results.length; index += 5) {
    await Promise.all(results.slice(index, index + 5).map(async device => {
      if (await sendReminder(device, inviteRequestNotice, vapid) === 'gone') {
        expired.push(db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND session_hash=? AND auth=?')
          .bind(device.endpoint, device.session_hash, device.auth));
      }
    }));
  }
  if (expired.length) await db.batch(expired);
}

export async function dispatchReminders(env: Cloudflare.Env, time: number) {
  const db = env.DB;
  const reminder = scheduledReminder(time);
  const vapid = pushVapid(env);
  if (!db || !reminder || !vapid || env.AUTH_MODE !== 'standalone') return;
  const {kind, date} = reminder;
  const delivered = kind === 'morning' ? 'morning_date' : 'evening_date';
  const attempt = Math.floor(time / 300_000);
  // One atomic claim per five-minute tick. Earlier attempts go to the back of the queue.
  const result = await db.prepare(`
    UPDATE push_subscriptions SET last_attempt=?
    WHERE endpoint IN (
      SELECT p.endpoint FROM push_subscriptions p JOIN members m ON m.id=p.member_id
      WHERE m.status='active' AND m.app_access_blocked=0 AND p.${kind}=1 AND ${pushSessionIsActive}
        AND coalesce(p.${delivered},'')<? AND p.last_attempt<?
      ORDER BY p.last_attempt,p.endpoint LIMIT 30
    ) RETURNING endpoint,member_id,session_hash,auth,p256dh,morning,evening
  `).bind(attempt, date, attempt).all<ReminderDevice>();
  const writes: D1PreparedStatement[] = [];
  const counts = {sent:0, gone:0, retry:0};
  for (let index = 0; index < result.results.length; index += 5) {
    await Promise.all(result.results.slice(index,index + 5).map(async device => {
      const status = await sendReminder(device, reminder, vapid);
      counts[status]++;
      if (status === 'retry') return;
      const statement = status === 'gone' ? 'DELETE FROM push_subscriptions'
        : `UPDATE push_subscriptions SET ${delivered}=?`;
      const args = status === 'sent' ? [date] : [];
      writes.push(db.prepare(statement + ' WHERE endpoint=? AND session_hash=? AND last_attempt=?')
        .bind(...args, device.endpoint, device.session_hash, attempt));
    }));
  }
  if (writes.length) await db.batch(writes);
  const remaining = await db.prepare(`
    SELECT COUNT(*) AS count FROM push_subscriptions p JOIN members m ON m.id=p.member_id
    WHERE m.status='active' AND m.app_access_blocked=0 AND p.${kind}=1 AND ${pushSessionIsActive}
      AND coalesce(p.${delivered},'')<?
  `).bind(date).first<{count:number}>();
  const backlog = remaining?.count ?? 0;
  const lastTick = Math.floor(time / 60_000) % 60 === 55;
  const summary = {event:'iron.reminders.dispatch',kind,scheduledAt:new Date(time).toISOString(),
    attempted:result.results.length,...counts,backlog,lastTick};
  if((lastTick&&backlog)||counts.retry)console.warn(summary);
  else console.info(summary);
}
