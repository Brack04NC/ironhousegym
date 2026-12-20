import {z} from 'zod';
import {database,first} from './gym-db';
import {appAccessBlockedError,AuthError,hash,secret,SESSION_SECONDS,requireGymIdentity,type GymIdentity} from './gym-auth';
import {passwordHash,passwordMatches} from './password-hash';
import {deliverRecoveryEmailVerification,invitationEmailStatus} from './invitation-email';
import {memberHasAccess} from './member-invitation-sql';
import {env} from 'cloudflare:workers';
import {activeStaffSql,effectiveStaffRoleSql,hasStaffCapability,staffRoleSql,type StaffRole} from './staff-roles';

type Account={id:string;email:string;recovery_email:string|null;name:string;role:string;staff_role:StaffRole|null;status:string;app_access_blocked:number;username:string|null;password_hash:string|null};
const now=()=>Math.floor(Date.now()/1000);
const accountSql=`SELECT m.id,m.email,m.recovery_email,m.name,m.role,${effectiveStaffRoleSql('m')} AS staff_role,m.status,m.app_access_blocked,c.username,c.password_hash
 FROM members m LEFT JOIN member_credentials c ON c.member_id=m.id`;
export const newPassword=z.string().min(15,'Usa almeno 15 caratteri.').max(128,'Usa al massimo 128 caratteri.');
export const usernameInput=z.string().trim().toLowerCase().max(32).refine(v=>!v||/^[a-z0-9][a-z0-9._-]{2,31}$/.test(v),'Usa 3–32 caratteri: lettere, numeri, punto, trattino o underscore.');
const validToken=(value:string)=>/^[A-Za-z0-9_-]{43}$/.test(value);

async function throttle(req:Request,identifier:string,scope:string):Promise<void>{
 const db=database(),time=now(),ip=req.headers.get('cf-connecting-ip')||'unknown';
 const buckets=await Promise.all([hash(scope+':ip:'+ip),hash(scope+':account:'+identifier.toLowerCase())]);
 const result=await db.batch(buckets.map(bucket=>db.prepare(`INSERT INTO auth_rate_limits (bucket,attempts,expires_at) VALUES (?,1,?)
  ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN auth_rate_limits.expires_at<=? THEN 1 ELSE auth_rate_limits.attempts+1 END,
  expires_at=CASE WHEN auth_rate_limits.expires_at<=? THEN excluded.expires_at ELSE auth_rate_limits.expires_at END RETURNING attempts`).bind(bucket,time+600,time,time)));
 // Both buckets count every attempt, including requests during a lockout.
 if(result.some((r,i)=>Number((r.results[0] as {attempts:number}).attempts)>(i===0?30:10)))throw new AuthError(429,'Troppi tentativi. Attendi 10 minuti prima di riprovare.');
 await db.prepare('DELETE FROM auth_rate_limits WHERE expires_at<=?').bind(time).run();
}
async function accountFor(who:GymIdentity):Promise<Account>{
 const account=who.provider==='chatgpt'?await first<Account>(database(),accountSql+' WHERE m.auth_id=?',who.authId):await first<Account>(database(),accountSql+' WHERE m.id=?',who.memberId!);
 if(!account||account.status!=='active')throw new AuthError(403,'Il tuo accesso non è attivo. Contatta la palestra.');
 if(account.app_access_blocked)throw appAccessBlockedError();
 return account;
}
function recentGoogle(who:GymIdentity):boolean{
 const time=Date.parse(who.authenticatedAt||'');
 return who.provider==='chatgpt'||(who.provider==='google'&&Number.isFinite(time)&&Date.now()-time>=0&&Date.now()-time<600000);
}
async function reauthenticate(req:Request,who:GymIdentity,account:Account,currentPassword:string):Promise<void>{
 await throttle(req,account.id,'password-settings');
 if(recentGoogle(who))return;
 if(account.password_hash){
  if(!await passwordMatches(currentPassword,account.password_hash))throw new AuthError(401,'La password attuale non è corretta.');
 }else if(!recentGoogle(who))throw new AuthError(403,'Per impostare la prima password, esci e accedi nuovamente con Google.');
}
export async function credentialStatus(headers:Headers){
 const who=await requireGymIdentity(headers),account=await accountFor(who);
 return {username:account.username||'',hasPassword:!!account.password_hash,recentGoogle:recentGoogle(who),
  recoveryEmail:{address:account.email,verified:account.recovery_email===account.email,available:invitationEmailStatus().ready}};
}
export async function requireInvitationAdmin(headers:Headers){
 const who=await requireGymIdentity(headers),account=await accountFor(who);
 if(!hasStaffCapability(account,'members'))throw new AuthError(403,'Il tuo ruolo non consente di gestire gli inviti.');
 return {who,account};
}
export async function confirmInvitationAdmin(req:Request,currentPassword:string){
 const {who,account}=await requireInvitationAdmin(req.headers);await reauthenticate(req,who,account,currentPassword);return account;
}
export async function confirmMemberAccessChange(req:Request,who:GymIdentity,currentPassword:string):Promise<void>{
 const account=await accountFor(who);
 if(!hasStaffCapability(account,'members'))throw new AuthError(403,'Il tuo ruolo non consente di aggiornare gli accessi.');
 if(who.provider==='google'&&recentGoogle(who))return;
 if(!account.password_hash)throw new AuthError(403,'Accedi nuovamente con Google per confermare il cambio di ruolo o accesso.');
 if(!currentPassword)throw new AuthError(403,'Conferma con la tua password per cambiare il ruolo o l’accesso.');
 await throttle(req,account.id,'member-access-change');
 if(!await passwordMatches(currentPassword,account.password_hash))throw new AuthError(401,'La password attuale non è corretta.','reauthentication_failed');
}
export async function passwordSignIn(req:Request,identifier:string,password:string):Promise<string>{
 const normalized=identifier.trim().toLowerCase();
 await throttle(req,normalized,'password-login');
 const db=database();
 const account=await first<Account>(db,accountSql+(normalized.includes('@')?' WHERE m.email=?':' WHERE c.username=? COLLATE NOCASE'),normalized);
 const match=await passwordMatches(password,account?.password_hash);
 if(!account||!match||account.status!=='active')throw new AuthError(401,'Nome utente, email o password non corretti.');
 if(account.app_access_blocked)throw appAccessBlockedError();
 const token=secret(),date=new Date().toISOString();
 const result=await db.prepare(`INSERT INTO google_sessions (token_hash,member_id,expires_at,created_at,provider)
  SELECT ?,m.id,?,?,'password' FROM members m JOIN member_credentials c ON c.member_id=m.id
  WHERE m.id=? AND m.status='active' AND m.app_access_blocked=0 AND c.password_hash=?`).bind(await hash(token),now()+SESSION_SECONDS,date,account.id,account.password_hash).run();
 if(!result.meta.changes)throw new AuthError(401,'Nome utente, email o password non corretti.');
 // Expired sessions are never accepted; remove them after a successful login.
 await db.prepare('DELETE FROM google_sessions WHERE expires_at<=?').bind(now()).run();
 return token;
}
export async function saveCredentials(req:Request,username:string,password:string,currentPassword:string):Promise<string>{
 const who=await requireGymIdentity(req.headers),account=await accountFor(who);
 await reauthenticate(req,who,account,currentPassword);
 const db=database(),encoded=await passwordHash(password),token=secret(),date=new Date().toISOString();
 const result=await db.batch([
  db.prepare(`INSERT INTO member_credentials (member_id,username,password_hash,updated_at)
   SELECT m.id,?,?,? FROM members m LEFT JOIN member_credentials c ON c.member_id=m.id
   WHERE m.id=? AND m.status='active' AND m.app_access_blocked=0 AND c.password_hash IS ?
   ON CONFLICT(member_id) DO UPDATE SET username=excluded.username,password_hash=excluded.password_hash,updated_at=excluded.updated_at`).bind(username||null,encoded,date,account.id,account.password_hash),
  db.prepare('DELETE FROM google_sessions WHERE member_id=? AND EXISTS (SELECT 1 FROM member_credentials WHERE member_id=? AND password_hash=?)').bind(account.id,account.id,encoded),
  db.prepare(`INSERT INTO google_sessions (token_hash,member_id,expires_at,created_at,provider)
   SELECT ?,member_id,?,?,'password' FROM member_credentials WHERE member_id=? AND password_hash=?`).bind(await hash(token),now()+SESSION_SECONDS,date,account.id,encoded),
  db.prepare('DELETE FROM password_setup_tokens WHERE member_id=? AND EXISTS (SELECT 1 FROM member_credentials WHERE member_id=? AND password_hash=?)').bind(account.id,account.id,encoded),
  db.prepare('UPDATE member_invitations SET revoked_at=? WHERE member_id=? AND accepted_at IS NULL AND revoked_at IS NULL AND EXISTS (SELECT 1 FROM member_credentials WHERE member_id=? AND password_hash=?)').bind(date,account.id,account.id,encoded),
 ]);
 if(!result[0].meta.changes)throw new AuthError(409,'L’account è stato aggiornato. Ricarica e riprova.');
 return token;
}
export async function invitationMember(db:D1Database,memberId:string){
 return first<{id:string;status:string;role:string;email:string;name:string;activated:number;recovery_email:string|null;app_access_blocked:number}>(db,
  `SELECT m.id,m.status,m.role,m.email,m.name,${memberHasAccess} AS activated,m.recovery_email,m.app_access_blocked FROM members m WHERE m.id=?`,memberId);
}

export async function requestRecoveryEmailVerification(req:Request,currentPassword:string){
 const who=await requireGymIdentity(req.headers),account=await accountFor(who);
 if(account.recovery_email===account.email)return {verified:true,queued:false};
 if(!invitationEmailStatus().ready)throw new AuthError(503,'La verifica email non è disponibile. Puoi usare l’accesso Google già collegato.');
 await reauthenticate(req,who,account,currentPassword);
 await throttle(req,account.id,'recovery-email-send');
 const random=crypto.getRandomValues(new Uint32Array(2));
 const code=Array.from(random,n=>(n%10000).toString().padStart(4,'0')).join('');
 const tokenHash=await hash(`recovery-email:${account.id}:${account.email}:${code}`);
 const db=database();
 const results=await db.batch([
  db.prepare("DELETE FROM password_setup_tokens WHERE purpose='verify-email' AND (member_id=? OR expires_at<=?)").bind(account.id,now()),
  db.prepare(`INSERT INTO password_setup_tokens (token_hash,member_id,expires_at,created_at,purpose)
   SELECT ?,m.id,?,?,'verify-email' FROM members m LEFT JOIN member_credentials c ON c.member_id=m.id
   WHERE m.id=? AND m.email=? AND m.status='active' AND m.app_access_blocked=0 AND c.password_hash IS ?`)
   .bind(tokenHash,now()+900,new Date().toISOString(),account.id,account.email,account.password_hash),
 ]);
 if(!results[1].meta.changes)throw new AuthError(409,'L’account è stato aggiornato. Ricarica e riprova.');
 try{
  await deliverRecoveryEmailVerification(account.email,code);
  return {verified:false,queued:true};
 }catch{
  return {verified:false,queued:false};
 }
}

export async function verifyRecoveryEmail(req:Request,code:string){
 const who=await requireGymIdentity(req.headers),account=await accountFor(who);
 await throttle(req,account.id,'recovery-email-confirm');
 const db=database(),tokenHash=await hash(`recovery-email:${account.id}:${account.email}:${code}`),time=now();
 const results=await db.batch([
  db.prepare(`UPDATE members SET recovery_email=email WHERE id=? AND email=? AND status='active' AND app_access_blocked=0
   AND EXISTS (SELECT 1 FROM password_setup_tokens WHERE token_hash=? AND member_id=members.id AND purpose='verify-email' AND expires_at>?)`)
   .bind(account.id,account.email,tokenHash,time),
  db.prepare("DELETE FROM password_setup_tokens WHERE token_hash=? AND member_id=? AND purpose='verify-email'").bind(tokenHash,account.id),
 ]);
 if(!results[0].meta.changes)throw new AuthError(400,'Codice errato o scaduto. Controlla l’email o richiedi un nuovo codice.');
 return {verified:true};
}

export async function createPasswordLink(req:Request,memberId:string,currentPassword:string,expectedEmail?:string,delivery:'link'|'draft_ready'|'unconfirmed'='link'){
 const admin=await confirmInvitationAdmin(req,currentPassword);
 const db=database(),member=await invitationMember(db,memberId);
 if(!member||member.status!=='active')throw new AuthError(400,'Scegli un iscritto attivo.');
 if(member.role==='admin'&&!hasStaffCapability(admin,'staff'))throw new AuthError(403,'Solo il proprietario può gestire gli inviti dello staff.');
 if(member.app_access_blocked)throw new AuthError(409,'Riabilita l’accesso alla WebApp dell’iscritto prima di generare un link.');
 if(expectedEmail&&expectedEmail!==member.email)throw new AuthError(409,'L’email dell’iscritto è cambiata. Riapri la finestra prima di inviare.');
 const automatic=delivery==='unconfirmed';
 if(member.activated&&!automatic)throw new AuthError(409,'Questo profilo è già attivato. Per il recupero usa l’invio automatico all’email verificata.');
 if(automatic&&!invitationEmailStatus().ready)throw new AuthError(503,member.activated?
  'Recupero via email non disponibile. L’iscritto può rientrare con Google, se collegato, e cambiare la password dalle impostazioni.':
  'Invio automatico non attivo. Per il primo accesso puoi preparare l’email dal tuo programma di posta.');
 if(member.activated&&member.recovery_email!==member.email)throw new AuthError(409,'L’iscritto deve verificare l’email di recupero dal proprio account.');
 const purpose=member.activated?'reset':'invite';
 const tokenPurpose=member.activated?'email-reset':automatic?'email-invite':'invite';
 const token=secret(),tokenHash=await hash(token),expiry=now()+(member.activated?1800:86400),date=new Date().toISOString(),invitationId=crypto.randomUUID();
 const eligibleMember=`SELECT m.id FROM members m WHERE m.id=? AND m.email=? AND m.status='active' AND m.app_access_blocked=0
  AND ${memberHasAccess}=? AND (?=0 OR m.recovery_email=m.email)
  AND EXISTS (SELECT 1 FROM members a WHERE a.id=? AND ${activeStaffSql('a','members')}
    AND (m.role='user' OR ${staffRoleSql('a','staff')}))`;
 const eligibleParams=[memberId,member.email,member.activated,member.activated,admin.id];
 const results=await db.batch([
  db.prepare(`UPDATE member_invitations SET revoked_at=? WHERE member_id IN (${eligibleMember}) AND accepted_at IS NULL AND revoked_at IS NULL`).bind(date,...eligibleParams),
  db.prepare(`DELETE FROM password_setup_tokens WHERE (member_id IN (${eligibleMember}) AND purpose<>'verify-email') OR expires_at<=?`).bind(...eligibleParams,now()),
  db.prepare(`INSERT INTO password_setup_tokens (token_hash,member_id,expires_at,created_at,purpose) SELECT ?,recipient.id,?,?,? FROM (${eligibleMember}) recipient`).bind(tokenHash,expiry,date,tokenPurpose,...eligibleParams),
  db.prepare('INSERT INTO member_invitations (id,member_id,created_by,token_hash,email,purpose,created_at,delivery,expires_at) SELECT ?,member_id,?,?,?,?,?,?,expires_at FROM password_setup_tokens WHERE token_hash=?').bind(invitationId,admin.id,tokenHash,member.email,purpose,date,delivery,tokenHash),
 ]);
 if(!results[2].meta.changes)throw new AuthError(409,'L’iscritto è stato aggiornato. Riapri la finestra e riprova.');
 const configured=Reflect.get(env,'PUBLIC_APP_URL');
 const origin=typeof configured==='string'&&/^https:\/\//.test(configured)?new URL(configured).origin:new URL(req.url).origin;
 return {url:new URL('/#attiva='+token,origin).href,expiresAt:new Date(expiry*1000).toISOString(),invitationId,purpose,member:{id:member.id,name:member.name,email:member.email}};
}
export async function activatePassword(req:Request,setupToken:string,username:string,password:string):Promise<string>{
 await throttle(req,'activation:'+setupToken.slice(0,12),'password-activation');
 if(!validToken(setupToken))throw new AuthError(400,'Link non valido o scaduto. Chiedi un nuovo link alla palestra.');
 const db=database(),tokenHash=await hash(setupToken),time=now();
 const redeemable=`SELECT t.member_id FROM password_setup_tokens t JOIN members m ON m.id=t.member_id
  WHERE t.token_hash=? AND t.expires_at>? AND m.status='active' AND m.app_access_blocked=0 AND (
   (t.purpose IN ('invite','email-invite') AND NOT ${memberHasAccess}) OR
   (t.purpose='email-reset' AND m.recovery_email=m.email AND ${memberHasAccess}))`;
 const invitation=await first<{member_id:string}>(db,redeemable,tokenHash,time);
 if(!invitation)throw new AuthError(400,'Link non valido o scaduto. Chiedi un nuovo link alla palestra.');
 const encoded=await passwordHash(password),token=secret(),date=new Date().toISOString(),mid=invitation.member_id;
 const changed='EXISTS (SELECT 1 FROM member_credentials WHERE member_id=? AND password_hash=?)';
 const result=await db.batch([
  db.prepare(`INSERT INTO member_credentials (member_id,username,password_hash,updated_at)
   SELECT member_id,?,?,? FROM (${redeemable}) WHERE 1
   ON CONFLICT(member_id) DO UPDATE SET username=excluded.username,password_hash=excluded.password_hash,updated_at=excluded.updated_at`).bind(username||null,encoded,date,tokenHash,time),
  db.prepare(`UPDATE members SET recovery_email=email WHERE id=? AND ${changed}
   AND EXISTS (SELECT 1 FROM password_setup_tokens WHERE token_hash=? AND purpose='email-invite')`).bind(mid,mid,encoded,tokenHash),
  db.prepare(`DELETE FROM google_sessions WHERE member_id=? AND ${changed}`).bind(mid,mid,encoded),
  db.prepare(`INSERT INTO google_sessions (token_hash,member_id,expires_at,created_at,provider)
   SELECT ?,member_id,?,?,'password' FROM member_credentials WHERE member_id=? AND password_hash=?`).bind(await hash(token),time+SESSION_SECONDS,date,mid,encoded),
  db.prepare(`UPDATE member_invitations SET accepted_at=? WHERE token_hash=? AND ${changed}`).bind(date,tokenHash,mid,encoded),
  db.prepare(`DELETE FROM password_setup_tokens WHERE member_id=? AND ${changed}`).bind(mid,mid,encoded),
 ]);
 if(!result[0].meta.changes)throw new AuthError(400,'Link già usato o scaduto. Chiedi un nuovo link alla palestra.');
 return token;
}
