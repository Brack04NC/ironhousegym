import {z} from 'zod';
import {first, rows} from './gym-db';
import type {AdminList, AdminSummary, Member, Workout, WorkoutRecipient} from './gym-types';
import {memberInvitationStatus} from './member-invitation-sql';

const pageSize = 40;
const memberFields = 'm.id,m.name,m.email,m.role,m.status,m.created_at,m.subscription_type';
const memberRows = `SELECT ${memberFields},
  (SELECT COUNT(*) FROM workouts w WHERE w.member_id=m.id AND w.official=1 AND w.archived=0) workout_count,
  (SELECT COUNT(*) FROM entries e WHERE e.member_id=m.id) entry_count,
  (SELECT MAX(performed_at) FROM entries e WHERE e.member_id=m.id) last_entry,
  (SELECT ${memberInvitationStatus}
   FROM member_invitations i WHERE i.member_id=m.id
   ORDER BY i.created_at DESC,i.rowid DESC LIMIT 1) last_invitation_status
  FROM members m`;
const officialRows = 'SELECT w.*,m.name member_name FROM workouts w JOIN members m ON m.id=w.member_id WHERE w.official=1';
const memberOrder = ' ORDER BY m.created_at DESC,m.id DESC';
const officialOrder = ' ORDER BY w.updated_at DESC,w.id DESC';

export async function readAdminDashboard(db: D1Database) {
  const [roster, official, summary] = await db.batch([
    db.prepare(memberRows + memberOrder + ' LIMIT 5'),
    db.prepare(officialRows + ' AND w.archived=0' + officialOrder + ' LIMIT 3'),
    db.prepare(`SELECT
      (SELECT COUNT(*) FROM members WHERE status='active') activeMembers,
      (SELECT COUNT(*) FROM workouts WHERE official=1 AND archived=0) activeOfficialWorkouts,
      (SELECT COUNT(*) FROM entries) entries`),
  ]);
  return {
    members: roster.results as Member[],
    adminWorkouts: official.results as Workout[],
    adminSummary: summary.results[0] as AdminSummary,
  };
}

export async function readLegacyAdminLists(db: D1Database) {
  const [members, adminWorkouts] = await Promise.all([
    rows<Member>(db, memberRows + memberOrder),
    rows<Workout>(db, officialRows + ' ORDER BY w.archived,w.updated_at DESC,w.id DESC'),
  ]);
  return {members, adminWorkouts};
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
const matchingMember = ['m.name','m.email',"coalesce(m.subscription_type,'')"]
  .map(field=>`instr(${searchField(field)},?)>0`).join(' OR ');
const matchingOfficial = `instr(${searchField("w.title || ' ' || m.name")},?)>0`;

export async function readAdminList(db: D1Database, params: URLSearchParams) {
  const list = z.enum(['members','official','recipients']).parse(params.get('adminList'));
  if(list==='recipients'){
    const email = params.get('email');
    if(email!==null)return {member:await first<Member>(db,'SELECT '+memberFields+' FROM members m WHERE m.email=?',emailInput.parse(email.trim().toLowerCase()))};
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
    const scope = query ? ` WHERE (${matchingMember})` : ' WHERE 1=1';
    const args = query ? [needle,needle,needle] : [];
    const cursor = after ? ' AND (m.created_at,m.id)<(?,?)' : '';
    const [page,count] = await db.batch([
      db.prepare(memberRows+scope+cursor+memberOrder+' LIMIT ?').bind(...args,...(after?[after.time,after.id]:[]),limit),
      ...(!after?[db.prepare('SELECT COUNT(*) total FROM members m'+scope).bind(...args)]:[]),
    ]);
    return listPage(page.results as Member[],(count?.results[0] as {total:number}|undefined)?.total,row=>row.created_at);
  }
  const scope = ' AND w.archived=?'+(query?' AND '+matchingOfficial:'');
  const args = query ? [Number(archived),needle] : [Number(archived)];
  const cursor = after ? ' AND (w.updated_at,w.id)<(?,?)' : '';
  const [page,count] = await db.batch([
    db.prepare(officialRows+scope+cursor+officialOrder+' LIMIT ?').bind(...args,...(after?[after.time,after.id]:[]),limit),
    ...(!after?[db.prepare('SELECT COUNT(*) total FROM workouts w JOIN members m ON m.id=w.member_id WHERE w.official=1'+scope).bind(...args)]:[]),
  ]);
  return listPage(page.results as Workout[],(count?.results[0] as {total:number}|undefined)?.total,row=>row.updated_at);
}
