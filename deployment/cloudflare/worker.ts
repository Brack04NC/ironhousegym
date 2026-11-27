import handler from 'vinext/server/fetch-handler';
import { googleClientId } from '../../lib/gym-auth';
import { schemaProbe } from './schema-readiness';

// Cloudflare receives client requests directly, without a Sites authentication gateway.
export function standaloneRequest(request: Request): Request {
  const headers = new Headers(request.headers);
  for (const key of [...headers.keys()]) if (key.startsWith('oai-authenticated-user-')) headers.delete(key);
  return new Request(request, { headers });
}
const worker = {
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext): Promise<Response> {
    if (env.AUTH_MODE !== 'standalone') {
      return new Response('Configurazione dell’autenticazione incompleta.', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    const path = new URL(request.url).pathname;
    if (path === '/api/health' && request.method === 'GET') {
      try {
        const db = env.DB;
        if (!db) throw new Error('Database binding unavailable');
        const check = await db.prepare(schemaProbe).first<{ checked: number }>();
        if (check?.checked !== 0) throw new Error('Schema unavailable');
        return Response.json({ status: 'ok', database: 'connected', schema: 'ready', authentication: googleClientId() ? 'ready' : 'pending-google' }, {
          headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
        });
      } catch {
        return Response.json({ status: 'unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
      }
    }
    if (path === '/signout-with-chatgpt') {
      return new Response(null, { status: 303, headers: { Location: '/', 'Cache-Control': 'no-store' } });
    }
    if (path === '/signin-with-chatgpt' || path === '/callback') {
      return new Response('Questa installazione utilizza l’accesso Google.', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    // Sites normally injects verified headers. A personal Worker has no such gateway:
    // client-supplied identity headers must never be trusted there.
    const original = await handler.fetch(standaloneRequest(request), env, ctx);
    const response = new Response(original.body, original);
    response.headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    return response;
  },
};

export default worker;
