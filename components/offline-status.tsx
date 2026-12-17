import type {OfflineState} from '@/lib/offline-store';
import {OFFLINE_HISTORY_LIMIT} from '@/lib/offline-model';
import {usePwaStatus} from '@/components/register-service-worker';

export function OfflineStatus({state, disconnected, shell, syncing, error, copyEnabled, onManageCopy, onRetrySnapshot, onSync, onResolve}: {
  state: OfflineState | null;
  disconnected: boolean;
  shell: boolean;
  syncing: boolean;
  error: string;
  copyEnabled: boolean;
  onManageCopy?: () => void;
  onRetrySnapshot?: () => void;
  onSync: () => void;
  onResolve: (operationId: string, choice: 'server' | 'copy' | 'local' | 'detach') => void;
}) {
  const pwa = usePwaStatus();
  const count = state?.pending ?? 0;
  const ready = pwa.readiness === 'ready' && !!state;
  const availability = ready ? 'App pronta offline'
    : pwa.readiness === 'preparing' ? 'Preparazione offline in corso'
    : pwa.readiness === 'unsupported' ? 'Offline non disponibile in questo browser'
    : 'Preparazione offline incompleta';
  const label = syncing ? 'Sincronizzazione in corso'
    : count ? count === 1 ? '1 modifica in attesa di sincronizzazione' : `${count} modifiche in attesa di sincronizzazione`
    : disconnected ? 'Salvato sul dispositivo' : 'Sincronizzato';
  const manageCopy = copyEnabled ? onManageCopy : undefined;
  const showInstallDetails = !disconnected && (!pwa.installed || !!manageCopy);
  if (!copyEnabled && !state && !pwa.updateAvailable && !showInstallDetails && !error) return null;

  return <section className="offline-status" aria-label="Disponibilità offline">
    {copyEnabled && <div className="offline-status-row">
      <p><strong>{availability}</strong></p>
      {pwa.readiness !== 'unsupported' && !ready && !disconnected &&
        <button className="btn btn-outline" onClick={() => {pwa.retry(); if (!state) onRetrySnapshot?.();}}>Riprova preparazione</button>}
    </div>}
    {state && <div className="offline-status-row">
      <p role="status"><strong>{label}</strong>{disconnected && ' · Modalità offline'}</p>
      {!disconnected && count > 0 && <button className="btn btn-outline" disabled={syncing} onClick={onSync}>Sincronizza</button>}
      {shell && !disconnected && <button className="btn btn-outline" onClick={() => window.location.assign(window.location.origin)}>Torna all’app online</button>}
    </div>}
    {state?.savedAt && (disconnected || shell) && <p>
      Ultima copia online {new Date(state.savedAt).toLocaleString('it-IT')}. Include fino a {OFFLINE_HISTORY_LIMIT} registrazioni già sincronizzate.
    </p>}
    {pwa.updateAvailable && <p role="status">Aggiornamento disponibile. Salva il lavoro, poi chiudi e riapri tutte le finestre dell’app.</p>}
    {pwa.install && !pwa.installed && pwa.readiness === 'ready' && !disconnected &&
      <button className="btn btn-outline" onClick={pwa.install}>Installa l’app</button>}
    {showInstallDetails && <details>
      <summary>Installazione e dati sul dispositivo</summary>
      {!pwa.installed && <p>Su iPhone, apri il sito in Safari e scegli Condividi → Aggiungi alla schermata Home. Su Android usa il menu di Chrome → Installa app o Aggiungi alla schermata Home.</p>}
      {manageCopy && <button className="btn btn-outline" onClick={manageCopy}>Gestisci copia locale</button>}
    </details>}
    {error && <p role="alert">{error}</p>}
    {state?.issues.map(issue => <div key={issue.operationId} className="offline-issue">
      <p role="alert">{issue.message}</p>
      {issue.localTitle && <p>Versione locale: <strong>{issue.localTitle}</strong></p>}
      {issue.serverTitle && <p>Versione online: <strong>{issue.serverTitle}</strong></p>}
      {(issue.localDetails.length > 0 || issue.serverDetails.length > 0) && <details>
        <summary>{issue.isGoal ? 'Confronta gli obiettivi' : issue.isOccurrence ? 'Confronta le date dell’allenamento' : issue.isSchedule ? 'Confronta i giorni di allenamento' : issue.isAnnotation ? 'Confronta gli appunti' : 'Confronta il contenuto delle schede'}</summary>
        <p><strong>Sul dispositivo</strong></p>
        <ul>{issue.localDetails.map((line, index) => <li key={index}>{line}</li>)}</ul>
        {issue.serverDetails.length > 0 && <>
          <p><strong>Online</strong></p>
          <ul>{issue.serverDetails.map((line, index) => <li key={index}>{line}</li>)}</ul>
        </>}
      </details>}
      <div className="offline-status-row">
        <button className="btn btn-outline" disabled={syncing} onClick={() => onResolve(issue.operationId, 'server')}>{issue.isSessionStart ? 'Recupera le registrazioni' : issue.isOccurrence ? 'Usa la data online' : issue.isSchedule ? issue.canReapply ? 'Usa i giorni online' : 'Scarta la modifica dei giorni' : issue.isAnnotation ? 'Usa la versione online' : 'Scarta modifica locale'}</button>
        {issue.canReapply && <button className="btn btn-primary" disabled={syncing} onClick={() => onResolve(issue.operationId, 'local')}>{issue.isOccurrence ? 'Mantieni la mia data' : issue.isSchedule ? 'Mantieni i miei giorni' : issue.isAnnotation ? 'Mantieni i miei appunti' : 'Usa la versione locale'}</button>}
        {issue.canDetach && <button className="btn btn-outline" disabled={syncing} onClick={() => onResolve(issue.operationId, 'detach')}>Registra senza scheda</button>}
        {issue.canKeepCopy && <button className="btn btn-primary" disabled={syncing} onClick={() => onResolve(issue.operationId, 'copy')}>Salva la versione locale come nuova scheda</button>}
      </div>
    </div>)}
  </section>;
}
