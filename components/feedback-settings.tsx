'use client';

import {useState, type FormEvent} from 'react';
import {Copy, Mail, MessageSquare} from 'lucide-react';

const feedbackTypes = {
  bug: 'Bug',
  improvement: 'Miglioramento',
  feature: 'Nuova funzionalità',
};

export function FeedbackSettings({email}: {email: string}) {
  const [notice, setNotice] = useState<{message: string; error?: boolean}>();

  async function prepareEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const type = data.get('type') as keyof typeof feedbackTypes;
    const title = String(data.get('title') ?? '').trim();
    const description = String(data.get('description') ?? '').trim();

    if (!title || !description) {
      const field = form.elements.namedItem(!title ? 'title' : 'description');
      setNotice({message: !title ? 'Inserisci un titolo.' : 'Inserisci una descrizione.', error: true});
      if (field instanceof HTMLElement) field.focus();
      return;
    }

    const subject = `Iron House Gym Osimo · ${feedbackTypes[type]} · ${title}`;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter instanceof HTMLButtonElement && submitter.value === 'copy') {
      try {
        await navigator.clipboard.writeText(`${subject}\n\n${description}`);
        setNotice({message: 'Segnalazione copiata.'});
      } catch {
        setNotice({message: 'Impossibile copiare automaticamente. Puoi selezionare il testo dal modulo.', error: true});
      }
      return;
    }

    const params = new URLSearchParams({subject, body: description.replace(/\r?\n/g, '\r\n')});
    window.location.assign(`mailto:${email}?${params.toString().replaceAll('+', '%20')}`);
  }

  return <section className="panel settings-card" aria-labelledby="feedback-settings">
    <h2 id="feedback-settings"><MessageSquare size={19} aria-hidden="true"/>Segnalazioni e suggerimenti</h2>
    <p>Prepara una segnalazione per DoubleN. Completa l’invio nella tua app di posta a {email}.</p>
    <form className="mt-4 grid min-w-0 gap-4" onSubmit={prepareEmail} onInput={() => setNotice(undefined)}>
      <label className="field">
        <span>Tipo di segnalazione</span>
        <select name="type">
          {Object.entries(feedbackTypes).map(([type, label]) => <option value={type} key={type}>{label}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Titolo</span>
        <input name="title" type="text" required maxLength={100}/>
      </label>
      <label className="field">
        <span>Descrizione</span>
        <textarea name="description" rows={4} required maxLength={1000}/>
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" type="submit" value="email">
          <Mail size={16} aria-hidden="true"/>Apri email
        </button>
        <button className="btn btn-outline" type="submit" value="copy">
          <Copy size={16} aria-hidden="true"/>Copia segnalazione
        </button>
      </div>
      {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
    </form>
  </section>;
}
