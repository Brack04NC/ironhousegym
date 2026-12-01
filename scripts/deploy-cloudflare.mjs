import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { checkReleaseOrigin, releaseTarget } from './cloudflare-target.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { target: { type: 'string' }, 'source-commit': { type: 'string' }, 'secrets-file': { type: 'string' } },
});
const [operation = 'deploy'] = positionals;
if (positionals.length > 1 || !['deploy', 'migrate', 'status'].includes(operation)) {
  throw new Error('Operazione ammessa: deploy, migrate o status.');
}
if (values['secrets-file'] && operation !== 'deploy') {
  throw new Error('--secrets-file è ammesso solo per il deploy.');
}
const readJson = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
const config = readJson('wrangler.json');
const { target, other, database } = releaseTarget(config, values.target);
const account = target.account_id ?? config.account_id;
if (account && process.env.CLOUDFLARE_ACCOUNT_ID && account !== process.env.CLOUDFLARE_ACCOUNT_ID) {
  throw new Error('Il valore CLOUDFLARE_ACCOUNT_ID è diverso da quello nella configurazione Wrangler.');
}

const env = { ...process.env };
delete env.CLOUDFLARE_ENV; // The generated configuration is already flattened after build.

function versionAnnotations() {
  const declared = values['source-commit'];
  if (declared !== undefined && !/^[0-9a-f]{40}$/i.test(declared)) {
    throw new Error('Per --source-commit usa lo SHA Git completo presente nel nome dello ZIP verificato.');
  }
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const head = git('rev-parse', '--show-toplevel', 'HEAD');
  const [gitRoot, revision] = (head.stdout ?? '').trim().split('\n');
  if (head.status === 0 && gitRoot === realpathSync(root) && /^[0-9a-f]{40}$/.test(revision)) {
    if (declared && declared.toLowerCase() !== revision) throw new Error('Lo SHA indicato è diverso dal commit del checkout.');
    // The target bindings are validated separately against the generated config.
    const changes = git('status', '--porcelain', '--untracked-files=normal', '--', '.', ':(exclude)wrangler.json');
    const clean = changes.status === 0 && changes.stdout.trim() === '';
    return ['--tag', `${clean ? 'git' : 'base'}-${revision.slice(0, 12)}`, '--message',
      `${values.target} · ${clean ? 'Sorgenti Git' : 'Copia di lavoro non verificata, base Git'} ${revision}`];
  }
  if (declared) {
    return ['--tag', 'zip-' + declared.slice(0, 12), '--message', `${values.target} · Commit dichiarato dello ZIP ${declared}`];
  }
  return ['--message', `${values.target} · Sorgenti senza riferimento Git`];
}

function run(path, args, opts = {}) {
  const child = spawnSync(process.execPath, [path, ...args], { cwd: root, env, stdio: 'inherit', ...opts });
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
  return child.stdout;
}
const wrangler = 'node_modules/wrangler/bin/wrangler.js';
const remote = ['--remote', '--config', 'wrangler.json', '--env', values.target];
console.log(`Target ${values.target} · Worker ${target.name} · D1 ${database.database_name} (${database.database_id})`);
if (operation !== 'deploy') {
  run(wrangler, ['d1', 'migrations', operation === 'migrate' ? 'apply' : 'list', 'DB', ...remote]);
} else {
  checkReleaseOrigin(target, other);
  const annotations = versionAnnotations();
  console.log('Origine pubblica: ' + target.vars.PUBLIC_APP_URL);
  const migrationFiles = readdirSync(new URL('../drizzle/', import.meta.url)).filter(name => name.endsWith('.sql'));
  const history = run(wrangler, ['d1', 'execute', 'DB', ...remote, '--json', '--command', 'SELECT name FROM d1_migrations'], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
  const applied = new Set(JSON.parse(history)[0]?.results?.map(row => row.name));
  const missing = migrationFiles.filter(name => !applied.has(name));
  if (missing.length) throw new Error('Migrazioni mancanti sul target: ' + missing.join(', '));
  run('scripts/run-framework.mjs', ['build'], { env: { ...env, CLOUDFLARE_ENV: values.target } });
  const artifact = readJson('dist/server/wrangler.json');
  const builtDB = artifact.d1_databases?.find(binding => binding.binding === 'DB');
  if (artifact.name !== target.name || builtDB?.database_id !== database.database_id ||
      artifact.vars?.PUBLIC_APP_URL !== target.vars.PUBLIC_APP_URL || artifact.vars?.AUTH_MODE !== 'standalone' ||
      artifact.vars?.GOOGLE_CLIENT_ID !== target.vars.GOOGLE_CLIENT_ID || (account && artifact.account_id !== account)) {
    throw new Error('Il Worker compilato non corrisponde al target richiesto.');
  }
  const uploadOptions = values.target === 'staging' ? ['--upload-source-maps=false'] : [];
  const secrets = values['secrets-file'] ? ['--secrets-file', resolve(values['secrets-file'])] : [];
  run(wrangler, ['deploy', '--config', 'dist/server/wrangler.json', ...uploadOptions, ...secrets, ...annotations]);
}
