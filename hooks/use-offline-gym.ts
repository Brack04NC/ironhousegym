'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import type {GymData} from '@/lib/gym-types';
import {
  forgetOffline, lockOffline, queueOffline, readOffline, resolveOffline,
  saveOfflineSnapshot, syncOffline, type OfflineState,
} from '@/lib/offline-store';

export function useOfflineGym(offlineShell: boolean) {
  const [state, setState] = useState<OfflineState | null>(null);
  const [online, setOnline] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const activeSync = useRef<Promise<OfflineState | null> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const onConnectionChange = () => setOnline(navigator.onLine);
    window.addEventListener('online', onConnectionChange);
    window.addEventListener('offline', onConnectionChange);
    queueMicrotask(() => { if (!cancelled) onConnectionChange(); });
    if (offlineShell) {
      void readOffline()
        .then(result => { if (!cancelled) setState(result); })
        .catch(() => { if (!cancelled) setError('Impossibile leggere i dati salvati sul dispositivo.'); })
        .finally(() => { if (!cancelled) setReady(true); });
    }
    return () => {
      cancelled = true;
      window.removeEventListener('online', onConnectionChange);
      window.removeEventListener('offline', onConnectionChange);
    };
  }, [offlineShell]);

  const snapshot = useCallback(async (data: GymData) => {
    if (!data.member || data.member.id !== data.selectedMember?.id) return;
    try {
      setState(await saveOfflineSnapshot(data));
      setError('');
    } catch {
      setError('Il browser non ha potuto salvare i dati per l’uso offline.');
    }
  }, []);

  const sync = useCallback((ownerId: string) => {
    if (activeSync.current) return activeSync.current;
    setSyncing(true);
    const task = syncOffline(ownerId).then(result => {
      setState(result);
      setError('');
      return result;
    }).catch(async () => {
      // A revoked or expired session may have locked the local profile.
      const result = await readOffline().catch(() => null);
      if (!result || result.ownerId === ownerId) setState(result);
      setError('Sincronizzazione sospesa. Controlla la connessione o accedi di nuovo con lo stesso account.');
      return result;
    }).finally(() => {
      activeSync.current = null;
      setSyncing(false);
    });
    activeSync.current = task;
    return task;
  }, []);

  async function enqueue(ownerId: string, body: Record<string, unknown>) {
    const result = await queueOffline(ownerId, body);
    setState(result.state);
    return result;
  }

  async function resolve(ownerId: string, operationId: string, choice: 'server' | 'copy' | 'local' | 'detach') {
    const result = await resolveOffline(ownerId, operationId, choice);
    setState(result);
    if (navigator.onLine && result.pending) return sync(ownerId);
    return result;
  }

  const suspend = useCallback(async () => {
    setState(null);
    await lockOffline().catch(() => {});
  }, []);

  async function close(ownerId?: string) {
    await activeSync.current?.catch(() => {});
    if (ownerId) await forgetOffline(ownerId);
    await lockOffline();
    setState(null);
  }

  return {state, online, ready, error, syncing, snapshot, sync, enqueue, resolve, close, suspend};
}
