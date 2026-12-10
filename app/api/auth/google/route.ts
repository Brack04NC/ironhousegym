import { z } from 'zod';
import { readLimitedJson } from '@/lib/auth-request';
import { AuthError, authReply, challengeCookie, googleChallenge, googleSignIn, requireSameOrigin, sessionCookies } from '@/lib/gym-auth';
export const dynamic = 'force-dynamic';
function failure(error: unknown): Response {
  if (error instanceof AuthError) return authReply({ error: error.message, code: error.code }, error.status);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return authReply({ error: 'Richiesta di accesso non valida.' }, 400);
  // Never log credentials or provider payloads.
  return authReply({ error: 'Accesso temporaneamente non disponibile. Riprova.' }, 503);
}
export async function GET(req: Request): Promise<Response> {
  try {
    if (req.headers.get('sec-fetch-site') === 'cross-site') throw new AuthError(403, 'Origine della richiesta non consentita.');
    const data = await googleChallenge(req.headers), response = authReply(data);
    challengeCookie(response, data.nonce);
    return response;
  } catch (error) { return failure(error); }
}
export async function POST(req: Request): Promise<Response> {
  try {
    requireSameOrigin(req);
    const body = z.object({ credential: z.string().min(1).max(16000), nonce: z.string().length(43) }).parse(await readLimitedJson(req, 20000));
    const token = await googleSignIn(req.headers, body.credential, body.nonce), response = authReply({ ok: true });
    sessionCookies(response, token);
    return response;
  } catch (error) { return failure(error); }
}
