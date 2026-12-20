import { z } from 'zod';
import { first, rows } from './gym-db';
import { membersWithCoverage } from './membership-coverage';
import { AuthError, requireGymIdentity } from './gym-auth';
import { activeStaffSql, effectiveStaffRoleSql, hasStaffCapability, ownerIdentitySql, staffRoleSql } from './staff-roles';
import type { StaffCapability, StaffRole } from './staff-roles';
import { addCalendarDays, isMemberExpiryDate, MEMBER_EXPIRY_SOON_DAYS, romeDate } from './member-expiry';
import { WORKOUT_EXPIRY_NOTICE_DAYS } from './workout-library';

type Actor = {id:string; role:'admin'|'user'; staff_role:StaffRole|null};
const uid = z.string().trim().min(1).max(200);
const day = z.string().refine(isMemberExpiryDate,'Indica una data valida.');
const categories = ['info','news','maintenance','urgent','closure'] as const;
export const managementInput = z.discriminatedUnion('action', [
 z.object({action:z.literal('staff-role'),memberId:uid,role:z.enum(['user','trainer','reception']),
  expectedRole:z.enum(['user','trainer','reception']),currentPassword:z.string().max(128).default('')}),
 z.object({action:z.literal('renew-membership'),id:z.uuid(),memberId:uid,
  subscriptionType:z.string().trim().min(1).max(80),startsOn:day,endsOn:day,
  priceCents:z.int().min(0).max(100_000_000).nullable(),note:z.string().trim().max(500),
  correctsId:uid.nullable(),expectedLatestId:uid.nullable()}),
 z.object({action:z.literal('publish-announcement'),id:z.uuid(),title:z.string().trim().min(2).max(100),
  body:z.string().trim().min(1).max(2000),category:z.enum(categories),startsOn:day,endsOn:day.nullable(),push:z.boolean().default(false)}),
 z.object({action:z.enum(['archive-announcement','read-announcement']),id:z.uuid()}),
]);

export async function managementActor(req:Request,db:D1Database) {
 const identity=await requireGymIdentity(req.headers);
 const member=await first<Actor>(db,`SELECT m.id,m.role,${effectiveStaffRoleSql('m')} AS staff_role FROM members m
  WHERE ${identity.memberId?'m.id=?':'m.auth_id=?'} AND m.status='active' AND m.app_access_blocked=0`,identity.memberId??identity.authId);
 if(!member)throw new AuthError(403,'Il tuo accesso non è attivo.');
 return {identity,member};
}

export function requireCapability(actor:Actor,capability:StaffCapability) {
 if(!hasStaffCapability(actor,capability))throw new AuthError(403,'Il tuo ruolo non consente questa operazione.');
}

export async function updateStaffRole(db:D1Database,actor:Actor,input:Extract<z.infer<typeof managementInput>,{action:'staff-role'}>) {
 requireCapability(actor,'staff');
 if(input.role===input.expectedRole)throw new AuthError(400,'Scegli un ruolo diverso.');
 const role=input.role==='user'?'user':'admin';
 const staffRole=role==='user'?null:input.role;
 const guard=`m.id=? AND NOT ${ownerIdentitySql('m')} AND COALESCE(${effectiveStaffRoleSql('m')},'user')=?
  AND EXISTS (SELECT 1 FROM members a WHERE a.id=? AND ${activeStaffSql('a','staff')})`;
 const params=[input.memberId,input.expectedRole,actor.id];
 const [,changed]=await db.batch([
  db.prepare(`INSERT INTO member_access_audit (id,actor_member_id,subject_member_id,previous_role,new_role,
   previous_status,new_status,previous_app_access_blocked,new_app_access_blocked,previous_staff_role,new_staff_role,created_at)
   SELECT ?,?,m.id,m.role,?,m.status,m.status,m.app_access_blocked,m.app_access_blocked,${effectiveStaffRoleSql('m')},?,?
   FROM members m WHERE ${guard}`).bind(crypto.randomUUID(),actor.id,role,staffRole,new Date().toISOString(),...params),
  db.prepare(`UPDATE members AS m SET role=?,staff_role=? WHERE ${guard}`).bind(role,staffRole,...params),
 ]);
 if(!changed.meta.changes)throw new AuthError(409,'Il ruolo è stato aggiornato o il profilo non è modificabile. Ricarica l’anagrafica.');
 return {ok:true};
}

type Period = {
 id:string;member_id:string;subscription_type:string|null;starts_on:string|null;ends_on:string|null;price_cents:number|null;
 note:string;actor_id:string|null;operator:string|null;recorded_at:string;corrects_id:string|null;corrected:number;
};
const membershipManager=`EXISTS (SELECT 1 FROM members manager WHERE manager.id=?
 AND ${activeStaffSql('manager','members')} AND (m.role='user' OR ${staffRoleSql('manager','staff')}))`;

async function requireMembershipManager(db:D1Database,actor:Actor,memberId:string) {
 requireCapability(actor,'members');
 if(!await first(db,`SELECT 1 FROM members m WHERE m.id=? AND ${membershipManager}`,memberId,actor.id)){
  throw new AuthError(403,'Solo il proprietario può gestire gli abbonamenti dello staff.');
 }
}

export async function readMembershipPeriods(db:D1Database,actor:Actor,requestedMember:string|null,before:string|null) {
 const memberId=requestedMember?uid.parse(requestedMember):actor.id;
 const personal=memberId===actor.id;
 if(!personal)await requireMembershipManager(db,actor,memberId);
 const cursor=before?await first<{row:number}>(db,'SELECT rowid AS row FROM membership_periods WHERE id=? AND member_id=?',uid.parse(before),memberId):null;
 if(before&&!cursor)throw new AuthError(400,'Pagina non disponibile. Ricarica lo storico.');
 const periods=await rows<Period>(db,`SELECT p.*,a.name AS operator,
   EXISTS (SELECT 1 FROM membership_periods q WHERE q.corrects_id=p.id) AS corrected
   FROM membership_periods p JOIN members m ON m.id=p.member_id LEFT JOIN members a ON a.id=p.actor_id
   WHERE p.member_id=? AND (? IS NULL OR p.rowid<?) ${personal?'':'AND '+membershipManager}
   ORDER BY p.rowid DESC LIMIT 31`,memberId,cursor?.row??null,cursor?.row??null,...(personal?[]:[actor.id]));
 const page=periods.slice(0,30);
 return {periods:personal?page.map(p=>({...p,actor_id:null,operator:null,note:''})):page,
  next:periods.length>30?page.at(-1)?.id??null:null,latestId:!cursor?page[0]?.id??null:undefined};
}

export async function renewMembership(db:D1Database,actor:Actor,input:Extract<z.infer<typeof managementInput>,{action:'renew-membership'}>) {
 await requireMembershipManager(db,actor,input.memberId);
 if(input.startsOn>input.endsOn)throw new AuthError(400,'La scadenza deve essere uguale o successiva all’inizio.');
 const existing=await first<Period>(db,'SELECT * FROM membership_periods WHERE id=?',input.id);
 if(existing){
  if(existing.actor_id===actor.id&&existing.member_id===input.memberId&&existing.subscription_type===input.subscriptionType&&
   existing.starts_on===input.startsOn&&existing.ends_on===input.endsOn&&existing.price_cents===input.priceCents&&
   existing.note===input.note&&existing.corrects_id===input.correctsId)return {ok:true};
  throw new AuthError(409,'Questa richiesta è già stata usata per un rinnovo differente.');
 }
 const [inserted]=await db.batch([
  db.prepare(`INSERT INTO membership_periods (id,member_id,subscription_type,starts_on,ends_on,price_cents,note,actor_id,recorded_at,corrects_id)
   SELECT ?,m.id,?,?,?,?,?,?,?,? FROM members m WHERE m.id=?
   AND (SELECT p.id FROM membership_periods p WHERE p.member_id=m.id ORDER BY p.rowid DESC LIMIT 1) IS ?
   AND (? IS NULL OR EXISTS (SELECT 1 FROM membership_periods p WHERE p.id=? AND p.member_id=m.id
    AND NOT EXISTS (SELECT 1 FROM membership_periods q WHERE q.corrects_id=p.id)))
   AND ${membershipManager}
   ON CONFLICT(id) DO NOTHING`)
   .bind(input.id,input.subscriptionType,input.startsOn,input.endsOn,input.priceCents,input.note,actor.id,new Date().toISOString(),
    input.correctsId,input.memberId,input.expectedLatestId,input.correctsId,input.correctsId,actor.id),
  db.prepare(`UPDATE members AS m SET (subscription_type,subscription_expires_on)=(
    SELECT effective_subscription_type,effective_expires_on FROM ${membersWithCoverage('id=?')}
   ) WHERE m.id=? AND EXISTS (SELECT 1 FROM membership_periods p WHERE p.id=? AND p.member_id=m.id AND p.actor_id=?)`)
   .bind(romeDate(),input.memberId,input.memberId,input.id,actor.id),
 ]);
 if(!inserted.meta.changes)throw new AuthError(409,'Lo storico è stato aggiornato o il profilo è riservato. Ricarica prima di riprovare.');
 return {ok:true};
}

type ManagementInput=z.infer<typeof managementInput>;
export async function readAnnouncements(db:D1Database,actor:Actor,manage:boolean,before:string|null=null) {
 if(manage)requireCapability(actor,'communications');
 const today=romeDate();
 const limit=manage?100:30;
 const cursor=before===null?null:z.tuple([z.literal([0,1]),day,z.string().min(1).max(64),uid])
  .parse(JSON.parse(z.string().max(512).parse(before)));
 const list=await rows<{id:string;category:string;starts_on:string;created_at:string}>(db,
  `SELECT n.id,n.title,n.body,n.category,n.starts_on,n.ends_on,n.archived_at,n.created_at,
  ${manage?'a.name AS author, n.notify_at IS NOT NULL AS pushed':"NULL AS author, 0 AS pushed"},r.read_at
  FROM gym_announcements n LEFT JOIN gym_announcement_reads r ON r.announcement_id=n.id AND r.member_id=?
  ${manage?'LEFT JOIN members a ON a.id=n.created_by WHERE 1':"WHERE n.archived_at IS NULL AND n.starts_on<=? AND (n.ends_on IS NULL OR n.ends_on>=?)"}
  ${cursor?"AND ((n.category='urgent'),n.starts_on,n.created_at,n.id)<(?,?,?,?)":''}
  ORDER BY (n.category='urgent') DESC,n.starts_on DESC,n.created_at DESC,n.id DESC LIMIT ${limit+1}`,
  actor.id,...(manage?[]:[today,today]),...(cursor??[]));
 const last=list[limit-1];
 return {announcements:list.slice(0,limit),next:list.length>limit?
  JSON.stringify([Number(last.category==='urgent'),last.starts_on,last.created_at,last.id]):null};
}

export async function writeAnnouncement(db:D1Database,actor:Actor,input:Extract<ManagementInput,{action:'publish-announcement'}|{action:'archive-announcement'|'read-announcement'}>) {
 const now=new Date().toISOString();
 if(input.action==='read-announcement'){
  const today=romeDate();
  await db.prepare(`INSERT INTO gym_announcement_reads (announcement_id,member_id,read_at)
   SELECT n.id,?,? FROM gym_announcements n JOIN members m ON m.id=? WHERE n.id=? AND n.archived_at IS NULL
   AND n.starts_on<=? AND (n.ends_on IS NULL OR n.ends_on>=?) AND m.status='active' AND m.app_access_blocked=0
   ON CONFLICT(announcement_id,member_id) DO NOTHING`).bind(actor.id,now,actor.id,input.id,today,today).run();
  return {ok:true};
 }
 requireCapability(actor,'communications');
 const writer=`EXISTS (SELECT 1 FROM members a WHERE a.id=? AND ${activeStaffSql('a','communications')})`;
 if(input.action==='archive-announcement'){
  await db.prepare(`UPDATE gym_announcements SET archived_at=? WHERE id=? AND archived_at IS NULL AND ${writer}`).bind(now,input.id,actor.id).run();
  return {ok:true};
 }
 if(input.action!=='publish-announcement')throw new AuthError(400,'Operazione non valida.');
 if(input.endsOn&&input.startsOn>input.endsOn)throw new AuthError(400,'Controlla il periodo della comunicazione.');
 const published=await db.prepare(`INSERT INTO gym_announcements
  (id,title,body,category,starts_on,ends_on,created_by,created_at,notify_at)
  SELECT ?,?,?,?,?,?,?,?,? WHERE ${writer} ON CONFLICT(id) DO NOTHING`)
  .bind(input.id,input.title,input.body,input.category,input.startsOn,input.endsOn,actor.id,now,input.push?now:null,actor.id).run();
 if(!published.meta.changes&&!await first(db,`SELECT 1 FROM gym_announcements WHERE id=? AND created_by=? AND title=? AND body=?
  AND category=? AND starts_on=? AND ends_on IS ? AND (notify_at IS NOT NULL)=?`,
  input.id,actor.id,input.title,input.body,input.category,input.startsOn,input.endsOn,Number(input.push))){
  throw new AuthError(409,'La comunicazione è cambiata. Ricarica prima di riprovare.');
 }
 return {ok:true};
}

export async function managementDashboard(db:D1Database,actor:Actor) {
 if(actor.role!=='admin')throw new AuthError(403,'Il tuo ruolo non consente questa operazione.');
 const today=romeDate(),soon=addCalendarDays(today,MEMBER_EXPIRY_SOON_DAYS);
 const workoutSoon=addCalendarDays(today,WORKOUT_EXPIRY_NOTICE_DAYS);
 const members=hasStaffCapability(actor,'members')?await first(db,`SELECT
  COUNT(*) total, COALESCE(SUM(status='active'),0) active, COALESCE(SUM(status='suspended'),0) suspended,
  COALESCE(SUM(app_access_blocked=1),0) blocked,
  COALESCE(SUM(effective_expires_on BETWEEN ? AND ?),0) memberships_soon,
  COALESCE(SUM(effective_expires_on<?),0) memberships_expired,
  COALESCE(SUM(medical_certificate_expires_on BETWEEN ? AND ?),0) certificates_soon,
  COALESCE(SUM(medical_certificate_expires_on<?),0) certificates_expired
  FROM ${membersWithCoverage("role='user'")}`,today,soon,today,today,soon,today,today):null;
 const machines=hasStaffCapability(actor,'catalog')?await first(db,`SELECT
  COALESCE(SUM(status IN ('maintenance','out_of_service')),0) AS maintenance FROM machines`):null;
 const workoutExpiries=hasStaffCapability(actor,'workouts')?await first(db,`SELECT
  COALESCE(SUM(expires_on<?),0) AS expired,COALESCE(SUM(expires_on BETWEEN ? AND ?),0) AS soon
  FROM workouts WHERE official=1 AND archived=0`,today,today,workoutSoon):null;
 return {members,machines,workoutExpiries};
}
