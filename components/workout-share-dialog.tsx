'use client';

import {useEffect, useRef, useState} from 'react';
import {Copy, Link2, Share2} from 'lucide-react';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger} from '@/components/ui/dialog';
import styles from './workout-share.module.css';

type Props = {workoutId: string; title: string};
type LinkState = {active: boolean; includeWeights: boolean; attribution: string; url?: string};

export function WorkoutShareDialog({workoutId, title}: Props) {
  return <Dialog>
    <DialogTrigger asChild><button type="button" className="btn btn-outline"><Share2 size={17} aria-hidden="true"/>Condividi scheda</button></DialogTrigger>
    <DialogContent className={styles.dialog}>
      <DialogHeader>
        <DialogTitle>Condividi scheda</DialogTitle>
        <DialogDescription>{title}</DialogDescription>
      </DialogHeader>
      <ShareControls key={workoutId} workoutId={workoutId}/>
    </DialogContent>
  </Dialog>;
}

function ShareControls({workoutId}: {workoutId: string}) {
  const [link, setLink] = useState<LinkState>();
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'create' | 'revoke'>();
  const [includeWeights, setIncludeWeights] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const urlInput = useRef<HTMLInputElement>(null);
  const primaryAction = useRef<HTMLButtonElement>(null);
  const replaceAction = useRef<HTMLButtonElement>(null);
  const revokeAction = useRef<HTMLButtonElement>(null);
  const focusAfterAction = useRef<'primary' | 'create' | 'revoke'>(undefined);

  useEffect(() => {
    if (confirm) return;
    const target = focusAfterAction.current;
    if (target === 'primary') primaryAction.current?.focus();
    if (target === 'create') replaceAction.current?.focus();
    if (target === 'revoke') revokeAction.current?.focus();
    focusAfterAction.current = undefined;
  }, [link, confirm]);

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch('/api/workout-shares?workoutId=' + encodeURIComponent(workoutId), {cache: 'no-store', signal: controller.signal});
        const body = await response.json() as LinkState & {error?: string};
        if (controller.signal.aborted) return;
        if (response.ok) setLink(body);
        else setError(body.error || 'Impossibile leggere lo stato del link.');
      } catch {
        if (!controller.signal.aborted) setError('Impossibile leggere lo stato del link. Controlla la connessione e riprova.');
      }
    }
    void read();
    return () => controller.abort();
  }, [workoutId, attempt]);

  async function change(action: 'create' | 'revoke') {
    if (busy || !link) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/workout-shares', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(action === 'create' ? {action, workoutId, includeWeights} : {action, workoutId}),
      });
      const body = await response.json() as Omit<LinkState, 'attribution'> & {attribution?: string; error?: string};
      if (response.ok) {
        focusAfterAction.current = 'primary';
        setLink({...body, attribution: body.attribution ?? link.attribution});
        setIncludeWeights(false);
        setNotice(action === 'revoke' ? 'Link revocato.' : 'Link pronto. Copialo o condividilo prima di chiudere.');
      } else {
        setError(body.error || 'Impossibile aggiornare il link.');
      }
    } catch {
      setLink(undefined);
      setError('Impossibile verificare l’esito. Rileggi lo stato del link prima di riprovare.');
    } finally {
      setBusy(false);
      setConfirm(undefined);
    }
  }

  async function copyLink() {
    if (!link?.url) return;
    setError('');
    try {
      await navigator.clipboard.writeText(link.url);
      setNotice('Link copiato.');
    } catch {
      urlInput.current?.focus();
      urlInput.current?.select();
      setNotice('Copia il link selezionato con il comando Copia del dispositivo.');
    }
  }

  async function shareLink() {
    if (!link?.url) return;
    setError('');
    try {
      await navigator.share({title: 'Scheda Iron House Gym Osimo', url: link.url});
    } catch (reason) {
      if (!(reason instanceof Error && reason.name === 'AbortError')) setError('Condivisione non disponibile. Puoi usare Copia link.');
    }
  }

  return <div className={styles.dialogBody}>
    {link ? <>
      <div className={styles.disclosure}>
        <p>Chiunque abbia il link potrà leggere il programma e il nome pubblicato{link.attribution ? <> (<strong>{link.attribution}</strong>)</> : ''}.</p>
        <p>Note personali, registrazioni ed email restano privati. Per pubblicare modifiche successive, sostituisci il link.</p>
      </div>
      <p className={styles.linkState}>{link.active ? 'Link attivo' : 'Nessun link attivo'}</p>
      {link.active && <p className={styles.help}>{link.includeWeights ? 'Il link include i carichi della scheda.' : 'I carichi della scheda sono esclusi dal link.'}</p>}
      {(!link.active || confirm === 'create') && <label className="check-field">
        <input type="checkbox" checked={includeWeights} disabled={busy} onChange={event => setIncludeWeights(event.currentTarget.checked)}/>
        <span>Includi i carichi della scheda</span>
      </label>}
      {link.url && <div className={styles.form}>
        <label className="field"><span>Link pubblico</span><input ref={urlInput} value={link.url} readOnly onFocus={event => event.currentTarget.select()}/></label>
        <div className={styles.buttonRow}>
          <button ref={primaryAction} type="button" className="btn btn-primary" onClick={() => void copyLink()}><Copy size={16} aria-hidden="true"/>Copia link</button>
          {typeof navigator.share === 'function' && <button type="button" className="btn btn-outline" onClick={() => void shareLink()}><Share2 size={16} aria-hidden="true"/>Condividi link</button>}
        </div>
      </div>}
      {link.active ? <>
        {!link.url && <p className={styles.help}>Il link già inviato è valido. Se te ne serve un altro, puoi sostituirlo.</p>}
        {confirm ? <div className={styles.confirm}>
          <p>{confirm === 'revoke' ? 'Vuoi revocare il link?' : 'Vuoi sostituire il link?'}</p>
          <p className={styles.help}>Il link attuale smetterà di funzionare. Chi ha già salvato una copia potrà conservarla.</p>
          <div className={styles.buttonRow}>
            <button type="button" autoFocus className="btn btn-outline" disabled={busy} onClick={() => {focusAfterAction.current = confirm; setConfirm(undefined);}}>Annulla</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void change(confirm)}>{busy ? 'Attendi…' : confirm === 'revoke' ? 'Conferma revoca' : 'Conferma sostituzione'}</button>
          </div>
        </div> : <div className={styles.buttonRow}>
          <button ref={replaceAction} type="button" className="btn btn-outline" onClick={() => {setError(''); setNotice(''); setIncludeWeights(false); setConfirm('create');}}>Sostituisci link</button>
          <button ref={revokeAction} type="button" className="btn btn-quiet" onClick={() => {setError(''); setNotice(''); setConfirm('revoke');}}>Revoca link</button>
        </div>}
      </> : <button ref={primaryAction} type="button" className="btn btn-primary" disabled={busy} onClick={() => void change('create')}><Link2 size={17} aria-hidden="true"/>{busy ? 'Creazione…' : 'Crea link pubblico'}</button>}
    </> : error ? <button ref={primaryAction} type="button" className="btn btn-outline" onClick={() => {setError(''); setAttempt(n => n + 1);}}>Rileggi stato</button>
      : <p role="status">Verifica del link…</p>}
    <p role="status" className={styles.feedback}>{notice}</p>
    {error && <p role="alert" className="auth-error">{error}</p>}
  </div>;
}
