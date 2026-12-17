'use client';

import Link from 'next/link';
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {ArrowDown, ArrowRight, Plus} from 'lucide-react';
import {GymBrand} from '@/components/gym-brand';
import {WorkoutProgramDetails} from '@/components/workout-program-details';
import type {WorkoutItemAdvanced} from '@/lib/workout-advanced';
import styles from './workout-share.module.css';

type SharedProgram = {
  title: string;
  authorName: string;
  items: {name: string; sets: number; reps: string; weight: number | null; machineName: string | null; durationOnly?: boolean;advanced?:WorkoutItemAdvanced|null}[];
};
type PageState =
  | {kind: 'loading'}
  | {kind: 'error'; message: string; retry: boolean}
  | {kind: 'ready'; workout: SharedProgram; signedIn: boolean};

const kg = new Intl.NumberFormat('it-IT', {maximumFractionDigits: 2});

export function SharedWorkout({token}: {token: string}) {
  const [page, setPage] = useState<PageState>({kind: 'loading'});
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [copy, setCopy] = useState<{id: string; title: string}>();
  const [requested, setRequested] = useState(false);
  const copyLink = useRef<HTMLAnchorElement>(null);
  const inviteResult = useRef<HTMLParagraphElement>(null);
  const endpoint = '/api/workout-shares/' + encodeURIComponent(token);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, {cache: 'no-store', signal: controller.signal});
        const body = await response.json() as {workout: SharedProgram; signedIn: boolean; error?: string};
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setPage({kind: 'error', message: body.error || 'Impossibile aprire la scheda.', retry: response.status !== 404 && response.status !== 410});
          return;
        }
        setPage({kind: 'ready', workout: body.workout, signedIn: body.signedIn});
      } catch {
        if (!controller.signal.aborted) setPage({kind: 'error', message: 'Impossibile caricare la scheda. Controlla la connessione e riprova.', retry: true});
      }
    }
    void load();
    return () => controller.abort();
  }, [endpoint, attempt]);

  useEffect(() => {
    if (copy) copyLink.current?.focus();
    else if (requested) inviteResult.current?.focus();
  }, [copy, requested]);

  async function submit(action: 'save' | 'request-invite', contact?: {name: string; email: string}) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setActionError('');
    try {
      const response = await fetch(endpoint + '/' + action, {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(contact ?? {}),
      });
      const body = await response.json() as {workoutId: string; title: string; alreadySaved: boolean; error?: string};
      if (response.status === 404 || response.status === 410) {
        setPage({kind: 'error', message: body.error || 'Il link non è più disponibile.', retry: false});
      } else if (action === 'save' && response.status === 401) {
        setPage(current => current.kind === 'ready' ? {...current, signedIn: false} : current);
        setNotice('Accedi di nuovo per salvare la scheda.');
      } else if (!response.ok) {
        setActionError(body.error || 'Operazione non riuscita. Riprova.');
      } else if (action === 'save') {
        setCopy({id: body.workoutId, title: body.title});
        setNotice(body.alreadySaved ? 'Hai già salvato questa scheda.' : 'La copia è stata aggiunta alle tue schede.');
      } else {
        setRequested(true);
        setNotice('Richiesta ricevuta. Se necessario, la palestra ti contatterà all’indirizzo indicato.');
      }
    } catch {
      setActionError('Impossibile verificare l’esito. Controlla la connessione e riprova.');
    } finally {
      setBusy(false);
    }
  }

  function requestInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const nameInput = form.elements.namedItem('name') as HTMLInputElement;
    const emailInput = form.elements.namedItem('email') as HTMLInputElement;
    if (nameInput.value.trim().length < 2) {
      nameInput.setCustomValidity('Inserisci un nome di almeno due caratteri.');
      nameInput.reportValidity();
      return;
    }
    void submit('request-invite', {name: nameInput.value.trim(), email: emailInput.value.trim()});
  }

  return <div className={styles.page}>
    <header className={styles.masthead}><Link href="/" aria-label="Iron House Gym Osimo, area allenamento"><GymBrand/></Link></header>
    <main className={styles.content}>
      {page.kind === 'loading' && <p role="status">Apertura della scheda…</p>}
      {page.kind === 'error' && <section className={styles.unavailable}>
        <h1>Scheda non disponibile</h1>
        <p role="alert">{page.message}</p>
        {page.retry && <button className="btn btn-outline" onClick={() => {setPage({kind: 'loading'}); setAttempt(n => n + 1);}}>Riprova</button>}
        <Link className={styles.textLink} href="/">Torna all’area allenamento</Link>
      </section>}
      {page.kind === 'ready' && <>
        <header className={styles.heading}>
          <p className={styles.caption}>Scheda condivisa</p>
          <h1>{page.workout.title}</h1>
          <p className={styles.byline}>Di <strong>{page.workout.authorName}</strong></p>
          {page.workout.items.length > 3 && <a className={styles.jump} href="#share-actions">Vai al salvataggio <ArrowDown size={16} aria-hidden="true"/></a>}
        </header>
        <div className={styles.columns}>
          <section aria-labelledby="share-exercises">
            <h2 id="share-exercises" className={styles.sectionHeading}>Esercizi <span>({page.workout.items.length})</span></h2>
            {page.workout.items.length ? <ol className={styles.exercises}>{page.workout.items.map((item, index) =>
              <li key={index}>
                <h3>{item.name}</h3>
                {item.machineName && item.machineName !== item.name && <p className={styles.machine}>Macchinario · {item.machineName}</p>}
                <dl className={styles.measures}>
                  {item.durationOnly ? <div><dt>Durata</dt><dd>{item.reps.replace('.', ',')}</dd></div> : <>
                  <div><dt>Serie</dt><dd>{item.sets}</dd></div>
                  <div><dt>Ripetizioni</dt><dd>{item.reps}</dd></div>
                  {item.weight != null && <div><dt>Carico</dt><dd>{kg.format(item.weight)} kg</dd></div>}
                  </>}
                </dl>
                <WorkoutProgramDetails value={item.advanced}/>
              </li>
            )}</ol> : <p>La scheda è ancora senza esercizi.</p>}
          </section>
          <section className={styles.actionsPanel} aria-labelledby="share-actions">
            <h2 id="share-actions" tabIndex={-1}>{copy ? 'La tua copia' : 'Salva la scheda'}</h2>
            <p className={styles.help}>{copy ? copy.title : 'Aggiungi una copia di questo programma alla tua area allenamento.'}</p>
            {copy ? <Link ref={copyLink} className="btn btn-primary" href={'/#scheda-salvata=' + encodeURIComponent(copy.id)}>Apri copia <ArrowRight size={17} aria-hidden="true"/></Link>
              : page.signedIn ? <button className="btn btn-primary" disabled={busy} onClick={() => void submit('save')}><Plus size={17} aria-hidden="true"/>{busy ? 'Salvataggio…' : 'Salva una copia'}</button>
              : <Link className="btn btn-primary" href={'/#scheda-condivisa=' + encodeURIComponent(token)}>Accedi per salvare <ArrowRight size={17} aria-hidden="true"/></Link>}
            {!page.signedIn && !requested && <details className={styles.invitation}>
              <summary>Richiedi un invito alla palestra</summary>
              <form className={styles.form} onSubmit={requestInvite}>
                <label className="field"><span>Nome e cognome</span><input name="name" autoComplete="name" required minLength={2} maxLength={100} onChange={event => event.currentTarget.setCustomValidity('')}/></label>
                <label className="field"><span>Email</span><input type="email" name="email" autoComplete="email" required maxLength={200}/></label>
                <button className="btn btn-outline" type="submit" disabled={busy}>{busy ? 'Invio…' : 'Invia richiesta'}</button>
              </form>
            </details>}
            <p ref={inviteResult} tabIndex={-1} role="status" className={styles.feedback}>{notice}</p>
            {actionError && <p className="auth-error" role="alert">{actionError}</p>}
          </section>
        </div>
      </>}
    </main>
    <footer className={styles.footer}><Link href="/privacy">Privacy e dati personali</Link></footer>
  </div>;
}
