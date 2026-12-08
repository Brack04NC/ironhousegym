'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import type {GymData} from '@/lib/gym-types';
import {
  exportOfflineQueue, forgetOffline, lockOffline, queueOffline, readOffline,
  resolveOffline, saveOfflineSnapshot, setOfflineCopyEnabled, syncOffline, type OfflineState,
} from '@/lib/offline-store';

export function useOfflineGym(offlineShell: boolean, expectedOwner?: string) {
  const [state, setState] = useState<OfflineState | null>(null);
  const [online, setOnline] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [copyEnabled, setCopyEnabled] = useState(false);
  const [pendingRecovery, setPendingRecovery] = useState(0);
  const activeSync = useRef<Promise<OfflineState | null> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const onConnectionChange = () => setOnline(navigator.onLine);
    window.addEventListener('online', onConnectionChange);
    window.addEventListener('offline', onConnectionChange);
    queueMicrotask(() => { if (!cancelled) onConnectionChange(); });
    if (offlineShell) {
      void readOffline(expectedOwner, {verifiedSession: true})
        .then(result => { if (!cancelled) { setState(result); setCopyEnabled(!!result); } })
        .catch(() => { if (!cancelled) setError('Impossibile leggere i dati salvati sul dispositivo.'); })
        .finally(() => { if (!cancelled) setReady(true); });
    }
    return () => {
      cancelled = true;
      window.removeEventListener('online', onConnectionChange);
      window.removeEventListener('offline', onConnectionChange);
    };
  }, [offlineShell, expectedOwner]);

  const snapshot = useCallback(async (data: GymData) => {
    if (!data.member || data.member.id !== data.selectedMember?.id) return;
    try {
      const saved = await saveOfflineSnapshot(data);
      setState(saved.state);
      setCopyEnabled(saved.copyEnabled);
      setPendingRecovery(saved.pendingRecovery);
      setError('');
    } catch {
      setError('Il browser non ha potuto salvare i dati per l’uso offline.');
    }
  }, []);

  const recover = useCallback(async (ownerId: string, signal: AbortSignal) => {
    const saved = await readOffline(ownerId).catch(() => null);
    if (!signal.aborted) { setState(saved); setCopyEnabled(!!saved); }
  }, []);

  async function changeCopy(data: GymData, enabled: boolean, discard = false) {
    if (!data.member || data.member.id !== data.selectedMember?.id) return;
    await activeSync.current?.catch(() => {});
    await setOfflineCopyEnabled(data.member.id, enabled, discard);
    setCopyEnabled(enabled);
    if (enabled) await snapshot(data);
    else { setState(null); setPendingRecovery(0); setError(''); }
  }

  const sync = useCallback((ownerId: string) => {
    if (activeSync.current) return activeSync.current;
    setSyncing(true);
    const task = syncOffline(ownerId).then(result => {
      setState(result);
      setPendingRecovery(previous => previous ? result?.pending ?? 0 : 0);
      setError('');
      return result;
    }).catch(async () => {
      // A revoked or expired session may have locked the local profile.
      const result = await readOffline(ownerId).catch(() => null);
      const recovery = !result ? await exportOfflineQueue(ownerId).catch(() => null) : null;
      if (!recovery?.operations.length) setState(result);
      setError('Sincronizzazione sospesa. Controlla la connessione o accedi di nuovo con lo stesso account.');
      return result;
    }).finally(() => {
      activeSync.current = null;
      setSyncing(false);
    });
    activeSync.current = task;
    return task;
  }, []);

  async function enqueue(ownerId: string, body: Record<string, unknown>, operationId?: string) {
    const result = await queueOffline(ownerId, body, operationId);
    setState(result.state);
    return result;
  }

  async function resolve(ownerId: string, operationId: string, choice: 'server' | 'copy' | 'local' | 'detach') {
    const result = await resolveOffline(ownerId, operationId, choice);
    setState(result);
    setPendingRecovery(previous => previous ? result.pending : 0);
    if (navigator.onLine && result.pending) return sync(ownerId);
    return result;
  }

  const suspend = useCallback(async () => {
    setState(null);
    setPendingRecovery(0);
    setCopyEnabled(false);
    await lockOffline().catch(() => {});
  }, []);

  async function close(ownerId?: string) {
    await activeSync.current?.catch(() => {});
    if (ownerId) await forgetOffline(ownerId);
    await lockOffline();
    setState(null);
    setCopyEnabled(false);
    setPendingRecovery(0);
  }

  return {state, online, ready, error, syncing, copyEnabled, pendingRecovery, changeCopy, exportQueue: exportOfflineQueue,
    recover, snapshot, sync, enqueue, resolve, close, suspend};
}
