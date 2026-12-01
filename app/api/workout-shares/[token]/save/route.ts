import {AuthError, authReply, requireSameOrigin} from '@/lib/gym-auth';
import {importWorkoutShare} from '@/lib/import-workout-share';
import {requireActiveShareMember} from '@/lib/workout-shares';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: {params: Promise<{token: string}>}) {
  try {
    requireSameOrigin(req);
    const member = await requireActiveShareMember(req.headers);
    const {token} = await context.params;
    const result = await importWorkoutShare(token, member.id);
    return authReply(result, result.alreadySaved ? 200 : 201);
  } catch (error) {
    if (error instanceof AuthError) return authReply({error: error.message}, error.status);
    return authReply({error: 'Impossibile salvare la scheda. Riprova.'}, 503);
  }
}
