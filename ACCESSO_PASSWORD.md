# Accesso con nome utente o email e password

Il sito offre l’accesso con Google e con password sullo stesso profilo. Schede, record, permessi e macchinari restano associati all’iscritto esistente. Non è prevista una registrazione pubblica: l’amministratore abilita gli iscritti.

## Imposta la tua prima password

1. Apri https://iron-house-gym.ninapepe2004bis.workers.dev e accedi con Google.
2. Apri **Accesso e password** nel menu laterale.
3. Scegli un nome utente facoltativo e una password, poi ripetila.
4. Premi **Salva accesso**. La sessione viene rinnovata e potrai usare nome utente oppure email e password.

Per il primo amministratore usa l’account Google già autorizzato. Conserva la password nel tuo gestore di credenziali.

Il nome utente accetta da 3 a 32 caratteri: lettere, numeri, punto, trattino e underscore. Maiuscole e minuscole sono equivalenti. Puoi lasciarlo vuoto e usare soltanto l’email. La password accetta da 15 a 128 caratteri, anche frasi con spazi; maiuscole e minuscole sono distinte.

## Abilita un iscritto senza Google

1. In area Admin apri **Iscritti** e aggiungi l’iscritto, se manca.
2. Nella sua riga premi **Invito e accesso**.
3. Conferma la tua password amministratore se richiesta.
4. Prepara una bozza o consegna direttamente il link all’iscritto. Se il servizio email è configurato, puoi anche inviare l’invito dal sito.
5. L’iscritto apre il link e sceglie nome utente facoltativo e password, poi entra nel proprio profilo.

Il link scade dopo 24 ore, è monouso e sostituisce eventuali inviti precedenti. Il token è nel frammento `#attiva=...` e il database ne conserva soltanto l’hash. Custodisci l’invito come una credenziale temporanea.

## Verifica il recapito e recupera l’accesso

- Se hai collegato Google, accedi con Google e imposta una nuova password da **Accesso e password** entro dieci minuti dal login.
- Per abilitare il recupero via email, da **Accesso e password** chiedi un codice al recapito del profilo, inseriscilo entro 15 minuti e premi **Verifica email**. La funzione richiede il servizio email configurato. Una prima attivazione via email inviata dal sito verifica il recapito alla conferma del link. Un login con Gmail o Google Workspace verifica l’indirizzo quando corrisponde a quello del profilo.
- Se hai verificato l’email, un amministratore può avviare il recupero con **Invia email di recupero**. Vede lo stato dell’invio. Il link monouso arriva soltanto alla casella dell’atleta e scade dopo 30 minuti. Il cambio password chiude le sessioni precedenti.
- Se l’invio automatico è disabilitato, l’accesso Google già collegato resta una via di recupero. Se hai perso la password e il profilo è privo di Google e di email verificata, contatta il titolare per una verifica di identità e una presa in carico individuale. Lo staff gestisce la richiesta senza raccogliere o comunicare credenziali in chiaro.

## Cambio credenziali e sicurezza

- Per cambiare password o nome utente serve la password attuale oppure un accesso Google effettuato negli ultimi 10 minuti.
- Le password sono protette con scrypt (`N=16384`, `r=8`, `p=5`, salt casuale di 16 byte, chiave di 32 byte). Non sono salvate in chiaro né restituite dalle API.
- Le sessioni durano 7 giorni e usano token casuali con hash nel database e cookie Secure, HttpOnly e SameSite=Lax.
- Il cambio password chiude tutte le sessioni precedenti e annulla i link di ripristino pendenti. Logout e sospensione dell’iscritto impediscono l’accesso.
- I tentativi di accesso sono limitati per indirizzo IP e identificativo in finestre di 10 minuti. Le modifiche richiedono l’origine del sito.
- Nome utente e password non conferiscono ruoli aggiuntivi: i permessi di amministratore e la proprietà delle schede sono verificati sul server.
- Il collegamento Google rimane utilizzabile. La schermata di accesso mostra anche il pulsante Google già configurato.

## Migrazioni

`0020_verified_recovery_email.sql` invalida i vecchi link pendenti dei profili già attivati. I primi inviti ancora validi restano utilizzabili e le credenziali esistenti sono conservate. In caso di rollback, mantieni una versione del Worker che protegga il recupero dei profili attivi.

## Cronologia del rilascio originale

La migrazione `0008_password_access.sql` è stata applicata al D1 collegato. Aggiunge credenziali, link di attivazione, limiti dei tentativi e il tipo di sessione, mantenendo gli iscritti e le sessioni Google esistenti. Le migrazioni applicate sono nove. Non devi ricreare il database o ripetere il seed.

Controlli automatici: TypeScript, 83 verifiche del nuovo accesso, 141 verifiche Google e 24 verifiche del rilascio Cloudflare. Le prove del nuovo accesso includono link scaduti e monouso, uso concorrente dei link, nomi utente duplicati, password errate, ruoli, proprietà dei dati, logout, revoca delle sessioni e limiti dei tentativi. La compilazione e la preparazione del Worker sono riuscite.

L’anteprima locale del browser non si è avviata per un problema DNS dell’ambiente. L’accesso Google interattivo e la verifica visiva su telefono richiedono una prova dal tuo browser.

Verifiche HTTP sul sito pubblicato completate: modulo password presente nella pagina, risorsa frontend disponibile, attivazione 200 e riutilizzo del link rifiutato (400), login con nome utente e email (200), profilo corretto (200), cambio password (200), vecchia password rifiutata (401), nuova password accettata (200), logout (303), area personale dopo logout protetta (401), avvio Google (200). L’account temporaneo delle prove è stato rimosso. Durante le prove si sono verificati un 503 e timeout di trasporto; le richieste successive hanno completato i controlli.
