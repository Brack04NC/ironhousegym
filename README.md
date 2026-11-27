# Iron House Gym Osimo

L’app gestisce schede, esercizi, carichi, cardio, impostazioni dei macchinari e inviti. L’atleta lavora sui propri dati, il trainer amministra iscritti e schede ufficiali. Questa versione usa React, TypeScript, Vinext, Cloudflare Workers e D1 con migrazioni SQL Drizzle.

## Sviluppo locale

Dalla radice del checkout usa la versione Node in `.node-version` e pnpm 11.25.0, indicato in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm run db:local
pnpm run dev
```

Vite mostra l’indirizzo dell’anteprima, normalmente `http://localhost:5173`. Il profilo predefinito usa Wrangler locale, l’ID D1 segnaposto e lo stato persistente in `.wrangler/state`. Per provare il codice compilato esegui `pnpm run build` seguito da `pnpm run start`. Usa un checkout separato dai dati reali per le prove con utenti sintetici.

Per il primo amministratore su un D1 **nuovo**, configura un client OAuth web autorizzato per l’origine dell’anteprima e metti il Client ID in `vars.GOOGLE_CLIENT_ID` del profilo locale. Quindi genera il seed con il tuo indirizzo Gmail oppure, per Workspace, aggiungi `--workspace-domain` seguito dal dominio dell’account.

```sh
node scripts/create-admin-seed.mjs --email amministratore@gmail.com --name "Admin di prova"
pnpm exec wrangler d1 execute DB --local --persist-to .wrangler/state --config wrangler.json --file .bootstrap-admin.sql
```

Accedi con Google e configura l’accesso con password nell’area personale. Il file `.bootstrap-admin.sql` contiene dati identificativi. Il test di rilascio verifica che tale file sia assente prima di crearne uno temporaneo. Il database locale e i file di configurazione personali sono esclusi dal repository.

## Usare le schede senza connessione

Prova la modalità offline con `pnpm run build` e `pnpm run start`. Sul sito pubblicato usa HTTPS. Accedi come atleta con la rete attiva e apri l’area allenamento sul browser che userai in palestra. Per installare l’app, usa il comando di installazione del browser o **Aggiungi alla schermata Home** su iPhone.

La modalità offline permette di creare e modificare le schede personali e registrare gli allenamenti. Il browser mostra quante operazioni restano da sincronizzare. Riapri l’app quando torna la rete e usa **Sincronizza** se necessario. In caso di conflitto puoi confrontare il contenuto delle due schede e scegliere la versione da usare. Se la sessione è scaduta, accedi di nuovo con lo stesso account.

Le modifiche in attesa sono legate a quel browser e a quell’indirizzo del sito. Sincronizzale prima di cancellare i dati del browser, cambiare dispositivo o passare a un nuovo dominio. Quando sei senza rete, **Chiudi accesso offline** rimuove i dati locali. Per chiudere anche la sessione sul server serve una connessione.

## Verifiche

```sh
pnpm run lint
pnpm exec tsc --noEmit
pnpm test
pnpm run build
```

`pnpm test` esegue le suite JavaScript con SQLite in memoria, utenti sintetici e servizi Google/email simulati. La prova browser usa il Worker compilato, un D1 locale temporaneo, Playwright Python e Chromium. Una volta disponibili Playwright e il relativo browser, si esegue con `python tests/offline-browser.py`. Il workflow GitHub Actions `Verifiche` include questi controlli, le migrazioni locali e una prova HTTP del Worker. I permessi di quel workflow sono di lettura del repository.

Per aggiornare lo schema, modifica `db/schema.ts` e genera una migrazione successiva con `pnpm run db:generate`. Conserva i file SQL e i metadati Drizzle delle migrazioni precedenti.

## Preparare Cloudflare

| Destinazione | Worker | D1 |
| --- | --- | --- |
| Locale | `iron-house-gym-local` | Stato della macchina in `.wrangler/state` |
| Staging | `iron-house-gym-staging` | D1 separato con dati sintetici |
| Produzione | `iron-house-gym` | D1 di produzione identificato dall’amministratore |

1. Nel dashboard **Workers & Pages** individua l’account, il sottodominio `workers.dev` e gli eventuali Worker già presenti. In **D1 SQL database** individua il database della produzione. Per staging crea un D1 indipendente. Per un’installazione del tutto nuova crea anche il D1 di produzione. Copia il nome e l’UUID visualizzati per ciascun database.
2. In `wrangler.json`, aggiorna **solo il blocco del target** (`env.staging` o `env.production`). Nel binding `DB` imposta `database_name` e `database_id`. Mantieni `AUTH_MODE=standalone`. Imposta `PUBLIC_APP_URL` con l’origine HTTPS effettiva, per esempio `https://iron-house-gym-staging.<tuo-sottodominio>.workers.dev`. Usa l’host di produzione nel suo blocco. Puoi indicare `account_id` nella configurazione per fissare l’account selezionato, soprattutto se ne amministri più di uno. L’UUID D1 e il Client ID OAuth identificano risorse e sono valori pubblicabili. I token API Cloudflare sono credenziali.
3. In **Google Auth Platform → Clients** scegli un client Web o creane uno. In **Authorized JavaScript origins** registra l’origine HTTPS esatta di ciascun ambiente abilitato. Per un’anteprima locale registra l’origine `http://localhost` con la sua porta. Copia il Client ID in `vars.GOOGLE_CLIENT_ID` del target. Il flusso popup verifica sul server il token di Google e usa questo ID. Completa le impostazioni di consenso e gli eventuali utenti di test nel tuo progetto Google.
4. Il profilo include `workers_dev: true`. Per un dominio di proprietà, nel Worker apri **Settings → Domains & Routes → Add → Custom domain** e scegli un hostname della tua zona Cloudflare. Registra la configurazione corrispondente nel target Wrangler per i rilasci successivi. Allinea l’origine del client Google e `PUBLIC_APP_URL` al nome pubblico scelto.
5. L’invio automatico delle email è inizialmente disattivato. I link e le bozze consentono la consegna manuale degli inviti. La procedura per il mittente verificato e il binding `EMAIL` si trova nella [guida amministratore](GUIDA_ADMIN_INVITI.md).

[Ambienti Wrangler](https://developers.cloudflare.com/workers/wrangler/environments/) · [D1 nel dashboard](https://developers.cloudflare.com/d1/get-started/) · [Origini Google](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)

## Rilasciare prima in staging

I comandi remoti seguenti richiedono accesso all’account Cloudflare. Esegui `pnpm exec wrangler login` e controlla `pnpm exec wrangler whoami` sul computer usato per il rilascio. Prima di una modifica su un D1 contenente dati, applica la procedura di backup descritta sotto.

```sh
pnpm run db:status --target staging
pnpm run db:remote --target staging
pnpm run deploy --target staging
```

Il primo comando elenca le migrazioni pendenti. Il secondo le applica al D1 del target. Il terzo controlla il Worker, l’ID D1, l’origine HTTPS, il Client ID e lo storico remoto delle migrazioni. Seleziona poi l’ambiente Vite con `CLOUDFLARE_ENV`, compila e ricontrolla il target nell’artefatto `dist/server/wrangler.json` prima del caricamento. L’URL e il nome D1 attesi sono visibili nell’output. Le modifiche successive al Worker e ai binding vanno riportate nel blocco Wrangler del target.

Su un **D1 nuovo e migrato** puoi applicare al solo ambiente scelto il seed già descritto, sostituendo nel comando di esecuzione `--local --persist-to .wrangler/state` con `--remote --env staging`. Un D1 esistente conserva il suo amministratore. Verifica l’accesso con un amministratore e un atleta sintetici, la persistenza di una scheda, l’attivazione di un invito e il rifiuto di una richiesta anonima a `/api/gym`. Su staging verifica anche l’accesso interattivo Google per l’origine scelta. `/api/health` risponde 200 con `schema: ready` quando D1 riconosce tutte le tabelle e le colonne del modello. L’indicazione `authentication: ready` rileva la presenza del Client ID. La prova nel browser verifica l’identità end-to-end.

Prima della produzione, individua quale database contiene gli iscritti, le schede e lo storico da conservare. Per un D1 Worker già in uso esporta il database e applica solo le migrazioni pendenti. Se i dati sono ancora in ChatGPT Sites, prova l’importazione su un D1 separato e confronta conteggi e collegamenti fra iscritti, schede e allenamenti. Se entrambe le origini contengono dati da conservare, concorda come risolvere i record sovrapposti prima di importarli.

Per il passaggio in produzione prepara il backup, ricontrolla i valori di **env.production** e usa gli stessi tre comandi con `--target production`. Confronta URL e database con quelli verificati nel dashboard. Mantieni i dati di prova sul D1 di staging. Verifica la PWA su iPhone e Android e controlla che tutte le modifiche pendenti siano sincronizzate prima di invitare gli atleti a cambiare indirizzo.

### Collegamento facoltativo a GitHub

Il deploy iniziale via Wrangler funziona anche senza collegamento GitHub. Per automatizzare **staging** dopo la sua verifica, nel dashboard seleziona il Worker `iron-house-gym-staging` e apri **Settings → Builds → Connect**. Autorizza l’integrazione GitHub per il repository e scegli il branch da rilasciare. La root del progetto è la radice del repository. Imposta il deploy a `pnpm run deploy --target staging` e lascia vuoto il comando build, già eseguito dal wrapper. Imposta `CLOUDFLARE_ENV=staging` nelle variabili di **build** per la scelta del relativo profilo. Per il collegamento Git di un Worker nominato, vedi i requisiti del nome e dell’ambiente nelle guide seguenti. Il token del sistema di build richiede accesso al Worker scelto e al D1 per leggere lo storico delle migrazioni. Puoi mantenere il rilascio di produzione manuale. Il pulsante **Save and Deploy** del flusso di creazione di un nuovo Worker avvia una pubblicazione.

[Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) · [Ambienti nei progetti Worker](https://developers.cloudflare.com/workers/ci-cd/builds/advanced-setups/#wrangler-environments)

## Backup e ripristino

Prima di una migrazione registra nome/UUID del database, migrazioni pendenti, versione del Worker attiva in **Deployments** e punto di recupero D1 disponibile con Time Travel. Un export SQL deve stare fuori dal repository, in una posizione privata con spazio e accessi adeguati. Esempio per il target production, dopo avere creato la directory privata indicata.

```sh
pnpm exec wrangler d1 time-travel info DB --env production --config wrangler.json
pnpm exec wrangler d1 export DB --remote --env production --config wrangler.json --output ../backup-privati/iron-house-gym-prima-migrazione.sql
```

Verifica la leggibilità del backup e prova il recupero in un ambiente isolato prima di affidarti alla copia. Se fallisce il rilascio, controlla lo stato del D1 e i log del Worker. Una versione precedente del Worker può essere riattivata da **Deployments** quando resta compatibile con lo schema corrente. Per un problema ai dati valuta riparazione mirata, export o Time Travel e identifica le scritture successive al punto di recupero. Il ripristino del Worker riguarda il codice, mentre il ripristino D1 riguarda i dati. Una regressione in produzione richiede di verificare entrambi.

[D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) · [Esportazione e importazione D1](https://developers.cloudflare.com/d1/best-practices/import-export-data/) · [Rollback Worker](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/)

Le guide `ACCESSO_PASSWORD.md` e `AUDIT_SITO_2026-10-22.md` descrivono anche verifiche effettuate durante la consegna originale. La convalida di un nuovo ambiente si basa sul suo database, sul suo indirizzo pubblico e sui risultati della sua esecuzione.
