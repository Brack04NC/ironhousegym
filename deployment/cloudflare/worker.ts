import {dispatchWorkoutReminders,workoutReminderCron} from '../../lib/workout-calendar-push';
import {dispatchGymAnnouncements} from '../../lib/gym-announcement-push';
import handler from 'vinext/server/fetch-handler';
import { googleClientId } from '../../lib/gym-auth';
import { dispatchReminders, removeInactivePushSubscriptions } from '../../lib/push-reminders';
import { dispatchMembershipExpiryEmails } from '../../lib/membership-expiry-email';
import { pendingInviteRequestCutoff, removeExpiredInviteRequests } from '../../lib/workout-invite-requests';
import { schemaProbe } from './schema-readiness';
import {baselinePolicy, collectCspReports, cspReportPath, documentPolicy} from './content-security-policy';

// Cloudflare receives client requests directly, without a Sites authentication gateway.
export function standaloneRequest(request: Request): Request {
  const headers = new Headers(request.headers);
  for (const key of [...headers.keys()]) if (key.startsWith('oai-authenticated-user-')) headers.delete(key);
  headers.delete('content-security-policy');
  headers.delete('content-security-policy-report-only');
  return new Request(request, { headers });
}
const worker = {
  async scheduled(controller: ScheduledController, env: Cloudflare.Env) {
    if (!env.DB || env.AUTH_MODE !== 'standalone') return;
    const push=controller.cron===workoutReminderCron?{task:'workout-reminders',dispatch:dispatchWorkoutReminders}:
      controller.cron==='*/5 * * * *'?{task:'gym-announcements',dispatch:dispatchGymAnnouncements}:null;
    if(push){
      try{
        await push.dispatch(env,controller.scheduledTime);
      }catch{
        console.error({event:'iron.cron.failed',task:push.task});
        throw new Error('Iron House scheduled task failed');
      }
      return;
    }
    const maintenance = Promise.all([
      removeExpiredInviteRequests(env.DB, pendingInviteRequestCutoff(Date.now(), env.INVITE_REQUEST_RETENTION_DAYS ?? '')),
      removeInactivePushSubscriptions(env.DB),
    ]);
    const results = await Promise.allSettled([
      maintenance, dispatchReminders(env, controller.scheduledTime), dispatchMembershipExpiryEmails(env, controller.scheduledTime),
    ]);
    const tasks = ['maintenance', 'reminders', 'membership-email'];
    results.forEach((result, index) => {
      if (result.status === 'rejected') console.error({event:'iron.cron.failed',task:tasks[index]});
    });
    if (results.some(result => result.status === 'rejected')) throw new Error('Iron House scheduled task failed');
  },
  async fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext): Promise<Response> {
    if (env.AUTH_MODE !== 'standalone') {
      return new Response('Configurazione dell’autenticazione incompleta.', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    const path = new URL(request.url).pathname;
    if (path === cspReportPath) return collectCspReports(request);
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
    const forwarded = standaloneRequest(request);
    const resourcePolicy = documentPolicy();
    if (request.method === 'GET' && !path.startsWith('/api/') && !forwarded.headers.has('rsc')) {
      // Vinext applies the nonce from the trusted request policy to its bootstrap scripts.
      forwarded.headers.set('Content-Security-Policy', resourcePolicy);
    }
    const original = await handler.fetch(forwarded, env, ctx);
    const response = new Response(original.body, original);
    response.headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    response.headers.set('Referrer-Policy', path.startsWith('/scheda/') ? 'no-referrer' : 'strict-origin-when-cross-origin');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    if (response.headers.get('Content-Type')?.startsWith('text/html')) {
      const enforce = env.CSP_MODE === 'enforce';
      response.headers.set('Cache-Control', 'private, no-store');
      response.headers.set('Content-Security-Policy', enforce ? `${baselinePolicy}; ${resourcePolicy}` : baselinePolicy);
      response.headers.set('X-Frame-Options', 'SAMEORIGIN');
      response.headers.set('Reporting-Endpoints', `csp="${new URL(cspReportPath, request.url).href}"`);
      if (!enforce) response.headers.set('Content-Security-Policy-Report-Only', resourcePolicy);
    }
    return response;
  },
};

export default worker;
