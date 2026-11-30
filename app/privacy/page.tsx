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
      <h2>Allenamenti e accesso dello staff</h2>
      <p>Salviamo schede, registrazioni, note e impostazioni che aggiungi. Gli amministratori della palestra possono consultare il tuo profilo e gli allenamenti per assegnare programmi e assisterti. Cloudflare ospita l’app e il database.</p>
      <h2>Uso senza connessione</h2>
      <p>Quando disponibile, il browser conserva una copia delle schede, delle regolazioni e delle ultime registrazioni. Le modifiche in attesa restano nel browser fino alla sincronizzazione. Su un dispositivo condiviso, usa «Rimuovi la copia offline» dopo aver sincronizzato. L’uscita dall’app rimuove la copia locale e ti avvisa se ci sono modifiche in attesa.</p>
      <h2>Richieste sui tuoi dati</h2>
      <p>Per chiedere accesso, rettifica o cancellazione dei dati, o per informazioni sulla conservazione, contatta lo staff di Iron House Gym Osimo. Puoi anche rivolgerti al Garante per la protezione dei dati personali.</p>
      <Link className="btn btn-outline" href="/">Torna all’area allenamento</Link>
    </article>
  </main>;
}
