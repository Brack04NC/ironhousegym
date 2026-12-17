import {env} from 'cloudflare:workers';
import {z} from 'zod';
import {database} from '@/lib/gym-db';
import {readLimitedJson} from '@/lib/auth-request';
import {AuthError, authReply, cookieValue, GOOGLE_SESSION_COOKIE, hash, requireGymIdentity, requireSameOrigin} from '@/lib/gym-auth';
import {pushSessionIsActive, pushVapid, sendReminder, testReminder, validPushEndpoint, type ReminderDevice} from '@/lib/push-reminders';
import {activeStaffSql,staffRoleSql} from '@/lib/staff-roles';

export const dynamic = 'force-dynamic';
const endpoint = z.string().max(2048).refine(validPushEndpoint);
const input = z.discriminatedUnion('action', [
  z.object({action: z.enum(['status','disable','test']), endpoint}),
  z.object({
    action: z.literal('enable'), endpoint, morning: z.boolean(), evening: z.boolean(), inviteRequests: z.boolean().optional(), workoutReminders:z.boolean().optional(),
    gymAnnouncements:z.boolean().optional(),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/), p256dh: z.string().regex(/^B[A-Za-z0-9_-]{86}$/),
  }),
]);

export async function GET(req: Request) {
  try {
    await requireGymIdentity(req.headers);
    const vapid = env.AUTH_MODE === 'standalone' && pushVapid(env);
    return authReply({publicKey: vapid ? vapid.publicKey : null, inviteRequestsSupported: true, workoutRemindersSupported:true});
  } catch (error) {
    return failure(error);
  }
}

function failure(error: unknown) {
  if (error instanceof AuthError) return authReply({error: error.message, code: error.code}, error.status);
  if (error instanceof z.ZodError || error instanceof SyntaxError) {
    return authReply({error: 'Sottoscrizione alle notifiche non valida o servizio push non supportato.'}, 400);
  }
  return authReply({error: 'Impossibile completare l’operazione sulle notifiche. Riprova.'}, 503);
}

export async function POST(req: Request) {
  try {
    requireSameOrigin(req);
    const identity = await requireGymIdentity(req.headers);
    const token = cookieValue(req.headers, GOOGLE_SESSION_COOKIE);
    const member = identity.memberId;
    if (!member || !token || env.AUTH_MODE !== 'standalone') throw new AuthError(403, 'Accedi con Google o con la tua password per gestire le notifiche.');
    const db = database();
    const body = input.parse(await readLimitedJson(req, 4096));
    if (body.action === 'disable') {
      await db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND member_id=?').bind(body.endpoint, member).run();
      return authReply({ok: true});
    }
    const sessionHash = await hash(token);
    if (body.action === 'status') {
      const row = await db.prepare(`SELECT ${staffRoleSql('m','members')} AS manages_members,p.morning,p.evening,p.invite_requests,p.workout_reminders,p.gym_announcements FROM members m
        LEFT JOIN push_subscriptions p ON p.member_id=m.id AND p.endpoint=? AND p.session_hash=?
        WHERE m.id=? AND m.status='active' AND m.app_access_blocked=0`)
        .bind(body.endpoint, sessionHash, member).first<{manages_members:number;morning:number;evening:number;invite_requests:number;workout_reminders:number;gym_announcements:number}>();
      return authReply({morning: !!row?.morning, evening: !!row?.evening,
        ...(row?.workout_reminders?{workoutReminders:true}:{}),
        ...(row?.gym_announcements?{gymAnnouncements:true}:{}),
        ...(row?.manages_members ? {inviteRequests: !!row.invite_requests} : {})});
    }
    const vapid = pushVapid(env);
    if (!vapid) throw new AuthError(503, 'Le notifiche programmate devono ancora essere configurate dalla palestra.');
    if (body.action === 'enable') {
      if (!body.morning && !body.evening && !body.inviteRequests && !body.workoutReminders && !body.gymAnnouncements) throw new AuthError(400, 'Scegli almeno una notifica.');
      if (body.inviteRequests && !await db.prepare(`SELECT 1 FROM members m WHERE m.id=? AND ${activeStaffSql('m','members')}`).bind(member).first()) {
        throw new AuthError(403, 'Solo un amministratore attivo può ricevere avvisi sulle richieste di invito.');
      }
      const [, result] = await db.batch([
        db.prepare(`DELETE FROM push_subscriptions AS p WHERE endpoint=? AND NOT ${pushSessionIsActive}`).bind(body.endpoint),
        db.prepare(`
        INSERT INTO push_subscriptions (endpoint,member_id,session_hash,auth,p256dh,morning,evening,invite_requests,workout_reminders,gym_announcements)
        SELECT ?,?,?,?,?,?,?,?,?,? WHERE
          EXISTS (SELECT 1 FROM google_sessions s JOIN members m ON m.id=s.member_id
            WHERE s.token_hash=? AND s.member_id=? AND s.expires_at>unixepoch() AND m.status='active' AND m.app_access_blocked=0 AND (?=0 OR ${staffRoleSql('m','members')}))
          AND (EXISTS (SELECT 1 FROM push_subscriptions WHERE endpoint=? AND member_id=?)
           OR (SELECT COUNT(*) FROM push_subscriptions p WHERE p.member_id=? AND ${pushSessionIsActive})<8)
        ON CONFLICT(endpoint) DO UPDATE SET
          session_hash=excluded.session_hash,auth=excluded.auth,p256dh=excluded.p256dh,
          morning=excluded.morning,evening=excluded.evening,
          invite_requests=coalesce(?, CASE WHEN push_subscriptions.session_hash=excluded.session_hash
            THEN push_subscriptions.invite_requests ELSE 0 END),
          workout_reminders=coalesce(?, CASE WHEN push_subscriptions.session_hash=excluded.session_hash
            THEN push_subscriptions.workout_reminders ELSE 0 END),
          gym_announcements=coalesce(?, CASE WHEN push_subscriptions.session_hash=excluded.session_hash
            THEN push_subscriptions.gym_announcements ELSE 0 END)
        WHERE push_subscriptions.member_id=excluded.member_id
        `).bind(body.endpoint, member, sessionHash, body.auth, body.p256dh, +body.morning, +body.evening, Number(body.inviteRequests ?? false), Number(body.workoutReminders??false), Number(body.gymAnnouncements??false),
          sessionHash, member, Number(body.inviteRequests ?? false), body.endpoint, member, member,
          body.inviteRequests === undefined ? null : Number(body.inviteRequests),
          body.workoutReminders===undefined?null:Number(body.workoutReminders),
          body.gymAnnouncements===undefined?null:Number(body.gymAnnouncements)),
      ]);
      if (!result.meta.changes) throw new AuthError(409, 'Accedi di nuovo o disattiva le notifiche su un altro dispositivo.');
      return authReply({morning: body.morning, evening: body.evening, inviteRequests: body.inviteRequests,workoutReminders:body.workoutReminders,
        gymAnnouncements:body.gymAnnouncements});
    }
    if (body.action !== 'test') throw new AuthError(400, 'Operazione non riconosciuta.');
    const device = await db.prepare(`
      UPDATE push_subscriptions AS p SET last_test=unixepoch()
      WHERE endpoint=? AND member_id=? AND session_hash=? AND last_test <= unixepoch()-60 AND ${pushSessionIsActive}
        AND EXISTS (SELECT 1 FROM members m WHERE m.id=p.member_id AND m.status='active' AND m.app_access_blocked=0)
      RETURNING endpoint,member_id,session_hash,auth,p256dh,morning,evening
    `).bind(body.endpoint, member, sessionHash).first<ReminderDevice>();
    if (!device) throw new AuthError(429, 'Attiva un promemoria o attendi un minuto prima di inviare un’altra prova.');
    const status = await sendReminder(device, testReminder, vapid);
    if (status === 'gone') {
      await db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND session_hash=?').bind(device.endpoint, device.session_hash).run();
      throw new AuthError(410, 'La sottoscrizione è scaduta. Disattiva e riattiva le notifiche.');
    }
    if (status === 'retry') throw new AuthError(503, 'Il servizio push non ha accettato la prova. Riprova tra un minuto.');
    return authReply({ok: true});
  } catch (error) {
    return failure(error);
  }
}
