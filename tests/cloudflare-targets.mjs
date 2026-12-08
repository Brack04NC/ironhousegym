import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { checkReleaseOrigin, releaseSourceAnnotations, releaseTarget } from '../scripts/cloudflare-target.mjs';

const original = JSON.parse(await readFile(new URL('../wrangler.json', import.meta.url), 'utf8'));
const config = structuredClone(original);
// Fixtures only. Nothing in this suite connects to Cloudflare.
config.env.staging.d1_databases[0].database_id = '10000000-0000-4000-8000-000000000001';
config.env.production.d1_databases[0].database_id = '20000000-0000-4000-8000-000000000002';
config.env.staging.vars.PUBLIC_APP_URL = 'https://iron-house-gym-staging.account.workers.dev';
config.env.production.vars.PUBLIC_APP_URL = 'https://iron-house-gym.account.workers.dev';
config.env.staging.vars.GOOGLE_CLIENT_ID = '12345-test.apps.googleusercontent.com';
assert.throws(() => releaseTarget(config, undefined));
assert.throws(() => releaseTarget(config, 'local'));
let { target, other } = releaseTarget(config, 'staging');
checkReleaseOrigin(target, other);
target.vars.PUBLIC_APP_URL = other.vars.PUBLIC_APP_URL;
assert.throws(() => checkReleaseOrigin(target, other));
target.vars.PUBLIC_APP_URL = 'https://test.example.org/path';
assert.throws(() => checkReleaseOrigin(target, other));
target.d1_databases[0].database_id = other.d1_databases[0].database_id;
assert.throws(() => releaseTarget(config, 'staging'));
target.d1_databases[0].database_id = '00000000-0000-4000-8000-000000000000';
assert.throws(() => releaseTarget(config, 'staging'));

const checkout = await mkdtemp(join(tmpdir(), 'iron-release-source-'));
const exec = promisify(execFile);
const git = async (...args) => (await exec('git', args, { cwd: checkout })).stdout.trim();
try {
  await git('init', '-q');
  await writeFile(join(checkout, 'app.txt'), 'verified\n');
  await writeFile(join(checkout, 'wrangler.json'), '{}\n');
  await git('add', 'app.txt', 'wrangler.json');
  await git('-c', 'user.name=Iron House QA', '-c', 'user.email=qa@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Fixture');
  const revision = await git('rev-parse', 'HEAD');
  const tag = revision.slice(0, 12);

  assert.equal((await releaseSourceAnnotations(checkout, 'production'))[1], `git-${tag}`);
  await assert.rejects(releaseSourceAnnotations(checkout, 'production', '2'.repeat(40)), /diverso dal commit/);
  await assert.rejects(releaseSourceAnnotations(checkout, 'production', tag), /SHA Git completo/);

  const archive = join(checkout, 'extracted-archive');
  await mkdir(archive);
  await assert.rejects(releaseSourceAnnotations(archive, 'production'), /ZIP della CI verificato/);
  assert.equal((await releaseSourceAnnotations(archive, 'staging'))[0], '--message');
  assert.equal((await releaseSourceAnnotations(archive, 'production', revision))[1], `zip-${tag}`);
  const brokenCheckout = join(checkout, 'unreadable-checkout');
  await mkdir(brokenCheckout);
  await writeFile(join(brokenCheckout, '.git'), 'gitdir: missing\n');
  await assert.rejects(releaseSourceAnnotations(brokenCheckout, 'production', revision), /Impossibile verificare il commit/);
  await rm(brokenCheckout, { recursive: true, force: true });

  await writeFile(join(checkout, 'wrangler.json'), '{"env": {}}\n');
  assert.equal((await releaseSourceAnnotations(checkout, 'production'))[1], `git-${tag}`);
  await writeFile(join(checkout, 'app.txt'), 'modified\n');
  await assert.rejects(releaseSourceAnnotations(checkout, 'production', revision), /checkout pulito/);
  assert.equal((await releaseSourceAnnotations(checkout, 'staging'))[1], `base-${tag}`);
  await git('add', 'app.txt');
  await assert.rejects(releaseSourceAnnotations(checkout, 'production'), /checkout pulito/);
  await git('restore', '--source=HEAD', '--staged', '--worktree', 'app.txt');
  await writeFile(join(checkout, 'untracked.txt'), 'new source\n');
  await assert.rejects(releaseSourceAnnotations(checkout, 'production'), /checkout pulito/);
} finally {
  await rm(checkout, { recursive: true, force: true });
}
console.log('Selezione ambiente, separazione dei database e provenienza della release verificate.');
