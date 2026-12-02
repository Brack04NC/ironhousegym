import {z} from 'zod';
import {readLimitedJson} from '@/lib/auth-request';
import {AuthError, authReply, requireSameOrigin} from '@/lib/gym-auth';
import {requireInvitationAdmin} from '@/lib/password-access';
import {getPendingInviteRequests, handleInviteRequest, pendingInviteCount} from '@/lib/workout-invite-requests';

export const dynamic = 'force-dynamic';
const requestBody = z.object({action: z.enum(['resolve', 'dismiss']), id: z.string().uuid()});

function failure(error: unknown) {
  if (error instanceof AuthError) return authReply({error: error.message}, error.status);
  if (error instanceof z.ZodError || error instanceof SyntaxError) {
    return authReply({error: 'Controlla i dati della richiesta di invito.'}, 400);
  }
  return authReply({error: 'Impossibile gestire le richieste di invito. Riprova.'}, 503);
}

export async function GET(req: Request) {
  try {
    if (req.headers.get('sec-fetch-site') === 'cross-site') {
      throw new AuthError(403, 'Origine della richiesta non consentita.');
    }
    await requireInvitationAdmin(req.headers);
    const params = new URL(req.url).searchParams;
    if (params.get('count') === '1') return authReply(await pendingInviteCount());
    const after = params.has('beforeDate') || params.has('beforeId')
      ? z.object({date:z.iso.datetime(),id:z.string().uuid()}).parse({
        date:params.get('beforeDate'), id:params.get('beforeId'),
      })
      : undefined;
    return authReply(await getPendingInviteRequests(after));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: Request) {
  try {
    requireSameOrigin(req);
    const {account} = await requireInvitationAdmin(req.headers);
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      throw new AuthError(415, 'Formato della richiesta non valido.');
    }
    const {action, id} = requestBody.parse(await readLimitedJson(req, 4096));
    return authReply(await handleInviteRequest(id, action, account.id));
  } catch (error) {
    return failure(error);
  }
}
