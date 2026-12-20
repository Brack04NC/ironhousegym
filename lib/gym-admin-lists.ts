import {z} from 'zod';
import {first, rows} from './gym-db';
import type {AdminList, AdminSummary, Member, WorkoutRecipient} from './gym-types';
import {membersWithCoverage} from './membership-coverage';
import {memberInvitationStatus} from './member-invitation-sql';
import {addCalendarDays,MEMBER_EXPIRY_SOON_DAYS,romeDate} from './member-expiry';
import {scheduleColumns,workoutFromScheduleRow,type WorkoutScheduleRow} from './workout-schedule-db';
import {effectiveStaffRoleSql,hasStaffCapability} from './staff-roles';
import {WORKOUT_EXPIRY_NOTICE_DAYS} from './workout-library';

const pageSize = 40;
const memberFields = 'm.id,m.name,m.email,m.role,m.status,m.created_at';
const memberLifecycleFields = `m.badge_code,m.badge_active,m.app_access_blocked,m.medical_certificate_expires_on,
  m.effective_subscription_type AS subscription_type,m.effective_expires_on AS subscription_expires_on,m.subscription_starts_on`;
const memberRows = `SELECT ${memberFields},${memberLifecycleFields},${effectiveStaffRoleSql('m')} AS staff_role,
  EXISTS (SELECT 1 FROM membership_periods p WHERE p.member_id=m.id AND p.actor_id IS NOT NULL) AS membership_managed,
  (SELECT COUNT(*) FROM workouts w WHERE w.member_id=m.id AND w.official=1 AND w.archived=0) workout_count,
  (SELECT COUNT(*) FROM entries e WHERE e.member_id=m.id) entry_count,
  (SELECT MAX(performed_at) FROM entries e WHERE e.member_id=m.id) last_entry,
  (SELECT ${memberInvitationStatus}
   FROM member_invitations i WHERE i.member_id=m.id
   ORDER BY i.created_at DESC,i.rowid DESC LIMIT 1) last_invitation_status
  FROM ${membersWithCoverage()} m`;
const officialRows = `SELECT w.*,m.name member_name,${scheduleColumns} FROM workouts w JOIN members m ON m.id=w.member_id
  LEFT JOIN workout_schedule s ON s.workout_id=w.id WHERE w.official=1`;
const memberOrder = ' ORDER BY m.created_at DESC,m.id DESC';
const officialOrder = ' ORDER BY w.updated_at DESC,w.id DESC';

export async function readAdminDashboard(db: D1Database, member: Member) {
  const [roster, official, summary] = await Promise.all([
    hasStaffCapability(member,'members')?rows<Member>(db,memberRows+memberOrder+' LIMIT 5',romeDate()):[],
    hasStaffCapability(member,'workouts')?rows<WorkoutScheduleRow>(db,officialRows+' AND w.archived=0'+officialOrder+' LIMIT 3'):[],
    first<AdminSummary>(db,`SELECT
      ${hasStaffCapability(member,'members')?"(SELECT COUNT(*) FROM members WHERE status='active')":'0'} activeMembers,
      ${hasStaffCapability(member,'workouts')?'(SELECT COUNT(*) FROM workouts WHERE official=1 AND archived=0)':'0'} activeOfficialWorkouts,
      ${hasStaffCapability(member,'staff')?'(SELECT COUNT(*) FROM entries)':'0'} entries`),
  ]);
  return {
    members: roster,
    adminWorkouts: official.map(row=>workoutFromScheduleRow(row)),
    adminSummary: summary??undefined,
  };
}

export async function readLegacyAdminLists(db: D1Database, member: Member) {
  const [members, official] = await Promise.all([
    hasStaffCapability(member,'members')?rows<Member>(db,memberRows+memberOrder,romeDate()):[],
    hasStaffCapability(member,'workouts')?rows<WorkoutScheduleRow>(db,officialRows+' ORDER BY w.archived,w.updated_at DESC,w.id DESC'):[],
  ]);
  return {members, adminWorkouts:official.map(row=>workoutFromScheduleRow(row))};
}

const cursorPart = z.string().min(1).max(200);
const emailInput = z.email().max(200);

function listPage<T extends {id: string}>(result: T[], total: number|undefined, time: (row: T) => string): AdminList<T> {
  const items = result.slice(0,pageSize), last = items.at(-1);
  return {items,total,next:last&&result.length>pageSize?{time:time(last),id:last.id}:null};
}

// SQLite lower() is ASCII-only. Fold the uppercase accents used in the gym's Italian search.
function searchField(field: string) {
  return Array.from('ÀÈÉÌÒÓÙÍÚ').reduce((sql, upper) =>
    `replace(${sql},'${upper}','${upper.toLowerCase()}')`, 'lower('+field+')');
}
const matchingMember = ['m.name','m.email',"coalesce(m.effective_subscription_type,'')","coalesce(m.badge_code,'')"]
  .map(field=>`instr(${searchField(field)},?)>0`).join(' OR ');
const matchingOfficial = `instr(${searchField("w.title || ' ' || m.name")},?)>0`;
const expiryFilter = z.enum(['all','expired','soon','valid','missing']).default('all');

function expiryScope(column: string, filter: z.infer<typeof expiryFilter>, today: string, soonUntil: string) {
  switch (filter) {
    case 'expired': return { clause: `${column} < ?`, args: [today] };
    case 'soon': return { clause: `${column} BETWEEN ? AND ?`, args: [today, soonUntil] };
    case 'valid': return { clause: `${column} > ?`, args: [soonUntil] };
    case 'missing': return { clause: `${column} IS NULL`, args: [] };
    case 'all': return { clause: '', args: [] };
  }
}

// Older installed clients used recipients + email for the invitation lookup.
// Normalize it before selecting both the required capability and the response.
export function adminListKind(params: URLSearchParams) {
  const list=z.enum(['members','official','recipients','invite']).parse(params.get('adminList'));
  return list==='recipients'&&params.has('email')?'invite':list;
}

export async function readAdminList(db: D1Database, params: URLSearchParams, list: ReturnType<typeof adminListKind>) {
  if(list==='invite'){
    const email=emailInput.parse(params.get('email')?.trim().toLowerCase());
    return {member:await first<Member>(db,'SELECT '+memberFields+' FROM members m WHERE m.email=?',email)};
  }
  if(list==='recipients'){
    // Versions already installed use the original response shape while they update.
    if(!params.has('paged')){
      return {recipients:await rows<WorkoutRecipient>(db,"SELECT id,name,email,status FROM members WHERE status='active' ORDER BY name COLLATE NOCASE,id")};
    }
  }
  const {query,archived,after}=z.object({
    query:z.string().trim().max(300).default(''),
    archived:z.enum(['0','1']).default('0'),
    after:z.object({time:cursorPart,id:cursorPart}).optional(),
  }).parse({
    query:params.get('query')??undefined,archived:params.get('archived')??undefined,
    after:params.has('beforeTime')||params.has('beforeId')
      ? {time:params.get('beforeTime'),id:params.get('beforeId')}
      : undefined,
  });
  const needle=query.toLowerCase();
  const limit=pageSize+1;
  if(list==='recipients'){
    const search=query ? ` AND (instr(${searchField('m.name')},?)>0 OR instr(${searchField('m.email')},?)>0)` : '';
    const cursor=after ? ' AND (m.name COLLATE NOCASE,m.id)>(?,?)' : '';
    const recipients=await rows<WorkoutRecipient>(
      db, "SELECT m.id,m.name,m.email,m.status FROM members m WHERE m.status='active'"
        +search+cursor+' ORDER BY m.name COLLATE NOCASE,m.id LIMIT ?',
      ...(query?[needle,needle]:[]),...(after?[after.time,after.id]:[]),limit,
    );
    return listPage(recipients,undefined,row=>row.name);
  }
  if(list==='members'){
    const filter = z.object({
      subscriptionExpiry:expiryFilter,medicalExpiry:expiryFilter,
      badge:z.enum(['all','active','inactive','missing']).default('all'),
      appAccess:z.enum(['all','allowed','blocked']).default('all'),
      role:z.enum(['all','user','admin']).default('all'),
      status:z.enum(['all','active','suspended']).default('all'),
    }).parse({
      subscriptionExpiry:params.get('subscriptionExpiry')??undefined,status:params.get('status')??undefined,
      medicalExpiry:params.get('medicalExpiry')??undefined,badge:params.get('badge')??undefined,
      appAccess:params.get('appAccess')??undefined,role:params.get('role')??undefined,
    });
    const today=romeDate(),soonUntil=addCalendarDays(today,MEMBER_EXPIRY_SOON_DAYS);
    const subscription=expiryScope('m.effective_expires_on',filter.subscriptionExpiry,today,soonUntil);
    const medical=expiryScope('m.medical_certificate_expires_on',filter.medicalExpiry,today,soonUntil);
    const badgeClauses={all:'',active:'m.badge_code IS NOT NULL AND m.badge_active=1',
      inactive:'m.badge_code IS NOT NULL AND m.badge_active=0',missing:'m.badge_code IS NULL'};
    const clauses=[query?`(${matchingMember})`:'',subscription.clause,medical.clause,badgeClauses[filter.badge],
      filter.appAccess==='all'?'':'m.app_access_blocked=?',filter.role==='all'?'':'m.role=?',
      filter.status==='all'?'':'m.status=?'].filter(Boolean);
    const scope = ' WHERE '+(clauses.join(' AND ')||'1=1');
    const args = [today,...(query?[needle,needle,needle,needle]:[]),...subscription.args,...medical.args,
      ...(filter.appAccess==='all'?[]:[Number(filter.appAccess==='blocked')]),...(filter.role==='all'?[]:[filter.role]),
      ...(filter.status==='all'?[]:[filter.status])];
    const cursor = after ? ' AND (m.created_at,m.id)<(?,?)' : '';
    const [page,count] = await db.batch([
      db.prepare(memberRows+scope+cursor+memberOrder+' LIMIT ?').bind(...args,...(after?[after.time,after.id]:[]),limit),
      ...(!after?[db.prepare(`SELECT COUNT(*) total FROM ${membersWithCoverage()} m`+scope).bind(...args)]:[]),
    ]);
    return listPage(page.results as Member[],(count?.results[0] as {total:number}|undefined)?.total,row=>row.created_at);
  }
  const expires=z.enum(['all','due','expired','soon']).parse(params.get('workoutExpiry')??'all');
  const today=romeDate(),soonUntil=addCalendarDays(today,WORKOUT_EXPIRY_NOTICE_DAYS);
  const expiry=expires==='due'?{clause:'w.expires_on<=?',args:[soonUntil]}:expiryScope('w.expires_on',expires,today,soonUntil);
  const scope = ' AND w.archived=?'+(query?' AND '+matchingOfficial:'')+(expiry.clause?' AND '+expiry.clause:'');
  const args = [Number(archived),...(query?[needle]:[]),...expiry.args];
  const cursor = after ? ' AND (w.updated_at,w.id)<(?,?)' : '';
  const [page,count] = await db.batch([
    db.prepare(officialRows+scope+cursor+officialOrder+' LIMIT ?').bind(...args,...(after?[after.time,after.id]:[]),limit),
    ...(!after?[db.prepare('SELECT COUNT(*) total FROM workouts w JOIN members m ON m.id=w.member_id WHERE w.official=1'+scope).bind(...args)]:[]),
  ]);
  return listPage((page.results as WorkoutScheduleRow[]).map(row=>workoutFromScheduleRow(row)),
    (count?.results[0] as {total:number}|undefined)?.total,row=>row.updated_at);
}
