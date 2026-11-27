# Controllo funzionale e del codice — Iron House Gym Osimo

Data: 22 ottobre 2026. Ambito: applicazione Cloudflare, accessi, API, permessi e dati, esercizi e macchinari, schede, progressi e nuovo flusso inviti. Le verifiche automatiche operano su database SQLite di prova; i controlli HTTP coprono il rilascio Cloudflare e i flussi indicati nel rapporto di collegamento.

## Controlli superati

| Area | Evidenza |
|---|---|
| Account, schede e permessi | 139 controlli: isolamento fra iscritti, ruolo admin, schede ufficiali e personali, annotazioni, progressioni, archiviazione, conflitti e sospensioni. |
| Accesso Google | 141 controlli: firma JWT e claim, nonce monouso, origini delle richieste, account invitati, collegamento email, sessioni, ruoli e logout. |
| Username/email e password | 83 controlli: hash con salt, accesso con i due identificativi, recupero con Google, attivazione e scadenza, concorrenza e duplicati, sessioni e limiti dei tentativi. |
| Nuovo flusso inviti | 70 controlli: autorizzazione admin, destinatario del profilo, bozze email, mailto, escape HTML, servizio non configurato, invio accettato o fallito, utilizzo e revoca dei link, cambio email, sospensione e scadenza. Il servizio di posta è simulato: questi test non inviano email reali. |
| Rilascio Cloudflare | 24 controlli: bootstrap amministratore, protezione dell’admin esistente, pulizia delle intestazioni d’identità esterne, sessioni Google, logout e catalogo. |
| Ordinamento esercizi | 7 controlli. |
| Progressioni e filtri | 11 controlli su filtri storico, velocità cardio e identità degli esercizi. |
| Grafico cardio | 5 controlli. |
| Migrazione macchinari | Conservazione di schede, annotazioni, record e valori predefiniti e personali verificata. |

Totale dei controlli numerati: 480, oltre alla verifica della migrazione macchinari. TypeScript e compilazione del rilascio sono verificati prima della pubblicazione.

## Correzioni di questo intervento

- La creazione dell’iscritto restituisce il suo ID e può aprire subito la preparazione dell’invito.
- L’admin dispone di oggetto e testo email già compilati, apertura del programma di posta e copia dei singoli contenuti.
- Lo storico distingue preparazione manuale, accettazione da parte del servizio e mancata conferma dell’invio, senza dichiarare una consegna mai verificata.
- L’uso del link viene registrato. Sostituzione, annullamento, cambio email e sospensione lo invalidano.
- Il destinatario dell’email viene ricavato dal profilo autorizzato; il client non può usare il servizio come relay verso indirizzi arbitrari.
- Gli account sospesi perdono le sessioni. La modifica dell’email di un profilo non attivato annulla gli inviti precedenti.
- Le richieste JSON dei percorsi modificati sono lette con un limite di dimensione.
- Le verifiche non hanno inviato email reali e non hanno attivato servizi a pagamento.

## Invio email automatico: configurazione incompleta

Nell’account Cloudflare collegato non risultano zone/domini. Il tentativo di leggere i limiti Email Sending ha restituito HTTP 401. La preparazione manuale dell’email è disponibile; l’invio automatico resta disabilitato finché non vengono configurati dominio mittente, binding e variabili. La documentazione Cloudflare richiede Workers Paid per l’invio a destinatari arbitrari. Non è stato effettuato alcun cambio di piano.

La procedura completa è in `GUIDA_ADMIN_INVITI.md`.

## Problemi preesistenti ancora presenti

Il controllo ESLint completo segnala **6 errori e 4 avvisi**. Gli errori riguardano aggiornamenti di stato negli effetti di React (`gym-app.tsx`, `google-login.tsx`) e riferimenti modificati durante il rendering (`machine-settings.tsx`). Gli avvisi riguardano dipendenze di un effetto e codice di supporto. Il controllo TypeScript e i test funzionali passano, ma il lint non è pulito: questi rilievi non sono stati nascosti disabilitando le regole.

Dal controllo dell’interfaccia sorgente risultano inoltre due richieste precedenti non ancora soddisfatte in modo completo: gli appunti degli esercizi richiedono ancora **Salva appunti** e la navigazione interna usa lo stato React senza sincronizzarsi con la cronologia del browser. Questi aspetti richiedono un intervento dedicato; non sono stati descritti come corretti in questa consegna.

## Limiti della verifica

Il controllo non equivale a un collaudo visivo completo su tutti i telefoni. L’anteprima locale del browser aveva incontrato un problema di risoluzione DNS; l’accesso Google interattivo richiede una prova con l’account dell’utente. La ricezione reale delle email non può essere verificata finché non è disponibile un mittente autorizzato e un destinatario di prova scelto dall’amministratore.

Lo ZIP contiene codice e documentazione, non un backup del database o delle password degli iscritti.
