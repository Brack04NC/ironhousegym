import {readLimitedJson} from '../../lib/auth-request';

export const cspReportPath = '/api/csp-report';
export const baselinePolicy = "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'";

export function documentPolicy() {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' https://accounts.google.com/gsi/`,
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/",
    "frame-src 'self' https://accounts.google.com/gsi/",
    "connect-src 'self' https://accounts.google.com/gsi/",
    "img-src 'self' data: blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    `report-uri ${cspReportPath}`,
    'report-to csp',
  ].join('; ');
}

const reportDirectives = new Set([
  'base-uri', 'connect-src', 'default-src', 'font-src', 'form-action', 'frame-ancestors', 'frame-src', 'img-src',
  'manifest-src', 'media-src', 'object-src', 'script-src', 'script-src-attr', 'script-src-elem', 'style-src',
  'style-src-attr', 'style-src-elem', 'worker-src',
]);

function redactedResource(value: unknown, origin: string) {
  if (value === 'inline' || value === 'eval' || value === 'wasm-eval') return value;
  if (typeof value !== 'string') return 'other';
  if (value === 'blob' || value.startsWith('blob:')) return 'blob';
  if (value === 'data' || value.startsWith('data:')) return 'data';
  const blockedOrigin = URL.parse(value)?.origin;
  if (blockedOrigin === origin) return 'same-origin';
  if (blockedOrigin === 'https://accounts.google.com') return 'google';
  return 'other';
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export async function collectCspReports(request: Request) {
  const response = (status: number) => new Response(null, {status, headers: {'Cache-Control': 'no-store'}});
  if (request.method !== 'POST') return response(405);
  const origin = new URL(request.url).origin;
  const reportedOrigin = request.headers.get('origin');
  if ((reportedOrigin && reportedOrigin !== origin && reportedOrigin !== 'null') ||
      request.headers.get('sec-fetch-site') === 'cross-site') return response(403);
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/csp-report' && type !== 'application/reports+json') return response(415);
  try {
    const data = await readLimitedJson(request, 16384);
    const entries = Array.isArray(data) ? data.filter(item => record(item)?.type === 'csp-violation').map(item => item.body)
      : [record(data)?.['csp-report']];
    const incidents = new Set<string>();
    for (const entry of entries.slice(0, 20)) {
      const report = record(entry);
      const directive = report?.effectiveDirective ?? report?.['effective-directive'];
      const disposition = report?.disposition;
      if (typeof directive !== 'string' || !reportDirectives.has(directive) ||
          (disposition !== 'report' && disposition !== 'enforce')) continue;
      const resource = redactedResource(report?.blockedURL ?? report?.['blocked-uri'], origin);
      incidents.add(`${directive} ${disposition} ${resource}`);
    }
    for (const incident of incidents) console.info('CSP', incident);
    return response(204);
  } catch {
    return response(400);
  }
}
