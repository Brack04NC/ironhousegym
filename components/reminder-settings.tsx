'use client';

import {useEffect, useState} from 'react';
import {Bell} from 'lucide-react';
import {Checkbox} from '@/components/ui/checkbox';
import {pushApi, pushKey, workerSupports} from '@/lib/push-browser';

type Choices = {morning: boolean; evening: boolean};
type Ready = {key: string; registration: ServiceWorkerRegistration; subscription: PushSubscription | null};
const empty: Choices = {morning: false, evening: false};

export function ReminderSettings({offline}: {offline: boolean}) {
  const [choices, setChoices] = useState(empty);
  const [active, setActive] = useState(false);
  const [ready, setReady] = useState<Ready>();
  const [unavailable, setUnavailable] = useState('');
  const [result, setResult] = useState<{text: string; error?: boolean}>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (offline) return;
    let disposed = false;
    async function prepare() {
      const {publicKey} = await pushApi<{publicKey: string | null}>();
      if (!publicKey) throw new Error('La palestra deve ancora configurare le notifiche programmate.');
      if (!('serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window)) {
        throw new Error('Apri la PWA installata. Su iPhone e iPad aggiungila prima alla schermata Home.');
      }
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active || !await workerSupports(registration.active,'CHECK_REMINDER_PUSH')) {
        throw new Error('Attendi l’aggiornamento della PWA, poi chiudila e riaprila.');
      }
      const subscription = await registration.pushManager.getSubscription();
      const saved = subscription ? await pushApi<Choices>({action: 'status', endpoint: subscription.endpoint}) : empty;
      if (disposed) return;
      setReady({registration, key: publicKey, subscription});
      setChoices(saved);
      setActive(saved.morning || saved.evening);
      setUnavailable('');
    }
    void prepare().catch(error => {
      if (!disposed) setUnavailable((error as Error).message);
    });
    function update() { void prepare().catch(error => { if (!disposed) setUnavailable((error as Error).message); }); }
    navigator.serviceWorker?.addEventListener('controllerchange', update);
    return () => {
      disposed = true;
      navigator.serviceWorker?.removeEventListener('controllerchange', update);
    };
  }, [offline]);

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setResult(undefined);
    try {
      if (!choices.morning && !choices.evening) {
        if (ready.subscription) {
          await pushApi({action: 'disable', endpoint: ready.subscription.endpoint});
          const removed = await ready.subscription.unsubscribe().catch(() => false);
          if (removed) setReady({...ready, subscription: null});
        }
        setActive(false);
        setResult({text: 'Promemoria disattivati su questo dispositivo.'});
        return;
      }
      if (Notification.permission === 'denied') throw new Error('Consenti le notifiche nelle impostazioni del telefono o del browser, poi riprova.');
      const applicationServerKey = pushKey(ready.key);
      const previousKey = ready.subscription?.options.applicationServerKey;
      if (ready.subscription && previousKey) {
        const previous = new Uint8Array(previousKey);
        if (previous.length !== applicationServerKey.length || previous.some((byte, index) => byte !== applicationServerKey[index])) {
          await pushApi({action: 'disable', endpoint: ready.subscription.endpoint});
          await ready.subscription.unsubscribe();
          setReady({...ready, subscription: null});
          setActive(false);
          throw new Error('La palestra ha aggiornato le chiavi. Tocca di nuovo Attiva su questo dispositivo.');
        }
      }
      // subscribe() starts directly from the user gesture, including the OS permission prompt.
      const subscription = ready.subscription ?? await ready.registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey,
      });
      setReady({...ready, subscription});
      const {keys} = subscription.toJSON();
      await pushApi({action: 'enable', endpoint: subscription.endpoint, auth: keys?.auth, p256dh: keys?.p256dh, ...choices});
      setActive(true);
      setResult({text: 'Promemoria attivi su questo dispositivo.'});
    } catch (error) {
      const message = (error as Error).name === 'NotAllowedError'
        ? 'Permesso non concesso. Consenti le notifiche nelle impostazioni e riprova.' : (error as Error).message;
      setResult({text: message, error: true});
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    if (!ready?.subscription || busy) return;
    setBusy(true);
    setResult(undefined);
    try {
      await pushApi({action: 'test', endpoint: ready.subscription.endpoint});
      setResult({text: 'Prova inviata al servizio push. Controlla il pannello notifiche.'});
    } catch (error) {
      setResult({text: (error as Error).message, error: true});
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel settings-card" aria-labelledby="reminders-heading">
    <h2 id="reminders-heading"><Bell size={19} aria-hidden="true"/>Notifiche programmate</h2>
    <p>Promemoria per questo dispositivo, in ora italiana.</p>
    {offline ? <p>Connettiti per gestire le notifiche.</p> : unavailable ? <p role="status">{unavailable}</p> : !ready
      ? <p role="status">Controllo disponibilità…</p> : <>
      <label className="check-field"><Checkbox checked={choices.morning} disabled={busy}
        onCheckedChange={value => setChoices(previous => ({...previous, morning: value === true}))}/>
        <span>Motivazione del mattino<small>Ogni giorno dalle 08:00, con un messaggio diverso per giorno della settimana.</small></span>
      </label>
      <label className="check-field"><Checkbox checked={choices.evening} disabled={busy}
        onCheckedChange={value => setChoices(previous => ({...previous, evening: value === true}))}/>
        <span>Riposo della sera<small>Ogni giorno dalle 22:00.</small></span>
      </label>
      <div className="settings-actions">
        <button type="button" className="btn btn-primary" disabled={busy || (!active && !choices.morning && !choices.evening)}
          onClick={() => void save()}>{busy ? 'Attendi…' : active ? 'Salva preferenze' : 'Attiva su questo dispositivo'}</button>
        {active && <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void test()}>Invia notifica di prova</button>}
      </div>
      {result && <p className={result.error ? 'settings-error' : undefined} role={result.error ? 'alert' : 'status'}>{result.text}</p>}
    </>}
  </section>;
}
