import {z} from 'zod';
import {readLimitedJson} from '@/lib/auth-request';
import {AuthError, authReply, requireSameOrigin} from '@/lib/gym-auth';
import {createWorkoutShare, requireActiveShareMember, revokeWorkoutShare, workoutShareStatus} from '@/lib/workout-shares';

export const dynamic = 'force-dynamic';
const workoutId = z.string().min(1).max(100);
const change = z.discriminatedUnion('action', [
  z.object({action:z.literal('create'),workoutId,includeWeights:z.boolean().default(false)}),
  z.object({action:z.literal('revoke'),workoutId}),
]);

function failure(error: unknown) {
  if (error instanceof AuthError) return authReply({error:error.message},error.status);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return authReply({error:'Richiesta di condivisione non valida.'},400);
  return authReply({error:'Impossibile gestire il link. Riprova.'},503);
}

export async function GET(req: Request) {
  try {
    const member = await requireActiveShareMember(req.headers);
    const id = workoutId.parse(new URL(req.url).searchParams.get('workoutId'));
    return authReply(await workoutShareStatus(member,id));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: Request) {
  try {
    requireSameOrigin(req);
    const member = await requireActiveShareMember(req.headers);
    const body = change.parse(await readLimitedJson(req,1024));
    if (body.action === 'revoke') {
      await revokeWorkoutShare(member,body.workoutId);
      return authReply({active:false,includeWeights:false});
    }
    const token = await createWorkoutShare(member,body.workoutId,body.includeWeights);
    return authReply({active:true,includeWeights:body.includeWeights,url:new URL('/scheda/'+token,req.url).href,attribution:member.username??member.name},201);
  } catch (error) {
    return failure(error);
  }
}
