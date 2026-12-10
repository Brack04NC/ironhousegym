import {z} from 'zod';
import {readLimitedJson} from '@/lib/auth-request';
import {AuthError,authReply,requireSameOrigin,sessionCookies} from '@/lib/gym-auth';
import {credentialStatus,passwordSignIn,saveCredentials,createPasswordLink,activatePassword,newPassword,usernameInput,requestRecoveryEmailVerification,verifyRecoveryEmail} from '@/lib/password-access';
export const dynamic='force-dynamic';
const schema=z.discriminatedUnion('action',[
 z.object({action:z.literal('login'),identifier:z.string().trim().min(1).max(254),password:z.string().min(1).max(128)}),
 z.object({action:z.literal('save'),username:usernameInput,password:newPassword,currentPassword:z.string().max(128).default('')}),
 z.object({action:z.literal('invite'),memberId:z.string().min(1).max(100),currentPassword:z.string().max(128).default('')}),
 z.object({action:z.literal('activate'),token:z.string().max(100),username:usernameInput,password:newPassword}),
 z.object({action:z.literal('request-recovery-email'),currentPassword:z.string().max(128).default('')}),
 z.object({action:z.literal('verify-recovery-email'),code:z.string().regex(/^\d{8}$/,'Inserisci il codice di 8 cifre.')}),
]);
function failure(error:unknown){
 if(error instanceof AuthError){const r=authReply({error:error.message,code:error.code},error.status);if(error.status===429)r.headers.set('Retry-After','600');return r;}
 if(error instanceof z.ZodError){
  const issue=error.issues[0], message=issue?.message||'Controlla i dati inseriti.';
  return authReply({error:message,...(issue?.path[0]==='username'?{field:'username'}:{})},400);
 }
 if(error instanceof SyntaxError)return authReply({error:'Richiesta non valida.'},400);
 if(/unique constraint.*member_credentials\.username|idx_credentials_username/i.test(error instanceof Error?error.message:''))return authReply({error:'Nome utente non disponibile. Scegline un altro.',field:'username'},409);
 return authReply({error:'Accesso temporaneamente non disponibile. Riprova.'},503);
}

export async function GET(req:Request){try{
 if(req.headers.get('sec-fetch-site')==='cross-site')throw new AuthError(403,'Origine della richiesta non consentita.');
 return authReply(await credentialStatus(req.headers));
}catch(error){return failure(error);}}
export async function POST(req:Request){try{
 requireSameOrigin(req);
 if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw new AuthError(415,'Formato della richiesta non valido.');
 const body=schema.parse(await readLimitedJson(req));
 if(body.action==='invite')return authReply(await createPasswordLink(req,body.memberId,body.currentPassword));
 if(body.action==='request-recovery-email')return authReply(await requestRecoveryEmailVerification(req,body.currentPassword));
 if(body.action==='verify-recovery-email')return authReply(await verifyRecoveryEmail(req,body.code));
 const token=body.action==='login'?await passwordSignIn(req,body.identifier,body.password):body.action==='save'?await saveCredentials(req,body.username,body.password,body.currentPassword):await activatePassword(req,body.token,body.username,body.password);
 const response=authReply({ok:true});sessionCookies(response,token);return response;
}catch(error){return failure(error);}}
