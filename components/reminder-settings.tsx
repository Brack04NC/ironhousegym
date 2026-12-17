'use client';

import {useEffect, useState} from 'react';
import {Bell} from 'lucide-react';
import {Checkbox} from '@/components/ui/checkbox';
import {pushApi, pushKey, workerSupports} from '@/lib/push-browser';

type Choices = {morning:boolean;evening:boolean;inviteRequests:boolean;workoutReminders:boolean;gymAnnouncements:boolean};
type Ready = {key:string;registration:ServiceWorkerRegistration;subscription:PushSubscription|null;inviteApi:boolean;inviteReady:boolean;workoutReady:boolean;announcementsReady:boolean};
const empty:Choices={morning:false,evening:false,inviteRequests:false,workoutReminders:false,gymAnnouncements:false};
const anyChoice=(choices:Choices)=>Object.values(choices).some(Boolean);

export function ReminderSettings({offline, isAdmin}: {offline: boolean; isAdmin: boolean}) {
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
      const {publicKey, inviteRequestsSupported,workoutRemindersSupported} = await pushApi<{
        publicKey:string|null;inviteRequestsSupported?:boolean;workoutRemindersSupported?:boolean;
      }>();
      if (!publicKey) throw new Error('La palestra deve ancora configurare le notifiche programmate.');
      if (!('serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window)) {
        throw new Error('Apri la PWA installata. Su iPhone e iPad aggiungila prima alla schermata Home.');
      }
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration?.active || !await workerSupports(registration.active,'CHECK_REMINDER_PUSH')) {
        throw new Error('Attendi l’aggiornamento della PWA, poi chiudila e riaprila.');
      }
      const [subscription, inviteReady,workoutReady,announcementsReady] = await Promise.all([
        registration.pushManager.getSubscription(),
        isAdmin && !!inviteRequestsSupported && workerSupports(registration.active,'CHECK_INVITE_REQUEST_PUSH'),
        !!workoutRemindersSupported && workerSupports(registration.active,'CHECK_WORKOUT_REMINDER_PUSH'),
        workerSupports(registration.active,'CHECK_GYM_ANNOUNCEMENT_PUSH'),
      ]);
      const saved = subscription ? await pushApi<Partial<Choices>>({action: 'status', endpoint: subscription.endpoint}) : empty;
      if (disposed) return;
      setReady({registration,key:publicKey,subscription,inviteApi:!!inviteRequestsSupported,inviteReady,workoutReady,announcementsReady});
      const choices = {morning:!!saved.morning,evening:!!saved.evening,inviteRequests:isAdmin&&!!saved.inviteRequests,
        workoutReminders:!!saved.workoutReminders,gymAnnouncements:!!saved.gymAnnouncements};
      setChoices(choices);
      setActive(anyChoice(choices));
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
  }, [offline, isAdmin]);

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setResult(undefined);
    try {
      if (!anyChoice(choices)) {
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
      await pushApi({action: 'enable', endpoint: subscription.endpoint, auth: keys?.auth, p256dh: keys?.p256dh,
        morning:choices.morning,evening:choices.evening,
        ...(ready.announcementsReady?{gymAnnouncements:choices.gymAnnouncements}:{}),
        ...(ready.workoutReady?{workoutReminders:choices.workoutReminders}:{}),
        ...(isAdmin&&ready.inviteApi?{inviteRequests:choices.inviteRequests}:{})});
      setActive(true);
      setResult({text: choices.inviteRequests ? 'Preferenze di notifica salvate su questo dispositivo.' : 'Promemoria attivi su questo dispositivo.'});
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
    <h2 id="reminders-heading"><Bell size={19} aria-hidden="true"/>{isAdmin ? 'Notifiche sul dispositivo' : 'Notifiche programmate'}</h2>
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
      {isAdmin && <label className="check-field"><Checkbox checked={choices.inviteRequests} disabled={busy || (!ready.inviteReady && !choices.inviteRequests)}
        onCheckedChange={value => setChoices(previous => ({...previous, inviteRequests: value === true}))}/>
        <span>Nuove richieste di invito<small>{ready.inviteReady
          ? 'Ricevi un avviso quando arriva una richiesta. I dati della persona sono visibili nell’area amministratore.'
          : 'Per usare questi avvisi aggiorna la PWA, poi chiudila e riaprila.'}</small></span>
      </label>}
      <label className="check-field"><Checkbox checked={choices.workoutReminders} disabled={busy||!ready.workoutReady}
        onCheckedChange={value=>setChoices(previous=>({...previous,workoutReminders:value===true}))}/>
        <span>Allenamenti in programma<small>{ready.workoutReady?'Segue il calendario e gli spostamenti confermati.':'Disponibile dopo l’aggiornamento della PWA.'}</small></span>
      </label>
      <label className="check-field"><Checkbox checked={choices.gymAnnouncements} disabled={busy||!ready.announcementsReady}
        onCheckedChange={value=>setChoices(previous=>({...previous,gymAnnouncements:value===true}))}/>
        <span>Comunicazioni della palestra<small>{ready.announcementsReady?'Ricevi gli avvisi che la palestra sceglie di inviare.':'Disponibile dopo l’aggiornamento della PWA.'}</small></span>
      </label>
      <div className="settings-actions">
        <button type="button" className="btn btn-primary" disabled={busy || (!active && !anyChoice(choices))}
          onClick={() => void save()}>{busy ? 'Attendi…' : active ? 'Salva preferenze' : 'Attiva su questo dispositivo'}</button>
        {active && <button type="button" className="btn btn-outline" disabled={busy} onClick={() => void test()}>Invia notifica di prova</button>}
      </div>
      {result && <p className={result.error ? 'settings-error' : undefined} role={result.error ? 'alert' : 'status'}>{result.text}</p>}
    </>}
  </section>;
}
