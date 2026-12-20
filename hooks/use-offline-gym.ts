'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import type {GymData} from '@/lib/gym-types';
import {
  ChangedAccount, exportOfflineQueue, forgetOffline, lockOffline, OfflineAccessBlocked, quarantineBlockedAccess, queueOffline, readBlockedOfflineAccess, readOffline,
  resolveOffline, saveOfflineSnapshot, setOfflineCopyEnabled, syncOffline, type OfflineState,
} from '@/lib/offline-store';

export function useOfflineGym(offlineShell: boolean, expectedOwner: string | undefined, initiallyBlocked: boolean, onExpired: () => void) {
  const [state, setState] = useState<OfflineState | null>(null);
  const [online, setOnline] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [copyEnabled, setCopyEnabled] = useState(false);
  const [pendingRecovery, setPendingRecovery] = useState(0);
  const [accessBlocked, setAccessBlocked] = useState(initiallyBlocked);
  const activeSync = useRef<Promise<OfflineState | null> | null>(null);
  const owner = useRef(expectedOwner);
  const accessCheck = useRef({blockedAt: 0, verifiedAt: 0});
  const accessChannel = useRef<BroadcastChannel>(undefined);
  const [session] = useState(() => new AbortController());

  const suspend = useCallback(async (ownerId?: string) => {
    session.abort();
    setState(null);
    setPendingRecovery(0);
    setCopyEnabled(false);
    await lockOffline(ownerId).catch(() => {});
  }, [session]);

  const expireSession = useCallback(() => {
    if (accessCheck.current.blockedAt || session.signal.aborted) return;
    // Drop access to this profile, keeping its queue for a new authenticated read.
    void suspend(owner.current);
    onExpired();
  }, [onExpired, session, suspend]);

  const markBlocked = useCallback((detectedAt: number) => {
    if (detectedAt < accessCheck.current.verifiedAt) return;
    accessCheck.current.blockedAt = Math.max(accessCheck.current.blockedAt, detectedAt);
    setAccessBlocked(true);
    setState(null);
    setPendingRecovery(0);
    setCopyEnabled(false);
    setError('');
  }, []);

  const blockAccess = useCallback(async (ownerId = owner.current, detectedAt = Date.now()) => {
    if (detectedAt < accessCheck.current.verifiedAt) return;
    markBlocked(detectedAt);
    if (!ownerId) {
      await lockOffline().catch(() => {});
      return;
    }
    await quarantineBlockedAccess(ownerId, detectedAt, owner.current).catch(() => {});
    accessChannel.current?.postMessage({ownerId, detectedAt});
  }, [markBlocked]);

  useEffect(() => {
    let cancelled = false;
    owner.current = expectedOwner;
    const onConnectionChange = () => setOnline(navigator.onLine);
    window.addEventListener('online', onConnectionChange);
    window.addEventListener('offline', onConnectionChange);
    queueMicrotask(() => { if (!cancelled) onConnectionChange(); });
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('iron-house-app-access');
      channel.onmessage = ({data}) => {
        if (data && data.ownerId === owner.current && typeof data.detectedAt === 'number' && Number.isFinite(data.detectedAt)) {
          markBlocked(data.detectedAt);
        }
      };
      accessChannel.current = channel;
    }
    if (initiallyBlocked) {
      void blockAccess(expectedOwner);
    } else if (offlineShell) {
      void readOffline(expectedOwner, {verifiedSession: true})
        .then(result => {
          if (cancelled || accessCheck.current.blockedAt) return;
          if (result) owner.current = result.ownerId;
          setState(result);
          setCopyEnabled(!!result);
        })
        .catch(() => { if (!cancelled) setError('Impossibile leggere i dati salvati sul dispositivo.'); })
        .finally(() => { if (!cancelled) setReady(true); });
    }
    if (!initiallyBlocked && expectedOwner) {
      void readBlockedOfflineAccess(expectedOwner)
        .then(detectedAt => { if (!cancelled && detectedAt !== undefined) markBlocked(detectedAt); })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
      window.removeEventListener('online', onConnectionChange);
      window.removeEventListener('offline', onConnectionChange);
      accessChannel.current?.close();
      accessChannel.current = undefined;
    };
  }, [offlineShell, expectedOwner, initiallyBlocked, blockAccess, markBlocked]);

  const snapshot = useCallback(async (data: GymData, verifiedAt?: number) => {
    if (session.signal.aborted) return false;
    if (!data.member || data.member.id !== data.selectedMember?.id) return;
    owner.current = data.member.id;
    try {
      const saved = await saveOfflineSnapshot(data, verifiedAt, session.signal);
      if (session.signal.aborted) return false;
      if (saved.accessBlocked) {
        const detectedAt = await readBlockedOfflineAccess(data.member.id);
        if (detectedAt !== undefined) markBlocked(detectedAt);
        return false;
      }
      if (accessCheck.current.blockedAt && (verifiedAt === undefined || verifiedAt <= accessCheck.current.blockedAt)) return false;
      if (verifiedAt !== undefined) {
        accessCheck.current = {blockedAt: 0, verifiedAt};
        setAccessBlocked(false);
      }
      setState(saved.state);
      setCopyEnabled(saved.copyEnabled);
      setPendingRecovery(saved.pendingRecovery);
      setError('');
      return true;
    } catch {
      if (!accessCheck.current.blockedAt) {
        setError('Il browser non ha potuto salvare i dati per l’uso offline.');
      }
    }
  }, [markBlocked, session]);

  const recover = useCallback(async (ownerId: string, signal: AbortSignal) => {
    const blockedAt = await readBlockedOfflineAccess(ownerId).catch(() => undefined);
    if (blockedAt !== undefined && !signal.aborted) markBlocked(blockedAt);
    const saved = await readOffline(ownerId).catch(() => null);
    if (!signal.aborted && !accessCheck.current.blockedAt) {
      owner.current = ownerId;
      setState(saved);
      setCopyEnabled(!!saved);
    }
  }, [markBlocked]);

  async function changeCopy(data: GymData, enabled: boolean, discard = false) {
    if (!data.member || data.member.id !== data.selectedMember?.id) return;
    await activeSync.current?.catch(() => {});
    if (session.signal.aborted) return;
    await setOfflineCopyEnabled(data.member.id, enabled, discard);
    setCopyEnabled(enabled);
    if (enabled) await snapshot(data);
    else { setState(null); setPendingRecovery(0); setError(''); }
  }

  const sync = useCallback((ownerId: string) => {
    if (activeSync.current) return activeSync.current;
    if (accessCheck.current.blockedAt || session.signal.aborted) return Promise.resolve(null);
    setSyncing(true);
    const task = syncOffline(ownerId).then(result => {
      if (accessCheck.current.blockedAt || session.signal.aborted) return null;
      setState(result);
      setPendingRecovery(previous => previous ? result?.pending ?? 0 : 0);
      setError('');
      return result;
    }).catch(async reason => {
      if (reason instanceof OfflineAccessBlocked) {
        await blockAccess(reason.ownerId ?? ownerId, reason.detectedAt);
        return null;
      }
      if (reason instanceof ChangedAccount) {
        expireSession();
        return null;
      }
      const result = await readOffline(ownerId).catch(() => null);
      const recovery = !result ? await exportOfflineQueue(ownerId).catch(() => null) : null;
      if (!accessCheck.current.blockedAt) {
        if (!recovery?.operations.length) setState(result);
        setError('Sincronizzazione sospesa. Controlla la connessione o accedi di nuovo con lo stesso account.');
      }
      return result;
    }).finally(() => {
      activeSync.current = null;
      setSyncing(false);
    });
    activeSync.current = task;
    return task;
  }, [blockAccess, expireSession, session]);

  async function enqueue(ownerId: string, body: Record<string, unknown>, operationId?: string) {
    const result = await queueOffline(ownerId, body, operationId).catch(reason => {
      if (reason instanceof ChangedAccount) expireSession();
      throw reason;
    });
    if (!accessCheck.current.blockedAt) setState(result.state);
    return result;
  }

  async function resolve(ownerId: string, operationId: string, choice: 'server' | 'copy' | 'local' | 'detach') {
    const result = await resolveOffline(ownerId, operationId, choice).catch(reason => {
      if (reason instanceof OfflineAccessBlocked) void blockAccess(reason.ownerId ?? ownerId, reason.detectedAt);
      if (reason instanceof ChangedAccount) expireSession();
      throw reason;
    });
    if (accessCheck.current.blockedAt) return null;
    setState(result);
    setPendingRecovery(previous => previous ? result.pending : 0);
    if (navigator.onLine && result.pending) return sync(ownerId);
    return result;
  }

  async function close(ownerId?: string) {
    await activeSync.current?.catch(() => {});
    if (ownerId) await forgetOffline(ownerId);
    await lockOffline();
    setState(null);
    setCopyEnabled(false);
    setPendingRecovery(0);
  }

  return {state, online, ready, error, syncing, copyEnabled, pendingRecovery, accessBlocked, blockAccess,
    changeCopy, exportQueue: exportOfflineQueue, recover, snapshot, sync, enqueue, resolve, close, suspend, expireSession};
}
