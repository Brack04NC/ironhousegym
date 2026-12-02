import assert from 'node:assert/strict';
import {readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const folder = (await readdir('node_modules/.pnpm')).find(name => name.startsWith('esbuild@'));
const {build} = await import(pathToFileURL(resolve('node_modules/.pnpm', folder, 'node_modules/esbuild/lib/main.js')).href);
const {outputFiles} = await build({
  stdin: {contents: `export * from './deployment/cloudflare/content-security-policy.ts';`, resolveDir: process.cwd()},
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{name:'worker-module', setup(plugin) {
    plugin.onResolve({filter: /^cloudflare:workers$/}, () => ({path:'worker-env',namespace:'test'}));
    plugin.onLoad({filter: /.*/, namespace:'test'}, () => ({contents:'export const env = {};'}));
  }}],
});
const {collectCspReports,documentPolicy} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const firstPolicy = documentPolicy();
assert.match(firstPolicy, /script-src 'self' 'nonce-[A-Za-z0-9+/]{22}==' https:\/\/accounts\.google\.com\/gsi\//);
assert.notEqual(firstPolicy,documentPolicy());

const origin = 'https://gym.test';
const url = origin + '/api/csp-report';
const post = (body,type='application/csp-report',from=origin) => collectCspReports(new Request(url, {
  method:'POST',headers:{Origin:from,'Content-Type':type},body:JSON.stringify(body),
}));
const logs = [];
const info = console.info;
console.info = (...values) => logs.push(values.join(' '));
try {
  const legacy = await post({'csp-report':{
    'effective-directive':'script-src-elem',disposition:'report','document-uri':origin + '/scheda/private-fixture',
    'blocked-uri':'https://third-party.example/secret-fixture?identifier=123',
  }});
  assert.equal(legacy.status,204);
  assert.equal(legacy.headers.get('cache-control'),'no-store');
  const report = {type:'csp-violation',url:origin + '/private-fixture',body:{
    effectiveDirective:'connect-src',disposition:'enforce',blockedURL:origin + '/private-fixture',
  }};
  const modern = await post([report,report,{type:'other',body:report.body}],'application/reports+json');
  assert.equal(modern.status,204);
  assert.deepEqual(logs,['CSP script-src-elem report other','CSP connect-src enforce same-origin']);
  assert.equal((await post([], 'application/reports+json', 'https://outside.test')).status,403);
  assert.equal((await post({}, 'application/json')).status,415);
  assert.equal((await post({text:'a'.repeat(17000)})).status,400);
  assert.equal((await collectCspReports(new Request(url))).status,405);
} finally {
  console.info = info;
}
console.log('Policy del browser con nonce per documento e segnalazioni prive di riferimenti privati.');
