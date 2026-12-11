'use client';

import {useEffect, useState, type ReactNode} from 'react';
import {holdGymWindow} from '@/lib/gym-window-lock';
import {GymBrand} from './gym-brand';

type Status = 'checking' | 'active' | 'waiting' | 'error';

export function GymWindow({owner, children}: {owner?: string; children: ReactNode}) {
  const [status, setStatus] = useState<Status>('checking');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!owner) return;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    function release() {
      window.clearTimeout(timer);
      controller?.abort();
      setStatus('checking');
    }
    function claim() {
      release();
      controller = new AbortController();
      const {signal} = controller;
      timer = window.setTimeout(() => setStatus('waiting'), 400);
      void holdGymWindow(owner!, signal, () => {
        window.clearTimeout(timer);
        if (!signal.aborted) setStatus('active');
      }).catch(() => {
        if (!signal.aborted) { window.clearTimeout(timer); setStatus('error'); }
      });
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) claim(); };
    claim();
    window.addEventListener('pagehide', release);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('pagehide', release);
      window.removeEventListener('pageshow', restore);
      window.clearTimeout(timer);
      controller?.abort();
    };
  }, [owner, attempt]);

  if (!owner || status === 'active') return children;
  return <main className="entry-page"><GymBrand/><section className="loading-card" aria-live="polite">
    {status === 'waiting' ? <>
      <h1>Iron House è aperta in un’altra finestra</h1>
      <p>Continua nell’altra finestra o chiudila. Questa si aprirà automaticamente.</p>
    </> : status === 'error' ? <>
      <h1>Impossibile aprire questa finestra</h1>
      <p>Il browser non ha potuto verificare le finestre aperte.</p>
      <button type="button" className="btn btn-primary" onClick={() => setAttempt(n => n + 1)}>Riprova</button>
    </> : <p role="status">Apertura della tua area…</p>}
  </section></main>;
}
