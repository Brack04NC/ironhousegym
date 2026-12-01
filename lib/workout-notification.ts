import {elapsedWorkout, formatWorkoutTime, workoutClockNow, type WorkoutSession} from './workout-session';

import {workerSupports} from './push-browser';

const TAG = 'iron-house-training';
let pending = Promise.resolve();

function serialize<T>(task: () => Promise<T>) {
  const operation = pending.then(task);
  pending = operation.then(() => {}, () => {});
  return operation;
}

export function notificationAvailable() {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator &&
    typeof ServiceWorkerRegistration.prototype.showNotification === 'function';
}

export function showWorkoutNotification(workoutId: string, session: WorkoutSession, create = false) {
  return serialize(() => publish(workoutId, session, create));
}

async function publish(workoutId: string, session: WorkoutSession, create: boolean) {
  if (!session.notifications || !notificationAvailable() || Notification.permission !== 'granted') return false;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration?.active || !await workerSupports(registration.active,'CHECK_WORKOUT_NOTIFICATIONS')) return false;
  const open = await registration.getNotifications({tag: TAG});
  if (!create && !open.some(n => n.data?.sessionId === session.id)) return false;
  const running = session.runningSince !== null;
  const actions = [
    {action: running ? 'pause' : 'resume', title: running ? 'Pausa' : 'Avvia'},
    {action: 'lap', title: 'Tempo'},
    {action: 'stop', title: 'Stop'},
  ];
  const limit = (Notification as typeof Notification & {maxActions?: number}).maxActions;
  const options = {
    tag: TAG,
    silent: true,
    body: (running ? 'In corso' : 'In pausa') + ' · ' + formatWorkoutTime(elapsedWorkout(session, workoutClockNow())) + (running ? ' all’ultimo aggiornamento' : ''),
    icon: '/icon-192.png',
    data: {sessionId: session.id, workoutId},
    actions: actions.slice(0, limit ?? 0),
  };
  await registration.showNotification('Cronometro Iron House', options);
  return true;
}

export function closeWorkoutNotification(sessionId?: string) {
  return serialize(() => close(sessionId));
}

async function close(sessionId?: string) {
  if (!notificationAvailable()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  for (const notification of await registration?.getNotifications({tag: TAG}) ?? []) {
    if (!sessionId || notification.data?.sessionId === sessionId) notification.close();
  }
}
