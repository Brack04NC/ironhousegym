import {env, waitUntil} from 'cloudflare:workers';
import {z} from 'zod';
import {readLimitedJson} from '@/lib/auth-request';
import {AuthError, authReply, requireSameOrigin} from '@/lib/gym-auth';
import {notifyAdminInviteRequests} from '@/lib/push-reminders';
import {requestWorkoutInvite} from '@/lib/workout-invite-requests';

export const dynamic = 'force-dynamic';
const requestBody = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().max(200).email().toLowerCase(),
});

export async function POST(req: Request, {params}: {params: Promise<{token: string}>}) {
  try {
    requireSameOrigin(req);
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      throw new AuthError(415, 'Formato della richiesta non valido.');
    }
    const {name, email} = requestBody.parse(await readLimitedJson(req, 4096));
    const {token} = await params;
    const {created, retryAfter} = await requestWorkoutInvite(req, token, name, email);
    if (retryAfter) {
      const response = authReply({error: 'Troppe richieste. Attendi prima di riprovare.'}, 429);
      response.headers.set('Retry-After', String(retryAfter));
      return response;
    }
    if (created) {
      const notification = notifyAdminInviteRequests(env as unknown as Cloudflare.Env).catch(() => {});
      try {
        waitUntil(notification);
      } catch {
        await notification;
      }
    }
    return authReply({ok: true}, 202);
  } catch (error) {
    if (error instanceof AuthError) return authReply({error: error.message}, error.status);
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return authReply({error: 'Controlla il nome e l’indirizzo email.'}, 400);
    }
    return authReply({error: 'Impossibile inviare la richiesta. Riprova.'}, 503);
  }
}
