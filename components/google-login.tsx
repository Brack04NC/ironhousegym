'use client';
import { useEffect, useRef, useState } from 'react';
type GoogleApi = { accounts: { id: {
  initialize(options: { client_id: string; nonce: string; callback: (result: { credential: string }) => void; auto_select: boolean }): void;
  renderButton(element: HTMLElement, options: { type: 'standard'; theme: 'outline'; size: 'large'; text: 'continue_with'; shape: 'rectangular'; locale: string; width: number }): void;
} } };
declare global { interface Window { google?: GoogleApi } }
let sdk: Promise<GoogleApi> | undefined;
function loadSdk(): Promise<GoogleApi> {
  if (window.google) return Promise.resolve(window.google);
  if (sdk) return sdk;
  sdk = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = window.setTimeout(() => fail(), 20000);
    const fail = () => {
      window.clearTimeout(timeout); script.remove(); sdk = undefined;
      reject(new Error('Impossibile caricare Google. Controlla la connessione e riprova.'));
    };
    script.src = 'https://accounts.google.com/gsi/client'; script.async = true;
    script.onerror = fail;
    script.onload = () => { window.clearTimeout(timeout); if (window.google) resolve(window.google); else fail(); };
    document.head.appendChild(script);
  });
  return sdk;
}
export function GoogleLogin({ clientId, compact = false }: { clientId: string; compact?: boolean }) {
  const [requested, setRequested] = useState(false);
  if (!requested) {
    return <button type="button" className="btn btn-outline wide" onClick={() => setRequested(true)}>
      {compact ? 'Collega Google' : 'Accedi con Google'}
    </button>;
  }
  return <GoogleButton key={clientId} clientId={clientId} compact={compact}/>;
}
function GoogleButton({clientId,compact}:{clientId:string;compact:boolean}){
  const button = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0), [phase, setPhase] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading'), [error, setError] = useState('');
  useEffect(() => {
    let disposed = false, pending = false;
    const controller = new AbortController();
    if (button.current) button.current.replaceChildren();
    async function prepare() {
      try {
        const [google, response] = await Promise.all([
          loadSdk(), fetch('/api/auth/google', { signal: controller.signal, cache: 'no-store', credentials: 'same-origin' }),
        ]);
        const data = await response.json() as { nonce?: string; clientId?: string; error?: string };
        if (!response.ok || !data.nonce || data.clientId !== clientId) throw new Error(data.error || 'Impossibile avviare l’accesso Google.');
        if (disposed || !button.current) return;
        google.accounts.id.initialize({ client_id: clientId, nonce: data.nonce, auto_select: false, callback: async result => {
          if (disposed || pending) return;
          pending = true; setPhase('saving');
          try {
            const r = await fetch('/api/auth/google', {
              method: 'POST', credentials: 'same-origin', signal: controller.signal,
              headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: result.credential, nonce: data.nonce }),
            });
            const body = await r.json() as { error?: string };
            if (!r.ok) throw new Error(body.error || 'Accesso Google non riuscito.');
            if (!disposed) window.location.reload();
          } catch (e) {
            if (!disposed) { setError(e instanceof Error ? e.message : 'Accesso Google non riuscito.'); setPhase('error'); }
          }
        } });
        google.accounts.id.renderButton(button.current, {
          type: 'standard', theme: 'outline', size: 'large', text: 'continue_with', shape: 'rectangular', locale: 'it',
          width: Math.min(400, Math.max(200, Math.floor(button.current.getBoundingClientRect().width))),
        });
        setPhase('ready');
      } catch (e) {
        if (!disposed) { setError(e instanceof Error ? e.message : 'Accesso Google non disponibile.'); setPhase('error'); }
      }
    }
    void prepare();
    return () => { disposed = true; controller.abort(); };
  }, [clientId, attempt]);
  return <div className={'google-login' + (compact ? ' google-link' : '')}>
    {compact && <span className="google-link-label">Collega Google</span>}
    <div ref={button} className="google-button" hidden={phase === 'error' || phase === 'saving'} aria-label="Continua con Google" />
    {(phase === 'loading' || phase === 'saving') && <p className="google-status" role="status">{phase === 'saving' ? 'Accesso in corso…' : 'Caricamento Google…'}</p>}
    {phase === 'error' && <><p className="google-error" role="alert">{error}</p><button className="btn btn-outline wide" onClick={() => { setPhase('loading'); setError(''); setAttempt(x => x + 1); }}>Riprova con Google</button></>}
  </div>;
}
