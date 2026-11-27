import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { checkReleaseOrigin, releaseTarget } from '../scripts/cloudflare-target.mjs';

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
console.log('Selezione ambiente e separazione dei database verificate.');
