import {z} from 'zod';
import {readLimitedJson} from '@/lib/auth-request';
import {AuthError,authReply,requireSameOrigin} from '@/lib/gym-auth';
import {getMemberInvitations,createMemberInvitation,revokeMemberInvitation} from '@/lib/member-invitations';
export const dynamic='force-dynamic';
const clean=z.string().trim().min(1).max(100);
const schema=z.discriminatedUnion('action',[
 z.object({action:z.literal('create'),memberId:clean,expectedEmail:z.string().email().max(200),currentPassword:z.string().max(128).default(''),delivery:z.enum(['draft','email','link']).default('draft')}),
 z.object({action:z.literal('revoke'),memberId:clean,invitationId:clean,currentPassword:z.string().max(128).default('')}),
]);
function failure(error:unknown){
 if(error instanceof AuthError)return authReply({error:error.message},error.status);
 if(error instanceof z.ZodError||error instanceof SyntaxError)return authReply({error:'Controlla i dati dell’invito.'},400);
 return authReply({error:'Impossibile completare l’invito. Riprova.'},503);
}
export async function GET(req:Request){try{
 if(req.headers.get('sec-fetch-site')==='cross-site')throw new AuthError(403,'Origine della richiesta non consentita.');
 const memberId=clean.parse(new URL(req.url).searchParams.get('member'));
 return authReply(await getMemberInvitations(req.headers,memberId));
}catch(error){return failure(error);}}
export async function POST(req:Request){try{
 requireSameOrigin(req);
 if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw new AuthError(415,'Formato della richiesta non valido.');
 const body=schema.parse(await readLimitedJson(req,4096));
 return authReply(body.action==='create'?await createMemberInvitation(req,body):await revokeMemberInvitation(req,body));
}catch(error){return failure(error);}}
