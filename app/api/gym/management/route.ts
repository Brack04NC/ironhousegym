import { z } from 'zod';
import { readLimitedJson } from '@/lib/auth-request';
import { AuthError, authReply, requireSameOrigin } from '@/lib/gym-auth';
import { database } from '@/lib/gym-db';
import { managementActor, managementDashboard, managementInput, readAnnouncements, readMembershipPeriods, renewMembership,
  requireCapability, updateStaffRole, writeAnnouncement } from '@/lib/gym-management';
import { confirmMemberAccessChange } from '@/lib/password-access';

export const dynamic='force-dynamic';
function failure(error:unknown) {
 if(error instanceof AuthError)return authReply({error:error.message,code:error.code},error.status);
 if(error instanceof z.ZodError)return authReply({error:error.issues[0]?.message??'Controlla i campi.'},400);
 if(error instanceof SyntaxError)return authReply({error:'Richiesta non valida.'},400);
 return authReply({error:'Impossibile completare l’operazione. Riprova.'},503);
}
export async function GET(req:Request) {
 try{
  const db=database(),{member}=await managementActor(req,db),params=new URL(req.url).searchParams;
  switch(params.get('view')){
   case 'memberships':return authReply(await readMembershipPeriods(db,member,params.get('member'),params.get('before')));
   case 'dashboard':return authReply(await managementDashboard(db,member));
   case 'announcements':return authReply(await readAnnouncements(db,member,params.get('manage')==='1',params.get('before')));
   default:return authReply({error:'Vista non disponibile.'},400);
  }
 }catch(error){return failure(error);}
}
export async function POST(req:Request) {
 try{
  const db=database(),{member,identity}=await managementActor(req,db);
  if(identity.provider!=='chatgpt'||req.headers.has('origin'))requireSameOrigin(req);
  const input=managementInput.parse(await readLimitedJson(req,16_000));
  switch(input.action){
   case 'staff-role':
    requireCapability(member,'staff');
    await confirmMemberAccessChange(req,identity,input.currentPassword);
    return authReply(await updateStaffRole(db,member,input));
   case 'renew-membership':return authReply(await renewMembership(db,member,input));
   default:return authReply(await writeAnnouncement(db,member,input));
  }
 }catch(error){return failure(error);}
}
