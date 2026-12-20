import {calendarExceptionSchema} from './workout-calendar';
import {assertCompleteSnapshot,matchesOccurrenceReceipt,reconcileLegacyQueue} from './offline-model';
import { z } from './validation.mjs';
import {isWorkoutSeriesRegistration} from './gym-types';
import type { GymData } from './gym-types';
import {remapWorkoutSession, workoutItemKey, workoutLapEntryId, workoutSeriesEntryId, workoutSeriesMutation, type WorkoutSession} from './workout-session';
import { acknowledge, deviceState, itemIds, matchesAnnotationReceipt, mutationSchema, nextOperation, personalSnapshot, resolveIssue, validateOwnership, workoutId } from './offline-model';
import {workoutScheduleSchema} from './workout-schedule';
import {isPersonalGoalChange,personalGoalReceiptSchema} from './training-insights';
import type { Account, ConflictChoice, Operation, OfflineState } from './offline-model';
export type { OfflineState } from './offline-model';

const storeName = 'athlete';
const activeKey = 'active';
const recoveryOwnerKey = 'offline-recovery-owner';
const accountKey = (owner: string) => 'member:' + owner;
const blockedKey = (owner: string) => 'app-access-blocked:' + owner;
const disabledKey = (owner: string) => 'offline-disabled:' + owner;
const preferenceKey = (owner: string) => 'offline-device:' + owner;
const migrationKey = 'offline-device-choice-v1';
const copyMaxAge = 7 * 24 * 60 * 60 * 1000;
const responseFailure = z.object({code: z.string().optional(), error: z.string().optional(), memberId: z.string().optional()});
let connection: Promise<IDBDatabase> | undefined;
let migration: Promise<void> | undefined;

type StoredAccount = Omit<Account, 'snapshot'> & {snapshot?: GymData};
export type OfflineCopy = {copyEnabled: boolean; state: OfflineState | null; pendingRecovery: number; accessBlocked?: boolean};

export class OfflineAccessBlocked extends Error {
  constructor(readonly ownerId?: string, readonly detectedAt = Date.now()) {
    super('L’accesso alla WebApp è bloccato. Contatta la segreteria.');
  }
}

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

const workoutSessionPrefix = (owner: string) => 'training:' + owner + ':';
const workoutSessionKey = (owner: string, workoutId: string) => workoutSessionPrefix(owner) + workoutId;
const workoutSessionRange = (owner: string) => {
  const prefix = workoutSessionPrefix(owner);
  return IDBKeyRange.bound(prefix, prefix + '\uffff');
};
const workoutGenerationKey = (owner: string) => 'training-generation:' + owner;
type SavedSession = WorkoutSession & {revision?: number};
export type SessionVersion = {generation: number; revision: number; sessionId?: string};

export class ChangedWorkoutSession extends Error {
  constructor() { super('La sessione è stata aggiornata o rimossa in un’altra finestra. Torna alla scheda per vedere lo stato attuale.'); }
}

export function readWorkoutSession(owner: string, workoutId: string): Promise<WorkoutSession | undefined> {
  return readWorkoutCheckpoint(owner, workoutId).then(({session}) => session);
}

export async function readWorkoutCheckpoint(owner: string, workoutId: string) {
  await migrateDeviceChoices();
  return transaction('readonly', async store => {
    const [saved, generation, enabled] = await Promise.all([
      request<SavedSession | undefined>(store.get(workoutSessionKey(owner, workoutId))),
      request<number | undefined>(store.get(workoutGenerationKey(owner))),
      copyEnabled(store, owner),
    ]);
    const session = enabled ? saved : undefined;
    return {session, copyDisabled: !enabled, version: {generation: generation ?? 0, revision: session?.revision ?? 0, sessionId: session?.id}};
  });
}

// A reopened, removed or concurrently updated session cannot be replaced by an old tab.
export function writeWorkoutCheckpoint(owner: string, workoutId: string, expected: SessionVersion, session?: WorkoutSession): Promise<SessionVersion> {
  return transaction('readwrite', async store => {
    if (!await copyEnabled(store, owner)) throw new ChangedWorkoutSession();
    const key = workoutSessionKey(owner, workoutId);
    const [saved, generation] = await Promise.all([
      request<SavedSession | undefined>(store.get(key)),
      request<number | undefined>(store.get(workoutGenerationKey(owner))),
    ]);
    if ((generation ?? 0) !== expected.generation || saved?.id !== expected.sessionId ||
        (saved?.revision ?? 0) !== expected.revision || (saved && session && saved.id !== session.id)) throw new ChangedWorkoutSession();
    if (!session) {
      store.delete(key);
      return {generation: expected.generation, revision: 0};
    }
    const revision = expected.revision + 1;
    // A write from a screen opened offline can arrive after the workout receipt.
    if (session.itemId.startsWith('device-') || session.planItems?.some(item => item.id.startsWith('device-'))) {
      const account = await request<StoredAccount | undefined>(store.get(accountKey(owner)));
      session = remapWorkoutSession(session, workoutId, account?.itemAliases);
    }
    store.put({...session, revision}, key);
    return {generation: expected.generation, revision, sessionId: session.id};
  });
}

async function clearWorkoutSessions(store: IDBObjectStore, owner: string) {
  const generation = await request<number | undefined>(store.get(workoutGenerationKey(owner)));
  store.put((generation ?? 0) + 1, workoutGenerationKey(owner));
  store.delete(workoutSessionRange(owner));
}

async function copyEnabled(store: IDBObjectStore, owner: string) {
  return await request(store.get(preferenceKey(owner))) === 'personal' &&
    !await request(store.get(disabledKey(owner))) && await request(store.get(blockedKey(owner))) === undefined;
}

function recordsIn(prefix: string) {
  return IDBKeyRange.bound(prefix, prefix + '\uffff');
}

// Old clients have no device choice. Remove their copies while preserving
// operation IDs, ordering and any lap whose confirmation was interrupted.
function migrateDeviceChoices(): Promise<void> {
  migration ??= transaction('readwrite', async store => {
    if (await request(store.get(migrationKey))) return;
    const accountKeys = await request(store.getAllKeys(recordsIn('member:')));
    const sessionKeys = await request(store.getAllKeys(recordsIn('training:')));
    const owners = new Set(accountKeys.map(key => String(key).slice('member:'.length)));
    for (const key of sessionKeys) owners.add(String(key).split(':')[1]);
    for (const owner of owners) {
      if (await copyEnabled(store, owner)) continue;
      await quarantine(store, owner);
      // Clients still open on the previous build understand this opt-out key.
      store.put(true, disabledKey(owner));
    }
    store.put(true, migrationKey);
  }).catch(error => { migration = undefined; throw error; });
  return migration;
}

async function quarantine(store: IDBObjectStore, owner: string) {
  const saved = await request<StoredAccount | undefined>(store.get(accountKey(owner)));
  const queue = saved?.queue ?? [];
  const sessionKeys = await request(store.getAllKeys(workoutSessionRange(owner)));
  for (const key of sessionKeys) {
    const session = await request<SavedSession | undefined>(store.get(key));
    const workout = String(key).slice(workoutSessionPrefix(owner).length);
    const resolveItem = (itemId: string) => workoutItemKey(itemId, workout, saved?.itemAliases);
    const recover = (operationId: string, confirmedId: string, input: unknown) => {
      if (queue.some(op => op.operationId === operationId) ||
          saved?.snapshot?.entries.some(entry => entry.id === confirmedId)) return;
      const body = mutationSchema.safeParse(input);
      if (body.success) queue.push({operationId, body: body.data, createdAt: new Date().toISOString()});
    };
    const lap = session?.pending;
    if (lap) recover(lap.id, workoutLapEntryId(owner, lap.id), {
      action: 'entry', kind: 'timed_set', workoutId: workout, exerciseId: lap.exerciseId,
      itemId: resolveItem(lap.itemId), seriesNumber: lap.series,
      sessionId: lap.sessionId, step: lap.step,
      duration: lap.seconds, weight: 0, reps: 1, sets: 1, note: '', date: lap.date,
    });
    const series = session?.pendingSeries;
    if (series) recover(series.id, workoutSeriesEntryId(owner, series.id),
      workoutSeriesMutation(series, workout, resolveItem(series.itemId)));
  }
  if (queue.length) store.put({ownerId: owner, queue, itemAliases: saved?.itemAliases} satisfies StoredAccount, accountKey(owner));
  else store.delete(accountKey(owner));
  if (sessionKeys.length) await clearWorkoutSessions(store, owner);
  await lockOwners(store, owner);
}

export async function quarantineBlockedAccess(owner: string, detectedAt = Date.now(), previousOwner?: string): Promise<void> {
  await migrateDeviceChoices();
  return transaction('readwrite', async store => {
    if (previousOwner && previousOwner !== owner) await lockOwners(store, previousOwner);
    const previous = await request<number | undefined>(store.get(blockedKey(owner)));
    if (previous !== undefined && previous >= detectedAt) return;
    await quarantine(store, owner);
    store.put(detectedAt, blockedKey(owner));
  });
}

async function rejectBlockedAccess(owner: string, blockedOwner = owner): Promise<never> {
  const reason = new OfflineAccessBlocked(blockedOwner);
  await quarantineBlockedAccess(blockedOwner, reason.detectedAt, owner).catch(() => {});
  throw reason;
}

export function readBlockedOfflineAccess(owner: string): Promise<number | undefined> {
  return transaction('readonly', store => request(store.get(blockedKey(owner))));
}

export function removeWorkoutSessions(owner: string): Promise<void> {
  return transaction('readwrite', store => clearWorkoutSessions(store, owner));
}

export class ChangedAccount extends Error {
  constructor() { super('Accedi di nuovo con lo stesso account per sincronizzare i dati del dispositivo.'); }
}

async function current(store: IDBObjectStore, owner?: string): Promise<StoredAccount | undefined> {
  const active: string | undefined = await request(store.get(activeKey));
  if (!owner) return active ? request(store.get(accountKey(active))) : undefined;
  if (active !== owner && await request(store.get(recoveryOwnerKey)) !== owner) throw new ChangedAccount();
  return request(store.get(accountKey(owner)));
}

async function lockOwners(store: IDBObjectStore, owner?: string) {
  for (const key of [activeKey, recoveryOwnerKey]) {
    if (!owner || await request(store.get(key)) === owner) store.delete(key);
  }
}
async function update<T>(owner: string, change: (account: Account, store: IDBObjectStore) => T | Promise<T>,
  verifiedSnapshot?: GymData, requireCopy = false): Promise<T> {
  return transaction('readwrite', async store => {
    const saved = await current(store, owner);
    const enabled = await copyEnabled(store, owner);
    const snapshot = saved?.snapshot ?? verifiedSnapshot;
    if (!saved || !snapshot || (requireCopy && !enabled)) throw new ChangedAccount();
    const account: Account = {...saved, snapshot};
    const result = await change(account, store);
    if (enabled) store.put(account, accountKey(owner));
    else if (account.queue.length) store.put({ownerId: owner, queue: account.queue, itemAliases: account.itemAliases} satisfies StoredAccount, accountKey(owner));
    else store.delete(accountKey(owner));
    return result;
  });
}

export async function readOffline(expectedOwner?: string, {verifiedSession = false} = {}): Promise<OfflineState | null> {
  await migrateDeviceChoices();
  return transaction('readwrite', async store => {
    const account = await current(store);
    if (expectedOwner && account?.ownerId !== expectedOwner) {
      // A fresh server identity may close the previous athlete's local access.
      // An old tab recovering from a network error cannot invalidate another tab.
      if (verifiedSession && account) await quarantine(store, account.ownerId);
      return null;
    }
    if (!account?.snapshot) return null;
    const {snapshot, ownerId} = account;
    if (!await copyEnabled(store, ownerId) || !account.savedAt || !(Date.now() - Date.parse(account.savedAt) < copyMaxAge)) {
      await quarantine(store, ownerId);
      return null;
    }
    return deviceState({...account, snapshot});
  });
}

export async function setOfflineCopyEnabled(owner: string, enabled: boolean, discard = false): Promise<void> {
  await migrateDeviceChoices();
  return withSyncLock(owner, () => transaction('readwrite', async store => {
    if (await request(store.get(blockedKey(owner))) !== undefined) throw new OfflineAccessBlocked();
    if (enabled) {
      store.put('personal', preferenceKey(owner));
      store.delete(disabledKey(owner));
      return;
    }
    const account = await request<StoredAccount | undefined>(store.get(accountKey(owner)));
    if (account?.queue.length && !discard) throw new Error('Sincronizza o risolvi le modifiche in attesa prima di rimuovere la copia.');
    const sessions = await request<SavedSession[]>(store.getAll(workoutSessionRange(owner)));
    if (!discard && sessions.some(session => !!session.pending)) throw new Error('Hai un parziale in attesa. Riprova dalla scheda o termina la sessione prima di rimuovere la copia.');
    if (!discard && sessions.some(session => session.pendingSeries)) throw new Error('Hai una serie in attesa. Riprova dalla scheda o termina la sessione prima di rimuovere la copia.');
    await lockOwners(store, owner);
    await clearWorkoutSessions(store, owner);
    store.delete(accountKey(owner));
    store.put('shared', preferenceKey(owner));
    store.put(true, disabledKey(owner));
  }));
}
export async function lockOffline(expectedOwner?: string): Promise<void> {
  await migrateDeviceChoices();
  return transaction('readwrite', store => lockOwners(store, expectedOwner));
}
export function forgetOffline(owner: string): Promise<void> {
  return transaction('readwrite', async store => {
    await lockOwners(store, owner);
    if (await request(store.get(blockedKey(owner))) === undefined) store.delete(accountKey(owner));
  });
}

// Only call with a just-authenticated GET /api/gym response. An admin or a
// signed-out response locks device access without exposing a dormant queue.
export async function saveOfflineSnapshot(data: GymData, verifiedAt?: number, session?: AbortSignal): Promise<OfflineCopy> {
  await migrateDeviceChoices();
  session?.throwIfAborted();
  if (data.member?.app_access_blocked) {
    await quarantineBlockedAccess(data.member.id);
    return {copyEnabled: false, state: null, pendingRecovery: 0, accessBlocked: true};
  }
  const snapshot = personalSnapshot(data);
  if (!snapshot) { await lockOffline(); return {copyEnabled: false, state: null, pendingRecovery: 0}; }
  assertCompleteSnapshot(snapshot);
  const owner = snapshot.member!.id;
  return transaction('readwrite', async store => {
    session?.throwIfAborted();
    const blockedAt = await request<number | undefined>(store.get(blockedKey(owner)));
    if (blockedAt !== undefined) {
      // Only a new authenticated server read can reopen a quarantined copy.
      if (verifiedAt === undefined || verifiedAt <= blockedAt) {
        return {copyEnabled: false, state: null, pendingRecovery: 0, accessBlocked: true};
      }
      store.delete(blockedKey(owner));
    }
    const enabled = await copyEnabled(store, owner);
    if (!enabled) {
      await quarantine(store, owner);
      const saved = await request<StoredAccount | undefined>(store.get(accountKey(owner)));
      store.delete(activeKey);
      store.delete(recoveryOwnerKey);
      store.put(true, disabledKey(owner));
      if (saved?.queue.length) store.put(owner, recoveryOwnerKey);
      return {copyEnabled: false, state: saved ? deviceState({...saved, snapshot}) : null, pendingRecovery: saved?.queue.length ?? 0};
    }
    const saved = await request<StoredAccount | undefined>(store.get(accountKey(owner)));
    const account: Account = {
      ownerId: owner, snapshot, queue: saved?.queue ?? [], itemAliases: saved?.itemAliases,
      savedAt: new Date(verifiedAt ?? Date.now()).toISOString(), lastSyncAt:saved?.lastSyncAt,
    };
    store.put(account, accountKey(owner));
    store.put(owner, activeKey);
    store.delete(recoveryOwnerKey);
    return {copyEnabled: true, state: deviceState(account), pendingRecovery: 0};
  });
}

export async function exportOfflineQueue(owner: string) {
  return transaction('readonly', async store => {
    const saved = await current(store, owner);
    return {version: 1, exportedAt: new Date().toISOString(), operations: saved?.queue ?? []};
  });
}

export function queueOffline(owner: string, input: Record<string, unknown>, operationId?: string) {
  const parsed = mutationSchema.safeParse(input);
  if (!parsed.success) throw new Error('Controlla i dati di scheda e registrazione prima di salvarli sul dispositivo.');
  const op: Operation = {
    operationId: operationId ?? crypto.randomUUID(), createdAt: new Date().toISOString(), body: parsed.data,
  };
  const series = parsed.data.action === 'entry' && isWorkoutSeriesRegistration(parsed.data)
    ? parsed.data : undefined;
  const seriesId = series && workoutSeriesEntryId(owner, op.operationId);
  return update(owner, account => {
    if (op.body.action === 'session-start' || op.body.action === 'session-finish') {
      const body = op.body;
      const saved = account.snapshot.trainingSessions?.find(session => session.id === body.sessionId);
      if (saved && (body.action === 'session-start'
        ? saved.workoutId === body.workoutId && saved.workoutVersion === body.workoutVersion && saved.startedAt === body.startedAt && saved.occurrenceDate === (body.occurrenceDate ?? null)
        : saved.finishedAt === body.finishedAt)) {
        return {id: body.sessionId, state: deviceState(account)};
      }
    }
    if ((op.body.action === 'annotation' || op.body.action === 'entry') && op.body.itemId && op.body.workoutId) {
      op.body.itemId = workoutItemKey(op.body.itemId, op.body.workoutId, account.itemAliases);
    }
    if (op.body.action === 'session-start') {
      for (const choice of op.body.equipmentChoices ?? []) {
        choice.itemId = workoutItemKey(choice.itemId, op.body.workoutId, account.itemAliases);
      }
    }
    if (operationId && op.body.action === 'entry' && op.body.kind === 'timed_set') {
      const confirmedId = workoutLapEntryId(owner, operationId);
      const entry = account.snapshot.entries.find(entry => entry.id === confirmedId);
      if (entry) {
        if (entry.kind !== 'timed_set' || entry.workout_id !== op.body.workoutId || entry.workout_item_id !== op.body.itemId ||
            entry.exercise_id !== op.body.exerciseId || entry.series_number !== op.body.seriesNumber ||
            entry.duration !== op.body.duration || entry.performed_at !== op.body.date ||
            (entry.session_id ?? undefined) !== op.body.sessionId || (entry.series_step ?? 0) !== (op.body.step ?? 0)) {
          throw new Error('Questo identificativo è già associato a un’altra registrazione.');
        }
        return {id: confirmedId, state: deviceState(account)};
      }
    }
    if (series && seriesId) {
      const entry = account.snapshot.entries.find(entry => entry.id === seriesId);
      if (entry) {
        if (entry.kind !== series.kind || entry.workout_id !== series.workoutId || entry.workout_item_id !== series.itemId ||
            entry.exercise_id !== series.exerciseId || entry.series_number !== series.seriesNumber ||
            entry.weight !== series.weight || entry.reps !== series.reps || entry.performed_at !== series.date ||
            (entry.session_id ?? undefined) !== series.sessionId || (entry.series_step ?? 0) !== (series.step ?? 0) ||
            (entry.rpe ?? undefined) !== series.rpe || (entry.rir ?? undefined) !== series.rir ||
            (series.kind === 'cardio' && entry.duration !== series.duration)) {
          throw new Error('Questo identificativo è già associato a un’altra registrazione.');
        }
        return {id: seriesId, state: deviceState(account)};
      }
    }
    const queued = account.queue.find(candidate => candidate.operationId === op.operationId);
    if (queued) {
      if (isPersonalGoalChange(op.body) && JSON.stringify(queued.body)===JSON.stringify(op.body)) {
        if (queued.error) throw new Error(queued.error.message);
        return {id:op.body.id,state:deviceState(account)};
      }
      if ((op.body.action === 'session-start' || op.body.action === 'session-finish') &&
          JSON.stringify(queued.body) === JSON.stringify(op.body)) {
        if (queued.error) throw new Error(queued.error.message);
        return {id: op.body.sessionId, state: deviceState(account)};
      }
      if (op.body.action === 'annotation' && JSON.stringify(queued.body) === JSON.stringify(op.body)) {
        return {id: op.operationId, state: deviceState(account)};
      }
      if (queued.body.action === 'rename-time' && op.body.action === 'rename-time' &&
          queued.body.lapId === op.body.lapId && queued.body.name === op.body.name) {
        if (queued.error) throw new Error(queued.error.message);
        return {id: workoutLapEntryId(owner, op.body.lapId), state: deviceState(account)};
      }
      if (seriesId && JSON.stringify(queued.body) === JSON.stringify(series)) {
        if (queued.error) throw new Error(queued.error.message);
        return {id: seriesId, state: deviceState(account)};
      }
      if (queued.body.action !== 'entry' || queued.body.kind !== 'timed_set' || op.body.action !== 'entry' || op.body.kind !== 'timed_set' ||
          queued.body.workoutId !== op.body.workoutId || queued.body.itemId !== op.body.itemId ||
          queued.body.exerciseId !== op.body.exerciseId || queued.body.seriesNumber !== op.body.seriesNumber ||
          queued.body.duration !== op.body.duration || queued.body.date !== op.body.date ||
          queued.body.sessionId !== op.body.sessionId || queued.body.step !== op.body.step) {
        throw new Error('Questo identificativo è già associato a un’altra registrazione.');
      }
      if (queued.error) throw new Error(queued.error.message);
      return {id: op.operationId, state: deviceState(account)};
    }
    validateOwnership(deviceState(account).data, op.body);
    account.queue.push(op);
    if (isPersonalGoalChange(op.body)) return {id:op.body.id,state:deviceState(account)};
    if (op.body.action === 'rename-time') return {id: workoutLapEntryId(owner, op.body.lapId), state: deviceState(account)};
    return { id: op.body.action === 'workout' || op.body.action === 'workout-schedule' ? workoutId(op)! : seriesId ?? op.operationId, state: deviceState(account) };
  }, undefined, true);
}

async function serverSnapshot(owner: string) {
  const response = await fetch('/api/gym?compact=1&snapshot=1&advanced=1', { credentials: 'same-origin', cache: 'no-store' });
  if (response.status === 401 || response.status === 403) {
    if (response.status === 403) {
      const failure = responseFailure.safeParse(await response.json().catch(() => undefined));
      if (failure.data?.code === 'app_access_blocked') {
        return rejectBlockedAccess(owner, failure.data.memberId);
      }
    }
    await lockOffline(owner);
    throw new ChangedAccount();
  }
  if (!response.ok) throw new Error('Il server non è disponibile. I dati in attesa sono sul dispositivo.');
  const data = await response.json() as GymData;
  if (!data?.member?.id) throw new Error('Dati incompleti. Riprova la sincronizzazione.');
  if (data.member.id !== owner || data.member.role === 'admin' || data.member.status === 'suspended') {
    await lockOffline(owner);
    throw new ChangedAccount();
  }
  if (data.member.app_access_blocked) return rejectBlockedAccess(owner);
  const snapshot = personalSnapshot(data);
  if (!snapshot) throw new Error('Dati incompleti. Riprova la sincronizzazione.');
  assertCompleteSnapshot(snapshot);
  return snapshot;
}

async function drain(owner: string): Promise<OfflineState | null> {
  const verifiedAt = new Date().toISOString();
  let snapshot = await serverSnapshot(owner);
  let result: OfflineState | null = null;
  await update(owner, account => {
    account.snapshot = snapshot;
    account.savedAt = verifiedAt;
    reconcileLegacyQueue(account);
  }, snapshot);
  for (;;) {
    const op = await transaction('readonly', async store => {
      const account = await current(store, owner);
      return account ? nextOperation({...account, snapshot: account.snapshot ?? snapshot}) : undefined;
    });
    if (!op) return transaction('readwrite', async store => {
      const saved = await current(store, owner);
      if (!saved) return result;
      const account = {...saved,snapshot:saved.snapshot??snapshot};
      if (!account.queue.length && await copyEnabled(store,owner)) {
        account.lastSyncAt = new Date().toISOString();
        store.put(account,accountKey(owner));
      }
      return deviceState(account);
    });
    const response = await fetch(isPersonalGoalChange(op.body)?'/api/training-insights':'/api/gym', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...op.body, operationId: op.operationId, expectedMemberId: owner }),
    });
    const raw = response.status === 401 ? undefined : await response.json();
    const failure = responseFailure.safeParse(raw);
    if (response.status === 403 && failure.data?.code === 'app_access_blocked') {
      return rejectBlockedAccess(owner, failure.data.memberId);
    }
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
        snapshot = account.snapshot;
        const pending = account.queue.find(o => o.operationId === op.operationId);
        if (pending) pending.error = { message: failure.data?.error || 'Il server ha rifiutato la modifica.', status: response.status, code: failure.data?.code };
      }, snapshot);
      continue;
    }
    const ids = itemIds(op);
    const receipt = z.object({
      ok: z.literal(true), id: z.string(), version: z.number().int().positive().optional(), itemIds: z.array(z.string()).optional(),
      schedule: workoutScheduleSchema.optional(),
      occurrence: calendarExceptionSchema.optional(),
      goal: personalGoalReceiptSchema.optional(),
      annotation: z.object({
        member_id: z.string(), item_id: z.string(), note: z.string(), weight: z.number().nullable(), updated_at: z.string(),
        revision: z.string().nullable().optional(), source_entry_id: z.string().nullable().optional(), weight_updated_at: z.string().nullable().optional(),
      }).optional(),
    }).safeParse(raw);
    if (!receipt.success || (op.body.action==='workout-occurrence'&&!matchesOccurrenceReceipt(op.body,receipt.data.occurrence)) ||
      (op.body.action === 'annotation' && !matchesAnnotationReceipt(owner, op.body, receipt.data.id, receipt.data.annotation)) ||
      (op.body.action === 'workout' &&
      (!receipt.data.version || receipt.data.itemIds?.length !== ids.length))) {
      throw new Error('Conferma del server incompleta. La modifica resta in attesa.');
    }
    // Store the receipt's real identifiers and dequeue atomically. If the
    // browser closes before commit, replay sends the same operationId and body.
    await update(owner, async (account, store) => {
      acknowledge(account, op, receipt.data);
      if (op.body.action === 'workout' && ids.some(id => id.startsWith('device-'))) {
        const key = workoutSessionKey(owner, receipt.data.id);
        const session = await request<SavedSession | undefined>(store.get(key));
        if (session) store.put(remapWorkoutSession(session, receipt.data.id, account.itemAliases), key);
      }
      snapshot = account.snapshot;
      result = deviceState(account);
    }, snapshot);
  }
}

const inFlight = new Map<string, Promise<OfflineState | null>>();
async function withSyncLock<T>(owner: string, work: () => Promise<T>): Promise<T> {
  return typeof navigator.locks?.request === 'function' ? await navigator.locks.request('iron-house-sync:' + owner, work) : work();
}

export function syncOffline(owner: string) {
  const pending = inFlight.get(owner);
  if (pending) return pending;
  const work = withSyncLock(owner, () => drain(owner));
  inFlight.set(owner, work);
  return work.finally(() => { inFlight.delete(owner); });
}

export async function resolveOffline(owner: string, operationId: string, choice: ConflictChoice) {
  const saved = await readOffline(owner);
  return update(owner, async (account, store) => {
    const change = account.queue.find(operation => operation.operationId === operationId)?.body;
    const resolved = resolveIssue(account, operationId, choice);
    if (choice === 'server' && change?.action === 'session-start') {
      const key = workoutSessionKey(owner, change.workoutId);
      const checkpoint = await request<SavedSession | undefined>(store.get(key));
      if (checkpoint?.id === change.sessionId && !checkpoint.pending && !checkpoint.pendingSeries) store.delete(key);
    }
    return resolved;
  }, saved ? undefined : await serverSnapshot(owner));
}
