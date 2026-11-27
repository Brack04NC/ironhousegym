import type {OfflineState} from '@/lib/offline-store';

export function OfflineStatus({state, disconnected, shell, syncing, error, onSync, onResolve}: {
  state: OfflineState | null;
  disconnected: boolean;
  shell: boolean;
  syncing: boolean;
  error: string;
  onSync: () => void;
  onResolve: (operationId: string, choice: 'server' | 'copy' | 'local' | 'detach') => void;
}) {
  if (!state && !error) return null;
  const count = state?.pending ?? 0;
  const label = syncing ? 'Sincronizzazione in corso'
    : count ? count === 1 ? '1 modifica in attesa di sincronizzazione' : `${count} modifiche in attesa di sincronizzazione`
    : disconnected ? 'Salvato sul dispositivo' : 'Sincronizzato';
  return <section className="offline-status" aria-label="Disponibilità offline">
    {state && <div className="offline-status-row">
      <p role="status"><strong>{label}</strong>{disconnected && ' · Modalità offline'}</p>
      {!disconnected && count > 0 && <button className="btn btn-outline" disabled={syncing} onClick={onSync}>Sincronizza</button>}
      {shell && !disconnected && <button className="btn btn-outline" onClick={() => window.location.assign(window.location.origin)}>Torna all’app online</button>}
    </div>}
    {error && <p role="alert">{error}</p>}
    {state?.issues.map(issue => <div key={issue.operationId} className="offline-issue">
      <p role="alert">{issue.message}</p>
      {issue.localTitle && <p>Versione locale: <strong>{issue.localTitle}</strong></p>}
      {issue.serverTitle && <p>Versione online: <strong>{issue.serverTitle}</strong></p>}
      {(issue.localDetails.length > 0 || issue.serverDetails.length > 0) && <details>
        <summary>Confronta il contenuto delle schede</summary>
        <p><strong>Sul dispositivo</strong></p>
        <ul>{issue.localDetails.map((line, index) => <li key={index}>{line}</li>)}</ul>
        {issue.serverDetails.length > 0 && <>
          <p><strong>Online</strong></p>
          <ul>{issue.serverDetails.map((line, index) => <li key={index}>{line}</li>)}</ul>
        </>}
      </details>}
      <div className="offline-status-row">
        <button className="btn btn-outline" disabled={syncing} onClick={() => onResolve(issue.operationId, 'server')}>Scarta modifica locale</button>
        {issue.canReapply && <button className="btn btn-primary" disabled={syncing} onClick={() => onResolve(issue.operationId, 'local')}>Usa la versione locale</button>}
        {issue.canDetach && <button className="btn btn-outline" disabled={syncing} onClick={() => onResolve(issue.operationId, 'detach')}>Registra senza scheda</button>}
        {issue.canKeepCopy && <button className="btn btn-primary" disabled={syncing} onClick={() => onResolve(issue.operationId, 'copy')}>Salva la versione locale come nuova scheda</button>}
      </div>
    </div>)}
  </section>;
}
