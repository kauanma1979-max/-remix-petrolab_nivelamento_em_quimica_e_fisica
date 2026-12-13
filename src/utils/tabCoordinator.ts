import { IDB_LOCKS_STORE, openPetroLabDB } from './indexedDbStorage';

export interface LockLeaseRecord {
  name: string;
  ownerTabId: string;
  leaseToken: string;
  expiresAt: number;
}

export type TabBusMessage =
  | { type: 'STATE_PERSISTED'; sourceTabId: string; localVersion: number; localHash: string }
  | { type: 'OUTBOX_UPDATED'; sourceTabId: string }
  | { type: 'SYNC_COMPLETED'; sourceTabId: string; hash: string; revision: number }
  | { type: 'AUTH_CHANGED'; sourceTabId: string; boundAccountUid: string | null };

export function createTabId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `tab-${globalThis.crypto.randomUUID()}`;
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export type CrossTabLockOutcome<T> =
  | { acquired: true; mechanism: 'web_locks' | 'indexeddb_lease'; result: T }
  | { acquired: false; mechanism: 'none' | 'busy'; reason: string };

async function tryAcquireIndexedDbLease(
  lockName: string,
  tabId: string,
  leaseToken: string,
  ttlMs: number
): Promise<'acquired' | 'busy' | 'unavailable'> {
  const db = await openPetroLabDB();
  if (!db) return 'unavailable';

  const acquiredTx = await new Promise<'candidate' | 'busy' | 'error'>((resolve) => {
    try {
      const tx = db.transaction(IDB_LOCKS_STORE, 'readwrite');
      const store = tx.objectStore(IDB_LOCKS_STORE);
      const getReq = store.get(lockName);
      let status: 'candidate' | 'busy' | 'error' = 'busy';

      getReq.onsuccess = () => {
        const current = getReq.result as LockLeaseRecord | undefined;
        const now = Date.now();
        if (!current || current.expiresAt <= now || current.ownerTabId === tabId) {
          store.put({
            name: lockName,
            ownerTabId: tabId,
            leaseToken,
            expiresAt: now + ttlMs,
          } satisfies LockLeaseRecord);
          status = 'candidate';
        } else {
          status = 'busy';
        }
      };

      tx.oncomplete = () => {
        db.close();
        resolve(status);
      };
      tx.onerror = () => {
        db.close();
        resolve('error');
      };
    } catch {
      db.close();
      resolve('error');
    }
  });

  if (acquiredTx === 'error') return 'unavailable';
  if (acquiredTx === 'busy') return 'busy';

  // Verificação pós-transação para confirmar que o lease efetivamente pertence a esta aba
  const verifyDb = await openPetroLabDB();
  if (!verifyDb) return 'unavailable';

  return new Promise((resolve) => {
    try {
      const tx = verifyDb.transaction(IDB_LOCKS_STORE, 'readonly');
      const req = tx.objectStore(IDB_LOCKS_STORE).get(lockName);
      let verified = false;
      req.onsuccess = () => {
        const row = req.result as LockLeaseRecord | undefined;
        verified = Boolean(row && row.leaseToken === leaseToken && row.ownerTabId === tabId);
      };
      tx.oncomplete = () => {
        verifyDb.close();
        resolve(verified ? 'acquired' : 'busy');
      };
      tx.onerror = () => {
        verifyDb.close();
        resolve('unavailable');
      };
    } catch {
      verifyDb.close();
      resolve('unavailable');
    }
  });
}

async function releaseIndexedDbLease(lockName: string, leaseToken: string): Promise<void> {
  const db = await openPetroLabDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_LOCKS_STORE, 'readwrite');
      const store = tx.objectStore(IDB_LOCKS_STORE);
      const req = store.get(lockName);
      req.onsuccess = () => {
        const row = req.result as LockLeaseRecord | undefined;
        if (row && row.leaseToken === leaseToken) {
          store.delete(lockName);
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Coordenação entre abas:
 * 1) Web Locks API (preferencial)
 * 2) Fallback transacional via lease no IndexedDB
 * 3) Sem exclusão mútua garantida -> retorna acquired: false (mechanism: 'none') para suspender sync automática
 */
export async function runWithCrossTabLock<T>(params: {
  lockName: string;
  tabId: string;
  ttlMs?: number;
  waitTimeoutMs?: number;
  task: () => Promise<T>;
}): Promise<CrossTabLockOutcome<T>> {
  const { lockName, tabId, ttlMs = 30_000, waitTimeoutMs = 4_000, task } = params;

  const navLocks =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { locks?: LockManager }).locks
      : undefined;

  if (navLocks && typeof navLocks.request === 'function') {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer =
      controller !== null
        ? setTimeout(() => {
            controller.abort();
          }, waitTimeoutMs)
        : null;

    try {
      const result = await navLocks.request(
        lockName,
        controller ? { mode: 'exclusive', signal: controller.signal } : { mode: 'exclusive' },
        async () => {
          if (timer) clearTimeout(timer);
          return task();
        }
      );
      return { acquired: true, mechanism: 'web_locks', result };
    } catch (err) {
      if (timer) clearTimeout(timer);
      if (err instanceof DOMException && err.name === 'AbortError') {
        return {
          acquired: false,
          mechanism: 'busy',
          reason: 'Outra aba do PetroLab já está executando esta operação.',
        };
      }
      // Se Web Locks falhou inesperadamente, cai para o fallback transacional IndexedDB
    }
  }

  // Fallback transacional via IndexedDB
  const leaseToken = `${tabId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  const deadline = Date.now() + waitTimeoutMs;

  while (true) {
    const attempt = await tryAcquireIndexedDbLease(lockName, tabId, leaseToken, ttlMs);
    if (attempt === 'acquired') {
      try {
        const result = await task();
        return { acquired: true, mechanism: 'indexeddb_lease', result };
      } finally {
        await releaseIndexedDbLease(lockName, leaseToken);
      }
    }
    if (attempt === 'unavailable') {
      return {
        acquired: false,
        mechanism: 'none',
        reason:
          'Sincronização automática suspensa: nem Web Locks API nem IndexedDB garantem exclusão mútua entre abas neste ambiente.',
      };
    }
    if (Date.now() >= deadline) {
      return {
        acquired: false,
        mechanism: 'busy',
        reason: 'Outra aba detém a trava exclusiva de sincronização no IndexedDB.',
      };
    }
    await new Promise((r) => setTimeout(r, 80 + Math.floor(Math.random() * 60)));
  }
}

export function canGuaranteeCrossTabMutex(): boolean {
  const hasWebLocks =
    typeof navigator !== 'undefined' &&
    typeof (navigator as Navigator & { locks?: LockManager }).locks?.request === 'function';
  const hasIdb = typeof indexedDB !== 'undefined';
  return hasWebLocks || hasIdb;
}

export function createTabSyncBus(
  tabId: string,
  onMessage: (msg: TabBusMessage) => void
): {
  post: (msg: TabBusMessage) => void;
  close: () => void;
} {
  let channel: BroadcastChannel | null = null;
  const storageFallbackKey = 'petrolab_tab_bus_event_v1';

  const handleIncoming = (msg: TabBusMessage | null) => {
    if (!msg || typeof msg !== 'object' || msg.sourceTabId === tabId) return;
    onMessage(msg);
  };

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel('petrolab_sync_bus');
      channel.onmessage = (event) => handleIncoming(event.data as TabBusMessage);
    } catch {
      channel = null;
    }
  }

  const onStorage = (e: StorageEvent) => {
    if (e.key !== storageFallbackKey || !e.newValue) return;
    try {
      const parsed = JSON.parse(e.newValue) as TabBusMessage;
      handleIncoming(parsed);
    } catch {
      // ignore malformed
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  return {
    post(msg: TabBusMessage) {
      if (channel) {
        try {
          channel.postMessage(msg);
        } catch {
          // ignore closed channel
        }
      }
      if (!channel && typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(storageFallbackKey, JSON.stringify({ ...msg, ts: Date.now() }));
        } catch {
          // ignore quota error on optional bus notification
        }
      }
    },
    close() {
      if (channel) {
        channel.close();
        channel = null;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', onStorage);
      }
    },
  };
}
