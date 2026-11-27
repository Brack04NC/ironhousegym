import { readFile, writeFile, copyFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const file = path => resolve(root, path);
try { await access(file('wrangler.json')); throw new Error('wrangler.json esiste già: il preset è già attivato oppure va conservata la configurazione esistente.'); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
let ui = await readFile(file('app/gym-app.tsx'), 'utf8');
function replaceOnce(old, next) {
  if (ui.split(old).length !== 2) throw new Error('Sorgente diverso dalla versione del rilascio: conversione interrotta prima di modificare i file.');
  ui = ui.replace(old, next);
}
replaceOnce("export default function GymApp({signedIn,googleClientId,provider}:{signedIn:boolean;googleClientId?:string;provider?:'chatgpt'|'google'})", "export default function GymApp({signedIn,googleClientId,provider,chatgptEnabled=true}:{signedIn:boolean;googleClientId?:string;provider?:'chatgpt'|'google';chatgptEnabled?:boolean})");
replaceOnce("{googleClientId?'Accedi con Google o ChatGPT. Usa l’email abilitata dalla palestra.':'Accedi con il tuo account ChatGPT. Usa l’email abilitata dalla palestra.'}", "{chatgptEnabled?(googleClientId?'Accedi con Google o ChatGPT. Usa l’email abilitata dalla palestra.':'Accedi con il tuo account ChatGPT. Usa l’email abilitata dalla palestra.'):(googleClientId?'Accedi con Google usando l’email abilitata dalla palestra.':'L’accesso Google deve essere configurato dall’amministratore.')}");
replaceOnce('<div className="login-divider"><span>oppure</span></div>', '{chatgptEnabled&&<div className="login-divider"><span>oppure</span></div>}');
replaceOnce('<a className="btn btn-primary wide" href="/api/auth/chatgpt/signin" target="_top"><LockKeyhole size={17}/>Accedi con ChatGPT</a>', '{chatgptEnabled&&<a className="btn btn-primary wide" href="/api/auth/chatgpt/signin" target="_top"><LockKeyhole size={17}/>Accedi con ChatGPT</a>}');
replaceOnce("{googleClientId?'L’iscritto accede con Google o ChatGPT usando l’email indicata. Solo gli iscritti attivi possono aprire le proprie schede.':'L’iscritto accede con ChatGPT usando l’email indicata. Il sito deve essere condiviso con lui per permettergli di raggiungere l’app.'}", "{chatgptEnabled?(googleClientId?'L’iscritto accede con Google o ChatGPT usando l’email indicata. Solo gli iscritti attivi possono aprire le proprie schede.':'L’iscritto accede con ChatGPT usando l’email indicata. Il sito deve essere condiviso con lui per permettergli di raggiungere l’app.'):'L’iscritto accede con Google usando l’email indicata. Per il primo collegamento usa Gmail o Google Workspace.'}");
await copyFile(file('vite.config.ts'), file('vite.sites.config.bak'));
await copyFile(file('app/page.tsx'), file('app/page.sites.bak'));
await copyFile(file('app/gym-app.tsx'), file('app/gym-app.sites.bak'));
await writeFile(file('app/gym-app.tsx'), ui);
await copyFile(file('deployment/cloudflare/page.tsx.template'), file('app/page.tsx'));
await copyFile(file('deployment/cloudflare/vite.config.ts'), file('vite.config.ts'));
await copyFile(file('deployment/cloudflare/wrangler.json.example'), file('wrangler.json'));
const pkg = JSON.parse(await readFile(file('package.json'), 'utf8'));
pkg.name = 'iron-house-gym-osimo';
pkg.scripts.deploy = 'node scripts/deploy-cloudflare.mjs';
pkg.scripts['db:local'] = 'wrangler d1 migrations apply DB --local --persist-to .wrangler/state --config wrangler.json';
pkg.scripts['db:remote'] = 'wrangler d1 migrations apply DB --remote --config wrangler.json';
await writeFile(file('package.json'), JSON.stringify(pkg, null, 2) + '\n');
await writeFile(file('.gitignore'), (await readFile(file('.gitignore'), 'utf8')) + '\n/.bootstrap-admin.sql\n/.dev.vars*\n/*.sql.backup\n/*.sites.config.bak\n/app/*.sites.bak\n');
// Keep inactive deployment templates out of app typechecking until this preset is selected.
const ts = JSON.parse(await readFile(file('tsconfig.json'), 'utf8'));
ts.exclude = [...new Set([...(ts.exclude || []), 'deployment'])];
await writeFile(file('tsconfig.json'), JSON.stringify(ts, null, 2) + '\n');
console.log('Preset Cloudflare attivato. Ora modifica wrangler.json con database_id reale e GOOGLE_CLIENT_ID. Segui LEGGIMI_AVVIO_E_DATABASE.md. Nessuna operazione sul cloud è stata eseguita.');
