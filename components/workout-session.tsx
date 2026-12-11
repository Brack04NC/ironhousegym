'use client';

import {useEffect, useEffectEvent, useRef, useState, type PointerEvent} from 'react';
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Bell, Dumbbell, Pause, Pencil, Play, RotateCcw, Square, Timer} from 'lucide-react';
import {WARMUP_EXERCISE_ID} from '@/lib/gym-types';
import {warmupMinutes} from '@/lib/workout-duration';
import {ChangedWorkoutSession, readWorkoutCheckpoint, writeWorkoutCheckpoint, type SessionVersion} from '@/lib/offline-store';
import type {ItemAliases} from '@/lib/offline-model';
import {closeWorkoutNotification, notificationAvailable, showWorkoutNotification} from '@/lib/workout-notification';
import {
  elapsedWorkout, formatWorkoutTime, pauseWorkout, workoutClockNow, workoutNotificationCommand, workoutTimeNameLimit,
  WorkoutAssignmentRemoved,
  type WorkoutLap, type WorkoutNotificationCommand, type WorkoutSeriesLog, type WorkoutSession,
} from '@/lib/workout-session';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog';

export type TrainingExercise = {id: string; exerciseId: string; name: string; sets: number; reps: string; weight: number | null; logWeight: boolean};

type Props = {
  owner: string;
  workoutId: string;
  title: string;
  items: TrainingExercise[];
  itemAliases?: ItemAliases;
  command?: WorkoutNotificationCommand;
  onClose: () => void;
  onSave: (lap: WorkoutLap) => Promise<'device' | 'server'>;
  onRename: (lapId: string, name: string, operationId: string) => Promise<void>;
  onSaveSeries: (series: WorkoutSeriesLog) => Promise<'device' | 'server'>;
};

const dateInRome = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit'});
const loadFormat = new Intl.NumberFormat('it-IT', {maximumFractionDigits: 2});
type Phase = 'loading' | 'intro' | 'countdown' | 'training' | 'summary';
type SeriesDraft = {weight: string; reps: string} | {duration: string};

export function WorkoutSessionScreen({owner, workoutId, title, items, itemAliases, command, onClose, onSave, onRename, onSaveSeries}: Props) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [session, setSession] = useState<WorkoutSession>();
  const [now, setNow] = useState(workoutClockNow);
  const [deadline, setDeadline] = useState(0);
  const [notify, setNotify] = useState(false);
  const [notificationMessage, setNotificationMessage] = useState('');
  const [error, setError] = useState('');
  const [savedTime, setSavedTime] = useState<{lap: WorkoutLap; destination: 'device' | 'server'}>();
  const [seriesDraft, setSeriesDraft] = useState<SeriesDraft>();
  const [seriesError, setSeriesError] = useState('');
  const [assignmentRemoved, setAssignmentRemoved] = useState(false);
  const [seriesMessage, setSeriesMessage] = useState('');
  const [rename, setRename] = useState<{lapId: string; name: string}>();
  const [renameError, setRenameError] = useState('');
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
  const savedTimeButton = useRef<HTMLButtonElement>(null);
  const timeNameInput = useRef<HTMLInputElement>(null);
  const seriesButton = useRef<HTMLButtonElement>(null);
  const renameAttempt = useRef<{name: string; operationId: string}>(undefined);
  const version = useRef<SessionVersion>(undefined);
  const memoryOnly = useRef(false);
  const stale = useRef(false);
  const editing = useRef(false);
  const writes = useRef(Promise.resolve());
  const swipeStart = useRef<{id: number; x: number; y: number} | null>(null);

  function checkpoint(state?: WorkoutSession) {
    if (memoryOnly.current) return Promise.resolve();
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
      memoryOnly.current = disabled;
      setCopyDisabled(disabled);
      current.current = saved;
      setSession(saved);
      setNotify(!!saved?.notifications && notificationAvailable() && Notification.permission === 'granted');
      setPhase('intro');
    }).catch(() => {
      if (!active) return;
      memoryOnly.current = true;
      setCopyDisabled(true);
      setPhase('intro');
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

  function reset() {
    const state = current.current;
    if (!state || stale.current || busy.current || completed.current || state.pending) return;
    const next = {...state, elapsed: 0, runningSince: null, previousLap: 0};
    setError('');
    setNow(workoutClockNow());
    void saveCheckpoint(next).then(saved => { if (saved && !completed.current) updateNotification(next); });
  }

  function selectedIndex(state?: WorkoutSession) {
    if (!state) return 0;
    const alias = itemAliases?.[state.itemId];
    const itemId = alias?.workoutId === workoutId ? alias.itemId : state.itemId;
    return items.findIndex(row => row.id === itemId && row.exerciseId === state.exerciseId);
  }

  function seriesRecorded(state?: WorkoutSession, exercise?: TrainingExercise) {
    return !!exercise && !!state?.loggedSeries?.some(log => log.series === state.series &&
      (log.itemId === exercise.id || (itemAliases?.[log.itemId]?.workoutId === workoutId && itemAliases[log.itemId].itemId === exercise.id)));
  }

  function openSeries() {
    const state = current.current;
    if (!state || stale.current || completed.current || busy.current) return;
    const pending = state.pendingSeries;
    const exercise = items[selectedIndex(state)];
    if (!pending && (!exercise || state.series > exercise.sets || seriesRecorded(state, exercise) ||
      (!exercise.logWeight && exercise.exerciseId !== WARMUP_EXERCISE_ID))) return;
    setSeriesError('');
    setAssignmentRemoved(false);
    if (pending) {
      setSeriesDraft(pending.duration === undefined ? {weight: String(pending.weight), reps: String(pending.reps)}
        : {duration: String(pending.duration / 60)});
    } else if (exercise.exerciseId === WARMUP_EXERCISE_ID) {
      setSeriesDraft({duration: warmupMinutes(exercise.reps)});
    } else {
      setSeriesDraft({weight: exercise.weight == null ? '' : String(exercise.weight), reps: exercise.reps.match(/^\s*(\d+)/)?.[1] ?? ''});
    }
    toggle(false);
  }

  async function lap(operationId?: string) {
    const state = current.current;
    if (!state || stale.current || completed.current || busy.current) return;
    const time = workoutClockNow();
    const position = selectedIndex(state);
    const item = items[position];
    if (!state.pending && (!item || state.series > item.sets)) return;
    if (!state.pending && item.exerciseId === WARMUP_EXERCISE_ID) {
      openSeries();
      return;
    }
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
      setSavedTime({lap: measurement, destination: result});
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

  async function saveTimeName() {
    const name = rename?.name.trim();
    if (!rename || !name || !current.current || stale.current || completed.current || busy.current) return;
    const {lapId} = rename;
    const operationId = renameAttempt.current?.name === name ? renameAttempt.current.operationId : crypto.randomUUID();
    renameAttempt.current = {name, operationId};
    busy.current = true;
    setSaving(true);
    setRenameError('');
    try {
      await writes.current;
      if (!mounted.current || stale.current) return;
      await onRename(lapId, name, operationId);
      const state = current.current;
      if (!mounted.current || !state) return;
      const laps = state.laps.map(lap => lap.id === lapId ? {...lap, label: name} : lap);
      void saveCheckpoint({...state, laps});
      setSavedTime(saved => saved?.lap.id === lapId ? {...saved, lap: {...saved.lap, label: name}} : saved);
      setRename(undefined);
    } catch (reason) {
      if (mounted.current) setRenameError(reason instanceof Error ? reason.message : 'Nome del tempo non salvato. Riprova.');
    } finally {
      busy.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  async function saveSeries() {
    const state = current.current;
    if (!seriesDraft || !state || assignmentRemoved || stale.current || completed.current || busy.current) return;
    let log = state.pendingSeries;
    if (!log) {
      if (!selected || seriesLogged) return;
      const currentSeries = {id: crypto.randomUUID(), itemId: item.id, exerciseId: item.exerciseId,
        name: item.name, series: state.series, date: dateInRome.format(new Date())};
      if ('duration' in seriesDraft) {
        const minutes = Number(seriesDraft.duration);
        if (!warmup || !Number.isFinite(minutes) || minutes < 0.1 || minutes > 1440) {
          setSeriesError('Inserisci una durata da 0,1 a 1440 minuti.');
          return;
        }
        log = {...currentSeries, duration: minutes * 60};
      } else {
        const weight = Number(seriesDraft.weight);
        const reps = Number(seriesDraft.reps);
        if (!item.logWeight || !seriesDraft.weight.trim() || !Number.isFinite(weight) || weight < 0 || weight > 2000 ||
          !Number.isInteger(reps) || reps < 1 || reps > 1000) {
          setSeriesError('Inserisci un peso da 0 a 2000 kg e da 1 a 1000 ripetizioni.');
          return;
        }
        log = {...currentSeries, weight, reps};
      }
    }
    const retryState = {...state, pendingSeries: log};
    busy.current = true;
    setSaving(true);
    setSeriesError('');
    try {
      await store(retryState);
      const destination = await onSaveSeries(log);
      if (!mounted.current) return;
      await store({
        ...retryState, pendingSeries: undefined,
        loggedSeries: [...(retryState.loggedSeries ?? []), {itemId: log.itemId, series: log.series}],
      });
      const measurement = log.duration === undefined ? `Serie ${log.series} · ${loadFormat.format(log.weight)} kg`
        : `${log.name} · ${loadFormat.format(log.duration / 60)} min`;
      setSeriesMessage(`${measurement} · ${destination === 'device' ? 'Salvata sul dispositivo' : 'Registrata nello storico'}`);
      setSeriesDraft(undefined);
    } catch (reason) {
      if (mounted.current && !stale.current) {
        current.current = retryState;
        setSession(retryState);
        setAssignmentRemoved(reason instanceof WorkoutAssignmentRemoved);
        setSeriesError(reason instanceof Error && !(reason instanceof DOMException) ? reason.message : 'Serie da confermare. Riprova.');
      }
    } finally {
      busy.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  async function discardUnavailableSeries() {
    const state = current.current;
    if (!assignmentRemoved || !state?.pendingSeries || busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      const next = {...state, pendingSeries: undefined};
      await checkpoint(next);
      if (!mounted.current) return;
      current.current = next;
      setSession(next);
      setSeriesDraft(undefined);
      setAssignmentRemoved(false);
    } catch (reason) {
      if (mounted.current && !(reason instanceof ChangedWorkoutSession)) {
        setSeriesError('Impossibile aggiornare la sessione salvata su questo dispositivo. Riprova.');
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

  function select(index: number, series: number) {
    const state = current.current;
    const target = items[index];
    if (!state || !target || stale.current || busy.current || state.pending || series < 1 || series > target.sets) return;
    const previous = items[selectedIndex(state)];
    const resetLap = !previous || state.series > previous.sets;
    const next = {...state, itemId: target.id, position: index, exerciseId: target.exerciseId, series};
    if (resetLap) next.previousLap = elapsedWorkout(state, workoutClockNow());
    setSeriesMessage('');
    void saveCheckpoint(next);
  }

  function moveExercise(direction: -1 | 1) {
    const state = current.current;
    if (state) select(selectedIndex(state) + direction, 1);
  }

  function moveSeries(direction: -1 | 1) {
    const state = current.current;
    const index = selectedIndex(state);
    const item = items[index];
    if (!state || !item) return;
    const series = state.series + direction;
    if (series >= 1 && series <= item.sets) {
      select(index, series);
    } else {
      const neighbor = items[index + direction];
      if (neighbor) select(index + direction, direction === 1 ? 1 : neighbor.sets);
    }
  }

  function startSwipe(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'touch') return;
    swipeStart.current = null;
    if (!selected || phase !== 'training' || !event.isPrimary || !(event.target instanceof Element) ||
        event.target.closest('button, a, input, select, textarea, [contenteditable="true"]')) return;
    swipeStart.current = {id: event.pointerId, x: event.clientX, y: event.clientY};
  }

  function endSwipe(event: PointerEvent<HTMLDivElement>) {
    const start = swipeStart.current;
    if (!start || start.id !== event.pointerId) return;
    swipeStart.current = null;
    if (phase !== 'training' || !selected) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const horizontal = Math.abs(dx);
    const vertical = Math.abs(dy);
    if (horizontal >= 44 && horizontal > vertical * 1.25) moveExercise(dx < 0 ? 1 : -1);
    if (vertical >= 44 && vertical > horizontal * 1.25) moveSeries(dy < 0 ? 1 : -1);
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

  const index = selectedIndex(session);
  const item = items[index];
  const series = session?.series ?? 1;
  const selected = !!item && series <= item.sets;
  const warmup = item?.exerciseId === WARMUP_EXERCISE_ID;
  const pendingDuration = session?.pendingSeries?.duration !== undefined;
  const seriesLogged = seriesRecorded(session, item);
  const advanceAfterSave = seriesLogged && !session?.pendingSeries && series < (item?.sets ?? 0);
  const running = session?.runningSince != null;
  const elapsed = session ? elapsedWorkout(session, now) : 0;
  const plannedMinutes = warmup ? warmupMinutes(item.reps) : '';
  const description = item && (warmup ? (plannedMinutes && <p className="training-reps">{loadFormat.format(Number(plannedMinutes))} min</p>)
    : <><p className="training-reps">{item.sets} × {item.reps}</p>
      {item.weight != null && <p className="training-weight">{loadFormat.format(item.weight)} kg</p>}</>);

  if (conflict) return <main className="training-screen"><div className="training-stage">
    <p className="training-error" role="alert">{conflict}</p>
    <button type="button" className="training-start" onClick={onClose}>Torna alla scheda</button>
  </div></main>;
  return <main className="training-screen" data-phase={phase} data-navigation={phase === 'training' && selected ? true : undefined}>
    <div className="training-stage" onPointerDown={startSwipe} onPointerUp={endSwipe} onPointerCancel={() => { swipeStart.current = null; }}>
      <button ref={backButton} type="button" className="training-back" onClick={back}><ArrowLeft size={20}/>
        {phase === 'countdown' ? 'Annulla' : 'Indietro'}
      </button>
      {phase === 'loading' && <p role="status">Apertura allenamento…</p>}
      {phase === 'intro' && <div className="training-intro">
        <h1 ref={heading} tabIndex={-1}>{session ? 'Riprendi ' : 'Avvia '}{title}</h1>
        {selected && <div className="training-preview"><h2>{item.name}</h2>{description}
          {session && <p>{!warmup && `Serie ${series} di ${item.sets} · `}{formatWorkoutTime(elapsed)}</p>}</div>}
        <p>{warmup ? 'Registra la durata del riscaldamento in minuti.' : 'Premi Tempo per registrare il parziale della serie.'}</p>
        {copyDisabled && <p>Salva i tempi del cronometro prima di chiudere questa finestra.</p>}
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
        {!copyDisabled && notificationAvailable() && <button type="button" className="training-notify" aria-pressed={notify} onClick={() => void toggleNotifications()}>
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
        {session.pendingSeries && <button ref={seriesButton} className="training-start" type="button" disabled={saving} onClick={openSeries}>
          {pendingDuration ? 'Riprova salvataggio durata' : 'Riprova salvataggio serie'}
        </button>}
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
          <div className="training-feedback" role="status">
            {seriesMessage && <p className="training-series-message">{seriesMessage}</p>}
            {savedTime && <button ref={savedTimeButton} type="button" className="training-toast" disabled={saving} onClick={() => {
              renameAttempt.current = undefined;
              setRenameError('');
              setRename({lapId: savedTime.lap.id, name: savedTime.lap.label ?? ''});
            }}>
              <span>{savedTime.lap.label ?? `Serie ${savedTime.lap.series}`} · {formatWorkoutTime(savedTime.lap.seconds * 1000, true)}
                {savedTime.destination === 'device' ? ' salvato sul dispositivo' : ' salvato nello storico'}</span>
              <Pencil size={14} aria-hidden="true"/><span className="sr-only">Dai un nome al tempo</span>
            </button>}
          </div>
        </div>
        <div className="training-series" aria-live="polite">{!warmup && `Serie ${series}/${item.sets}`}<small>Esercizio {index + 1}/{items.length}</small></div>
        <nav className="training-nav" aria-label="Navigazione allenamento">
          <button className="training-edge training-edge-left" type="button" aria-label="Esercizio precedente" disabled={index === 0 || saving || !!session.pending} onClick={() => moveExercise(-1)}><ArrowLeft aria-hidden="true"/></button>
          <button className="training-edge training-edge-up" type="button" aria-label="Serie precedente" disabled={(index === 0 && series === 1) || saving || !!session.pending} onClick={() => moveSeries(-1)}><ArrowUp aria-hidden="true"/></button>
          <button className="training-edge training-edge-down" type="button" aria-label="Serie successiva" disabled={(index === items.length - 1 && series === item.sets) || saving || !!session.pending} onClick={() => moveSeries(1)}><ArrowDown aria-hidden="true"/></button>
          <button className="training-edge training-edge-right" type="button" aria-label="Esercizio successivo" disabled={index === items.length - 1 || saving || !!session.pending} onClick={() => moveExercise(1)}><ArrowRight aria-hidden="true"/></button>
        </nav>
        <div className="training-controls">
          <div className="training-buttons">
            <button type="button" className="training-play" disabled={saving} onClick={() => toggle(!running)}>
              {running ? <Pause size={22}/> : <Play size={22}/>} {running ? 'Pausa' : 'Avvia'}
            </button>
            <div className="training-secondary-buttons" data-duration-only={warmup && !session.pending ? true : undefined}>
              <button ref={stopButton} type="button" className="training-stop" disabled={saving} onClick={() => setConfirm(true)}><Square size={18}/> Stop</button>
              <button type="button" disabled={saving || !!session.pending} onClick={reset}><RotateCcw size={18}/> Reset</button>
              {(!warmup || session.pending) && <button type="button" aria-disabled={saving || (!session.pending && elapsed - session.previousLap < 100)} onClick={() => void lap()}>
                <Timer size={18}/> {saving ? 'Salvo…' : session.pending ? 'Riprova' : 'Tempo'}
              </button>}
            </div>
            {(item.logWeight || warmup || session.pendingSeries) && <button ref={seriesButton} type="button" className="training-log-series"
              disabled={saving || (!session.pendingSeries && seriesLogged && (!advanceAfterSave || !!session.pending))}
              onClick={advanceAfterSave ? () => moveSeries(1) : openSeries}>
              {advanceAfterSave ? <ArrowDown size={17} aria-hidden="true"/> : warmup || pendingDuration ? <Timer size={17} aria-hidden="true"/>
                : <Dumbbell size={17} aria-hidden="true"/>}
              {advanceAfterSave ? `Vai alla serie ${series + 1} di ${item.sets}`
                : session.pendingSeries ? (pendingDuration ? 'Riprova salvataggio durata' : 'Riprova salvataggio serie')
                  : warmup ? (seriesLogged ? 'Durata registrata' : 'Registra durata') : seriesLogged ? 'Serie registrata' : 'Registra questa serie'}
            </button>}
          </div>
        </div>
      </>}
      {phase === 'summary' && session && <div className="training-summary">
        <h1 ref={heading} tabIndex={-1}>Allenamento concluso</h1>
        <p>{title} · {formatWorkoutTime(session.elapsed)}</p>
        {session.laps.length ? <ul>{session.laps.map(saved => <li key={saved.id}>
          <div><span>{saved.label ?? saved.name}</span><small>{saved.label && `${saved.name} · `}<span>Serie {saved.series}</span></small></div><b>{formatWorkoutTime(saved.seconds * 1000, true)}</b>
        </li>)}</ul> : <p>Nessun parziale registrato.</p>}
        <button type="button" className="training-start" onClick={back}>Torna alla scheda</button>
      </div>}
      {error && <p className="training-error" role="alert">{error}</p>}
      {notificationMessage && <p className="training-message" role="status">{notificationMessage}</p>}
    </div>
    <Dialog open={!!seriesDraft} onOpenChange={open => {if (!open && !busy.current) setSeriesDraft(undefined);}}>
      <DialogContent className="training-confirm" showCloseButton={false} onCloseAutoFocus={event => {
        event.preventDefault();
        if (seriesButton.current?.disabled) heading.current?.focus();
        else seriesButton.current?.focus();
      }}>
        <DialogHeader>
          <DialogTitle>{seriesDraft && 'duration' in seriesDraft ? 'Registra durata' : 'Registra questa serie'}</DialogTitle>
          <DialogDescription>{session?.pendingSeries?.name ?? item?.name}
            {seriesDraft && 'weight' in seriesDraft && ` · Serie ${session?.pendingSeries?.series ?? series}`}
          </DialogDescription>
        </DialogHeader>
        {seriesDraft && <form className="training-name-form" onSubmit={event => {event.preventDefault(); void saveSeries();}}>
          {'duration' in seriesDraft ? <>
            <label htmlFor="training-series-duration">Durata (minuti)</label>
            <input id="training-series-duration" type="number" inputMode="decimal" step="any" min={0.1} max={1440} required
              readOnly={saving || !!session?.pendingSeries} value={seriesDraft.duration}
              onChange={event => setSeriesDraft({duration: event.target.value})}/>
          </> : <>
            <label htmlFor="training-series-weight">Peso (kg)</label>
            <input id="training-series-weight" type="number" inputMode="decimal" step="any" min={0} max={2000} required
              readOnly={saving || !!session?.pendingSeries} value={seriesDraft.weight}
              onChange={event => setSeriesDraft({...seriesDraft, weight: event.target.value})}/>
            <label htmlFor="training-series-reps">Ripetizioni</label>
            <input id="training-series-reps" type="number" inputMode="numeric" min={1} max={1000} required
              readOnly={saving || !!session?.pendingSeries} value={seriesDraft.reps}
              onChange={event => setSeriesDraft({...seriesDraft, reps: event.target.value})}/>
          </>}
          {seriesError && <p role="alert">{seriesError}</p>}
          <DialogFooter>
            <button type="button" className="btn btn-outline" disabled={saving} onClick={() => setSeriesDraft(undefined)}>Chiudi</button>
            {assignmentRemoved ? <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void discardUnavailableSeries()}>
              Scarta la serie e continua
            </button> : <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Salvo…' : session?.pendingSeries ? 'Riprova' : 'duration' in seriesDraft ? 'Salva durata' : 'Salva serie'}
            </button>}
          </DialogFooter>
        </form>}
      </DialogContent>
    </Dialog>
    <Dialog open={!!rename} onOpenChange={open => { if (!open && !busy.current) setRename(undefined); }}>
      <DialogContent className="training-confirm" showCloseButton={false} onOpenAutoFocus={event => {
        event.preventDefault();
        timeNameInput.current?.focus();
        timeNameInput.current?.select();
      }} onCloseAutoFocus={event => {
        event.preventDefault();
        savedTimeButton.current?.focus();
      }}>
        <DialogHeader>
          <DialogTitle>Dai un nome al tempo</DialogTitle>
          <DialogDescription>Il nome apparirà nello storico dei tempi della scheda.</DialogDescription>
        </DialogHeader>
        <form className="training-name-form" onSubmit={event => {event.preventDefault(); void saveTimeName();}}>
          <label htmlFor="training-time-name">Nome del tempo</label>
          <input ref={timeNameInput} id="training-time-name" value={rename?.name ?? ''} required maxLength={workoutTimeNameLimit} readOnly={saving}
            onChange={event => setRename(current => current && {...current, name: event.target.value})} />
          {renameError && <p role="alert">{renameError}</p>}
          <DialogFooter>
            <button type="button" className="btn btn-outline" disabled={saving} onClick={() => setRename(undefined)}>Annulla</button>
            <button type="submit" className="btn btn-primary" disabled={saving || !rename?.name.trim()}>{saving ? 'Salvo…' : 'Salva nome'}</button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <AlertDialog open={confirm} onOpenChange={setConfirm}>
      <AlertDialogContent className="training-confirm" onCloseAutoFocus={event => {
        if (!completed.current) { event.preventDefault(); stopButton.current?.focus(); }
      }}>
        <AlertDialogHeader>
          <AlertDialogTitle>Terminare l’allenamento?</AlertDialogTitle>
          <AlertDialogDescription>{session?.pendingSeries
            ? 'Il tentativo di salvataggio della serie è ancora da confermare. Le registrazioni già salvate restano nello storico.'
            : session?.pending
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
