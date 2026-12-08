import { describe, expect, it } from 'vitest';
import { scanDedupeKey, type QueuedScan } from '../scanQueueLogic.ts';
import {
  createIndexedDbScanQueueRepository,
  createMemoryScanQueueRepository,
} from '../scanQueueRepository.ts';

function row(id: string, createdAt: number): QueuedScan {
  return {
    id,
    dedupeKey: scanDedupeKey('9780141036144'),
    isbn: '9780141036144',
    source: 'scan',
    photo: new Blob([id], { type: 'image/jpeg' }),
    photoBytes: id.length,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt,
    updatedAt: createdAt,
  };
}

type RequestLike = {
  result?: unknown;
  error?: Error;
  onsuccess?: (() => void) | null;
  onerror?: (() => void) | null;
  onupgradeneeded?: (() => void) | null;
};

function later(work: () => void) {
  queueMicrotask(work);
}

function createFakeIndexedDB(): IDBFactory {
  const databases = new Map<string, Map<string, Map<string, unknown>>>();

  function makeDatabase(stores: Map<string, Map<string, unknown>>) {
    return {
      objectStoreNames: {
        contains: (name: string) => stores.has(name),
      },
      createObjectStore(name: string) {
        const data = new Map<string, unknown>();
        stores.set(name, data);
        return { createIndex() { /* indexes are unused by the queue reader */ } };
      },
      transaction(name: string) {
        const data = stores.get(name);
        if (!data) throw new Error(`Missing store ${name}`);
        let pending = 0;
        let finished = false;
        const transaction: {
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
          objectStore: () => {
            getAll: () => RequestLike;
            put: (value: { id: string }) => RequestLike;
            delete: (id: string) => RequestLike;
            clear: () => RequestLike;
          };
        } = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore: () => ({
            getAll: () => track(() => [...data.values()]),
            put: (value) => track(() => {
              data.set(value.id, value);
              return value.id;
            }),
            delete: (id) => track(() => {
              data.delete(id);
            }),
            clear: () => track(() => {
              data.clear();
            }),
          }),
        };

        function finish() {
          if (finished || pending > 0) return;
          finished = true;
          later(() => transaction.oncomplete?.());
        }

        function track(work: () => unknown): RequestLike {
          pending += 1;
          const request: RequestLike = {};
          later(() => {
            try {
              request.result = work();
              pending -= 1;
              request.onsuccess?.();
              finish();
            } catch (error) {
              pending -= 1;
              request.error = error instanceof Error ? error : new Error('request failed');
              request.onerror?.();
              transaction.onerror?.();
            }
          });
          return request;
        }

        later(finish);
        return transaction;
      },
      close() { /* the fake keeps the maps for the next open */ },
    };
  }

  return {
    open(name: string) {
      const request: RequestLike = {};
      later(() => {
        let stores = databases.get(name);
        const upgrade = !stores;
        if (!stores) {
          stores = new Map();
          databases.set(name, stores);
        }
        const db = makeDatabase(stores);
        request.result = db;
        if (upgrade) request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request as unknown as IDBOpenDBRequest;
    },
  } as IDBFactory;
}

describe('scan queue repository', () => {
  it('round-trips photos in the memory store', async () => {
    const repo = createMemoryScanQueueRepository();
    await repo.put(row('later', 2));
    await repo.put(row('earlier', 1));
    const listed = await repo.list();
    expect(listed.map((item) => item.id)).toEqual(['earlier', 'later']);
    expect(listed[0].photo).toBeInstanceOf(Blob);
    await repo.delete('earlier');
    expect((await repo.list()).map((item) => item.id)).toEqual(['later']);
    await repo.clear();
    expect(await repo.list()).toEqual([]);
  });

  it('round-trips photos in IndexedDB', async () => {
    const repo = createIndexedDbScanQueueRepository(createFakeIndexedDB());
    const saved = row('frame', 5);
    await repo.put(saved);
    await repo.put(row('other', 2));
    const listed = await repo.list();
    expect(listed.map((item) => item.id)).toEqual(['other', 'frame']);
    expect(listed[1].photoBytes).toBe(saved.photoBytes);
    expect((listed[1].photo as Blob).size).toBe(saved.photo?.size);
    await repo.delete('other');
    expect((await repo.list()).map((item) => item.id)).toEqual(['frame']);
    await repo.clear();
    expect(await repo.list()).toEqual([]);
  });
});
