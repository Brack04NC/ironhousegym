import {env} from 'cloudflare:workers';
import {AuthError, hash} from './gym-auth';
import {database, first, rows} from './gym-db';
import {inviteRequestRetentionDays} from './privacy-config';
import {readWorkoutShare} from './workout-shares';

const requestWindow = 15 * 60;

export function pendingInviteRequestCutoff(time = Date.now(), retention = env.INVITE_REQUEST_RETENTION_DAYS) {
  return new Date(time - inviteRequestRetentionDays(retention) * 86_400_000).toISOString();
}

export async function removeExpiredInviteRequests(db: D1Database, cutoff: string) {
  await db.prepare(`DELETE FROM workout_invite_requests WHERE status='pending' AND created_at<=?`).bind(cutoff).run();
}

async function retryDelay(req: Request, email: string, shareId: string): Promise<number> {
  const db = database();
  const now = Math.floor(Date.now() / 1000);
  const limits = [
    {key: 'ip:' + (req.headers.get('cf-connecting-ip') || 'unknown'), maximum: 10},
    {key: 'email:' + email, maximum: 3},
    {key: 'share:' + shareId, maximum: 50},
  ];
  const keys = await Promise.all(limits.map(limit => hash('workout-invite:' + limit.key)));
  const increments = keys.map(key => db.prepare(`
    INSERT INTO auth_rate_limits (bucket, attempts, expires_at) VALUES (?, 1, ?)
    ON CONFLICT(bucket) DO UPDATE SET
      attempts=CASE WHEN expires_at<=? THEN 1 ELSE attempts+1 END,
      expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END
    RETURNING attempts, expires_at
  `).bind(key, now + requestWindow, now, now));
  const result = await db.batch<{attempts: number; expires_at: number}>([
    ...increments,
    db.prepare('DELETE FROM auth_rate_limits WHERE expires_at<=?').bind(now),
  ]);
  let delay = 0;
  for (const [index, limit] of limits.entries()) {
    const bucket = result[index].results[0];
    if (!bucket) throw new Error('Contatore richiesta non disponibile');
    if (bucket.attempts > limit.maximum) delay = Math.max(delay, bucket.expires_at - now);
  }
  return delay;
}

export async function requestWorkoutInvite(req: Request, token: string, name: string, email: string) {
  const share = await readWorkoutShare(token);
  if (!share) throw new AuthError(404, 'Questa scheda condivisa non è più disponibile.');
  const retryAfter = await retryDelay(req, email, share.id);
  if (retryAfter) return {created: false, retryAfter};

  // Recheck the live share and registration eligibility in the same statement as the insert.
  const db = database();
  const now = Date.now();
  const [, result] = await db.batch([
    db.prepare(`DELETE FROM workout_invite_requests WHERE email=? AND status='pending' AND created_at<=?`)
      .bind(email, pendingInviteRequestCutoff(now)),
    db.prepare(`
    INSERT INTO workout_invite_requests (id, share_id, name, email, shared_title, shared_by, status, created_at)
    SELECT ?, s.id, ?, ?, s.title, s.author_name, 'pending', ?
    FROM workout_shares s
    JOIN workouts w ON w.id=s.workout_id AND w.member_id=s.owner_id
    JOIN members owner ON owner.id=s.owner_id
    WHERE s.id=? AND s.revoked_at IS NULL AND w.archived=0 AND owner.status='active'
      AND NOT EXISTS (
        SELECT 1 FROM members m WHERE m.email=? COLLATE NOCASE
          AND (m.status<>'active' OR m.auth_id IS NOT NULL OR m.google_subject IS NOT NULL
            OR EXISTS (SELECT 1 FROM member_credentials c WHERE c.member_id=m.id))
      )
    ON CONFLICT(email) WHERE status='pending' DO NOTHING
    RETURNING id
    `).bind(crypto.randomUUID(), name, email, new Date(now).toISOString(), share.id, email),
  ]);
  return {created: result.results.length === 1, retryAfter: 0};
}

type InviteRequest = {
  id: string;
  name: string;
  email: string;
  sharedTitle: string;
  sharedBy: string;
  createdAt: string;
};

export async function pendingInviteCount(cutoff=pendingInviteRequestCutoff()) {
  const count = await first<{pendingCount: number}>(database(), `
    SELECT COUNT(*) AS pendingCount FROM workout_invite_requests WHERE status='pending' AND created_at>?
  `, cutoff);
  return {pendingCount: count?.pendingCount ?? 0};
}

const invitePageSize = 50;

export async function getPendingInviteRequests(after?: {date: string; id: string}) {
  const db = database();
  const cutoff = pendingInviteRequestCutoff();
  const [records, count] = await Promise.all([
    rows<InviteRequest>(db, `
    SELECT id, name, email, shared_title AS sharedTitle, shared_by AS sharedBy,
      created_at AS createdAt
    FROM workout_invite_requests WHERE status='pending' AND created_at>?
    ${after ? 'AND (created_at,id) < (?,?)' : ''}
    ORDER BY created_at DESC, id DESC LIMIT ?
  `, cutoff, ...(after ? [after.date, after.id, invitePageSize+1] : [invitePageSize+1])),
    pendingInviteCount(cutoff),
  ]);
  const requests = records.slice(0, invitePageSize);
  const last = requests.at(-1);
  const next = last && records.length > invitePageSize ? {date:last.createdAt,id:last.id} : null;
  return {
    ...count, requests,
    ...(next ? {next} : {}),
  };
}

export async function handleInviteRequest(id: string, action: 'resolve' | 'dismiss', adminId: string) {
  const db = database();
  const status = action === 'resolve' ? 'resolved' : 'dismissed';
  const cutoff = pendingInviteRequestCutoff();
  const [, selection] = await db.batch<{status: string}>([
    db.prepare(`
      UPDATE workout_invite_requests SET status=?, handled_at=?, handled_by=?, name='', email=''
      WHERE id=? AND status='pending' AND created_at>? AND (?='dismissed' OR EXISTS (
        SELECT 1 FROM members m WHERE m.email=workout_invite_requests.email COLLATE NOCASE AND m.status='active'
      ))
    `).bind(status, new Date().toISOString(), adminId, id, cutoff, status),
    db.prepare("SELECT status FROM workout_invite_requests WHERE id=? AND (status<>'pending' OR created_at>?)").bind(id, cutoff),
  ]);
  const result = selection.results[0];
  if (!result) throw new AuthError(404, 'Richiesta di invito non trovata.');
  if (result.status === status) return {ok: true};
  if (result.status === 'pending') throw new AuthError(409, 'Prima aggiungi o riattiva l’iscritto con questa email.');
  throw new AuthError(409, 'Questa richiesta è già stata gestita.');
}
