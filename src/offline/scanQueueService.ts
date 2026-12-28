import type { BookEntry } from '../types.ts';
import { lookupIsbnWithFallback } from '../../packages/shared/src/fetchBookMetadata.ts';
import { getCloudLinkDecision, shouldOfferLocalMerge } from '../lib/cloudLink.ts';
import { mergeSync } from '../lib/syncBooks.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import { useBookStore } from '../store/useBookStore.ts';
import { isbnExistsInLibrary } from '../utils/libraryUtils.ts';
import { isOnline } from '../utils/network.ts';
import { registerScanQueueBackgroundSync } from './backgroundSync.ts';
import {
  decideAfterLookup,
  isDue,
  markSyncing,
  planEnqueue,
  recoverInterrupted,
  retryDelayMs,
  retryFailedItem,
  SCAN_QUEUE_LIMITS,
  type IncomingScan,
  type LookupOutcome,
  type QueuedScan,
  type ScanCaptureSource,
  type ScanLookupMetadata,
  type ScanQueueLimits,
} from './scanQueueLogic.ts';
import {
  createScanQueueRepository,
  type ScanQueueRepository,
} from './scanQueueRepository.ts';

export interface ScanQueueRuntime {
  now: () => number;
  isOnline: () => boolean;
  lookup: (isbn: string) => Promise<ScanLookupMetadata | null>;
  listBooks: () => BookEntry[];
  addBook: (book: BookEntry) => void;
  syncLibrary: () => Promise<void>;
  newId: () => string;
  limits: ScanQueueLimits;
}

type Listener = (items: QueuedScan[]) => void;

let repository: ScanQueueRepository = createScanQueueRepository();
let cache: QueuedScan[] | null = null;
let loadPromise: Promise<QueuedScan[]> | null = null;
let tail: Promise<unknown> = Promise.resolve();
let epoch = 0;
const listeners = new Set<Listener>();

/** True when this account already accepted cloud sync. A declined or pending merge must not upload. */
export function maySyncRestoredLibrary(): boolean {
  const user = useAuthStore.getState().user;
  if (!user) return false;
  return shouldOfferLocalMerge({
    localBookCount: useBookStore.getState().books.length,
    pendingCloudLink: useAuthStore.getState().pendingCloudLink,
    decision: getCloudLinkDecision(user.id),
  }) === 'sync';
}

const defaultRuntime = (): ScanQueueRuntime => ({
  now: () => Date.now(),
  isOnline,
  lookup: (isbn) => lookupIsbnWithFallback(isbn),
  listBooks: () => useBookStore.getState().books,
  addBook: (book) => useBookStore.getState().addBook(book),
  syncLibrary: async () => {
    if (!maySyncRestoredLibrary()) return;
    const user = useAuthStore.getState().user;
    if (!user) return;
    const merged = await mergeSync(user.id, useBookStore.getState().books, useBookStore.getState().shelves);
    if (!merged) return;
    useBookStore.getState().setBooks(merged.books);
    useBookStore.getState().setShelves(merged.shelves);
  },
  newId: () => (
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2)
  ),
  limits: SCAN_QUEUE_LIMITS,
});

let runtime: ScanQueueRuntime = defaultRuntime();

function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = tail.then(task, task);
  tail = run.then(() => undefined, () => undefined);
  return run;
}

/** Drops the in-memory copy so the next read comes from storage, as on the next app open. */
export function dropScanQueueCacheForTests(): void {
  cache = null;
  loadPromise = null;
}

export function configureScanQueueForTests(options: {
  repository?: ScanQueueRepository;
  runtime?: Partial<ScanQueueRuntime>;
} | null): void {
  repository = options?.repository ?? createScanQueueRepository();
  runtime = { ...defaultRuntime(), ...options?.runtime };
  cache = options?.repository ? [] : null;
  loadPromise = options?.repository ? Promise.resolve([]) : null;
  tail = Promise.resolve();
  epoch = 0;
}

/** Stops a flush that is already waiting on the network from writing after a reset. */
export function invalidateOfflineScanQueue(): void {
  epoch += 1;
}

export function subscribeScanQueue(listener: Listener): () => void {
  listeners.add(listener);
  listener(cache ?? []);
  return () => listeners.delete(listener);
}

function emit(): void {
  const snapshot = cache ?? [];
  listeners.forEach((listener) => listener(snapshot));
}

export async function ensureScanQueueLoaded(): Promise<QueuedScan[]> {
  if (cache) return cache;
  if (!loadPromise) {
    loadPromise = repository.list().then((items) => {
      if (!cache) cache = items;
      emit();
      return cache;
    });
  }
  await loadPromise;
  return cache ?? [];
}

async function persistAll(next: QueuedScan[], previous: QueuedScan[]): Promise<void> {
  const nextIds = new Set(next.map((item) => item.id));
  await Promise.all([
    ...next.map((item) => repository.put(item)),
    ...previous.filter((item) => !nextIds.has(item.id)).map((item) => repository.delete(item.id)),
  ]);
}

async function writeQueue(items: QueuedScan[], previous: QueuedScan[]): Promise<void> {
  cache = items;
  await persistAll(items, previous);
  emit();
}

async function enqueueBody(incoming: IncomingScan) {
  const previous = await ensureScanQueueLoaded();
  const planned = planEnqueue(previous, incoming, runtime.now(), runtime.limits);
  await writeQueue(planned.items, previous);
  return planned.result;
}

export function queueCapturedScan(input: {
  isbn: string;
  source: ScanCaptureSource;
  photo?: Blob;
  alreadyFailed?: boolean;
  locationRoom?: string;
  locationCase?: string;
  locationShelf?: string;
}) {
  return exclusive(async () => {
    const now = runtime.now();
    const result = await enqueueBody({
      id: runtime.newId(),
      isbn: input.isbn,
      source: input.source,
      photo: input.photo,
      attempts: input.alreadyFailed ? 1 : 0,
      nextAttemptAt: input.alreadyFailed ? now + retryDelayMs(1, runtime.limits) : 0,
      lastError: input.alreadyFailed ? 'Lookup failed before the scan was saved.' : undefined,
      locationRoom: input.locationRoom,
      locationCase: input.locationCase,
      locationShelf: input.locationShelf,
    });
    if (result.status !== 'full') void registerScanQueueBackgroundSync();
    return result;
  });
}

export async function readScanQueue(): Promise<QueuedScan[]> {
  return ensureScanQueueLoaded();
}

export function retryFailedScan(id: string): Promise<void> {
  return exclusive(async () => {
    const previous = await ensureScanQueueLoaded();
    const now = runtime.now();
    let changed = false;
    const items = previous.map((item) => {
      if (item.id !== id) return item;
      const retried = retryFailedItem(item, now);
      if (!retried) return item;
      changed = true;
      return retried;
    });
    if (!changed) return;
    await writeQueue(items, previous);
  });
}

export function discardFailedScan(id: string): Promise<void> {
  return exclusive(async () => {
    const previous = await ensureScanQueueLoaded();
    const target = previous.find((item) => item.id === id);
    if (!target || target.status !== 'failed') return;
    await writeQueue(previous.filter((item) => item.id !== id), previous);
  });
}

export function clearOfflineScanQueue(): Promise<void> {
  invalidateOfflineScanQueue();
  return exclusive(async () => {
    cache = [];
    loadPromise = Promise.resolve([]);
    await repository.clear();
    emit();
  });
}

async function lookupOutcome(isbn: string): Promise<LookupOutcome> {
  try {
    const metadata = await runtime.lookup(isbn);
    if (!metadata) return { kind: 'missing' };
    return { kind: 'found', metadata };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not reach the book lookup.';
    return { kind: 'network', message };
  }
}

function counts(items: readonly QueuedScan[]) {
  return {
    failed: items.filter((item) => item.status === 'failed').length,
    pending: items.filter((item) => item.status === 'pending').length,
  };
}

export function flushOfflineScanQueue(): Promise<{ added: number; failed: number; pending: number }> {
  return exclusive(async () => {
    const ticket = epoch;
    const loaded = await ensureScanQueueLoaded();
    const now = runtime.now();
    let items = recoverInterrupted(loaded, now);
    if (items.some((item, index) => item.status !== loaded[index]?.status)) {
      await writeQueue(items, loaded);
    }
    if (!runtime.isOnline()) {
      return { added: 0, ...counts(items) };
    }

    let added = 0;
    for (const original of items.filter((item) => isDue(item, now))) {
      if (epoch !== ticket) return { added, ...counts(items) };
      const current = items.find((item) => item.id === original.id);
      if (!current || !isDue(current, runtime.now())) continue;
      const syncing = markSyncing(current, runtime.now());
      items = items.map((item) => (item.id === syncing.id ? syncing : item));
      cache = items;
      await repository.put(syncing);
      emit();

      if (isbnExistsInLibrary(syncing.isbn, runtime.listBooks())) {
        items = items.filter((item) => item.id !== syncing.id);
        cache = items;
        await repository.delete(syncing.id);
        emit();
        continue;
      }

      const step = decideAfterLookup(
        syncing,
        await lookupOutcome(syncing.isbn),
        runtime.now(),
        runtime.newId(),
        runtime.limits,
      );
      if (epoch !== ticket) return { added, ...counts(items) };
      if (step.book) {
        runtime.addBook(step.book);
        added += 1;
      }
      const saved = step.item;
      if (saved) {
        items = items.map((item) => (item.id === syncing.id ? saved : item));
        await repository.put(saved);
      } else {
        items = items.filter((item) => item.id !== syncing.id);
        await repository.delete(syncing.id);
      }
      cache = items;
      emit();
    }

    if (added > 0) {
      try {
        await runtime.syncLibrary();
      } catch {
        // The book is already in the local library. Cloud sync retries on its own.
      }
    }

    return { added, ...counts(items) };
  });
}
