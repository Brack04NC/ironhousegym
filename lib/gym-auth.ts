import { env } from 'cloudflare:workers';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { database, first } from './gym-db';

export class AuthError extends Error {
  constructor(public status: number, message: string, public code?: string, public memberId?: string) { super(message); }
}
export function appAccessBlockedError(memberId?: string) {
  return new AuthError(403, 'L’accesso alla WebApp è bloccato. Contatta la palestra.', 'app_access_blocked', memberId);
}
export type GymIdentity = {
  provider: 'chatgpt' | 'google' | 'password'; authId: string; email: string; name: string; memberId?: string; authenticatedAt?: string; appAccessBlocked?: true;
};
type AuthMember = { id: string; auth_id: string | null; google_subject: string | null; email: string; name: string; status: string; app_access_blocked: number };
export const GOOGLE_SESSION_COOKIE = '__Host-iron-google';
export const GOOGLE_STATE_COOKIE = '__Host-iron-google-state';
export const SESSION_SECONDS = 7 * 24 * 60 * 60;
const CHALLENGE_SECONDS = 10 * 60;
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), { timeoutDuration: 5000 });
const seconds = () => Math.floor(Date.now() / 1000);

export function googleClientId(): string | undefined {
  const value = (env as unknown as { GOOGLE_CLIENT_ID?: string }).GOOGLE_CLIENT_ID?.trim();
  return value && value.length <= 255 && /^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(value) ? value : undefined;
}
export function nativeIdentity(headers: Headers): GymIdentity | null {
  const authId = headers.get('oai-authenticated-user-id');
  const email = headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
  if (!authId || !email) return null;
  let name = email.split('@')[0];
  const raw = headers.get('oai-authenticated-user-full-name');
  if (raw && headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') {
    try { name = decodeURIComponent(raw); } catch { /* Use the email name. */ }
  }
  return { provider: 'chatgpt', authId, email, name };
}
export function cookieValue(headers: Headers, name: string): string | undefined {
  return headers.get('cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith(name + '='))?.slice(name.length + 1);
}
function validSecret(value: string | undefined): value is string {
  return !!value && /^[A-Za-z0-9_-]{43}$/.test(value);
}
export function secret(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function hash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, '0')).join('');
}
export function setAuthCookie(response: Response, name: string, value: string, age: number): void {
  response.headers.append('Set-Cookie', `${name}=${value}; Max-Age=${age}; Path=/; Secure; HttpOnly; SameSite=Lax`);
}
export function authReply(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie', 'X-Content-Type-Options': 'nosniff' } });
}
export function requireSameOrigin(req: Request): void {
  if (req.headers.get('origin') !== new URL(req.url).origin || req.headers.get('sec-fetch-site') === 'cross-site') {
    throw new AuthError(403, 'Origine della richiesta non consentita.');
  }
}
export async function gymIdentity(headers: Headers, { includeBlocked = false } = {}): Promise<GymIdentity | null> {
  const token = cookieValue(headers, GOOGLE_SESSION_COOKIE);
  // A Google session takes precedence. Never silently change to a different ChatGPT account.
  if (token !== undefined) {
    if (!validSecret(token)) return null;
    const member = await first<AuthMember & {provider:string;created_at:string}>(database(), `SELECT m.id,m.email,m.name,m.google_subject,m.status,m.app_access_blocked,s.provider,s.created_at FROM google_sessions s
      JOIN members m ON m.id=s.member_id WHERE s.token_hash=? AND s.expires_at>?`, await hash(token), seconds());
    if (!member || member.status !== 'active') return null;
    const authId = member.provider === 'password' ? member.id :
      member.provider === 'google' && googleClientId() ? member.google_subject : null;
    if (!authId || (member.app_access_blocked && !includeBlocked)) return null;
    return {
      provider: member.provider === 'password' ? 'password' : 'google', authId, memberId: member.id,
      email: member.email, name: member.name, authenticatedAt: member.created_at,
      ...(member.app_access_blocked ? { appAccessBlocked: true } : {}),
    };
  }
  const native = nativeIdentity(headers);
  if (!native) return null;
  const db = database();
  const columns = 'SELECT id,app_access_blocked FROM members';
  const membership = await first<AuthMember>(db, columns + ' WHERE auth_id=?', native.authId)
    ?? await first<AuthMember>(db, columns + ' WHERE email=? AND auth_id IS NULL', native.email);
  if (!membership?.app_access_blocked) return native;
  return includeBlocked ? { ...native, memberId: membership.id, appAccessBlocked: true } : null;
}
export async function requireGymIdentity(headers: Headers): Promise<GymIdentity> {
  const user = await gymIdentity(headers, { includeBlocked: true });
  if (!user) throw new AuthError(401, 'Accedi per continuare. Se la sessione è scaduta, effettua di nuovo il login.');
  if (user.appAccessBlocked) throw appAccessBlockedError(user.memberId);
  return user;
}
export async function googleChallenge(headers: Headers): Promise<{ clientId: string; nonce: string }> {
  const clientId = googleClientId();
  if (!clientId) throw new AuthError(503, 'L’accesso Google non è ancora configurato.');
  const db = database(), nonce = secret(), old = cookieValue(headers, GOOGLE_STATE_COOKIE);
  const statements = [db.prepare('DELETE FROM google_auth_challenges WHERE expires_at<=?').bind(seconds())];
  if (validSecret(old)) statements.push(db.prepare('DELETE FROM google_auth_challenges WHERE nonce_hash=?').bind(await hash(old)));
  statements.push(db.prepare('INSERT INTO google_auth_challenges (nonce_hash,expires_at) VALUES (?,?)').bind(await hash(nonce), seconds() + CHALLENGE_SECONDS));
  await db.batch(statements);
  return { clientId, nonce };
}
export function challengeCookie(response: Response, nonce: string): void {
  setAuthCookie(response, GOOGLE_STATE_COOKIE, nonce, CHALLENGE_SECONDS);
}
export async function googleSignIn(headers: Headers, credential: string, nonce: string): Promise<string> {
  const clientId = googleClientId();
  if (!clientId) throw new AuthError(503, 'L’accesso Google non è ancora configurato.');
  if (!validSecret(nonce) || cookieValue(headers, GOOGLE_STATE_COOKIE) !== nonce) {
    throw new AuthError(401, 'La richiesta di accesso è scaduta. Riprova con Google.');
  }
  const db = database();
  const challenge = await first(db, 'SELECT nonce_hash FROM google_auth_challenges WHERE nonce_hash=? AND expires_at>?', await hash(nonce), seconds());
  if (!challenge) throw new AuthError(401, 'La richiesta di accesso è scaduta. Riprova con Google.');
  let payload;
  try {
    ({ payload } = await jwtVerify(credential, googleKeys, {
      algorithms: ['RS256'], audience: clientId, issuer: ['https://accounts.google.com', 'accounts.google.com'],
      requiredClaims: ['sub', 'email', 'email_verified', 'iat', 'exp', 'nonce'], clockTolerance: 30,
    }));
  } catch {
    throw new AuthError(401, 'Google non ha confermato l’accesso. Riprova.');
  }
  if (payload.nonce !== nonce || payload.aud !== clientId || (payload.azp && payload.azp !== clientId) ||
      payload.email_verified !== true || typeof payload.email !== 'string' || payload.email.length > 200 ||
      !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(payload.email) || typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 255 ||
      typeof payload.iat !== 'number' || payload.iat > seconds() + 30) {
    throw new AuthError(401, 'Google non ha confermato l’identità e l’email dell’account.');
  }
  const consumed = await db.prepare('DELETE FROM google_auth_challenges WHERE nonce_hash=? AND expires_at>?').bind(await hash(nonce), seconds()).run();
  if (!consumed.meta.changes) throw new AuthError(401, 'Questa richiesta di accesso è già stata utilizzata. Riprova.');
  if (!await first(db, 'SELECT id FROM gym WHERE id=?', 'main')) {
    throw new AuthError(403, 'La palestra deve essere configurata dall’amministratore prima dell’accesso Google.');
  }
  const email = payload.email.trim().toLowerCase();
  const googleControlsEmail = email.endsWith('@gmail.com') || (typeof payload.hd === 'string' && payload.hd.length > 0);
  let member = await first<AuthMember>(db, 'SELECT * FROM members WHERE google_subject=?', payload.sub);
  if (!member) {
    member = await first<AuthMember>(db, 'SELECT * FROM members WHERE email=?', email);
    if (!member) throw new AuthError(403, 'La tua email non è ancora abilitata. Chiedi alla palestra di aggiungerti agli iscritti.');
    if (member.status !== 'active') throw new AuthError(403, 'Il tuo accesso è sospeso. Contatta la palestra.');
    if (member.app_access_blocked) throw appAccessBlockedError();
    if (member.google_subject) throw new AuthError(409, 'Un altro account Google è già collegato a questo iscritto.');
    const native = nativeIdentity(headers);
    const passwordUser = await gymIdentity(headers);
    const sameNativeAccount = (native && native.email === email && (!member.auth_id || member.auth_id === native.authId)) ||
      (passwordUser?.provider === 'password' && passwordUser.memberId === member.id && passwordUser.email === email);
    // For third-party email addresses Google cannot attest continued ownership. Require an existing account session.
    if (!googleControlsEmail && !sameNativeAccount) {
      throw new AuthError(403, 'Per collegare questa email, accedi prima con la tua password o con ChatGPT usando la stessa email, poi scegli Collega Google.');
    }
    const linked = await db.prepare("UPDATE members SET google_subject=? WHERE id=? AND email=? AND google_subject IS NULL AND status='active' AND app_access_blocked=0").bind(payload.sub, member.id, email).run();
    if (!linked.meta.changes) throw new AuthError(409, 'L’account è stato aggiornato. Riprova ad accedere.');
  }
  if (member.status !== 'active') throw new AuthError(403, 'Il tuo accesso è sospeso. Contatta la palestra.');
  if (member.app_access_blocked) throw appAccessBlockedError();
  const token = secret(), tokenHash = await hash(token);
  const previous = cookieValue(headers, GOOGLE_SESSION_COOKIE);
  const statements = [
    db.prepare('DELETE FROM google_sessions WHERE expires_at<=?').bind(seconds()),
    db.prepare(`INSERT INTO google_sessions (token_hash,member_id,expires_at,created_at)
      SELECT ?,id,?,? FROM members WHERE id=? AND google_subject=? AND status='active' AND app_access_blocked=0`)
      .bind(tokenHash, seconds() + SESSION_SECONDS, new Date().toISOString(), member.id, payload.sub),
  ];
  if (googleControlsEmail) {
    statements.push(db.prepare(`UPDATE members SET recovery_email=email WHERE id=? AND email=?
      AND EXISTS (SELECT 1 FROM google_sessions WHERE token_hash=?)`).bind(member.id, email, tokenHash));
  }
  if (validSecret(previous)) {
    const previousHash = await hash(previous!);
    const issued = 'EXISTS (SELECT 1 FROM google_sessions WHERE token_hash=?)';
    statements.push(
      db.prepare(`DELETE FROM push_subscriptions WHERE session_hash=? AND ${issued}`).bind(previousHash, tokenHash),
      db.prepare(`DELETE FROM google_sessions WHERE token_hash=? AND ${issued}`).bind(previousHash, tokenHash),
    );
  }
  const [, session] = await db.batch(statements);
  if (!session.meta.changes) throw new AuthError(409, 'L’account è stato aggiornato. Riprova ad accedere.');
  return token;
}
export async function clearGoogleSession(headers: Headers): Promise<void> {
  const token = cookieValue(headers, GOOGLE_SESSION_COOKIE), nonce = cookieValue(headers, GOOGLE_STATE_COOKIE);
  const db = database();
  if (validSecret(token)) {
    const sessionHash = await hash(token);
    await db.batch([
      db.prepare('DELETE FROM push_subscriptions WHERE session_hash=?').bind(sessionHash),
      db.prepare('DELETE FROM google_sessions WHERE token_hash=?').bind(sessionHash),
    ]);
  }
  if (validSecret(nonce)) await db.prepare('DELETE FROM google_auth_challenges WHERE nonce_hash=?').bind(await hash(nonce)).run();
}
export function sessionCookies(response: Response, token: string): void {
  setAuthCookie(response, GOOGLE_SESSION_COOKIE, token, SESSION_SECONDS);
  setAuthCookie(response, GOOGLE_STATE_COOKIE, '', 0);
}
export function clearAuthCookies(response: Response): void {
  setAuthCookie(response, GOOGLE_SESSION_COOKIE, '', 0);
  setAuthCookie(response, GOOGLE_STATE_COOKIE, '', 0);
}
