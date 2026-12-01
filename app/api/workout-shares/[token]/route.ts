import {authReply} from '@/lib/gym-auth';
import {getActiveShareMember, publicWorkoutShare, readWorkoutShare} from '@/lib/workout-shares';

export const dynamic = 'force-dynamic';

export async function GET(req:Request, context:{params:Promise<{token:string}>}) {
  try {
    const {token} = await context.params;
    const share = await readWorkoutShare(token);
    if (!share) return authReply({error:'Questo link è stato revocato o non è disponibile.'},404);
    const member = await getActiveShareMember(req.headers);
    return authReply({workout:publicWorkoutShare(share), signedIn:!!member});
  } catch {
    return authReply({error:'Impossibile caricare la scheda. Riprova.'},503);
  }
}
