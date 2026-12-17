'use client';

import {useState} from 'react';
import {usePwaStatus} from '@/components/register-service-worker';
import {Checkbox} from '@/components/ui/checkbox';
import {OFFLINE_HISTORY_LIMIT, type OfflineState} from '@/lib/offline-model';

type Props = {
  isAdmin: boolean;
  state: OfflineState | null;
  copyEnabled: boolean;
  pendingRecovery: number;
  disconnected: boolean;
  syncing: boolean;
  error: string;
  onChangeCopy: (enabled: boolean, discard?: boolean) => Promise<void>;
  onRefresh?: () => Promise<void>;
  onSync: () => void;
  onExport: () => Promise<void>;
};

export function LocalCopySettings({isAdmin, state, copyEnabled, pendingRecovery, disconnected, syncing, error, onChangeCopy, onRefresh, onSync, onExport}: Props) {
  const {readiness, retry} = usePwaStatus();
  const [action, setAction] = useState<'refresh' | 'enable' | 'remove' | 'discard' | 'export' | null>(null);
  const [actionError, setActionError] = useState('');
  const [personal, setPersonal] = useState(false);
  const pending = state?.pending ?? 0;
  const busy = syncing || action !== null;
  const canRefresh = !disconnected && !!onRefresh;
  const savedAt = state?.savedAt && new Date(state.savedAt);
  const retryShell = readiness === 'unavailable';

  async function change(next: NonNullable<typeof action>) {
    if (busy) return;
    if (next === 'remove') {
      if (pending || !window.confirm('Rimuovere la copia offline da questo dispositivo? Per aprire di nuovo schede e storico servirà una connessione.')) return;
    } else if (!canRefresh || (next === 'enable' && !personal)) return;
    if (next === 'discard' && !window.confirm('Scartare definitivamente le modifiche rimaste solo su questo browser?')) return;
    setAction(next);
    setActionError('');
    try {
      if ((next === 'refresh' || next === 'enable') && retryShell) retry();
      if (next === 'refresh') await onRefresh?.();
      else if (next === 'export') await onExport();
      else {
        await onChangeCopy(next === 'enable', next === 'discard');
        setPersonal(false);
      }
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
    <h2>Sincronizzazione e copia locale</h2>
    <p className="settings-help">Su un dispositivo personale puoi conservare schede, appunti, settaggi e le ultime {OFFLINE_HISTORY_LIMIT} registrazioni sincronizzate. La copia si apre offline fino a 7 giorni dall’ultima verifica online.</p>
    {!copyEnabled && <p className="settings-help">Su un dispositivo condiviso, lascia disattivata la copia offline.</p>}
    <div role="status" aria-atomic="true">
      <p><strong>{availability}</strong></p>
      {copyEnabled && state && <p>{savedAt && Number.isFinite(savedAt.getTime())
        ? <>Ultima copia online <time dateTime={state.savedAt}>{savedAt.toLocaleString('it-IT')}</time></>
        : 'Data dell’ultima copia non disponibile.'}</p>}
      {copyEnabled && state && <p>{pending === 0 ? 'Nessuna modifica in attesa.' : pending === 1 ? '1 modifica in attesa di sincronizzazione.' : `${pending} modifiche in attesa di sincronizzazione.`}</p>}
      {state?.lastSyncAt && <p>Ultima sincronizzazione riuscita <time dateTime={state.lastSyncAt}>
        {new Date(state.lastSyncAt).toLocaleString('it-IT')}</time></p>}
      {syncing && <p>Sincronizzazione in corso…</p>}
      {action && <p>{action === 'export' ? 'Preparazione del file…' : action === 'remove' || action === 'discard' ? 'Rimozione dei dati locali…' : 'Salvataggio della copia in corso…'}</p>}
    </div>
    {disconnected && <p className="settings-help">Connettiti per preparare la copia o sincronizzare le modifiche.</p>}
    {copyEnabled && pending > 0 && <p className="settings-help">Potrai rimuovere la copia quando tutte le modifiche saranno sincronizzate o risolte.</p>}
    {!!state?.pendingOperations.length && <details>
      <summary>Modifiche in attesa</summary>
      <ul className="grid gap-2">{state.pendingOperations.map(operation => <li key={operation.id}>
        {({
          workout:'Scheda', 'workout-schedule':'Giorni di allenamento', 'workout-occurrence':'Data in calendario',
          'session-start':'Avvio sessione', 'session-finish':'Chiusura sessione', entry:'Registrazione',
          'rename-time':'Nome del tempo', annotation:'Appunti o peso di riferimento',
        } as Record<string,string>)[operation.action] ?? 'Obiettivo personale'}
        {' · '}<time dateTime={operation.at}>{new Date(operation.at).toLocaleString('it-IT')}</time>
        {' · '}{operation.error ?? 'Salvata sul dispositivo'}
      </li>)}</ul>
    </details>}
    {pendingRecovery > 0 && <div className="settings-actions">
      <p className="settings-help">{pendingRecovery === 1 ? '1 modifica da recuperare da una copia precedente.' : `${pendingRecovery} modifiche da recuperare da una copia precedente.`} Puoi sincronizzarle, scaricarle in JSON o scartarle.</p>
      <button type="button" className="btn btn-primary" disabled={disconnected || busy} onClick={() => {setActionError(''); onSync();}}>Sincronizza modifiche precedenti</button>
      <button type="button" className="btn btn-outline" disabled={disconnected || busy} onClick={() => void change('export')}>Scarica modifiche in JSON</button>
      <button type="button" className="btn btn-outline" disabled={disconnected || busy} onClick={() => void change('discard')}>Scarta modifiche precedenti</button>
    </div>}
    {(actionError || error) && <p className="settings-error" role="alert">{actionError || error}</p>}
    <div className="settings-actions">
      {copyEnabled ? <>
        <button type="button" className="btn btn-outline" disabled={!canRefresh || busy} onClick={() => void change('refresh')}>
          {retryShell || !state ? 'Riprova preparazione' : 'Aggiorna la copia'}
        </button>
        {pending > 0 && <button type="button" className="btn btn-primary" disabled={disconnected || busy} onClick={() => {setActionError(''); onSync();}}>Sincronizza</button>}
        <button type="button" className="btn btn-outline" disabled={busy || pending > 0} onClick={() => void change('remove')}>Rimuovi la copia offline</button>
      </> : <>
        <label className="check-field"><Checkbox checked={personal} disabled={!canRefresh || busy}
          onCheckedChange={value => setPersonal(value === true)}/><span>Questo è il mio dispositivo personale</span></label>
        <button type="button" className="btn btn-primary" disabled={!canRefresh || busy || !personal} onClick={() => void change('enable')}>Attiva la copia offline</button>
      </>}
    </div>
  </section>;
}
