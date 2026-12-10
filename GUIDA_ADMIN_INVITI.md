# Iron House Gym Osimo — guida Admin per gli inviti

Guida ai primi inviti e al recupero di un profilo già attivato. Lo stato dell’invio automatico dipende dalla configurazione del target Cloudflare.

## Cosa è disponibile

Per il primo accesso l’amministratore può creare l’iscritto, preparare un’email di attivazione, aprirla nel proprio programma di posta, copiare il testo, controllare l’utilizzo del link e annullarlo. Il pulsante di invio dal sito compare quando Cloudflare Email Service è configurato.

Con l’invio automatico disabilitato, puoi inviare il primo invito dalla tua casella usando la bozza. Per il recupero dei profili già attivati, la palestra può chiedere al servizio di inviare un link soltanto al recapito verificato dall’atleta.

## 1. Primo accesso dell’amministratore

1. Apri https://iron-house-gym.ninapepe2004bis.workers.dev/.
2. Accedi con Google usando l’account Google autorizzato, già abilitato come amministratore.
3. Nel menu laterale, alla voce **AREA**, seleziona **Admin**.
4. Per attivare anche la tua password, apri **Accesso e password**, scegli un nome utente facoltativo e una password di almeno 15 caratteri, ripetila e salva. Potrai poi accedere anche con nome utente oppure email e password.

Le operazioni sugli inviti richiedono la tua password amministratore oppure un accesso Google effettuato negli ultimi 10 minuti. Se la prima password non è ancora impostata e l’accesso Google è più vecchio, esci e accedi nuovamente con Google.

## 2. Crea un iscritto e prepara l’invito

1. Nell’area Admin apri **Iscritti** e premi **Aggiungi iscritto**.
2. Inserisci nome e cognome e l’email personale corretta del destinatario.
3. Per un atleta scegli **Utente / atleta**. Il ruolo **Amministratore** è destinato a chi gestisce iscritti, schede ufficiali e macchinari.
4. Imposta l’accesso su **Attivo**.
5. Lascia selezionato **Prepara l’invito dopo il salvataggio** e premi **Salva iscritto**. Si apre la finestra **Invito e accesso**.
6. Controlla il destinatario mostrato nella finestra. L’indirizzo viene letto dal profilo salvato; non è un campo libero per inviare messaggi ad altri indirizzi.
7. Se richiesto, inserisci la tua password amministratore.
8. Premi **Prepara email**. L’app crea un link personale e mostra destinatario, oggetto, testo e scadenza.

Se l’iscritto esiste già, cerca il suo nome o la sua email nell’elenco e premi **Invito e accesso** nella sua riga. Da lì puoi reinviare l’invito di un profilo ancora da attivare o gestire il recupero del profilo attivo.

## 3. Invia l’email con la tua casella

1. Nella sezione **Email pronta da inviare**, controlla destinatario e oggetto.
2. Premi **Apri email**: l’app apre il gestore del protocollo `mailto:` configurato sul computer o sul telefono con destinatario, oggetto e testo precompilati.
3. Nel tuo programma di posta verifica il messaggio e premi **Invia**. La sola pressione di **Prepara email** o **Apri email** non conferma l’invio.

Se usi Gmail dal browser e non si apre una nuova email:

1. Apri Gmail e premi **Scrivi**.
2. Copia il destinatario mostrato nell’app.
3. Usa **Copia oggetto** e incollalo nel campo oggetto.
4. Usa **Copia testo** e incollalo nel corpo del messaggio.
5. Controlla il destinatario e premi **Invia** in Gmail.

Puoi usare allo stesso modo Outlook o un altro programma di posta. L’indirizzo mittente sarà quello della tua casella. Per confermare l’invio manuale controlla la cartella **Posta inviata**. L’app mantiene lo stato **Email preparata · invio manuale**, perché non può osservare cosa accade nel programma di posta.

Per consegnare il link con un altro canale, scegli **Solo link** e **Copia link**. Il link permette di impostare la password: consegnalo direttamente alla persona corretta.

## 4. Cosa fa l’iscritto

1. Apre il link ricevuto. La pagina mostra **Attiva il tuo accesso**.
2. Sceglie un nome utente facoltativo: 3–32 caratteri, con lettere, numeri, punto, trattino o underscore. Può lasciarlo vuoto e usare soltanto l’email.
3. Inserisce una password da 15 a 128 caratteri e la ripete. Può usare una frase con spazi.
4. Preme **Attiva accesso** e accede al profilo già predisposto dall’amministratore.
5. In seguito può entrare con nome utente oppure email e password. I collegamenti Google già attivati restano disponibili sullo stesso profilo.

Il link dura 24 ore ed è monouso. La visita del link non lo consuma: viene utilizzato quando l’iscritto conferma la nuova password. L’attivazione chiude le sessioni precedenti del destinatario e conserva schede e progressi.

## 5. Controlla, annulla e reinvia

Apri **Admin → Iscritti → Invito e accesso → Ultimi inviti**. Lo storico mostra gli ultimi dieci inviti del profilo:

| Stato | Significato |
|---|---|
| In attesa di attivazione | Il link può ancora essere utilizzato. |
| Utilizzato | La password è stata impostata usando quel link. |
| Scaduto | Sono trascorse le 24 ore. |
| Annullato | L’invito è stato annullato o sostituito da uno nuovo. |

**Email preparata** identifica una bozza da inviare dal proprio programma di posta. **Email accettata dal servizio** conferma che il servizio ha preso in carico il messaggio. Per verificarne la consegna, consulta il servizio di posta. Con **Invio da verificare**, controlla il registro del servizio prima di inviare un’altra email. Se il servizio ha accettato il messaggio ma lo storico della palestra non si è aggiornato, la finestra mostra un riferimento da conservare per la verifica. Gli inviti più vecchi possono riportare **Invio email non confermato**.

Per annullare un link ancora valido, premi **Annulla invito**, inserisci la password amministratore se richiesta e premi **Conferma annullamento**. Per reinviare il primo invito, premi di nuovo **Prepara email**. Il nuovo link sostituisce i precedenti.

Se sospendi un iscritto, l’app annulla gli inviti e revoca le sessioni. Se correggi l’email di un profilo ancora da attivare, prepara un nuovo invito per il nuovo indirizzo.

Per un profilo già attivato, **Invia email di recupero** è disponibile quando l’atleta ha verificato il recapito e l’invio automatico è attivo. Il link di recupero, valido per 30 minuti, arriva all’atleta. Lo staff vede l’esito dell’invio. L’atleta può anche rientrare con Google, se collegato, e aprire **Accesso e password**. Se entrambi i percorsi sono indisponibili, coinvolgi il titolare per una verifica di identità e una presa in carico individuale. Conserva il profilo e il suo storico durante la presa in carico.

Lo stato dell’invito riguarda il collegamento della password: un iscritto può aver già effettuato l’accesso con Google. Usa **Aggiorna stato** per rileggere lo storico.

## 6. Abilita l’invio automatico dal sito

Questo passaggio richiede una configurazione aggiuntiva. Non è stato attivato un piano a pagamento e non è stato acquistato un dominio.

1. Scegli un dominio che controlli e un mittente della palestra, per esempio `inviti@tuodominio.it`. Questo è un esempio da sostituire. Non puoi usare `workers.dev` o il dominio `gmail.com` come dominio mittente di Cloudflare.
2. Aggiungi il dominio al tuo account Cloudflare e completa la configurazione DNS richiesta.
3. Verifica il piano: secondo la documentazione Cloudflare, l’invio a destinatari arbitrari richiede **Workers Paid**. Gli invii ai soli indirizzi di destinazione già verificati nell’account seguono una modalità distinta e non sostituiscono l’invio agli iscritti.
4. In Cloudflare apri **Compute → Email Service → Email Sending → Onboard Domain** e configura il dominio o sottodominio mittente. Usa i record SPF, DKIM e gli altri record mostrati dal servizio; verifica che il dominio risulti pronto.
5. Se la connessione Cloudflare continua a restituire un errore di autorizzazione per Email Sending, ricollegala con i permessi del servizio email.
6. Dalla cartella del codice `iron-house-gym`, aggiorna la configurazione locale con il mittente effettivamente verificato:

   ```text
   node scripts/configure-invitation-email.mjs --target staging --from inviti@tuodominio.it
   pnpm exec wrangler types --include-runtime false --strict-vars false
   pnpm run deploy --target staging
   ```

   Lo script aggiunge il binding nativo `EMAIL`, limita il mittente all’indirizzo scelto e imposta `INVITE_EMAIL_FROM` e `INVITE_EMAIL_ENABLED`. Conserva le impostazioni Google e D1. Non abilita il dominio, non cambia il piano e non invia messaggi.
7. Riapri **Invito e accesso**: comparirà **Invia email dal sito**. Controlla il destinatario, conferma la tua identità e premi quel pulsante per richiedere l’invio direttamente dall’app.
8. Controlla l’esito e, per i problemi di consegna, il registro del servizio email. Per disabilitare l’invio automatico degli inviti e dei recuperi imposta `INVITE_EMAIL_ENABLED=false`. Per rimuovere anche il binding di invio esegui `node scripts/configure-invitation-email.mjs --target staging --disable` e pubblica di nuovo.

Il binding nativo usa la configurazione Cloudflare. Applica le migrazioni prima del deploy seguendo il `README.md`. `0009_member_invitations.sql` gestisce lo storico. `0020_verified_recovery_email.sql` aggiunge il recapito verificato e annulla i vecchi link dei profili già attivati.

## Avvisi email per la scadenza dell’abbonamento

L’app mostra la scadenza registrata nell’anagrafica. Per attivare anche l’email, configura il mittente verificato e il binding `EMAIL` come sopra, applica la migrazione `0021_member_lifecycle.sql` e imposta `MEMBERSHIP_EMAIL_ENABLED=true` nelle variabili del solo ambiente interessato prima di pubblicare. Questa opzione ha un controllo separato da quello degli inviti.

Il Worker controlla le scadenze nella finestra delle 8:00, ora italiana. Gli iscritti attivi con indirizzo verificato possono ricevere un avviso quando mancano fino a 30 giorni, fino a 7 giorni e il giorno prima o il giorno della scadenza, con un invio per periodo e per data di scadenza. Gli avvisi riguardano l’abbonamento. Una modifica alla data di scadenza viene presa in considerazione al controllo successivo.

Chi accede con password può usare **Impostazioni → Gestisci accesso e password → Verifica email** quando il servizio di invito e verifica email è attivo. Gli account Google con recapito verificato usano l’indirizzo già confermato.

Per verificare l’invio in staging usa un account sintetico con una casella di prova che controlli. Nei log cerca `iron.membership_email.dispatch`. Un invio `unconfirmed` richiede un controllo nel registro del servizio email. Il Worker conserva il tentativo e riprende la normale pianificazione al periodo successivo.

## Problemi comuni

| Problema | Procedura |
|---|---|
| Non vedo l’area Admin | Accedi con un profilo a cui la palestra ha assegnato il ruolo amministratore. Il primo è l’indirizzo indicato sopra. |
| Non si apre Gmail con “Apri email” | Usa **Scrivi** in Gmail e copia destinatario, oggetto e testo dall’app. |
| Il destinatario non trova l’email | Per invio manuale controlla Posta inviata; per invio automatico controlla l’esito e il servizio email. Chiedi al destinatario di controllare lo spam. |
| Il link è scaduto o già usato | Genera un nuovo invito sullo stesso iscritto. |
| L’email è sbagliata | Se il profilo non è attivato, correggila e prepara un nuovo invito. L’email di un account già attivato è protetta da modifiche. |
| La copia negli appunti non funziona | Seleziona il testo nei campi e copialo manualmente. |
| L’iscritto è sospeso | Riattivalo da **Modifica iscritto**, poi crea un nuovo invito. |

## Documentazione del servizio

- https://developers.cloudflare.com/email-service/platform/pricing/
- https://developers.cloudflare.com/email-service/configuration/domains/
- https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
- https://developers.cloudflare.com/email-service/configuration/send-bindings/
