'use client';

import {useState} from 'react';
import {usePwaStatus} from '@/components/register-service-worker';
import {OFFLINE_HISTORY_LIMIT, type OfflineState} from '@/lib/offline-model';

type Props = {
  isAdmin: boolean;
  state: OfflineState | null;
  copyEnabled: boolean;
  disconnected: boolean;
  syncing: boolean;
  error: string;
  onChangeCopy: (enabled: boolean) => Promise<void>;
  onRefresh?: () => Promise<void>;
  onSync: () => void;
};

export function LocalCopySettings({isAdmin, state, copyEnabled, disconnected, syncing, error, onChangeCopy, onRefresh, onSync}: Props) {
  const {readiness, retry} = usePwaStatus();
  const [action, setAction] = useState<'refresh' | 'enable' | 'remove' | null>(null);
  const [actionError, setActionError] = useState('');
  const pending = state?.pending ?? 0;
  const busy = syncing || action !== null;
  const canRefresh = !disconnected && !!onRefresh;
  const savedAt = state?.savedAt && new Date(state.savedAt);
  const retryShell = readiness === 'unavailable';

  async function change(next: 'refresh' | 'enable' | 'remove') {
    if (busy) return;
    if (next === 'remove') {
      if (pending || !window.confirm('Rimuovere la copia offline da questo dispositivo? Per aprire di nuovo schede e storico servirà una connessione.')) return;
    } else if (!canRefresh) return;
    setAction(next);
    setActionError('');
    try {
      if (next !== 'remove' && retryShell) retry();
      if (next === 'refresh') await onRefresh?.();
      else await onChangeCopy(next === 'enable');
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : 'Impossibile aggiornare la copia su questo dispositivo.');
    } finally {
      setAction(null);
    }
  }

  if (isAdmin) {
    return <section className="panel settings-card" aria-label="Copia locale">
      <h2>Copia locale</h2>
      <p className="settings-help">L’account amministratore usa i dati online. La copia offline è disponibile per gli atleti.</p>
    </section>;
  }

  const availability = !copyEnabled ? 'Copia offline disattivata'
    : readiness === 'unsupported' ? 'Apertura offline non disponibile in questo browser'
    : readiness === 'ready' && state ? 'App pronta offline'
    : readiness === 'preparing' ? 'Preparazione offline in corso' : 'Preparazione offline incompleta';
  return <section className="panel settings-card" aria-label="Copia locale">
    <h2>Copia locale</h2>
    <p className="settings-help">Su questo browser puoi conservare schede, settaggi e le ultime {OFFLINE_HISTORY_LIMIT} registrazioni sincronizzate.</p>
    <div role="status" aria-atomic="true">
      <p><strong>{availability}</strong></p>
      {state && <p>{savedAt && Number.isFinite(savedAt.getTime())
        ? <>Ultima copia online <time dateTime={state.savedAt}>{savedAt.toLocaleString('it-IT')}</time></>
        : 'Data dell’ultima copia non disponibile.'}</p>}
      {state && <p>{pending === 0 ? 'Nessuna modifica in attesa.' : pending === 1 ? '1 modifica in attesa di sincronizzazione.' : `${pending} modifiche in attesa di sincronizzazione.`}</p>}
      {syncing && <p>Sincronizzazione in corso…</p>}
      {action && <p>{action === 'remove' ? 'Rimozione della copia in corso…' : 'Salvataggio della copia in corso…'}</p>}
    </div>
    {disconnected && <p className="settings-help">Connettiti per preparare la copia o sincronizzare le modifiche.</p>}
    {pending > 0 && <p className="settings-help">Potrai rimuovere la copia quando tutte le modifiche saranno sincronizzate o risolte.</p>}
    {(actionError || error) && <p className="settings-error" role="alert">{actionError || error}</p>}
    <div className="settings-actions">
      {copyEnabled ? <>
        <button type="button" className="btn btn-outline" disabled={!canRefresh || busy} onClick={() => void change('refresh')}>
          {retryShell || !state ? 'Riprova preparazione' : 'Aggiorna la copia'}
        </button>
        {pending > 0 && <button type="button" className="btn btn-primary" disabled={disconnected || busy} onClick={() => {setActionError(''); onSync();}}>Sincronizza</button>}
        <button type="button" className="btn btn-outline" disabled={busy || pending > 0} onClick={() => void change('remove')}>Rimuovi la copia offline</button>
      </> : <button type="button" className="btn btn-primary" disabled={!canRefresh || busy} onClick={() => void change('enable')}>Attiva la copia offline</button>}
    </div>
  </section>;
}
