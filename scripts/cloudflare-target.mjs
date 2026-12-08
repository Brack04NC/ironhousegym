import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const workerNames = { staging: 'iron-house-gym-staging', production: 'iron-house-gym' };

export function releaseTarget(config, name) {
  if (!Object.hasOwn(workerNames, name)) throw new Error('Indica --target staging oppure --target production.');
  const target = config.env?.[name];
  if (target?.name !== workerNames[name] || config.main !== 'deployment/cloudflare/worker.ts' || target.vars?.AUTH_MODE !== 'standalone') {
    throw new Error('Controlla il nome del Worker, l’entry point e AUTH_MODE per il target selezionato.');
  }
  const getDatabase = scope => scope?.d1_databases?.find(binding => binding.binding === 'DB');
  const database = getDatabase(target);
  const id = database?.database_id?.toLowerCase();
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) || id.startsWith('00000000-0000-')) {
    throw new Error(`Configura l’ID D1 reale del binding DB in env.${name}.`);
  }
  const other = config.env[name === 'production' ? 'staging' : 'production'];
  if ([config, other].some(scope => getDatabase(scope)?.database_id?.toLowerCase() === id)) {
    throw new Error('Locale, staging e produzione devono usare database distinti.');
  }
  return { target, other, database };
}

export function checkReleaseOrigin(target, other) {
  const url = URL.parse(target.vars.PUBLIC_APP_URL);
  if (!url || url.protocol !== 'https:' || url.origin !== target.vars.PUBLIC_APP_URL.replace(/\/$/, '') ||
      url.hostname === 'localhost' || url.hostname.endsWith('.test') || url.hostname.endsWith('.invalid') ||
      url.hostname === 'example.com' || url.hostname.endsWith('.example.com')) {
    throw new Error('Configura PUBLIC_APP_URL con l’origine HTTPS reale del Worker, senza percorso.');
  }
  if (url.hostname.endsWith('.workers.dev') && !url.hostname.startsWith(target.name + '.')) {
    throw new Error('Il sottodominio workers.dev deve corrispondere al Worker selezionato.');
  }
  if (URL.parse(other?.vars?.PUBLIC_APP_URL)?.origin === url.origin) {
    throw new Error('Staging e produzione devono avere origini distinte.');
  }
  if (!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(target.vars.GOOGLE_CLIENT_ID ?? '')) {
    throw new Error('Configura un Client ID OAuth web Google nel target selezionato.');
  }
}

export async function releaseSourceAnnotations(root, target, declared) {
  if (declared !== undefined && !/^[0-9a-f]{40}$/i.test(declared)) {
    throw new Error('Per --source-commit usa lo SHA Git completo presente nel nome dello ZIP verificato.');
  }
  const git = (...args) => execute('git', args, { cwd: root }).then(result => result.stdout.trim()).catch(() => undefined);
  const [gitRoot, revision] = (await git('rev-parse', '--show-toplevel', 'HEAD'))?.split('\n') ?? [];
  if (gitRoot === realpathSync(root) && /^[0-9a-f]{40}$/.test(revision)) {
    if (declared && declared.toLowerCase() !== revision) throw new Error('Lo SHA indicato è diverso dal commit del checkout.');
    // The target bindings are validated separately against the generated config.
    const clean = await git('status', '--porcelain', '--untracked-files=normal', '--', '.', ':(exclude)wrangler.json') === '';
    if (!clean && target === 'production') {
      throw new Error('Per la produzione usa un checkout pulito del commit collaudato. Verifica git status prima di riprovare.');
    }
    return ['--tag', `${clean ? 'git' : 'base'}-${revision.slice(0, 12)}`, '--message',
      `${target} · ${clean ? 'Sorgenti Git' : 'Copia di lavoro non verificata, base Git'} ${revision}`];
  }
  if (target === 'production' && existsSync(join(root, '.git'))) {
    throw new Error('Impossibile verificare il commit del checkout Git. Ripristina l’accesso al repository prima di riprovare.');
  }
  if (declared) {
    const sourceCommit = declared.toLowerCase();
    return ['--tag', 'zip-' + sourceCommit.slice(0, 12), '--message', `${target} · Commit dichiarato dello ZIP ${sourceCommit}`];
  }
  if (target === 'production') {
    throw new Error('Per la produzione usa un checkout Git pulito o indica con --source-commit lo SHA dello ZIP della CI verificato.');
  }
  return ['--message', `${target} · Sorgenti senza riferimento Git`];
}
