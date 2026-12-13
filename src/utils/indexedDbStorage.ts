import {
  LocalSnapshotRecord,
  StudentProgressState,
  SyncOutboxItem,
  SyncOutboxStatus,
  UnknownEnvelopeFields,
} from '../types';
import { normalizeLoadedState } from './progressState';

export const IDB_NAME = 'petrolab_db';
export const IDB_VERSION = 3;
export const IDB_STORE = 'progress_backup';
export const IDB_SNAPSHOTS_STORE = 'local_snapshots';
export const IDB_OUTBOX_STORE = 'sync_outbox';
export const IDB_LOCKS_STORE = 'sync_locks';

export const IDB_KEY = 'state_v1';
export const IDB_UNKNOWN_KEY = 'unknown_fields_v1';
export const IDB_VERSION_KEY = 'state_version_v1';
export const MAX_LOCAL_SNAPSHOTS = 10;
export const PROTECTED_SNAPSHOT_QUOTAS: Record<LocalSnapshotRecord['reason'], number> = {
  pre_reset: 5,
  pre_restore: 4,
  pre_merge: 3,
  pre_import: 2,
  manual: 1,
};

export interface LocalVersionMeta {
  version: number;
  hash: string;
  updatedByTabId: string;
  updatedAt: string;
}

export class SnapshotPersistenceError extends Error {
  constructor(message = 'Falha obrigatória ao salvar snapshot local de segurança no IndexedDB.') {
    super(message);
    this.name = 'SnapshotPersistenceError';
  }
}

export function openPetroLabDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_SNAPSHOTS_STORE)) {
          db.createObjectStore(IDB_SNAPSHOTS_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(IDB_OUTBOX_STORE)) {
          db.createObjectStore(IDB_OUTBOX_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(IDB_LOCKS_STORE)) {
          db.createObjectStore(IDB_LOCKS_STORE, { keyPath: 'name' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadFromIndexedDB(): Promise<{
  state: StudentProgressState | null;
  unknownFields: UnknownEnvelopeFields | null;
  versionMeta: LocalVersionMeta | null;
}> {
  const db = await openPetroLabDB();
  if (!db) return { state: null, unknownFields: null, versionMeta: null };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const stateReq = store.get(IDB_KEY);
      const unknownReq = store.get(IDB_UNKNOWN_KEY);
      const versionReq = store.get(IDB_VERSION_KEY);

      let resolvedState: StudentProgressState | null = null;
      let resolvedUnknown: UnknownEnvelopeFields | null = null;
      let resolvedVersion: LocalVersionMeta | null = null;

      stateReq.onsuccess = () => {
        resolvedState = stateReq.result ? normalizeLoadedState(stateReq.result) : null;
      };
      unknownReq.onsuccess = () => {
        const val = unknownReq.result as UnknownEnvelopeFields | undefined;
        if (val && typeof val === 'object') {
          resolvedUnknown = {
            topLevel: val.topLevel ?? {},
            data: val.data ?? {},
          };
        }
      };
      versionReq.onsuccess = () => {
        const val = versionReq.result as LocalVersionMeta | undefined;
        if (val && typeof val === 'object' && typeof val.version === 'number') {
          resolvedVersion = val;
        }
      };

      tx.oncomplete = () => {
        db.close();
        resolve({
          state: resolvedState,
          unknownFields: resolvedUnknown,
          versionMeta: resolvedVersion,
        });
      };
      tx.onerror = () => {
        db.close();
        resolve({ state: null, unknownFields: null, versionMeta: null });
      };
    } catch {
      db.close();
      resolve({ state: null, unknownFields: null, versionMeta: null });
    }
  });
}

export interface CommitLocalStateParams {
  state: StudentProgressState;
  unknownFields: UnknownEnvelopeFields;
  localHash: string;
  tabId: string;
  expectedLocalVersion?: number | null;
  clearOutbox?: boolean;
  outboxDraft?: Omit<
    SyncOutboxItem,
    'id' | 'createdAt' | 'updatedAt' | 'attempts' | 'status' | 'failureReason' | 'localVersion'
  > | null;
}

export type CommitLocalStateResult =
  | {
      ok: true;
      localVersion: number;
      outboxItem: SyncOutboxItem | null;
    }
  | {
      ok: false;
      reason: 'CONCURRENT_TAB_WRITE' | 'IDB_UNAVAILABLE' | 'TRANSACTION_FAILED';
      currentVersion?: number;
      currentState?: StudentProgressState | null;
      currentUnknownFields?: UnknownEnvelopeFields | null;
    };

/**
 * Atomicidade local: grava estado, incrementa localVersion e registra/coalesce item
 * na fila persistente sync_outbox dentro de UMA única transação IndexedDB.
 */
export async function commitLocalStateTransaction(
  params: CommitLocalStateParams
): Promise<CommitLocalStateResult> {
  const db = await openPetroLabDB();
  if (!db) {
    return { ok: false, reason: 'IDB_UNAVAILABLE' };
  }

  return new Promise((resolve) => {
    let outcome: CommitLocalStateResult = { ok: false, reason: 'TRANSACTION_FAILED' };

    try {
      const tx = db.transaction([IDB_STORE, IDB_OUTBOX_STORE], 'readwrite');
      const backupStore = tx.objectStore(IDB_STORE);
      const outboxStore = tx.objectStore(IDB_OUTBOX_STORE);

      const versionReq = backupStore.get(IDB_VERSION_KEY);
      const currentStateReq = backupStore.get(IDB_KEY);
      const currentUnknownReq = backupStore.get(IDB_UNKNOWN_KEY);
      const allOutboxReq = outboxStore.getAll();

      tx.oncomplete = () => {
        db.close();
        resolve(outcome);
      };
      tx.onerror = () => {
        db.close();
        resolve({ ok: false, reason: 'TRANSACTION_FAILED' });
      };
      tx.onabort = () => {
        db.close();
        resolve(outcome);
      };

      let existingVersionMeta: LocalVersionMeta | null = null;
      let existingState: StudentProgressState | null = null;
      let existingUnknown: UnknownEnvelopeFields | null = null;
      let existingOutbox: SyncOutboxItem[] = [];
      let pendingReads = 4;

      const onReadDone = () => {
        pendingReads -= 1;
        if (pendingReads > 0) return;

        const currentVer = existingVersionMeta?.version ?? 0;
        if (
          typeof params.expectedLocalVersion === 'number' &&
          currentVer > params.expectedLocalVersion &&
          existingVersionMeta?.updatedByTabId !== params.tabId
        ) {
          outcome = {
            ok: false,
            reason: 'CONCURRENT_TAB_WRITE',
            currentVersion: currentVer,
            currentState: existingState,
            currentUnknownFields: existingUnknown,
          };
          tx.abort();
          return;
        }

        const nextVersion = currentVer + 1;
        const nowIso = new Date().toISOString();
        const normalizedState = normalizeLoadedState(params.state);

        backupStore.put(normalizedState, IDB_KEY);
        backupStore.put(params.unknownFields, IDB_UNKNOWN_KEY);
        backupStore.put(
          {
            version: nextVersion,
            hash: params.localHash,
            updatedByTabId: params.tabId,
            updatedAt: nowIso,
          } satisfies LocalVersionMeta,
          IDB_VERSION_KEY
        );

        let committedOutboxItem: SyncOutboxItem | null = null;
        if (!params.outboxDraft && params.clearOutbox) {
          existingOutbox.forEach((item) => outboxStore.delete(item.id));
        }
        if (params.outboxDraft) {
          const draft = params.outboxDraft;
          const draftOpType = draft.operationType ?? 'normal';

          if (draftOpType === 'intentional_reset') {
            // Reset intencional nunca deve herdar changeId de mutação normal nem ser perdido em coalescing.
            // Se já existe um intentional_reset pendente com mesmo localHash e mesma conta, apenas atualiza metadados locais.
            const existingReset = existingOutbox.find(
              (item) =>
                item.operationType === 'intentional_reset' &&
                item.localHash === draft.localHash &&
                item.accountUid === draft.accountUid &&
                item.deviceId === draft.deviceId &&
                item.status !== 'conflict' &&
                item.status !== 'blocked_account_mismatch'
            );

            if (existingReset) {
              committedOutboxItem = {
                ...existingReset,
                localVersion: nextVersion,
                updatedAt: nowIso,
              };
              outboxStore.put(committedOutboxItem);
            } else {
              // Remove pendências normais ainda não enviadas do mesmo dispositivo/conta que foram explicitamente zeradas pelo reset
              existingOutbox
                .filter(
                  (item) =>
                    item.operationType !== 'intentional_reset' &&
                    item.accountUid === draft.accountUid &&
                    item.deviceId === draft.deviceId &&
                    (item.status === 'pending' || item.status === 'failed')
                )
                .forEach((obsolete) => outboxStore.delete(obsolete.id));

              committedOutboxItem = {
                id: `outbox-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                ...draft,
                operationType: 'intentional_reset',
                localVersion: nextVersion,
                stateSnapshot: normalizedState,
                unknownFieldsSnapshot: params.unknownFields,
                createdAt: nowIso,
                updatedAt: nowIso,
                attempts: 0,
                status: 'pending',
                failureReason: null,
              };
              outboxStore.put(committedOutboxItem);
            }
          } else {
            // Mutação normal: não coalescer sobre um intentional_reset pendente (preserva ordem causal: reset antes do novo estudo).
            const hasPendingReset = existingOutbox.some(
              (item) =>
                item.operationType === 'intentional_reset' &&
                item.accountUid === draft.accountUid &&
                item.deviceId === draft.deviceId &&
                (item.status === 'pending' ||
                  item.status === 'in_flight' ||
                  item.status === 'awaiting_confirmation' ||
                  item.status === 'failed')
            );

            const sameHashExisting = !hasPendingReset
              ? existingOutbox.find(
                  (item) =>
                    item.operationType !== 'intentional_reset' &&
                    item.localHash === draft.localHash &&
                    item.accountUid === draft.accountUid &&
                    item.status !== 'conflict' &&
                    item.status !== 'blocked_account_mismatch'
                )
              : undefined;

            if (sameHashExisting) {
              committedOutboxItem = {
                ...sameHashExisting,
                localVersion: nextVersion,
                updatedAt: nowIso,
              };
              outboxStore.put(committedOutboxItem);
            } else {
              const reusablePending = existingOutbox.find(
                (item) =>
                  item.operationType !== 'intentional_reset' &&
                  item.accountUid === draft.accountUid &&
                  item.deviceId === draft.deviceId &&
                  (item.status === 'pending' || item.status === 'failed')
              );

              if (reusablePending) {
                committedOutboxItem = {
                  ...reusablePending,
                  ...draft,
                  operationType: 'normal',
                  localVersion: nextVersion,
                  stateSnapshot: normalizedState,
                  unknownFieldsSnapshot: params.unknownFields,
                  status: 'pending',
                  failureReason: null,
                  updatedAt: nowIso,
                };
              } else {
                committedOutboxItem = {
                  id: `outbox-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                  ...draft,
                  operationType: 'normal',
                  localVersion: nextVersion,
                  stateSnapshot: normalizedState,
                  unknownFieldsSnapshot: params.unknownFields,
                  createdAt: nowIso,
                  updatedAt: nowIso,
                  attempts: 0,
                  status: 'pending',
                  failureReason: null,
                };
              }
              outboxStore.put(committedOutboxItem);
            }
          }
        }

        outcome = {
          ok: true,
          localVersion: nextVersion,
          outboxItem: committedOutboxItem,
        };
      };

      versionReq.onsuccess = () => {
        existingVersionMeta = (versionReq.result as LocalVersionMeta | undefined) ?? null;
        onReadDone();
      };
      currentStateReq.onsuccess = () => {
        existingState = currentStateReq.result ? normalizeLoadedState(currentStateReq.result) : null;
        onReadDone();
      };
      currentUnknownReq.onsuccess = () => {
        const val = currentUnknownReq.result as UnknownEnvelopeFields | undefined;
        existingUnknown = val ? { topLevel: val.topLevel ?? {}, data: val.data ?? {} } : null;
        onReadDone();
      };
      allOutboxReq.onsuccess = () => {
        existingOutbox = (allOutboxReq.result as SyncOutboxItem[] | undefined) ?? [];
        onReadDone();
      };
    } catch {
      db.close();
      resolve({ ok: false, reason: 'TRANSACTION_FAILED' });
    }
  });
}

export async function listOutboxItemsFromDB(): Promise<SyncOutboxItem[]> {
  const db = await openPetroLabDB();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_OUTBOX_STORE, 'readonly');
      const req = tx.objectStore(IDB_OUTBOX_STORE).getAll();
      req.onsuccess = () => {
        const list = ((req.result as SyncOutboxItem[] | undefined) ?? []).sort((a, b) => {
          const verDiff = (a.localVersion ?? 0) - (b.localVersion ?? 0);
          if (verDiff !== 0) return verDiff;
          const timeDiff = a.createdAt.localeCompare(b.createdAt);
          if (timeDiff !== 0) return timeDiff;
          return a.id.localeCompare(b.id);
        });
        resolve(list);
      };
      req.onerror = () => resolve([]);
      tx.oncomplete = () => db.close();
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function updateOutboxItemInDB(
  id: string,
  updater: (current: SyncOutboxItem) => SyncOutboxItem
): Promise<SyncOutboxItem | null> {
  const db = await openPetroLabDB();
  if (!db) return null;
  return new Promise((resolve) => {
    let updated: SyncOutboxItem | null = null;
    try {
      const tx = db.transaction(IDB_OUTBOX_STORE, 'readwrite');
      const store = tx.objectStore(IDB_OUTBOX_STORE);
      const req = store.get(id);
      req.onsuccess = () => {
        const cur = req.result as SyncOutboxItem | undefined;
        if (!cur) return;
        updated = updater(cur);
        store.put(updated);
      };
      tx.oncomplete = () => {
        db.close();
        resolve(updated);
      };
      tx.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function transitionOutboxStatusInDB(
  id: string,
  status: SyncOutboxStatus,
  options?: { incrementAttempts?: boolean; failureReason?: string | null }
): Promise<SyncOutboxItem | null> {
  return updateOutboxItemInDB(id, (cur) => ({
    ...cur,
    status,
    attempts: options?.incrementAttempts ? cur.attempts + 1 : cur.attempts,
    failureReason:
      options?.failureReason !== undefined ? options.failureReason : cur.failureReason,
    updatedAt: new Date().toISOString(),
  }));
}

export async function removeOutboxItemConfirmedInDB(id: string): Promise<boolean> {
  const db = await openPetroLabDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_OUTBOX_STORE, 'readwrite');
      tx.objectStore(IDB_OUTBOX_STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function clearOutboxItemsByIdsInDB(ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const db = await openPetroLabDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_OUTBOX_STORE, 'readwrite');
      const store = tx.objectStore(IDB_OUTBOX_STORE);
      ids.forEach((id) => store.delete(id));
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function saveSnapshotStrictToIndexedDB(record: LocalSnapshotRecord): Promise<void> {
  const db = await openPetroLabDB();
  if (!db) {
    throw new SnapshotPersistenceError(
      'IndexedDB indisponível para salvar o snapshot local obrigatório antes da operação.'
    );
  }
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction([IDB_SNAPSHOTS_STORE, IDB_OUTBOX_STORE], 'readwrite');
      const store = tx.objectStore(IDB_SNAPSHOTS_STORE);
      const outboxStore = tx.objectStore(IDB_OUTBOX_STORE);
      store.put(record);
      const allSnapshotsReq = store.getAll();
      const allOutboxReq = outboxStore.getAll();

      let allSnapshots: LocalSnapshotRecord[] | null = null;
      let allOutbox: SyncOutboxItem[] | null = null;
      let outboxReadFailed = false;

      const tryApplyRetentionPolicy = () => {
        if (allSnapshots === null || (allOutbox === null && !outboxReadFailed)) return;
        // Se não for possível verificar as pendências da outbox com segurança, preserva todos os snapshots
        if (outboxReadFailed || allOutbox === null) return;
        if (allSnapshots.length <= MAX_LOCAL_SNAPSHOTS) return;

        const newestFirst = [...allSnapshots].sort((a, b) => {
          const timeDiff = b.createdAt.localeCompare(a.createdAt);
          if (timeDiff !== 0) return timeDiff;
          return b.id.localeCompare(a.id);
        });

        const pinnedIds = new Set<string>([record.id]);
        for (const outboxItem of allOutbox) {
          if (outboxItem.snapshotId) {
            pinnedIds.add(outboxItem.snapshotId);
          }
        }

        // Protege quotas mínimas de snapshots críticos por motivo de recuperação
        (Object.keys(PROTECTED_SNAPSHOT_QUOTAS) as LocalSnapshotRecord['reason'][]).forEach(
          (reason) => {
            const quota = PROTECTED_SNAPSHOT_QUOTAS[reason];
            if (quota <= 0) return;
            newestFirst
              .filter((snap) => snap.reason === reason)
              .slice(0, quota)
              .forEach((snap) => pinnedIds.add(snap.id));
          }
        );

        const unpinnedOldestFirst = newestFirst.filter((snap) => !pinnedIds.has(snap.id)).reverse();
        let remainingTotal = newestFirst.length;
        for (const candidate of unpinnedOldestFirst) {
          if (remainingTotal <= MAX_LOCAL_SNAPSHOTS) break;
          store.delete(candidate.id);
          remainingTotal -= 1;
        }
      };

      allSnapshotsReq.onsuccess = () => {
        allSnapshots = (allSnapshotsReq.result as LocalSnapshotRecord[] | undefined) ?? [];
        tryApplyRetentionPolicy();
      };
      allOutboxReq.onsuccess = () => {
        allOutbox = (allOutboxReq.result as SyncOutboxItem[] | undefined) ?? [];
        tryApplyRetentionPolicy();
      };
      allOutboxReq.onerror = () => {
        outboxReadFailed = true;
      };

      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(new SnapshotPersistenceError());
      };
      tx.onabort = () => {
        db.close();
        reject(new SnapshotPersistenceError());
      };
    } catch {
      db.close();
      reject(new SnapshotPersistenceError());
    }
  });
}

export async function listSnapshotsFromIndexedDB(): Promise<LocalSnapshotRecord[]> {
  const db = await openPetroLabDB();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_SNAPSHOTS_STORE, 'readonly');
      const req = tx.objectStore(IDB_SNAPSHOTS_STORE).getAll();
      req.onsuccess = () => {
        const list = ((req.result as LocalSnapshotRecord[] | undefined) ?? []).sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt)
        );
        resolve(list);
      };
      req.onerror = () => resolve([]);
      tx.oncomplete = () => db.close();
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function hasSnapshotInIndexedDB(snapshotId: string): Promise<boolean> {
  if (!snapshotId) return false;
  const db = await openPetroLabDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_SNAPSHOTS_STORE, 'readonly');
      const req = tx.objectStore(IDB_SNAPSHOTS_STORE).get(snapshotId);
      let found = false;
      req.onsuccess = () => {
        const row = req.result as LocalSnapshotRecord | undefined;
        found = Boolean(row && row.id === snapshotId && row.state && typeof row.hash === 'string');
      };
      tx.oncomplete = () => {
        db.close();
        resolve(found);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function ensureSafetySnapshotInIndexedDB(params: {
  reason: LocalSnapshotRecord['reason'];
  hash: string;
  state: StudentProgressState;
}): Promise<LocalSnapshotRecord> {
  const existing = await listSnapshotsFromIndexedDB();
  const match = existing.find((s) => s.hash === params.hash && s.reason === params.reason);
  if (match) return match;

  const record: LocalSnapshotRecord = {
    id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    reason: params.reason,
    hash: params.hash,
    state: normalizeLoadedState(params.state),
  };
  await saveSnapshotStrictToIndexedDB(record);
  return record;
}
