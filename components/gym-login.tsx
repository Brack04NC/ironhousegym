'use client';

import { useEffect, useState } from 'react';
import { Dumbbell, LockKeyhole, ShieldCheck } from 'lucide-react';
import { GymBrand } from './gym-brand';
import { GoogleLogin } from './google-login';
import { PasswordLogin } from './password-access';
import { rememberWorkoutShare } from '@/lib/workout-share-link';
import { lockOffline } from '@/lib/offline-store';
import { closeWorkoutNotification } from '@/lib/workout-notification';

export function useActivationLink() {
  const [token, setToken] = useState('');
  useEffect(() => {
    const readFragment = () => setToken(new URLSearchParams(window.location.hash.slice(1)).get('attiva') || '');
    readFragment();
    window.addEventListener('hashchange', readFragment);
    return () => window.removeEventListener('hashchange', readFragment);
  }, []);

  function dismiss() {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    setToken('');
  }

  return { token, dismiss };
}

export function PublicLogin({ googleClientId }: { googleClientId?: string }) {
  const { token, dismiss } = useActivationLink();
  useEffect(() => {
    // An unauthenticated response closes access to any previously cached profile.
    void lockOffline().catch(() => {});
    void closeWorkoutNotification().catch(() => {});
    rememberWorkoutShare();
    window.addEventListener('hashchange',rememberWorkoutShare);
    return ()=>window.removeEventListener('hashchange',rememberWorkoutShare);
  }, []);

  return <GymLogin googleClientId={googleClientId} activationToken={token} onDismiss={dismiss}/>;
}

type LoginProps = {
  googleClientId?: string;
  activationToken: string;
  onDismiss: () => void;
  chatgptEnabled?: boolean;
};

export function GymLogin({ googleClientId, activationToken, onDismiss, chatgptEnabled = false }: LoginProps) {
  return (
    <div className="entry-page entry-login">
      <header className="entry-brand"><GymBrand/></header>
      <main className="entry-layout">
        <div className="entry-form">
          <div className="entry-symbol"><Dumbbell size={30} aria-hidden="true"/></div>
          <h1>{activationToken ? 'Attiva il tuo accesso' : 'Entra nella tua area'}</h1>
          <p>{activationToken ? 'Imposta le tue credenziali personali.' : 'Accedi con nome utente o email e password.'}</p>
          <PasswordLogin key={activationToken || 'login'} activationToken={activationToken}/>
          {!activationToken && googleClientId && <>
            <div className="login-divider"><span>oppure</span></div>
            <GoogleLogin clientId={googleClientId}/>
          </>}
          {!activationToken && chatgptEnabled && (
            <a className="btn btn-outline wide" href="/api/auth/chatgpt/signin" target="_top">
              <LockKeyhole size={17}/>Accedi con ChatGPT
            </a>
          )}
          {activationToken && <button type="button" className="text-button" onClick={onDismiss}>Torna all’accesso</button>}
          <div className="entry-note"><ShieldCheck size={17}/>Puoi scegliere quali schede condividere con un link.</div>
        </div>
        <div className="entry-copy">
          <span className="eyebrow">IRON HOUSE GYM · OSIMO</span>
          <div className="entry-title">IL TUO<br/>ALLENAMENTO.<br/><em>I TUOI PROGRESSI.</em></div>
          <div className="entry-rule"/>
          <p>Schede, carichi e record personali.<br/>Tutto quello che ti serve, anche in sala pesi.</p>
        </div>
      </main>
      <footer className="entry-footer">IRON HOUSE GYM OSIMO<span>AREA ALLENAMENTO</span><a href="/privacy">Informativa privacy</a></footer>
    </div>
  );
}
