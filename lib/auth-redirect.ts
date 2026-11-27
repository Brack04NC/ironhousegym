import { AuthError, authReply, clearAuthCookies, clearGoogleSession } from './gym-auth';
export async function authRedirect(req: Request, path: '/signin-with-chatgpt' | '/signout-with-chatgpt'): Promise<Response> {
  try {
    const origin = req.headers.get('origin');
    if (req.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== new URL(req.url).origin)) {
      throw new AuthError(403, 'Origine della richiesta non consentita.');
    }
    await clearGoogleSession(req.headers);
    const response = new Response(null, { status: 303, headers: { Location: path + '?return_to=%2F', 'Cache-Control': 'private, no-store' } });
    clearAuthCookies(response);
    return response;
  } catch (error) {
    return authReply({ error: error instanceof AuthError ? error.message : 'Impossibile cambiare account. Riprova.' }, error instanceof AuthError ? error.status : 503);
  }
}
