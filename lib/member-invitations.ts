import {database,first,rows} from './gym-db';
import {AuthError} from './gym-auth';
import {requireInvitationAdmin,confirmInvitationAdmin,createPasswordLink} from './password-access';
import {buildInvitationEmail,deliverInvitationEmail,invitationEmailStatus} from './invitation-email';

export async function getMemberInvitations(headers:Headers,memberId:string){
 await requireInvitationAdmin(headers);
 const db=database();
 const member=await first<{id:string;name:string;email:string;status:string;has_password:number}>(db,'SELECT m.id,m.name,m.email,m.status,EXISTS(SELECT 1 FROM member_credentials c WHERE c.member_id=m.id) has_password FROM members m WHERE m.id=?',memberId);
 if(!member)throw new AuthError(404,'Iscritto non trovato.');
 const history=await rows<{id:string;email:string;purpose:string;delivery:string;created_at:string;expires_at:number;accepted_at:string|null;revoked_at:string|null}>(db,'SELECT id,email,purpose,delivery,created_at,expires_at,accepted_at,revoked_at FROM member_invitations WHERE member_id=? ORDER BY created_at DESC LIMIT 10',memberId);
 return {member,emailService:invitationEmailStatus(),history:history.map(row=>({...row,status:row.accepted_at?'accepted':row.revoked_at?'revoked':row.expires_at<=Date.now()/1000?'expired':'pending'}))};
}
export async function createMemberInvitation(req:Request,input:{memberId:string;expectedEmail:string;currentPassword:string;delivery:'draft'|'email'|'link'}){
 await requireInvitationAdmin(req.headers);
 if(input.delivery==='email'&&!invitationEmailStatus().ready)throw new AuthError(503,'Invio automatico non attivo. Scegli “Prepara email” per inviarla dal tuo programma di posta.');
 const initialDelivery=input.delivery==='email'?'unconfirmed':input.delivery==='draft'?'draft_ready':'link';
 const result=await createPasswordLink(req,input.memberId,input.currentPassword,input.expectedEmail,initialDelivery);
 const email=buildInvitationEmail({name:result.member.name,email:result.member.email,url:result.url,expiresAt:result.expiresAt,purpose:result.purpose});
 if(input.delivery!=='email')return {...result,email,delivery:initialDelivery};
 let messageId:string;
 try{
  messageId=await deliverInvitationEmail(email);
 }catch{
  return {...result,email,delivery:'unconfirmed',deliveryError:'Verifica lo stato del messaggio nel servizio email prima di inviarlo di nuovo.'};
 }
 try{
  await database().prepare("UPDATE member_invitations SET delivery='queued',message_id=? WHERE id=?").bind(messageId,result.invitationId).run();
 }catch{
  // The provider accepted the message even when D1 could not record its receipt.
  return {...result,email,delivery:'queued',deliveryError:'Il servizio ha accettato l’email. Lo storico attende conferma. Conserva questo riferimento per la verifica: '+messageId};
 }
 return {...result,email,delivery:'queued'};
}
export async function revokeMemberInvitation(req:Request,input:{memberId:string;invitationId:string;currentPassword:string}){
 await confirmInvitationAdmin(req,input.currentPassword);
 const db=database(),date=new Date().toISOString();
 const result=await db.batch([
  db.prepare('DELETE FROM password_setup_tokens WHERE token_hash IN (SELECT token_hash FROM member_invitations WHERE id=? AND member_id=? AND accepted_at IS NULL AND revoked_at IS NULL)').bind(input.invitationId,input.memberId),
  db.prepare('UPDATE member_invitations SET revoked_at=? WHERE id=? AND member_id=? AND accepted_at IS NULL AND revoked_at IS NULL').bind(date,input.invitationId,input.memberId),
 ]);
 if(!result[1].meta.changes)throw new AuthError(409,'L’invito è già stato utilizzato o annullato. Aggiorna l’elenco.');
 return {ok:true};
}
