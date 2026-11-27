import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const files = readdirSync(new URL('tests/', root)).filter(name => name.endsWith('.mjs')).sort();
if (!files.length) throw new Error('Nessun test trovato.');
for (const name of files) {
  console.log(`\n→ ${name}`);
  const result = spawnSync(process.execPath, [`tests/${name}`], { cwd: fileURLToPath(root), stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(`\n${files.length} suite completate.`);
