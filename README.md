# Iron House Gym Osimo

L’app gestisce schede, esercizi, carichi, cardio, impostazioni dei macchinari e inviti. L’atleta lavora sui propri dati. Il trainer gestisce il catalogo e le schede ufficiali. La reception gestisce iscritti, inviti e abbonamenti degli atleti. Il proprietario può anche gestire lo staff e applicare blocchi in gruppo. Questa versione usa React, TypeScript, Vinext, Cloudflare Workers e D1 con migrazioni SQL Drizzle.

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

## Badge, abbonamenti e certificati

In **Admin → Iscritti → Modifica** puoi assegnare un codice badge, attivarlo o disattivarlo e registrare le scadenze dell’abbonamento e del certificato medico. Per riassegnare un badge, rimuovi il codice dall’anagrafica precedente. Nell’elenco puoi filtrare le due scadenze, lo stato del badge e il blocco WebApp. Il rosso segnala una scadenza passata, l’ambra una scadenza oggi o entro 30 giorni, il verde una data successiva e il grigio una data mancante. Il giorno di scadenza è incluso, secondo il calendario italiano.

Nel registro degli abbonamenti i periodi adiacenti o sovrapposti estendono la copertura. Se tra la scadenza e il rinnovo restano giorni scoperti, la scadenza passata rimane visibile fino all’inizio del nuovo periodo. Il profilo, gli avvisi, i filtri e il blocco di gruppo seguono lo stesso calendario.

Il flag **Blocca accesso alla WebApp** è disattivato per impostazione iniziale. La segreteria decide quando applicarlo o rimuoverlo. Le date e lo stato del badge sono indipendenti dal flag. Una copia offline recepisce il blocco al successivo contatto con il server. Le modifiche in attesa restano associate all’account e tornano sincronizzabili dopo lo sblocco.

In fondo all’elenco **Iscritti**, il comando **Blocco per scadenze passate** può applicare il flag in gruppo agli atleti con almeno una delle due date già passate. Vale per tutto l’elenco, anche con filtri attivi. Tieni premuto il tasto per 3 secondi, rilascialo, leggi il numero degli atleti e conferma con le tue credenziali. Se il conteggio cambia, la conferma va ripetuta sul totale aggiornato. Puoi riattivare l’accesso dall’anagrafica individuale.

All’apertura dell’area atleta un avviso mostra abbonamento e certificato medico se scaduti o in scadenza entro 30 giorni. L’avviso invita a rivolgersi al desk e si può chiudere per continuare. Nella copia offline è disponibile la scadenza dell’abbonamento. Gli avvisi email dell’abbonamento usano l’indirizzo verificato e si attivano per ambiente dopo aver configurato il mittente. [Configurazione dei promemoria email](GUIDA_ADMIN_INVITI.md#avvisi-email-per-la-scadenza-dellabbonamento)

## Seguire e riprendere una scheda

Scorri sul cronometro verso l’alto o il basso per cambiare serie e verso sinistra o destra per cambiare esercizio. Le frecce ai bordi fanno lo stesso. Alla fine delle serie, la freccia in basso passa all’esercizio successivo. I segni di spunta indicano le serie registrate. Quando è attiva la riduzione del movimento del dispositivo, restano visibili gli indicatori senza transizioni.

Se esci da una sessione in corso, puoi riprenderla dallo storico. Senza copia sul dispositivo il server conserva le serie registrate. La ripresa parte in pausa con il cronometro a zero. Eliminare una registrazione aggiorna anche le sessioni concluse. Una sessione con solo alcune serie rimane parziale, una senza serie diventa interrotta. I tempi del cronometro non contano come serie.

## Usare le schede senza connessione

Prova la modalità offline con `pnpm run build` e `pnpm run start`. Sul sito pubblicato usa HTTPS. Accedi come atleta con la rete attiva. In **Impostazioni → Copia locale** conferma **Questo è il mio dispositivo personale**, attiva la copia e aspetta **App pronta offline**. Se la prima installazione si interrompe, l’app riprova al ritorno della rete. Puoi anche usare **Riprova preparazione**. Sotto **Installazione e dati sul dispositivo** trovi le istruzioni per aggiungere l’app alla schermata Home.

La copia comprende le schede personali, le schede ufficiali attive assegnate, i settaggi dei macchinari e fino a 100 registrazioni confermate. Puoi registrare allenamenti su entrambe le tipologie di scheda. Nel cronometro, **Registra questa serie** aggiunge peso e ripetizioni allo storico, anche offline con la copia attiva. **Tempo** registra il parziale. Puoi modificare offline le schede personali. Gli appunti e il peso di riferimento si salvano automaticamente. Con la copia personale attiva, le modifiche offline restano sul dispositivo fino alla sincronizzazione. Se un altro dispositivo ha modificato la stessa riga, confronta le due versioni e scegli quale conservare. Con la copia disattivata, la bozza offline resta solo nella finestra aperta. Se l’API è temporaneamente indisponibile dopo un accesso valido, **Apri le schede salvate** recupera la copia del tuo account. Quando torna la rete, usa **Sincronizza** se ci sono operazioni in attesa. Se la sessione è scaduta, accedi di nuovo con lo stesso account.

La copia conserva anche le sessioni aperte e le 30 più recenti già concluse. Se una scheda avanzata risulta incompleta, torna online e riapri la versione aggiornata prima di modificarla. Il server rifiuta i salvataggi da copie incomplete. Dopo una revoca confermata dal server la copia personale resta bloccata. Per recuperare le modifiche in attesa accedi di nuovo con lo stesso account.

Se l’apertura della home supera tre secondi e il browser ha già preparato l’app per l’uso offline, compare **Apri la copia personale**. La home prosegue il caricamento. Se scegli la copia, il server verifica l’account e il browser apre soltanto i dati salvati per quell’atleta.

La copia si apre offline fino a sette giorni dall’ultima verifica online. Su un dispositivo condiviso, lascia disattivata la copia. Le modifiche in attesa sono legate al browser e all’indirizzo del sito. Se provengono da una copia precedente all’introduzione della scelta del dispositivo, accedi con lo stesso account e apri **Impostazioni → Copia locale** per sincronizzarle, scaricarle in JSON o scartarle. Quando è disponibile una nuova versione, salva il lavoro e chiudi tutte le finestre prima di riaprire l’app.

## Verifiche

```sh
pnpm run lint
pnpm exec tsc --noEmit
pnpm test
pnpm run build
```

`pnpm test` esegue le suite JavaScript con SQLite in memoria, utenti sintetici e servizi Google/email simulati. La prova browser usa il Worker compilato, un D1 locale temporaneo, Playwright Python e Chromium. Una volta disponibili Playwright e i browser, esegui `python tests/offline-browser.py` per la suite completa e `PWA_SMOKE_ENGINES=firefox,webkit python tests/offline-browser.py` per il percorso breve di apertura offline e sincronizzazione. Il workflow GitHub Actions `Verifiche` include questi controlli, le migrazioni locali e una prova HTTP del Worker. I permessi di quel workflow sono di lettura del repository.

Per aggiornare lo schema, modifica `db/schema.ts` e genera una migrazione successiva con `pnpm run db:generate`. Conserva i file SQL e i metadati Drizzle delle migrazioni precedenti.

### Scaricare la versione verificata

Dopo un push che supera tutti i controlli, apri **Actions → Verifiche → Artifacts** e scarica `ironhousegym-source-<SHA>`. Estrai il contenitore di GitHub e, nella cartella che contiene `ironhousegym-<SHA>.zip` e il file `.sha256`, esegui `sha256sum --check ironhousegym-*.zip.sha256`. Lo ZIP interno contiene i file Git di quell’esatto commit sotto `ironhousegym/`. Dipendenze e build si ricreano con la procedura di sviluppo locale. I dati D1 seguono la procedura di backup qui sotto.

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

### Informativa e protezioni del browser

Nel blocco `vars` del target imposta `PRIVACY_CONTROLLER_NAME` e `PRIVACY_CONTROLLER_EMAIL` con i riferimenti pubblici approvati dal titolare per la pagina `/privacy`. `PRIVACY_LEGAL_BASES` e `PRIVACY_RETENTION_SUMMARY` mostrano i testi pubblici approvati per basi giuridiche e conservazione di profili, storico e altri dati. I due blocchi appaiono solo dopo aver impostato i testi. Il titolare verifica anche le categorie di destinatari e gli altri elementi dell’informativa applicabili al servizio.

`INVITE_REQUEST_RETENTION_DAYS` imposta la scadenza delle richieste di invito pendenti tra 1 e 365 giorni. Il valore operativo predefinito è 30. Confermalo con il titolare per il target. Le richieste scadute spariscono dalla coda e il cron le elimina. Ruoli e sospensioni richiedono un login Google degli ultimi 10 minuti o la password attuale. Il registro D1 `member_access_audit` conserva gli ID coinvolti, il cambiamento e la data. Il titolare definisce durata di conservazione e accesso al registro. I promemoria Web Push sono associati alla sessione che li ha attivati e vanno riattivati dopo una nuova autenticazione quando la sessione precedente è scaduta o revocata.

`CSP_MODE` applica la policy completa in locale. Su staging usa `report` per verificare accesso Google interattivo, password, condivisione, foto e riapertura offline. `Workers Observability` riceve soltanto categorie predefinite dal collector CSP. Disattiva anche gli eventuali export o trace del dashboard che conservano percorsi dei link pubblici o altri identificativi. Dopo aver verificato le segnalazioni e il flusso reale, imposta `CSP_MODE` a `enforce` su staging e ripeti il collaudo prima di usare quel valore in produzione. Per disattivare temporaneamente la policy sulle risorse mentre si corregge una regressione, torna a `report` nel target.

#### Gestire una richiesta sui dati

1. Assegna la richiesta ricevuta tramite il recapito dell’informativa a un referente autorizzato. Registra data, oggetto e termine applicabile in un registro riservato. Se l’identità è dubbia, verifica la richiesta tramite il contatto già associato al profilo o in palestra, raccogliendo il minimo necessario.
2. Individua l’iscritto nel target corretto. Per l’accesso, raccogli i dati che lo riguardano da profilo, schede, registrazioni, appunti, regolazioni e condivisioni pertinenti. Verifica che la risposta escluda i dati di altri iscritti, le credenziali e i token. Consegna il materiale attraverso un canale riservato concordato con l’interessato.
3. Per la rettifica, usa le impostazioni del profilo o **Iscritti → Modifica** secondo il dato richiesto. Per un’identità già attivata, il cambio di email richiede una procedura di verifica del titolare e intervento autorizzato. Controlla che l’accesso rimanga associato alla persona corretta.
4. Per la cancellazione, verifica quali dati possono essere rimossi e quali vanno conservati per gli obblighi applicabili. Sospensione e revoca delle sessioni interrompono l’accesso. L’eventuale cancellazione dei dati è un intervento D1 autorizzato e separato. Prima di eseguirla identifica le relazioni e collauda la procedura su una copia isolata. Includi condivisioni, inviti, sottoscrizioni e copie di backup nel perimetro deciso dal titolare. Durante un ripristino riapplica le cancellazioni già eseguite prima di riaprire l’accesso. Spiega all’interessato come rimuovere eventuali copie locali dai suoi dispositivi.
5. Verifica l’esito e comunica cosa è stato consegnato, rettificato, rimosso o conservato. Registra l’esito e la data della risposta senza trattenere copie del materiale oltre quanto necessario.

## Rilasciare prima in staging

I comandi remoti seguenti richiedono accesso all’account Cloudflare. Esegui `pnpm exec wrangler login` e controlla `pnpm exec wrangler whoami` sul computer usato per il rilascio. Prima di una modifica su un D1 contenente dati, applica la procedura di backup descritta sotto.

```sh
pnpm run db:status --target staging
pnpm run db:remote --target staging
pnpm run deploy --target staging
```

Il primo comando elenca le migrazioni pendenti. Il secondo le applica al D1 del target. Il terzo controlla il Worker, l’ID D1, l’origine HTTPS, il Client ID e lo storico remoto delle migrazioni. Seleziona poi l’ambiente Vite con `CLOUDFLARE_ENV`, compila e ricontrolla il target nell’artefatto `dist/server/wrangler.json` prima del caricamento. L’URL e il nome D1 attesi sono visibili nell’output. Le modifiche successive al Worker e ai binding vanno riportate nel blocco Wrangler del target.

Il deploy di staging esclude le source map dall’upload per ridurre la dimensione della richiesta al proxy cloud. La build le conserva in `dist/server` per il debug locale.

Nel dashboard **Workers & Pages → Deployments** la versione caricata riporta il commit Git nel messaggio. Il tag `git-…` indica sorgenti puliti, esclusa la configurazione del target in `wrangler.json`. Il tag `base-…` indica il commit di partenza di una copia di lavoro modificata o non verificabile. Se rilasci dallo ZIP della CI, controlla il checksum e aggiungi al comando deploy `--source-commit <SHA completo dello ZIP>`. Il tag `zip-…` identifica la provenienza dichiarata. Registra il **Version ID** restituito da Wrangler insieme a commit, checksum dello ZIP e UUID D1 nel registro del rilascio.

Su un **D1 nuovo e migrato** puoi applicare al solo ambiente scelto il seed già descritto, sostituendo nel comando di esecuzione `--local --persist-to .wrangler/state` con `--remote --env staging`. Un D1 esistente conserva il suo amministratore. Verifica l’accesso con un amministratore e un atleta sintetici, la persistenza di una scheda, l’attivazione di un invito e il rifiuto di una richiesta anonima a `/api/gym`. Su staging verifica anche l’accesso interattivo Google per l’origine scelta. `/api/health` risponde 200 con `schema: ready` quando D1 riconosce tutte le tabelle e le colonne del modello. L’indicazione `authentication: ready` rileva la presenza del Client ID. La prova nel browser verifica l’identità end-to-end.

Per registrare l’esito di Google e CSP annota lo SHA, il browser e l’orario della prova. Da una sessione nuova avvia il login Google su staging con un account di test, completa la scelta dell’account e verifica che la home mostri il profilo atteso anche dopo un ricaricamento. Ripeti dopo il passaggio a `enforce`. Nella risposta HTML della home verifica che l’header `Content-Security-Policy` contenga `script-src`, poi controlla gli eventi `CSP` per l’intervallo della prova in Workers Observability. Nel registro basta l’esito per direttiva e categoria di risorsa.

Prima della produzione, individua quale database contiene gli iscritti, le schede e lo storico da conservare. Per un D1 Worker già in uso esporta il database e applica solo le migrazioni pendenti. Se i dati sono ancora in ChatGPT Sites, prova l’importazione su un D1 separato e confronta conteggi e collegamenti fra iscritti, schede e allenamenti. Se entrambe le origini contengono dati da conservare, concorda come risolvere i record sovrapposti prima di importarli.

Per il passaggio in produzione prepara il backup, ricontrolla i valori di **env.production** e usa gli stessi tre comandi con `--target production`. Prima di migrare o distribuire, individua il commit che ha superato la CI e il collaudo su staging. Confronta lo SHA con quello registrato per la versione provata. Da Git usa un checkout pulito di quel commit. Le impostazioni del target in `wrangler.json` possono essere adattate localmente. Dallo ZIP della CI verifica il checksum prima dell’estrazione e passa `--source-commit <SHA completo dello ZIP>` sia a `db:remote` sia a `deploy`. Il comando registra lo SHA dichiarato e il controllo del checksum resta a carico di chi esegue il rilascio. Una copia Git modificata o sorgenti senza un riferimento impediscono la migrazione e il deploy di produzione.

Confronta URL e database con quelli verificati nel dashboard. Mantieni i dati di prova sul D1 di staging. Verifica la PWA su iPhone e Android e controlla che tutte le modifiche pendenti siano sincronizzate prima di invitare gli atleti a cambiare indirizzo.

### Collegamento facoltativo a GitHub

Il deploy iniziale via Wrangler funziona anche senza collegamento GitHub. Per automatizzare **staging** dopo la sua verifica, nel dashboard seleziona il Worker `iron-house-gym-staging` e apri **Settings → Builds → Connect**. Autorizza l’integrazione GitHub per il repository e scegli il branch da rilasciare. La root del progetto è la radice del repository. Imposta il deploy a `pnpm run deploy --target staging` e lascia vuoto il comando build, già eseguito dal wrapper. Imposta `CLOUDFLARE_ENV=staging` nelle variabili di **build** per la scelta del relativo profilo. Per il collegamento Git di un Worker nominato, vedi i requisiti del nome e dell’ambiente nelle guide seguenti. Il token del sistema di build richiede accesso al Worker scelto e al D1 per leggere lo storico delle migrazioni. Puoi mantenere il rilascio di produzione manuale. Il pulsante **Save and Deploy** del flusso di creazione di un nuovo Worker avvia una pubblicazione.

[Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) · [Ambienti nei progetti Worker](https://developers.cloudflare.com/workers/ci-cd/builds/advanced-setups/#wrangler-environments)

## Backup e ripristino

Prima di una migrazione registra nome/UUID del database, migrazioni pendenti, versione del Worker attiva in **Deployments** e punto di recupero D1 disponibile con Time Travel. L’export SQL contiene anche dati degli iscritti e materiale di autenticazione. Usa un volume privato cifrato, accessibile solo a chi gestisce i backup. Nell’esempio seguente `../backup-privati` è una directory già predisposta su quel volume. Per confrontare i conteggi della stessa versione dei dati, scegli una finestra senza scritture.

```bash
set -euo pipefail
umask 077
backup_dir="$(mktemp -d ../backup-privati/ironhouse-XXXXXXXX)"
totali="SELECT (SELECT count(*) FROM d1_migrations) AS migrazioni, (SELECT count(*) FROM members) AS iscritti, (SELECT count(*) FROM workouts) AS schede, (SELECT count(*) FROM entries) AS allenamenti;"
pnpm exec wrangler d1 time-travel info DB --env production --config wrangler.json
pnpm exec wrangler d1 execute DB --remote --env production --config wrangler.json --json --command "$totali" |
  jq -e '.[0] | select(.success) | .results[0]' > "$backup_dir/conteggi.json"
pnpm exec wrangler d1 export DB --remote --env production --config wrangler.json --no-data --output "$backup_dir/schema.sql"
pnpm exec wrangler d1 export DB --remote --env production --config wrangler.json --no-schema --output "$backup_dir/dati.sql"
(cd "$backup_dir" && sha256sum schema.sql dati.sql > backup.sha256)
```

Esegui entrambi gli export nella stessa finestra senza scritture, compresi i cron. Per provare l’archivio su un D1 locale vuoto usa il comando seguente dalla radice del progetto. Richiede le dipendenze del repository, Bash, jq e sha256sum.

```bash
bash scripts/verify-d1-backup.sh "$backup_dir"
```

Il comando verifica gli hash, importa prima lo schema e poi le righe in una nuova directory privata sullo stesso volume e confronta i conteggi. Controlla anche le chiavi esterne e l’integrità SQLite. Un errore interrompe il comando. Un esito positivo produce `verifica.json` con conteggi e durata. Conserva il riferimento alla prova, la data dell’archivio e la versione del Worker nel registro del rilascio. Applica la stessa politica di conservazione dell’export alla copia di prova e al log privato.

Per verificare la copertura operativa controlla la data dell’ultimo archivio riuscito nella destinazione di backup e confrontala con la frequenza e il tempo massimo di recupero concordati. Per una prova periodica scegli un archivio già presente in quella destinazione e registra la durata anche del recupero del file. Il bookmark restituito da Time Travel identifica un punto recuperabile del servizio D1. Gli archivi esportati e la loro pianificazione si verificano nella destinazione di backup.

Se fallisce il rilascio, controlla lo stato del D1 e i log del Worker. Una versione precedente del Worker può essere riattivata da **Deployments** quando resta compatibile con lo schema corrente. Per un problema ai dati valuta riparazione mirata, export o Time Travel e identifica le scritture successive al punto di recupero.

La migrazione 0020 revoca i vecchi link di recupero e quelli di prima attivazione ancora aperti per account già attivati. Per il rollback scegli una versione che mantenga il recupero sul recapito verificato. Il vecchio Worker consentirebbe allo staff di emettere nuovamente un link manuale per un account attivo. Se ripristini un backup che precede la migrazione, applica 0020 sulla copia recuperata prima di riaprire l’accesso. Se manca una versione di ripiego che conservi queste protezioni, prepara e collauda una correzione sulla versione corrente.

[D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) · [Esportazione e importazione D1](https://developers.cloudflare.com/d1/best-practices/import-export-data/) · [Rollback Worker](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/)

## Monitoraggio operativo

- Configura un controllo HTTP esterno sul dominio effettivo del Worker. Richiedi `GET /api/health` con HTTP 200 e `schema: ready`. Segnala due tentativi consecutivi falliti al responsabile del rilascio.
- Nei log del Worker cerca `iron.sync.request_failed` per errori lato server nelle scritture sincronizzate e `iron.cron.failed` per guasti dei job. Imposta un avviso per questi eventi tramite il destinatario operativo configurato nell’account. Una coda bloccata o in conflitto su un singolo dispositivo resta visibile all’atleta in Copia locale.
- Per `iron.workout-reminders.dispatch` verifica gli invii in coda (`backlog`), i tentativi falliti (`retry`), le scadenze senza consegna (`expired`) e il limite tentativi raggiunto (`exhausted`). Il cron degli allenamenti riserva 30 invii ogni due minuti per una finestra di 15 minuti. Dà precedenza al primo invio e consente al massimo tre tentativi per dispositivo e occorrenza. Le comunicazioni della palestra usano un cron separato ogni cinque minuti.
- Per `iron.reminders.dispatch` controlla `retry` e `backlog`. L’ultimo turno ha `lastTick: true`. Se il backlog è ancora positivo, restano promemoria da consegnare a fine finestra. Si possono tentare fino a 30 invii ogni cinque minuti e fino a 360 tentativi nella finestra. Le ripetizioni riducono la capacità disponibile.
- Attiva un controllo sull’assenza del riepilogo nell’ora locale prevista dopo aver configurato VAPID. Verifica gli avvisi di esito, di errore e di mancata esecuzione su staging con il canale del responsabile. I riepiloghi contengono numeri aggregati e orari, senza i dati degli iscritti o riferimenti alle sottoscrizioni.

Per collaudare il canale crea nel sistema di monitoraggio una copia temporanea del controllo di staging con lo stesso destinatario e la stessa soglia. Rendi volutamente impossibile la condizione sul JSON della copia per due rilevazioni. Controlla che il responsabile riceva l’apertura dell’incidente, ripristina la condizione corretta e verifica il messaggio di recupero. Poi rimuovi il controllo di prova. Registra destinazione, orari e identificativo dell’incidente. Per i log e i job usa l’evento di test del sistema di monitoraggio applicando la regola del canale operativo. Conserva separatamente l’evidenza di un vero riepilogo programmato di staging.

Le guide `ACCESSO_PASSWORD.md` e `AUDIT_SITO_2026-10-22.md` descrivono anche verifiche effettuate durante la consegna originale. La convalida di un nuovo ambiente si basa sul suo database, sul suo indirizzo pubblico e sui risultati della sua esecuzione.

## Notifiche programmate

Il Worker invia un messaggio diverso ogni mattina dalle **08:00** e un promemoria per il riposo dalle **22:00**, nell’ora di Roma anche durante l’ora legale. I promemoria sono facoltativi e si attivano per singolo dispositivo.

### Configurazione della palestra su Cloudflare

1. Controlla che `PUBLIC_APP_URL` corrisponda all’origine HTTPS del Worker di staging in `wrangler.json` e verifica l’accesso con `pnpm exec wrangler whoami`.
2. Genera una coppia VAPID con `pnpm dlx web-push generate-vapid-keys`. Conserva la stessa coppia per i futuri rilasci di questo ambiente.
3. Nel Worker **iron-house-gym-staging**, apri **Settings → Variables and Secrets**. Aggiungi due voci di tipo **Secret**. Inserisci la chiave pubblica in `WEB_PUSH_PUBLIC_KEY` e quella privata in `WEB_PUSH_PRIVATE_KEY`. Puoi usare gli stessi nomi con `pnpm exec wrangler secret put NOME --env staging`. Conserva la chiave privata fuori dal repository.
4. Applica le migrazioni mancanti con `pnpm run db:remote --target staging`, inclusa `0013_push_reminders.sql`, poi esegui `pnpm run deploy --target staging`. In **Settings → Triggers** verifica il Cron Trigger distribuito da Wrangler. Gli invii partono all’orario indicato e vengono elaborati in gruppi. Se un invio fallisce, il Worker riprova nelle finestre successive della stessa ora.
5. Con un utente di prova, accedi da un telefono e usa **Invia notifica di prova**. Verifica anche un invio del mattino e uno della sera. Quando prepari la produzione, usa il suo Worker, il suo D1 e una coppia VAPID separata.

### Attivazione sul telefono

1. Apri l’indirizzo HTTPS della palestra. Su **iPhone o iPad**, usa Safari e seleziona **Condividi → Aggiungi alla schermata Home**. Apri l’app dall’icona. Web Push richiede iOS o iPadOS 16.4 o successivo. Su **Android** con Chrome, usa **⋮ → Installa app** o **Aggiungi a schermata Home**, quindi apri l’app.
2. Accedi e vai in **Menu → Impostazioni → Notifiche programmate**.
3. Seleziona **Motivazione del mattino**, **Riposo della sera** o entrambe, quindi tocca **Attiva su questo dispositivo** e consenti le notifiche. Ripeti i passaggi su ogni dispositivo che vuoi usare.
4. Tocca **Invia notifica di prova** e controlla il pannello notifiche. Se avevi negato il permesso, riabilitalo nelle impostazioni di notifica del telefono o del sito nel browser, poi riprova. Controlla anche la modalità **Non disturbare** se la notifica è silenziosa.
5. Per smettere di riceverle su un dispositivo, deseleziona entrambe le opzioni e tocca **Salva preferenze**.
