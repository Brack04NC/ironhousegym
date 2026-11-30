import { z } from 'zod';
import type { GymData } from './gym-types';
import { acknowledge, deviceState, itemIds, mutationSchema, personalSnapshot, resolveIssue, validateOwnership, workoutId } from './offline-model';
import type { Account, ConflictChoice, Operation, OfflineState } from './offline-model';
export type { OfflineState } from './offline-model';

const storeName = 'athlete';
const activeKey = 'active';
const accountKey = (owner: string) => 'member:' + owner;
const disabledKey = (owner: string) => 'offline-disabled:' + owner;
let connection: Promise<IDBDatabase> | undefined;

function openStore(): Promise<IDBDatabase> {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open('iron-house-workouts', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore(storeName);
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const db = opening.result;
        db.onversionchange = () => { db.close(); connection = undefined; };
        resolve(db);
      };
    }).catch(error => { connection = undefined; throw error; });
  }
  return connection;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T>) {
  const tx = (await openStore()).transaction(storeName, mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Salvataggio sul dispositivo interrotto.'));
  });
  try {
    const value = await run(tx.objectStore(storeName));
    await done;
    return value;
  } catch (error) {
    try { tx.abort(); } catch { /* The transaction may already have finished. */ }
    await done.catch(() => {});
    throw error;
  }
}

class ChangedAccount extends Error {
  constructor() { super('Accedi di nuovo con lo stesso account per sincronizzare i dati del dispositivo.'); }
}

async function current(store: IDBObjectStore, owner?: string): Promise<Account | undefined> {
  const active: string | undefined = await request(store.get(activeKey));
  if (owner && active !== owner) throw new ChangedAccount();
  if (active) return request(store.get(accountKey(active)));
}
async function update<T>(owner: string, change: (account: Account) => T): Promise<T> {
  return transaction('readwrite', async store => {
    const account = await current(store, owner);
    if (!account) throw new ChangedAccount();
    const result = change(account);
    store.put(account, accountKey(owner));
    return result;
  });
}

export function readOffline(expectedOwner?: string): Promise<OfflineState | null> {
  return transaction('readonly', async store => {
    const account = await current(store);
    if (expectedOwner && account?.ownerId !== expectedOwner) return null;
    return account ? deviceState(account) : null;
  });
}

export function offlineCopyEnabled(owner: string): Promise<boolean> {
  return transaction('readonly', async store => !await request(store.get(disabledKey(owner))));
}

export function setOfflineCopyEnabled(owner: string, enabled: boolean): Promise<void> {
  return transaction('readwrite', async store => {
    if (enabled) {
      store.delete(disabledKey(owner));
      return;
    }
    const account: Account | undefined = await request(store.get(accountKey(owner)));
    if (account?.queue.length) throw new Error('Sincronizza o risolvi le modifiche in attesa prima di rimuovere la copia.');
    if (await request(store.get(activeKey)) === owner) store.delete(activeKey);
    store.delete(accountKey(owner));
    store.put(true, disabledKey(owner));
  });
}
export function lockOffline(expectedOwner?: string): Promise<void> {
  return transaction('readwrite', async store => {
    if (!expectedOwner || await request(store.get(activeKey)) === expectedOwner) store.delete(activeKey);
  });
}
export function forgetOffline(owner: string): Promise<void> {
  return transaction('readwrite', async store => {
    if (await request(store.get(activeKey)) === owner) store.delete(activeKey);
    store.delete(accountKey(owner));
  });
}

// Only call with a just-authenticated GET /api/gym response. An admin or a
// signed-out response locks device access without exposing a dormant queue.
export async function saveOfflineSnapshot(data: GymData): Promise<OfflineState | null> {
  const snapshot = personalSnapshot(data);
  if (!snapshot) { await lockOffline(); return null; }
  const owner = snapshot.member!.id;
  return transaction('readwrite', async store => {
    if (await request(store.get(disabledKey(owner)))) {
      store.delete(activeKey);
      return null;
    }
    const saved: Account | undefined = await request(store.get(accountKey(owner)));
    const account: Account = { ownerId: owner, snapshot, queue: saved?.queue ?? [], savedAt: new Date().toISOString() };
    store.put(account, accountKey(owner));
    store.put(owner, activeKey);
    return deviceState(account);
  });
}

export function queueOffline(owner: string, input: Record<string, unknown>) {
  const parsed = mutationSchema.safeParse(input);
  if (!parsed.success) throw new Error('Controlla i dati di scheda e registrazione prima di salvarli sul dispositivo.');
  const op: Operation = {
    operationId: crypto.randomUUID(), createdAt: new Date().toISOString(), body: parsed.data,
  };
  return update(owner, account => {
    validateOwnership(deviceState(account).data, op.body);
    account.queue.push(op);
    return { id: op.body.action === 'workout' ? workoutId(op)! : op.operationId, state: deviceState(account) };
  });
}

async function serverSnapshot(owner: string) {
  const response = await fetch('/api/gym', { credentials: 'same-origin', cache: 'no-store' });
  if (response.status === 401 || response.status === 403) {
    await lockOffline(owner);
    throw new ChangedAccount();
  }
  if (!response.ok) throw new Error('Il server non è disponibile. I dati in attesa sono sul dispositivo.');
  const snapshot = personalSnapshot(await response.json() as GymData);
  if (!snapshot || snapshot.member!.id !== owner) {
    await lockOffline(owner);
    throw new ChangedAccount();
  }
  return snapshot;
}

function nextOperation(account: Account): Operation | undefined {
  // Keep dependent operations behind their rejected workout. Unrelated
  // workouts and standalone logs can still advance.
  const blocked = new Set<string>();
  for (const op of account.queue) {
    const id = workoutId(op);
    if (op.error && op.body.action === 'workout' && id) blocked.add(id);
    if (!op.error && (!id || !blocked.has(id))) return op;
  }
}

async function drain(owner: string): Promise<OfflineState | null> {
  const snapshot = await serverSnapshot(owner);
  await update(owner, account => {
    account.snapshot = snapshot;
    account.savedAt = new Date().toISOString();
  });
  for (;;) {
    const op = await transaction('readonly', async store => {
      const account = await current(store, owner);
      return account ? nextOperation(account) : undefined;
    });
    if (!op) return transaction('readonly', async store => {
      const account = await current(store, owner);
      return account ? deviceState(account) : null;
    });
    const response = await fetch('/api/gym', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...op.body, operationId: op.operationId, expectedMemberId: owner }),
    });
    const raw = await response.json();
    const failure = z.object({code: z.string().optional(), error: z.string().optional()}).safeParse(raw);
    if (response.status === 401 || failure.data?.code === 'account_changed') {
      await lockOffline(owner);
      throw new ChangedAccount();
    }
    if (response.status >= 500 || response.status === 429) {
      throw new Error('Sincronizzazione rinviata. I dati sono salvati sul dispositivo.');
    }
    if (!response.ok) {
      // Refresh the server version before offering a conflict choice. If this
      // GET fails, the operation remains untouched and can be retried safely.
      const latest = response.status === 409 ? await serverSnapshot(owner) : undefined;
      await update(owner, account => {
        if (latest) account.snapshot = latest;
        const pending = account.queue.find(o => o.operationId === op.operationId);
        if (pending) pending.error = { message: failure.data?.error || 'Il server ha rifiutato la modifica.', status: response.status };
      });
      continue;
    }
    const ids = itemIds(op);
    const receipt = z.object({
      ok: z.literal(true), id: z.string(), version: z.number().int().positive().optional(), itemIds: z.array(z.string()).optional(),
    }).safeParse(raw);
    if (!receipt.success || (op.body.action === 'workout' &&
      (!receipt.data.version || receipt.data.itemIds?.length !== ids.length))) {
      throw new Error('Conferma del server incompleta. La modifica resta in attesa.');
    }
    const result = receipt.data;
    // Store the receipt's real identifiers and dequeue atomically. If the
    // browser closes before commit, replay sends the same operationId and body.
    await update(owner, account => {
      acknowledge(account, op, result);
    });
  }
}

const inFlight = new Map<string, Promise<OfflineState | null>>();
export function syncOffline(owner: string) {
  const pending = inFlight.get(owner);
  if (pending) return pending;
  const work = (async () => typeof navigator.locks?.request === 'function'
    ? navigator.locks.request('iron-house-sync:' + owner, () => drain(owner))
    : drain(owner))();
  inFlight.set(owner, work);
  return work.finally(() => { inFlight.delete(owner); });
}

export function resolveOffline(owner: string, operationId: string, choice: ConflictChoice) {
  return update(owner, account => resolveIssue(account, operationId, choice));
}
