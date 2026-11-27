import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { releaseTarget } from './cloudflare-target.mjs';

const { values } = parseArgs({ options: {
  target: { type: 'string' }, from: { type: 'string' }, disable: { type: 'boolean' },
} });
const configUrl = new URL('../wrangler.json', import.meta.url);
const config = JSON.parse(await readFile(configUrl, 'utf8'));
const { target } = releaseTarget(config, values.target);
if (values.disable && !values.from) {
  target.vars.INVITE_EMAIL_ENABLED = 'false';
} else if (!values.disable && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(values.from ?? '')) {
  const sender = values.from.trim().toLowerCase();
  target.vars.INVITE_EMAIL_FROM = sender;
  target.vars.INVITE_EMAIL_ENABLED = 'true';
  target.send_email = [...(target.send_email ?? []).filter(binding => binding.name !== 'EMAIL'), { name: 'EMAIL', allowed_sender_addresses: [sender] }];
} else {
  throw new Error('Indica --from indirizzo@dominio.it oppure --disable.');
}
await writeFile(configUrl, JSON.stringify(config, null, 2) + '\n');
console.log(`Configurazione email locale aggiornata per ${values.target}.`);
