import {env} from 'cloudflare:workers';
import {z} from 'zod';
import {database} from '@/lib/gym-db';
import {readLimitedJson} from '@/lib/auth-request';
import {AuthError, authReply, cookieValue, GOOGLE_SESSION_COOKIE, hash, requireGymIdentity, requireSameOrigin} from '@/lib/gym-auth';
import {pushVapid, sendReminder, testReminder, validPushEndpoint, type ReminderDevice} from '@/lib/push-reminders';

export const dynamic = 'force-dynamic';
const endpoint = z.string().max(2048).refine(validPushEndpoint);
const input = z.discriminatedUnion('action', [
  z.object({action: z.enum(['status','disable','test']), endpoint}),
  z.object({
    action: z.literal('enable'), endpoint, morning: z.boolean(), evening: z.boolean(),
    auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/), p256dh: z.string().regex(/^B[A-Za-z0-9_-]{86}$/),
  }),
]);

export async function GET(req: Request) {
  try {
    await requireGymIdentity(req.headers);
    const vapid = env.AUTH_MODE === 'standalone' && pushVapid(env);
    return authReply({publicKey: vapid ? vapid.publicKey : null});
  } catch (error) {
    return failure(error);
  }
}

function failure(error: unknown) {
  if (error instanceof AuthError) return authReply({error: error.message}, error.status);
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
    if (body.action === 'status') {
      const row = await db.prepare('SELECT morning,evening FROM push_subscriptions WHERE endpoint=? AND member_id=?')
        .bind(body.endpoint, member).first<{morning: number; evening: number}>();
      return authReply({morning: !!row?.morning, evening: !!row?.evening});
    }
    const vapid = pushVapid(env);
    if (!vapid) throw new AuthError(503, 'Le notifiche programmate devono ancora essere configurate dalla palestra.');
    const sessionHash = await hash(token);
    if (body.action === 'enable') {
      if (!body.morning && !body.evening) throw new AuthError(400, 'Scegli almeno un promemoria.');
      const result = await db.prepare(`
        INSERT INTO push_subscriptions (endpoint,member_id,session_hash,auth,p256dh,morning,evening)
        SELECT ?,?,?,?,?,?,? WHERE
          EXISTS (SELECT 1 FROM google_sessions WHERE token_hash=? AND member_id=? AND expires_at>unixepoch())
          AND (EXISTS (SELECT 1 FROM push_subscriptions WHERE endpoint=? AND member_id=?)
           OR (SELECT COUNT(*) FROM push_subscriptions WHERE member_id=?)<8)
        ON CONFLICT(endpoint) DO UPDATE SET
          session_hash=excluded.session_hash,auth=excluded.auth,p256dh=excluded.p256dh,
          morning=excluded.morning,evening=excluded.evening
        WHERE push_subscriptions.member_id=excluded.member_id
      `).bind(body.endpoint, member, sessionHash, body.auth, body.p256dh, +body.morning, +body.evening,
        sessionHash, member, body.endpoint, member, member).run();
      if (!result.meta.changes) throw new AuthError(409, 'Accedi di nuovo o disattiva le notifiche su un altro dispositivo.');
      return authReply({morning: body.morning, evening: body.evening});
    }
    if (body.action !== 'test') throw new AuthError(400, 'Operazione non riconosciuta.');
    const device = await db.prepare(`
      UPDATE push_subscriptions SET last_test=unixepoch()
      WHERE endpoint=? AND member_id=? AND last_test <= unixepoch()-60
      RETURNING endpoint,member_id,session_hash,auth,p256dh,morning,evening
    `).bind(body.endpoint, member).first<ReminderDevice>();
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
