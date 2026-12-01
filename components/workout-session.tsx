'use client';

import {useEffect, useEffectEvent, useRef, useState} from 'react';
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bell, Pause, Play, Square, Timer} from 'lucide-react';
import {ChangedWorkoutSession, readWorkoutCheckpoint, writeWorkoutCheckpoint, type SessionVersion} from '@/lib/offline-store';
import type {ItemAliases} from '@/lib/offline-model';
import {closeWorkoutNotification, notificationAvailable, showWorkoutNotification} from '@/lib/workout-notification';
import {
  elapsedWorkout, formatWorkoutTime, pauseWorkout, workoutClockNow, workoutNotificationCommand,
  type WorkoutLap, type WorkoutNotificationCommand, type WorkoutSession,
} from '@/lib/workout-session';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

export type TrainingExercise = {id: string; exerciseId: string; name: string; sets: number; reps: string; weight: number | null};

type Props = {
  owner: string;
  workoutId: string;
  title: string;
  items: TrainingExercise[];
  itemAliases?: ItemAliases;
  command?: WorkoutNotificationCommand;
  onClose: () => void;
  onSave: (lap: WorkoutLap) => Promise<'device' | 'server'>;
};

const dateInRome = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit'});
const loadFormat = new Intl.NumberFormat('it-IT', {maximumFractionDigits: 2});
type Phase = 'loading' | 'intro' | 'countdown' | 'training' | 'summary';

export function WorkoutSessionScreen({owner, workoutId, title, items, itemAliases, command, onClose, onSave}: Props) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [session, setSession] = useState<WorkoutSession>();
  const [now, setNow] = useState(workoutClockNow);
  const [deadline, setDeadline] = useState(0);
  const [notify, setNotify] = useState(false);
  const [notificationMessage, setNotificationMessage] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [conflict, setConflict] = useState('');
  const [copyDisabled, setCopyDisabled] = useState(false);
  const current = useRef<WorkoutSession>(undefined);
  const busy = useRef(false);
  const completed = useRef(false);
  const mounted = useRef(true);
  const handled = useRef(new Set<string>());
  const heading = useRef<HTMLHeadingElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const version = useRef<SessionVersion>(undefined);
  const stale = useRef(false);
  const editing = useRef(false);
  const writes = useRef(Promise.resolve());

  function checkpoint(state?: WorkoutSession) {
    const snapshot = state && pauseWorkout(state, workoutClockNow());
    const write = writes.current.then(async () => {
      if (stale.current || !version.current) throw new ChangedWorkoutSession();
      version.current = await writeWorkoutCheckpoint(owner, workoutId, version.current, snapshot);
    }).catch((reason: unknown) => {
      if (reason instanceof ChangedWorkoutSession) {
        stale.current = true;
        if (mounted.current) {
          setConfirm(false);
          setConflict(reason.message);
        }
      }
      throw reason;
    });
    writes.current = write.catch(() => {});
    return write;
  }

  function store(state: WorkoutSession) {
    editing.current = true;
    current.current = state;
    setSession(state);
    return checkpoint(state);
  }

  function saveCheckpoint(state: WorkoutSession) {
    return store(state).then(() => true).catch(reason => {
      if (mounted.current && !(reason instanceof ChangedWorkoutSession)) setError('Impossibile aggiornare la sessione salvata su questo dispositivo.');
      return false;
    });
  }

  useEffect(() => {
    mounted.current = true;
    function saveOnHide() {
      if (editing.current && current.current && !completed.current && !stale.current) {
        void checkpoint(current.current).catch(() => {});
      }
    }
    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') saveOnHide();
      else setNow(workoutClockNow());
    }
    let active = true;
    void readWorkoutCheckpoint(owner, workoutId).then(({session: saved, version: initial, copyDisabled: disabled}) => {
      if (!active) return;
      version.current = initial;
      setCopyDisabled(disabled);
      current.current = saved;
      setSession(saved);
      setNotify(!!saved?.notifications && notificationAvailable() && Notification.permission === 'granted');
      setPhase('intro');
    }).catch(() => {
      if (active) setConflict('Impossibile leggere la sessione su questo dispositivo. Torna alla scheda e riprova.');
    });
    const timer = window.setInterval(() => {
      if (current.current?.runningSince != null) saveOnHide();
    }, 5000);
    window.addEventListener('pagehide', saveOnHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      mounted.current = false;
      if (editing.current && current.current && !completed.current && !stale.current) {
        const paused = pauseWorkout(current.current, workoutClockNow());
        current.current = paused;
        void checkpoint(paused).then(() => showWorkoutNotification(workoutId, paused)).catch(() => {});
      }
      window.clearInterval(timer);
      window.removeEventListener('pagehide', saveOnHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  // The screen is keyed to the account and workout.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, workoutId]);

  function updateNotification(state: WorkoutSession, create = false) {
    if (!state.notifications) return;
    void showWorkoutNotification(workoutId, state, create).then(shown => {
      if (!shown && create && mounted.current) setNotificationMessage('Notifica di sistema non disponibile su questo dispositivo.');
    }).catch(() => {
      if (mounted.current) setNotificationMessage('Impossibile mostrare la notifica di sistema.');
    });
  }

  useEffect(() => {
    if (conflict || (phase !== 'countdown' && (phase !== 'training' || session?.runningSince == null))) return;
    let timer: number | undefined;
    function updateTicker() {
      window.clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      const time = workoutClockNow();
      setNow(time);
      let delay: number;
      if (phase === 'countdown') {
        const remaining = deadline - time;
        if (remaining <= 0) return;
        delay = remaining % 1000 || 1000;
      } else {
        const state = current.current;
        if (!state || state.runningSince === null) return;
        const elapsed = elapsedWorkout(state, time);
        const untilLapEnabled = 100 - (elapsed - state.previousLap);
        delay = Math.min(1000 - elapsed % 1000, untilLapEnabled > 0 ? untilLapEnabled : Infinity);
      }
      timer = window.setTimeout(updateTicker, Math.max(1, Math.ceil(delay)));
    }
    updateTicker();
    document.addEventListener('visibilitychange', updateTicker);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', updateTicker);
    };
  }, [phase, conflict, deadline, session?.runningSince, session?.previousLap]);

  useEffect(() => {
    if (phase !== 'countdown' || now < deadline || !items.length || current.current) return;
    const first = items[0];
    const state: WorkoutSession = {
      id: crypto.randomUUID(), itemId: first.id, position: 0, exerciseId: first.exerciseId, series: 1, elapsed: 0, runningSince: deadline,
      previousLap: 0, laps: [], notifications: notify,
    };
    void saveCheckpoint(state).then(saved => { if (saved && !completed.current) updateNotification(state, true); });
    if (document.visibilityState === 'visible') navigator.vibrate?.(35);
    setPhase('training');
  // Only the countdown transition creates the session.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, now, deadline, items, notify]);

  const keepAwake = !conflict && (phase === 'countdown' || (phase === 'training' && session?.runningSince != null));
  useEffect(() => {
    if (!keepAwake || !navigator.wakeLock) return;
    let active = true;
    let lock: WakeLockSentinel | undefined;
    let requesting = false;
    async function acquire() {
      if (document.visibilityState !== 'visible' || (lock && !lock.released) || requesting) return;
      requesting = true;
      try {
        const requested = await navigator.wakeLock.request('screen');
        if (active && document.visibilityState === 'visible') lock = requested;
        else await requested.release();
      } catch {
        // The system can suspend wake locks at any time.
      } finally {
        requesting = false;
      }
    }
    void acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release().catch(() => {});
    };
  }, [keepAwake]);

  useEffect(() => {
    if (phase === 'countdown') backButton.current?.focus({preventScroll: true});
    if (phase === 'intro' || phase === 'training' || phase === 'summary') heading.current?.focus({preventScroll: true});
  }, [phase]);

  function toggle(running: boolean) {
    const state = current.current;
    if (!state || stale.current || busy.current || completed.current || running === (state.runningSince !== null)) return;
    const time = workoutClockNow();
    const next = running ? {...state, runningSince: time} : pauseWorkout(state, time);
    setNow(time);
    void saveCheckpoint(next).then(saved => { if (saved && !completed.current) updateNotification(next); });
  }

  async function lap(operationId?: string) {
    const state = current.current;
    if (!state || stale.current || completed.current || busy.current) return;
    const time = workoutClockNow();
    const position = selectedIndex(state);
    const item = items[position];
    if (!state.pending && (!item || state.series > item.sets)) return;
    const elapsed = elapsedWorkout(state, time);
    const seconds = Math.floor((elapsed - state.previousLap) / 100) / 10;
    if (!state.pending && seconds < 0.1) return;
    if (!state.pending && seconds > 86400) {
      setError('Il parziale supera 24 ore. Termina la sessione per iniziarne una nuova.');
      return;
    }
    const measurement = state.pending ?? {
      id: operationId ?? crypto.randomUUID(), elapsed, seconds, itemId: item.id, position, exerciseId: item.exerciseId,
      name: item.name, series: state.series, date: dateInRome.format(new Date()),
    };
    busy.current = true;
    setSaving(true);
    setError('');
    setStatus('');
    let retryState: WorkoutSession | undefined;
    try {
      await store({...state, pending: measurement});
      const result = await onSave(measurement);
      if (!current.current || !mounted.current) return;
      const latest = current.current;
      retryState = latest;
      const next = {...latest, pending: undefined, previousLap: measurement.elapsed, laps: [...latest.laps, measurement]};
      await store(next);
      if (!mounted.current || completed.current) return;
      setStatus('Serie ' + measurement.series + ' · ' + formatWorkoutTime(measurement.seconds * 1000, true) +
        (result === 'device' ? ' salvato sul dispositivo' : ' salvato nello storico'));
      updateNotification(next);
    } catch (reason) {
      if (mounted.current && !stale.current) {
        if (retryState) {
          current.current = retryState;
          setSession(retryState);
        }
        setError(reason instanceof Error && !(reason instanceof DOMException) ? reason.message : 'Salvataggio del parziale incompleto. Tocca Riprova.');
      }
    } finally {
      busy.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  function handleCommand(request: WorkoutNotificationCommand) {
    const state = current.current;
    if (!state?.notifications || stale.current || !notificationAvailable() || Notification.permission !== 'granted' || state.id !== request.sessionId || workoutId !== request.workoutId || completed.current) return false;
    if (phase !== 'intro' && phase !== 'training') return false;
    if (handled.current.has(request.commandId)) return true;
    if (busy.current && request.action !== 'open') return false;
    handled.current.add(request.commandId);
    if (phase === 'intro') setPhase('training');
    if (request.action === 'pause') toggle(false);
    if (request.action === 'resume') toggle(true);
    if (request.action === 'lap' && !state.laps.some(saved => saved.id === request.commandId)) void lap(request.commandId);
    if (request.action === 'stop') setConfirm(true);
    return true;
  }

  const applyNotification = useEffectEvent(async (request: WorkoutNotificationCommand) => {
    if (phase === 'loading' || stale.current || current.current?.id !== request.sessionId) return false;
    await writes.current;
    const saved = await readWorkoutCheckpoint(owner, workoutId).catch(() => undefined);
    if (!mounted.current || !saved || !version.current) return false;
    if (saved.version.sessionId !== request.sessionId || saved.version.generation !== version.current.generation ||
        saved.version.revision !== version.current.revision) {
      stale.current = true;
      setConflict(new ChangedWorkoutSession().message);
      return false;
    }
    return handleCommand(request);
  });

  useEffect(() => {
    if (command && phase !== 'loading' && !saving && !handled.current.has(command.commandId)) {
      void applyNotification(command);
    }
  }, [command, phase, saving]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    function receive(event: MessageEvent) {
      if (event.data?.type !== 'WORKOUT_NOTIFICATION_COMMAND' || event.source !== navigator.serviceWorker.controller) return;
      const request = workoutNotificationCommand(event.data.command);
      if (request) void applyNotification(request).then(result => event.ports[0]?.postMessage(result));
    }
    navigator.serviceWorker.addEventListener('message', receive);
    return () => navigator.serviceWorker.removeEventListener('message', receive);
  }, []);

  useEffect(() => {
    if (!status) return;
    const timeout = window.setTimeout(() => setStatus(''), 4500);
    return () => window.clearTimeout(timeout);
  }, [status]);

  function select(index: number, series: number) {
    const state = current.current;
    const target = items[index];
    if (!state || !target || stale.current || busy.current || state.pending || series < 1 || series > target.sets) return;
    const previous = items[selectedIndex(state)];
    const resetLap = !previous || state.series > previous.sets;
    const next = {...state, itemId: target.id, position: index, exerciseId: target.exerciseId, series};
    if (resetLap) next.previousLap = elapsedWorkout(state, workoutClockNow());
    void saveCheckpoint(next);
  }

  async function toggleNotifications() {
    setNotificationMessage('');
    const enabled = !notify && await Notification.requestPermission().catch(() => 'denied') === 'granted';
    setNotify(enabled);
    if (!enabled && !notify) setNotificationMessage('Permesso non concesso. Il cronometro resta disponibile nella PWA.');
    if (current.current) {
      const next = {...current.current, notifications: enabled};
      if (await saveCheckpoint(next)) {
        if (enabled) updateNotification(next, true);
        else void closeWorkoutNotification(next.id).catch(() => {});
      }
    }
  }

  function back() {
    if (phase === 'countdown') {
      setPhase('intro');
      return;
    }
    // Unmount checkpoints the active session once and updates its notification.
    onClose();
  }

  async function finish() {
    if (!current.current || stale.current || busy.current || completed.current) return;
    const final = pauseWorkout(current.current, workoutClockNow());
    try {
      completed.current = true;
      await checkpoint();
    } catch {
      completed.current = false;
      setError('Impossibile chiudere la sessione. Riprova.');
      setConfirm(false);
      return;
    }
    current.current = final;
    setSession(final);
    setConfirm(false);
    setPhase('summary');
    void closeWorkoutNotification(final.id).catch(() => {});
  }

  function selectedIndex(state?: WorkoutSession) {
    if (!state) return 0;
    const alias = itemAliases?.[state.itemId];
    const itemId = alias?.workoutId === workoutId ? alias.itemId : state.itemId;
    return items.findIndex(row => row.id === itemId && row.exerciseId === state.exerciseId);
  }
  const index = selectedIndex(session);
  const item = items[index];
  const series = session?.series ?? 1;
  const selected = !!item && series <= item.sets;
  const running = session?.runningSince != null;
  const elapsed = session ? elapsedWorkout(session, now) : 0;
  const description = item && <><p className="training-reps">{item.sets} × {item.reps}</p>
    {item.weight != null && <p className="training-weight">{loadFormat.format(item.weight)} kg</p>}</>;

  if (conflict) return <main className="training-screen"><div className="training-stage">
    <p className="training-error" role="alert">{conflict}</p>
    <button type="button" className="training-start" onClick={onClose}>Torna alla scheda</button>
  </div></main>;
  return <main className="training-screen" data-phase={phase}>
    <div className="training-stage">
      <button ref={backButton} type="button" className="training-back" onClick={back}><ArrowLeft size={20}/>
        {phase === 'countdown' ? 'Annulla' : 'Indietro'}
      </button>
      {phase === 'loading' && <p role="status">Apertura allenamento…</p>}
      {phase === 'intro' && <div className="training-intro">
        <h1 ref={heading} tabIndex={-1}>{session ? 'Riprendi ' : 'Avvia '}{title}</h1>
        {selected && <div className="training-preview"><h2>{item.name}</h2>{description}
          {session && <p>Serie {series} di {item.sets} · {formatWorkoutTime(elapsed)}</p>}</div>}
        <p>Premi Tempo per registrare il parziale della serie.</p>
        {copyDisabled && <p>Con la copia offline disattivata, il cronometro conserva su questo browser la sessione in corso per consentirti di riprenderla. Termina la sessione per rimuoverla.</p>}
        <button type="button" className="training-start" onClick={() => {
          setNotificationMessage('');
          if (session) setPhase('training');
          else {
            const start = workoutClockNow();
            setNow(start);
            setDeadline(start + 5000);
            setPhase('countdown');
          }
        }}><Play size={22}/>{session ? 'Apri sessione in pausa' : 'Inizia'}</button>
        {notificationAvailable() && <button type="button" className="training-notify" aria-pressed={notify} onClick={() => void toggleNotifications()}>
          <Bell size={19}/> Mostra nel pannello notifiche
        </button>}
      </div>}
      {phase === 'countdown' && <div className="training-countdown" role="status" aria-label="Conto alla rovescia di cinque secondi">
        <p className="sr-only">L’allenamento inizia tra cinque secondi.</p>
        <span aria-hidden="true" key={Math.max(1, Math.ceil((deadline - now) / 1000))}>{Math.max(1, Math.ceil((deadline - now) / 1000))}</span>
      </div>}
      {phase === 'training' && session && !selected && <div className="training-intro">
        <h1 ref={heading} tabIndex={-1}>La scheda è cambiata</h1>
        <p>La riga o la serie selezionata non è più disponibile.</p>
        {session.pending ? <button className="training-start" type="button" disabled={saving} onClick={() => void lap()}>Riprova il parziale in attesa</button> : <>
          <label htmlFor="training-select">Scegli l’esercizio per iniziare un nuovo parziale dalla prima serie.</label>
          <select id="training-select" value="" onChange={event => select(items.findIndex(row => row.id === event.target.value), 1)}>
            <option value="" disabled>Scegli esercizio</option>
            {items.map((row, i) => <option key={row.id} value={row.id}>{i + 1}. {row.name}</option>)}
          </select>
        </>}
        <button ref={stopButton} type="button" className="training-stop" disabled={saving} onClick={() => setConfirm(true)}>Stop</button>
      </div>}
      {phase === 'training' && session && selected && <>
        <header className="training-exercise">
          <h1 ref={heading} tabIndex={-1}>{item.name}</h1>
          {description}
        </header>
        <div className="training-clock">
          <span className="training-time" role="timer" aria-label="Tempo trascorso">{formatWorkoutTime(elapsed)}</span>
          <span className="training-clock-state" role="status">{running ? 'In corso' : 'In pausa'}</span>
          <div className="training-feedback">
            {status && <p className="training-toast" role="status">{status}</p>}
          </div>
        </div>
        <div className="training-controls">
          <div className="training-nav">
            <button type="button" aria-label="Esercizio precedente" disabled={index === 0 || saving || !!session.pending} onClick={() => select(index - 1, 1)}><ArrowLeft/></button>
            <button type="button" aria-label="Serie precedente" disabled={series === 1 || saving || !!session.pending} onClick={() => select(index, series - 1)}><ArrowUp/></button>
            <div className="training-series" aria-live="polite">Serie {series}/{item.sets}<small>Esercizio {index + 1}/{items.length}</small></div>
            <button type="button" aria-label="Serie successiva" disabled={series === item.sets || saving || !!session.pending} onClick={() => select(index, series + 1)}><ArrowDown/></button>
            <button type="button" aria-label="Esercizio successivo" disabled={index === items.length - 1 || saving || !!session.pending} onClick={() => select(index + 1, 1)}><ArrowRight/></button>
          </div>
          <div className="training-buttons">
            <button ref={stopButton} type="button" className="training-stop" disabled={saving} onClick={() => setConfirm(true)}><Square size={19}/> Stop</button>
            <button type="button" className="training-play" disabled={saving} onClick={() => toggle(!running)}>
              {running ? <Pause size={21}/> : <Play size={21}/>} {running ? 'Pausa' : 'Avvia'}
            </button>
            <button type="button" aria-disabled={saving || (!session.pending && elapsed - session.previousLap < 100)} onClick={() => void lap()}>
              <Timer size={21}/> {saving ? 'Salvo…' : session.pending ? 'Riprova' : 'Tempo'}
            </button>
          </div>
        </div>
      </>}
      {phase === 'summary' && session && <div className="training-summary">
        <h1 ref={heading} tabIndex={-1}>Allenamento concluso</h1>
        <p>{title} · {formatWorkoutTime(session.elapsed)}</p>
        {session.laps.length ? <ul>{session.laps.map(saved => <li key={saved.id}>
          <div>{saved.name}<small>Serie {saved.series}</small></div><b>{formatWorkoutTime(saved.seconds * 1000, true)}</b>
        </li>)}</ul> : <p>Nessun parziale registrato.</p>}
        <button type="button" className="training-start" onClick={back}>Torna alla scheda</button>
      </div>}
      {error && <p className="training-error" role="alert">{error}</p>}
      {notificationMessage && <p className="training-message" role="status">{notificationMessage}</p>}
    </div>
    <AlertDialog open={confirm} onOpenChange={setConfirm}>
      <AlertDialogContent className="training-confirm" onCloseAutoFocus={event => {
        if (!completed.current) { event.preventDefault(); stopButton.current?.focus(); }
      }}>
        <AlertDialogHeader>
          <AlertDialogTitle>Terminare l’allenamento?</AlertDialogTitle>
          <AlertDialogDescription>{session?.pending
            ? 'Il parziale che non è stato salvato verrà scartato. I tempi già registrati restano nello storico.'
            : 'I tempi già registrati restano nello storico.'}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Continua ad allenarti</AlertDialogCancel>
          <AlertDialogAction onClick={e => {e.preventDefault(); void finish();}}>Termina</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </main>;
}
