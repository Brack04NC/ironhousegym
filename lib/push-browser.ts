export async function pushApi<T>(body?: Record<string, unknown>): Promise<T> {
  const response = await fetch('/api/push', body ? {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body), cache: 'no-store',
  } : {cache: 'no-store'});
  const data = await response.json() as {error?: string};
  if (!response.ok) throw new Error(data.error || 'Impossibile aggiornare le notifiche.');
  return data as T;
}

export function workerSupports(worker: ServiceWorker, type: 'CHECK_REMINDER_PUSH' | 'CHECK_WORKOUT_NOTIFICATIONS' | 'CHECK_INVITE_REQUEST_PUSH' | 'CHECK_WORKOUT_REMINDER_PUSH' | 'CHECK_GYM_ANNOUNCEMENT_PUSH') {
  return new Promise<boolean>(resolve => {
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => {
      channel.port1.close();
      resolve(false);
    }, 750);
    channel.port1.onmessage = event => {
      window.clearTimeout(timeout);
      channel.port1.close();
      resolve(event.data === true);
    };
    try {
      worker.postMessage({type}, [channel.port2]);
    } catch {
      window.clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
      resolve(false);
    }
  });
}

export function pushKey(value: string) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')), char => char.charCodeAt(0));
}

export async function clearDeviceReminders() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return;
  for (const notification of await registration.getNotifications()) {
    if (notification.tag.startsWith('iron-reminder-')) notification.close();
  }
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) await subscription.unsubscribe();
}
