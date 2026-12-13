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
        if (params.outboxDraft) {
          const draft = params.outboxDraft;
          // Evita duplicação: se já existe item 'pending' ou 'failed' para mesma conta+dispositivo, coalesce nele;
          // se o item existente tem o mesmo localHash e mesma conta, apenas atualiza timestamp/localVersion.
          const sameHashExisting = existingOutbox.find(
            (item) =>
              item.localHash === draft.localHash &&
              item.accountUid === draft.accountUid &&
              item.status !== 'conflict' &&
              item.status !== 'blocked_account_mismatch'
          );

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
                item.accountUid === draft.accountUid &&
                item.deviceId === draft.deviceId &&
                (item.status === 'pending' || item.status === 'failed')
            );

            if (reusablePending) {
              committedOutboxItem = {
                ...reusablePending,
                ...draft,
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
        const list = ((req.result as SyncOutboxItem[] | undefined) ?? []).sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt)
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
      const tx = db.transaction(IDB_SNAPSHOTS_STORE, 'readwrite');
      const store = tx.objectStore(IDB_SNAPSHOTS_STORE);
      store.put(record);
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const list = (allReq.result as LocalSnapshotRecord[] | undefined) ?? [];
        if (list.length > MAX_LOCAL_SNAPSHOTS) {
          const sorted = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          sorted.slice(MAX_LOCAL_SNAPSHOTS).forEach((oldItem) => {
            store.delete(oldItem.id);
          });
        }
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
