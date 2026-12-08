import type { QueuedScan } from './scanQueueLogic.ts';

export interface ScanQueueRepository {
  list(): Promise<QueuedScan[]>;
  put(item: QueuedScan): Promise<void>;
  delete(id: string): Promise<void>;
  clear(): Promise<void>;
}

export function createMemoryScanQueueRepository(seed: QueuedScan[] = []): ScanQueueRepository {
  const items = new Map<string, QueuedScan>(seed.map((item) => [item.id, item]));
  return {
    async list() {
      return [...items.values()].sort((a, b) => a.createdAt - b.createdAt);
    },
    async put(item) {
      items.set(item.id, item);
    },
    async delete(id) {
      items.delete(id);
    },
    async clear() {
      items.clear();
    },
  };
}

export const SCAN_QUEUE_DB_NAME = 'spine-scanner-scan-queue';
export const SCAN_QUEUE_STORE = 'scans';
const SCAN_QUEUE_DB_VERSION = 1;

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

export function openScanQueueDatabase(idb: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = idb.open(SCAN_QUEUE_DB_NAME, SCAN_QUEUE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SCAN_QUEUE_STORE)) {
        const store = db.createObjectStore(SCAN_QUEUE_STORE, { keyPath: 'id' });
        store.createIndex('dedupeKey', 'dedupeKey', { unique: false });
        store.createIndex('status', 'status', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the scan queue'));
  });
}

async function withStore<T>(
  idb: IDBFactory,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const db = await openScanQueueDatabase(idb);
  try {
    const transaction = db.transaction(SCAN_QUEUE_STORE, mode);
    const store = transaction.objectStore(SCAN_QUEUE_STORE);
    const done = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('Scan queue transaction failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('Scan queue transaction aborted'));
    });
    const result = await run(store);
    await done;
    return result;
  } finally {
    db.close();
  }
}

export function createIndexedDbScanQueueRepository(idb: IDBFactory = indexedDB): ScanQueueRepository {
  return {
    list() {
      return withStore(idb, 'readonly', async (store) => {
        const rows = await requestToPromise(store.getAll() as IDBRequest<QueuedScan[]>);
        return rows.sort((a, b) => a.createdAt - b.createdAt);
      });
    },
    put(item) {
      return withStore(idb, 'readwrite', async (store) => {
        await requestToPromise(store.put(item));
      });
    },
    delete(id) {
      return withStore(idb, 'readwrite', async (store) => {
        await requestToPromise(store.delete(id));
      });
    },
    clear() {
      return withStore(idb, 'readwrite', async (store) => {
        await requestToPromise(store.clear());
      });
    },
  };
}

export function createScanQueueRepository(): ScanQueueRepository {
  if (typeof indexedDB === 'undefined') return createMemoryScanQueueRepository();
  return createIndexedDbScanQueueRepository(indexedDB);
}
