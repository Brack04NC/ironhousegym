import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile, readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const esbuildFolder = (await readdir('node_modules/.pnpm')).find(folder => folder.startsWith('esbuild@'));
const {build} = await import(pathToFileURL(resolve('node_modules/.pnpm', esbuildFolder, 'node_modules/esbuild/lib/main.js')).href);
const {outputFiles} = await build({
  entryPoints: ['lib/membership-expiry-email.ts'], bundle: true, format: 'esm', platform: 'node', write: false,
});
const {dispatchMembershipExpiryEmails} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for (const name of (await readdir('drizzle')).filter(name => name.endsWith('.sql')).sort()) {
  db.exec(await readFile('drizzle/' + name, 'utf8'));
}
class Statement {
  constructor(sql, args = []) { this.statement = db.prepare(sql); this.sql = sql; this.args = args; }
  bind(...args) { return new Statement(this.sql, args); }
  async first() { return this.statement.get(...this.args) ?? null; }
  async all() { return {results: this.statement.all(...this.args)}; }
  async run() { return {meta: this.statement.run(...this.args)}; }
}
const messages = [];
const env = {
  DB: {prepare: sql => new Statement(sql)},
  AUTH_MODE: 'standalone',
  MEMBERSHIP_EMAIL_ENABLED: 'true',
  INVITE_EMAIL_ENABLED: 'false',
  INVITE_EMAIL_FROM: 'segreteria@example.test',
  EMAIL: {async send(message) {
    messages.push(message);
    if (message.to === 'uncertain@example.test') throw new Error('test delivery status unavailable');
    return {messageId: 'test'};
  }},
};
const addMember = (id, expiry, {verified = true, status = 'active', role = 'user', blocked = false} = {}) => {
  const email = id + '@example.test';
  db.prepare(`INSERT INTO members(id,name,email,recovery_email,role,status,created_at,
    subscription_expires_on,medical_certificate_expires_on,app_access_blocked)
    VALUES (?,?,?,?,?,?,'2026-01-01',?,'2026-12-25',?)`)
    .run(id, id, email, verified ? email : null, role, status, expiry, Number(blocked));
};
const runAt = (time, bindings = env) => dispatchMembershipExpiryEmails(bindings, Date.parse(time));
const attempts = id => db.prepare(`SELECT expires_on,reminder_days,outcome
  FROM membership_expiry_email_attempts WHERE member_id=? ORDER BY expires_on,reminder_days DESC`).all(id)
  .map(row => [row.expires_on,row.reminder_days,row.outcome]);
try {
  addMember('verified', '2026-12-31');
  addMember('uncertain', '2026-12-31');
  addMember('blocked', '2026-12-01', {blocked: true});
  addMember('unverified', '2026-12-02', {verified: false});
  addMember('suspended', '2026-12-01', {status: 'suspended'});
  addMember('staff', '2026-12-01', {role: 'admin'});
  addMember('expired', '2026-11-30');
  addMember('missing', null);
  addMember('outside', '2027-01-01');

  const morning = '2026-12-01T07:00:00Z';
  await runAt(morning, {...env, AUTH_MODE: 'anything-else'});
  await runAt(morning, {...env, MEMBERSHIP_EMAIL_ENABLED: 'false'});
  await runAt(morning, {...env, EMAIL: undefined});
  await runAt(morning, {...env, INVITE_EMAIL_FROM: 'bad\nrecipient@example.test'});
  await runAt('2026-12-01T21:00:00Z');
  assert.equal(messages.length, 0);

  await Promise.all([runAt(morning), runAt(morning)]);
  assert.deepEqual(messages.map(message => message.to).sort(),
    ['blocked@example.test', 'uncertain@example.test', 'verified@example.test']);
  const first = messages.find(message => message.to === 'verified@example.test');
  assert.match(first.subject, /Abbonamento in scadenza/);
  assert.match(first.text, /31 dicembre 2026/);
  assert.doesNotMatch(first.text, /25 dicembre 2026|certificat/i);
  assert.deepEqual(first.from, {email: 'segreteria@example.test', name: 'Iron House Gym Osimo'});
  assert.deepEqual(attempts('blocked'), [['2026-12-01', 1, 'sent']]);
  assert.deepEqual(attempts('verified'), [['2026-12-31', 30, 'sent']]);
  assert.deepEqual(attempts('uncertain'), [['2026-12-31', 30, 'unconfirmed']]);
  await runAt('2026-12-01T07:05:00Z');
  assert.equal(messages.length, 3, 'a successful or ambiguous delivery is never resent in its period');

  await runAt('2026-12-24T07:00:00Z');
  await runAt('2026-12-30T07:00:00Z');
  assert.deepEqual(attempts('verified'), [
    ['2026-12-31', 30, 'sent'], ['2026-12-31', 7, 'sent'], ['2026-12-31', 1, 'sent'],
  ]);
  assert.deepEqual(attempts('outside'), [
    ['2027-01-01', 30, 'sent'], ['2027-01-01', 7, 'sent'],
  ], 'catch up on the current reminder period');
  db.prepare("UPDATE members SET subscription_expires_on='2027-01-20' WHERE id='verified'").run();
  await runAt('2026-12-30T07:05:00Z');
  assert.deepEqual(attempts('verified').at(-1), ['2027-01-20', 30, 'sent']);

  for (let index = 0; index < 31; index++) addMember('summer-' + index, '2027-07-07');
  const summerDay = Date.parse('2027-07-01T06:00:00Z');
  const beforeSummer = messages.length;
  await dispatchMembershipExpiryEmails(env, summerDay + 3_600_000);
  assert.equal(messages.length, beforeSummer, 'the timer follows Italian daylight saving');
  await dispatchMembershipExpiryEmails(env, summerDay);
  assert.equal(messages.length, beforeSummer + 30);
  await dispatchMembershipExpiryEmails(env, summerDay + 300_000);
  assert.equal(messages.length, beforeSummer + 31, 'pending members progress after each bounded batch');
  // A later renewal suppresses the current email only for uninterrupted coverage.
  const renewal = db.prepare(`INSERT INTO membership_periods
    (id,member_id,subscription_type,starts_on,ends_on,actor_id,recorded_at)
    VALUES (?,?, 'Rinnovo',?,'2027-10-25','staff','2027-09-01')`);
  for (const [id, start] of [['continuous','2027-10-09'],['gap','2027-10-10']]) {
    addMember(id, '2027-10-08');
    renewal.run('renew-' + id, id, start);
    db.prepare("UPDATE members SET subscription_expires_on='2027-10-25' WHERE id=?").run(id);
  }
  await runAt('2027-10-07T06:00:00Z');
  assert.deepEqual(attempts('continuous'), [['2027-10-25', 30, 'sent']]);
  assert.deepEqual(attempts('gap'), [['2027-10-08', 1, 'sent']]);
  await runAt('2027-10-09T06:00:00Z');
  assert.equal(attempts('gap').length,1);
  await runAt('2027-10-10T06:00:00Z');
  assert.deepEqual(attempts('gap').at(-1), ['2027-10-25', 30, 'sent']);
} finally {
  db.close();
}
console.log('Avvisi di scadenza verificati con un DB sintetico e un mittente simulato.');
