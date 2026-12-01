import type {Metadata} from 'next';
import Link from 'next/link';

export const metadata: Metadata = {title: 'Privacy | Iron House Gym Osimo'};

export default function PrivacyPage() {
  return <main className="entry-page">
    <article className="panel privacy-panel">
      <h1>Privacy e dati dell’area allenamento</h1>
      <p>Iron House Gym Osimo usa l’area riservata per consegnarti le schede e registrare allenamenti, progressioni e regolazioni dei macchinari.</p>
      <h2>Account e accesso</h2>
      <p>La palestra usa nome e indirizzo email per gestire il profilo e spedire gli inviti. L’app usa cookie di sessione per mantenere l’accesso e verificare la sicurezza del login. Se scegli Google, il browser si collega a Google per verificare la tua identità e associare l’account al profilo.</p>
      <p>La palestra può associare il tipo di abbonamento alla tua iscrizione. Se carichi una foto del profilo, l’app la salva per mostrarla nel tuo account. Puoi sostituirla o rimuoverla da Impostazioni.</p>
      <h2>Allenamenti e accesso dello staff</h2>
      <p>Salviamo schede, registrazioni, note e impostazioni che aggiungi. I tempi che registri col cronometro entrano nello storico degli allenamenti. Se attivi la notifica di sistema per il cronometro, può mostrare stato e durata sulla schermata di blocco. Gli amministratori della palestra possono consultare il tuo profilo e gli allenamenti per assegnare programmi e assisterti. Cloudflare ospita l’app e il database.</p>
      <h2>Schede condivise e richieste di invito</h2>
      <p>Quando crei un link pubblico, chi lo riceve può vedere il programma e il nome utente o il nome del profilo associato alla condivisione. Puoi revocare il link dalla scheda. Se chiedi un invito, la palestra riceve il tuo nome e la tua email per valutare la richiesta e contattarti.</p>
      <h2>Notifiche programmate</h2>
      <p>Se attivi i promemoria, conserviamo la sottoscrizione Web Push del dispositivo e le tue preferenze. I promemoria vengono consegnati dal servizio push del browser e contengono messaggi generali. Puoi disattivarli da Impostazioni deselezionando entrambe le opzioni e salvando.</p>
      <h2>Uso senza connessione</h2>
      <p>Quando disponibile, il browser conserva una copia delle schede, delle regolazioni e delle ultime registrazioni. Le modifiche in attesa restano nel browser fino alla sincronizzazione. Su un dispositivo condiviso, puoi rimuovere la copia da Impostazioni → Copia locale dopo aver sincronizzato. L’uscita dall’app rimuove la copia locale e ti avvisa se ci sono modifiche in attesa.</p>
      <h2>Richieste sui tuoi dati</h2>
      <p>Per chiedere accesso, rettifica o cancellazione dei dati, o per informazioni sulla conservazione, contatta lo staff di Iron House Gym Osimo. Puoi anche rivolgerti al Garante per la protezione dei dati personali.</p>
      <Link className="btn btn-outline" href="/">Torna all’area allenamento</Link>
    </article>
  </main>;
}
