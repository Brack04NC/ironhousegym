# Accesso con nome utente o email e password

Il sito offre l’accesso con Google e con password sullo stesso profilo. Schede, record, permessi e macchinari restano associati all’iscritto esistente. Non è prevista una registrazione pubblica: l’amministratore abilita gli iscritti.

## Imposta la tua prima password

1. Apri https://iron-house-gym.ninapepe2004bis.workers.dev e accedi con Google.
2. Apri **Accesso e password** nel menu laterale.
3. Scegli un nome utente facoltativo e una password, poi ripetila.
4. Premi **Salva accesso**. La sessione viene rinnovata e potrai usare nome utente oppure email e password.

Per il primo amministratore usa l’account Google già invitato l’account Google autorizzato. Non viene creata una password predefinita e non devi comunicarla in chat.

Il nome utente accetta da 3 a 32 caratteri: lettere, numeri, punto, trattino e underscore. Maiuscole e minuscole sono equivalenti. Puoi lasciarlo vuoto e usare soltanto l’email. La password accetta da 15 a 128 caratteri, anche frasi con spazi; maiuscole e minuscole sono distinte.

## Abilita un iscritto senza Google o ripristina una password

1. In area Admin apri **Iscritti** e aggiungi l’iscritto, se manca.
2. Nella sua riga premi **Password**.
3. Conferma la tua password amministratore se richiesta e premi **Genera link**.
4. Copia il link personale e consegnalo direttamente alla persona corretta.
5. L’iscritto apre il link e sceglie nome utente facoltativo e password, poi entra nel proprio profilo.

Il link scade dopo 24 ore, è monouso e sostituisce eventuali link precedenti. La password esistente resta valida fino all’utilizzo del link. Il ripristino chiude tutte le sessioni precedenti del destinatario. Il token è nel frammento `#attiva=...` e il database conserva soltanto il suo hash. Tratta il link come una credenziale temporanea e non pubblicarlo. L’app non invia email automaticamente.

Se hai dimenticato la password e hai collegato Google, puoi accedere con Google e impostarne una nuova da **Accesso e password**. L’accesso Google deve essere avvenuto da meno di 10 minuti: altrimenti esci e accedi nuovamente. L’amministratore può generare un link di ripristino per gli altri iscritti.

## Cambio credenziali e sicurezza

- Per cambiare password o nome utente serve la password attuale oppure un accesso Google effettuato negli ultimi 10 minuti.
- Le password sono protette con scrypt (`N=16384`, `r=8`, `p=5`, salt casuale di 16 byte, chiave di 32 byte). Non sono salvate in chiaro né restituite dalle API.
- Le sessioni durano 7 giorni e usano token casuali con hash nel database e cookie Secure, HttpOnly e SameSite=Lax.
- Il cambio password chiude tutte le sessioni precedenti e annulla i link di ripristino pendenti. Logout e sospensione dell’iscritto impediscono l’accesso.
- I tentativi di accesso sono limitati per indirizzo IP e identificativo in finestre di 10 minuti. Le modifiche richiedono l’origine del sito.
- Nome utente e password non conferiscono ruoli aggiuntivi: i permessi di amministratore e la proprietà delle schede sono verificati sul server.
- Il collegamento Google rimane utilizzabile. La schermata di accesso mostra anche il pulsante Google già configurato.

## Database e verifica

La migrazione `0008_password_access.sql` è stata applicata al D1 collegato. Aggiunge credenziali, link di attivazione, limiti dei tentativi e il tipo di sessione, mantenendo gli iscritti e le sessioni Google esistenti. Le migrazioni applicate sono nove. Non devi ricreare il database o ripetere il seed.

Controlli automatici: TypeScript, 83 verifiche del nuovo accesso, 141 verifiche Google e 24 verifiche del rilascio Cloudflare. Le prove del nuovo accesso includono link scaduti e monouso, uso concorrente dei link, nomi utente duplicati, password errate, ruoli, proprietà dei dati, logout, revoca delle sessioni e limiti dei tentativi. La compilazione e la preparazione del Worker sono riuscite.

L’anteprima locale del browser non si è avviata per un problema DNS dell’ambiente. L’accesso Google interattivo e la verifica visiva su telefono richiedono una prova dal tuo browser.

Verifiche HTTP sul sito pubblicato completate: modulo password presente nella pagina, risorsa frontend disponibile, attivazione 200 e riutilizzo del link rifiutato (400), login con nome utente e email (200), profilo corretto (200), cambio password (200), vecchia password rifiutata (401), nuova password accettata (200), logout (303), area personale dopo logout protetta (401), avvio Google (200). L’account temporaneo delle prove è stato rimosso. Durante le prove si sono verificati un 503 e timeout di trasporto; le richieste successive hanno completato i controlli.
