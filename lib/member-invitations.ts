import {database,rows} from './gym-db';
import {AuthError} from './gym-auth';
import {requireInvitationAdmin,confirmInvitationAdmin,createPasswordLink,invitationMember} from './password-access';
import {buildInvitationEmail,deliverInvitationEmail,invitationEmailStatus} from './invitation-email';
import type {InvitationStatus} from './gym-types';
import {memberInvitationStatus} from './member-invitation-sql';
import {activeStaffSql,hasStaffCapability,staffRoleSql} from './staff-roles';

type InvitationHistoryRow = {
 id:string; email:string; purpose:string; delivery:string; created_at:string;
 expires_at:number; accepted_at:string|null; revoked_at:string|null; status:InvitationStatus;
};

export async function getMemberInvitations(headers:Headers,memberId:string){
 const {account}=await requireInvitationAdmin(headers);
 const db=database();
 const member=await invitationMember(db,memberId);
 if(!member)throw new AuthError(404,'Iscritto non trovato.');
 if(member.role==='admin'&&!hasStaffCapability(account,'staff'))throw new AuthError(403,'Solo il proprietario può gestire gli inviti dello staff.');
 const history=await rows<InvitationHistoryRow>(db,`SELECT i.id,i.email,i.purpose,i.delivery,i.created_at,i.expires_at,i.accepted_at,i.revoked_at,
  ${memberInvitationStatus} AS status
  FROM member_invitations i JOIN members m ON m.id=i.member_id
  WHERE i.member_id=? ORDER BY i.created_at DESC,i.rowid DESC LIMIT 10`,memberId);
 const {recovery_email,...details}=member;
 return {member:{...details,recoveryEmailVerified:recovery_email===member.email},emailService:invitationEmailStatus(),
  history};
}
export async function createMemberInvitation(req:Request,input:{memberId:string;expectedEmail:string;currentPassword:string;delivery:'draft'|'email'|'link'}){
 const initialDelivery=input.delivery==='email'?'unconfirmed':input.delivery==='draft'?'draft_ready':'link';
 const {url,...result}=await createPasswordLink(req,input.memberId,input.currentPassword,input.expectedEmail,initialDelivery);
 const email=buildInvitationEmail({name:result.member.name,email:result.member.email,url,expiresAt:result.expiresAt,purpose:result.purpose});
 if(input.delivery!=='email')return {...result,url,email,delivery:initialDelivery};
 let messageId:string;
 try{
  messageId=await deliverInvitationEmail(email);
 }catch{
  return {...result,delivery:'unconfirmed',deliveryError:'Verifica lo stato del messaggio nel servizio email prima di inviarlo di nuovo.'};
 }
 try{
  await database().prepare("UPDATE member_invitations SET delivery='queued',message_id=? WHERE id=?").bind(messageId,result.invitationId).run();
 }catch{
  // The provider accepted the message even when D1 could not record its receipt.
  return {...result,delivery:'queued',deliveryError:'Il servizio ha accettato l’email. Lo storico attende conferma. Conserva questo riferimento per la verifica: '+messageId};
 }
 return {...result,delivery:'queued'};
}
export async function revokeMemberInvitation(req:Request,input:{memberId:string;invitationId:string;currentPassword:string}){
 const actor=await confirmInvitationAdmin(req,input.currentPassword);
 const db=database(),date=new Date().toISOString();
 const authority=`EXISTS (SELECT 1 FROM members a JOIN members target ON target.id=?
  WHERE a.id=? AND ${activeStaffSql('a','members')} AND (target.role='user' OR ${staffRoleSql('a','staff')}))`;
 const result=await db.batch([
  db.prepare(`DELETE FROM password_setup_tokens WHERE token_hash IN (SELECT token_hash FROM member_invitations WHERE id=? AND member_id=? AND accepted_at IS NULL AND revoked_at IS NULL AND ${authority})`)
   .bind(input.invitationId,input.memberId,input.memberId,actor.id),
  db.prepare(`UPDATE member_invitations SET revoked_at=? WHERE id=? AND member_id=? AND accepted_at IS NULL AND revoked_at IS NULL AND ${authority}`)
   .bind(date,input.invitationId,input.memberId,input.memberId,actor.id),
 ]);
 if(!result[1].meta.changes)throw new AuthError(409,'L’invito è già stato utilizzato o annullato. Aggiorna l’elenco.');
 return {ok:true};
}
