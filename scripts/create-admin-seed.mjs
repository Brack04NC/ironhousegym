import { readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
const args = process.argv.slice(2), options = {};
for (let i = 0; i < args.length; i += 2) {
  if (!['--email', '--name', '--workspace-domain'].includes(args[i]) || !args[i + 1]) throw new Error('Uso: node scripts/create-admin-seed.mjs --email tuo@gmail.com --name "Il tuo nome" [--workspace-domain azienda.it]');
  options[args[i].slice(2)] = args[i + 1];
}
const email = options.email?.trim().toLowerCase(), name = options.name?.trim(), workspace = options['workspace-domain']?.trim().toLowerCase();
if (!email || email.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !name || name.length < 2 || name.length > 100) throw new Error('Inserisci email valida e nome del primo amministratore.');
if (!email.endsWith('@gmail.com') && !(workspace && email.endsWith('@' + workspace))) throw new Error('Per il primo accesso indipendente usa Gmail o un account Google Workspace del dominio indicato con --workspace-domain.');
const memberId = randomUUID(), ownerId = 'standalone:' + memberId, date = new Date().toISOString();
const q = value => "'" + value.replaceAll("'", "''") + "'";
const source = await readFile(new URL('../app/api/gym/route.ts', import.meta.url), 'utf8');
const catalogSource = source.match(/const catalog=(\[.*\]);\r?\n/);
if (!catalogSource) throw new Error('Catalogo iniziale non trovato: nessun file SQL scritto.');
const catalog = JSON.parse(catalogSource[1].replaceAll("'", '"'));
const sql = [
  '-- Solo per un nuovo database D1 dopo tutte le migrazioni. Nessuna password memorizzata.',
  `INSERT INTO members (id,name,email,role,status,created_at) SELECT ${q(memberId)},${q(name)},${q(email)},'admin','active',${q(date)} WHERE NOT EXISTS (SELECT 1 FROM gym WHERE id='main') AND NOT EXISTS (SELECT 1 FROM members WHERE email=${q(email)});`,
  `INSERT INTO gym (id,owner_auth_id,machine_catalog_version,created_at) SELECT 'main',${q(ownerId)},0,${q(date)} WHERE EXISTS (SELECT 1 FROM members WHERE id=${q(memberId)}) AND NOT EXISTS (SELECT 1 FROM gym WHERE id='main');`,
  ...catalog.map(([id, title, muscle]) => `INSERT INTO exercises (id,name,muscle,description) SELECT ${q(id)},${q(title)},${q(muscle)},'' WHERE EXISTS (SELECT 1 FROM gym WHERE id='main' AND owner_auth_id=${q(ownerId)}) ON CONFLICT(id) DO NOTHING;`),
];
await writeFile(new URL('../.bootstrap-admin.sql', import.meta.url), sql.join('\n') + '\n', { mode: 0o600 });
console.log('Creato .bootstrap-admin.sql per l’amministratore richiesto. Controllalo e applicalo SOLO al nuovo database. Il catalogo cardio e i macchinari saranno completati al primo login.');
