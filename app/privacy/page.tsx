import type {Metadata} from 'next';
import Link from 'next/link';
import {env} from 'cloudflare:workers';
import {inviteRequestRetentionDays} from '@/lib/privacy-config';

export const metadata: Metadata = {title: 'Privacy | Iron House Gym Osimo'};
export const dynamic = 'force-dynamic';

export default function PrivacyPage() {
  const controller = env.PRIVACY_CONTROLLER_NAME?.trim();
  const configuredEmail = env.PRIVACY_CONTROLLER_EMAIL?.trim();
  const contact = configuredEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(configuredEmail) ? configuredEmail : undefined;
  const legalBases = env.PRIVACY_LEGAL_BASES?.trim();
  const retentionSummary = env.PRIVACY_RETENTION_SUMMARY?.trim();
  const retention = inviteRequestRetentionDays(env.INVITE_REQUEST_RETENTION_DAYS);
  return <main className="entry-page">
    <article className="panel privacy-panel">
      <h1>Privacy e dati dell’area allenamento</h1>
      <p>Iron House Gym Osimo usa l’area riservata per consegnarti le schede e registrare allenamenti, progressioni e regolazioni dei macchinari.</p>
      {controller && <p>Il titolare del trattamento è {controller}.</p>}
      {legalBases && <><h2>Basi giuridiche</h2><p className="whitespace-pre-line">{legalBases}</p></>}
      <h2>Account e accesso</h2>
      <p>La palestra usa nome e indirizzo email per gestire il profilo e spedire gli inviti. L’app usa cookie di sessione per mantenere l’accesso e verificare la sicurezza del login. Se scegli Google, il browser si collega a Google per verificare la tua identità e associare l’account al profilo.</p>
      <p>Se l’invio automatico è attivo, l’app può verificare il possesso dell’indirizzo email e usarlo per recuperare l’accesso. Un link di recupero per un account già attivato viene inviato all’indirizzo verificato. Lo staff può consultare lo storico di invio.</p>
      <p>La palestra può associare alla tua iscrizione il tipo e la scadenza dell’abbonamento, il codice e lo stato del badge e la data di scadenza del certificato medico. Lo staff autorizzato usa queste informazioni per gestire l’iscrizione. Può attivare o rimuovere un blocco manuale dell’accesso alla WebApp.</p>
      <p>La scadenza dell’abbonamento può comparire come avviso nell’app. Se l’invio automatico è abilitato, l’app può inviare promemoria di rinnovo al tuo indirizzo email verificato. Il messaggio riguarda l’abbonamento.</p>
      <p>Se carichi una foto del profilo, l’app la salva per mostrarla nel tuo account. Puoi sostituirla o rimuoverla da Impostazioni.</p>
      <h2>Allenamenti e accesso dello staff</h2>
      <p>Salviamo schede, registrazioni, note e impostazioni che aggiungi. Lo staff autorizzato può consultare il tuo profilo, i programmi, i tempi e gli altri dati di attività disponibili nell’area amministrativa per assegnare schede e assisterti. Carichi personali, appunti personali sulle righe e regolazioni dei macchinari sono accessibili dal tuo account. Cloudflare ospita l’app e il database.</p>
      <p>I tempi registrati col cronometro entrano nello storico. Se attivi la notifica di sistema per il cronometro, stato e durata possono comparire sulla schermata di blocco.</p>
      <h2>Schede condivise e richieste di invito</h2>
      <p>Chiunque abbia il link di una scheda condivisa può vedere il programma e il nome utente o il nome del profilo associato alla condivisione. Il link include i carichi della scheda soltanto se scegli di condividerli. Puoi revocare il link dalla scheda.</p>
      <p>Se chiedi un invito, la palestra usa il tuo nome e la tua email per valutare la richiesta e contattarti. La richiesta rimane disponibile allo staff per un massimo di {retention === 1 ? 'un giorno' : `${retention} giorni`}. Quando lo staff la chiude, nome ed email vengono rimossi dalla richiesta.</p>
      <h2>Notifiche programmate</h2>
      <p>Se attivi i promemoria, associamo la sottoscrizione Web Push e le preferenze del dispositivo alla sessione corrente. I promemoria contengono messaggi generali e sono consegnati dal servizio push del browser. L’invio termina alla scadenza della sessione, alla sua revoca o quando esci online. Puoi disattivare prima i promemoria da Impostazioni.</p>
      <h2>Uso senza connessione</h2>
      <p>Per usare schede, appunti, regolazioni e ultime registrazioni senza connessione, puoi attivare la copia locale su un dispositivo personale. La copia può mostrare anche la data di scadenza dell’abbonamento e si può aprire offline fino a sette giorni dall’ultima verifica online. Un blocco disposto dalla palestra viene rilevato al successivo contatto con il server. Le modifiche in attesa restano separate fino alla sincronizzazione o allo scarto. Puoi scaricarle dopo avere effettuato l’accesso con lo stesso account.</p>
      <p>Su un dispositivo condiviso lascia disattivata la copia. Puoi rimuoverla da Impostazioni → Copia locale dopo aver sincronizzato. L’uscita dall’app rimuove la copia locale e avvisa se ci sono modifiche in attesa.</p>
      <h2>Segnalazioni e suggerimenti</h2>
      <p>La sezione Segnalazioni in Impostazioni prepara nel tuo programma di posta una bozza per l’assistenza DoubleN. La bozza include il tipo di segnalazione, il titolo e la descrizione che inserisci. Quando la invii, DoubleN riceve il messaggio e l’indirizzo del mittente per rispondere o gestire la segnalazione. Includi soltanto i dettagli utili e lascia fuori password e dati di altri iscritti.</p>
      {retentionSummary && <><h2>Conservazione dei dati</h2><p className="whitespace-pre-line">{retentionSummary}</p></>}
      <h2>Richieste sui tuoi dati</h2>
      <p>Puoi chiedere accesso, rettifica, cancellazione e informazioni sulla conservazione dei tuoi dati. Puoi inoltre esercitare gli altri diritti applicabili, tra cui limitazione, opposizione e portabilità. {contact ? <>Scrivi a <a href={`mailto:${contact}`}>{contact}</a>.</> : 'Rivolgiti allo staff di Iron House Gym Osimo presso la palestra.'} Puoi anche presentare un reclamo al Garante per la protezione dei dati personali.</p>
      <Link className="btn btn-outline" href="/">Torna all’area allenamento</Link>
    </article>
  </main>;
}
