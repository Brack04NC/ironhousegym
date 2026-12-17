import {z} from 'zod';
import {readLimitedJson} from '@/lib/auth-request';
import {AuthError, authReply, requireGymIdentity, requireSameOrigin} from '@/lib/gym-auth';
import {database, first} from '@/lib/gym-db';
import {personalGoalArchiveSchema,personalGoalChangeSchema} from '@/lib/training-insights';
import {
  readPersonalGoals, readProgression, savePersonalGoal, saveProgressionPreference, TrainingInsightsError,
} from '@/lib/training-insights-db';

export const dynamic='force-dynamic';
const id=z.string().min(1).max(200);
const expected=z.object({expectedMemberId:id, operationId:z.uuid()});
const revision=z.number().int().positive().nullable();
const input=z.discriminatedUnion('action',[
  personalGoalChangeSchema.extend(expected.shape),
  personalGoalArchiveSchema.extend(expected.shape),
  expected.extend({action:z.literal('progression'),exerciseId:id,revision,
    incrementKg:z.number().finite().min(.25).max(20),referenceKg:z.number().finite().min(0).max(2000).nullable()}),
]);

async function actor(req:Request) {
  const identity=await requireGymIdentity(req.headers);
  const db=database();
  const member=await first<{id:string}>(db,`SELECT id FROM members WHERE
    ${identity.memberId ? 'id=?' : 'auth_id=?'} AND status='active' AND app_access_blocked=0`,identity.memberId??identity.authId);
  if (!member) throw new AuthError(403,'I dati di allenamento sono disponibili solo al tuo account.');
  return {db,memberId:member.id};
}

function failure(error:unknown) {
  if (error instanceof AuthError) return authReply({error:error.message,code:error.code,memberId:error.memberId},error.status);
  if (error instanceof TrainingInsightsError) return authReply({error:error.message},error.status);
  if (error instanceof z.ZodError) return authReply({error:'Controlla i valori inseriti. '+error.issues[0]?.message},400);
  if (error instanceof SyntaxError) return authReply({error:'Richiesta non valida.'},400);
  console.error({event:'iron.training_insights.request_failed'});
  return authReply({error:'Dati di allenamento temporaneamente non disponibili. Riprova.'},503);
}

export async function GET(req:Request) {
  try {
    const {db,memberId}=await actor(req);
    const params=new URL(req.url).searchParams;
    if (params.get('owner')!==memberId) throw new AuthError(403,'L’account attivo è cambiato.');
    const exerciseId=params.get('exercise');
    return authReply(exerciseId ? await readProgression(db,memberId,id.parse(exerciseId))
      : {goals:await readPersonalGoals(db,memberId)});
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req:Request) {
  try {
    requireSameOrigin(req);
    const {db,memberId}=await actor(req);
    const body=input.parse(await readLimitedJson(req,4096));
    if (body.expectedMemberId!==memberId) throw new AuthError(403,'L’account attivo è cambiato.','account_changed');
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(body)));
    const operation=body.operationId+':'+Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
    if (body.action==='progression') {
      const {incrementKg,referenceKg,revision}=body;
      return authReply({preference:await saveProgressionPreference(db,memberId,body.exerciseId,{incrementKg,referenceKg,revision},operation)});
    }
    const revision=await savePersonalGoal(db,memberId,body.id,body.revision,operation,
      body.action==='goal' ? body.goal : {archived:body.archived},new Date(),body.action==='goal' ? body.createdOn : undefined);
    const [goal]=await readPersonalGoals(db,memberId,undefined,true,body.id);
    return authReply({ok:true,id:body.id,revision,goal});
  } catch (error) {
    return failure(error);
  }
}
