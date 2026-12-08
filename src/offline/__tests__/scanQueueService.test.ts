import { afterEach, describe, expect, it, vi } from 'vitest';
import { setCloudLinkDecision } from '../../lib/cloudLink.ts';
import { useAuthStore } from '../../store/useAuthStore.ts';
import { useBookStore } from '../../store/useBookStore.ts';
import type { BookEntry } from '../../types.ts';
import { SCAN_QUEUE_LIMITS, scanDedupeKey, type QueuedScan } from '../scanQueueLogic.ts';
import { createMemoryScanQueueRepository } from '../scanQueueRepository.ts';
import {
  clearOfflineScanQueue,
  configureScanQueueForTests,
  discardFailedScan,
  dropScanQueueCacheForTests,
  flushOfflineScanQueue,
  invalidateOfflineScanQueue,
  maySyncRestoredLibrary,
  queueCapturedScan,
  readScanQueue,
  retryFailedScan,
} from '../scanQueueService.ts';

const limits = { ...SCAN_QUEUE_LIMITS, maxAttempts: 2, baseDelayMs: 25, maxDelayMs: 100 };

function queued(overrides: Partial<QueuedScan> = {}): QueuedScan {
  return {
    id: 'scan-1',
    dedupeKey: scanDedupeKey('9780141036144'),
    isbn: '9780141036144',
    source: 'barcode',
    photoBytes: 4,
    photo: new Blob(['jpeg']),
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function harness(books: BookEntry[] = []) {
  const library = [...books];
  const repo = createMemoryScanQueueRepository();
  const lookup = vi.fn<(isbn: string) => Promise<{ title: string; authors: string[]; pageCount: number; thumbnail: string; isbn: string; source: 'google_books' } | null>>();
  const syncLibrary = vi.fn(async () => undefined);
  let now = 1_000;
  let online = true;
  configureScanQueueForTests({
    repository: repo,
    runtime: {
      now: () => now,
      isOnline: () => online,
      lookup,
      listBooks: () => library,
      addBook: (book) => { library.unshift(book); },
      syncLibrary,
      newId: () => `book-${library.length + 1}`,
      limits,
    },
  });
  return {
    library,
    repo,
    lookup,
    syncLibrary,
    setNow: (value: number) => { now = value; },
    setOnline: (value: boolean) => { online = value; },
  };
}

describe('scan queue service', () => {
  afterEach(async () => {
    await clearOfflineScanQueue();
    configureScanQueueForTests(null);
  });

  it('keeps a scan across a fresh read and adds it once the lookup succeeds', async () => {
    const { library, lookup, syncLibrary } = harness();
    lookup.mockResolvedValue({
      title: '1984',
      authors: ['George Orwell'],
      pageCount: 328,
      thumbnail: 'https://example.com/1984.jpg',
      isbn: '9780141036144',
      source: 'google_books',
    });

    const photo = new Blob(['frame'], { type: 'image/jpeg' });
    const queuedResult = await queueCapturedScan({ isbn: '9780141036144', source: 'barcode', photo });
    expect(queuedResult.status).toBe('queued');
    const again = await queueCapturedScan({ isbn: '978-0-14-103614-4', source: 'scan' });
    expect(again.status).toBe('duplicate');
    dropScanQueueCacheForTests();
    const stored = await readScanQueue();
    expect(stored).toHaveLength(1);
    expect(stored[0].photoBytes).toBe(photo.size);
    expect(stored[0].photo).toBe(photo);

    const flushed = await flushOfflineScanQueue();
    expect(flushed.added).toBe(1);
    expect(library.map((book) => book.title)).toEqual(['1984']);
    expect(await readScanQueue()).toEqual([]);
    expect(syncLibrary).toHaveBeenCalledOnce();
  });

  it('does not add a second copy when the ISBN is already on the shelf', async () => {
    const existing = {
      id: 'already',
      isbn: '9780141036144',
      title: '1984',
      author: 'George Orwell',
      pageCount: 328,
      amazonLink: '',
      coverImg: '',
      status: 'to-read',
      notes: '',
      dateAdded: '2020-01-01T00:00:00.000Z',
      shelfIds: [],
    } satisfies BookEntry;
    const { library, lookup, repo } = harness([existing]);
    await repo.put(queued());
    dropScanQueueCacheForTests();

    const flushed = await flushOfflineScanQueue();
    expect(flushed.added).toBe(0);
    expect(lookup).not.toHaveBeenCalled();
    expect(library).toHaveLength(1);
    expect(await readScanQueue()).toEqual([]);
  });

  it('adds one book when two saved scans share an ISBN', async () => {
    const { library, lookup, repo } = harness();
    lookup.mockResolvedValue({
      title: '1984',
      authors: ['George Orwell'],
      pageCount: 328,
      thumbnail: '',
      isbn: '9780141036144',
      source: 'google_books',
    });
    await repo.put(queued({ id: 'first', createdAt: 1 }));
    await repo.put(queued({ id: 'second', createdAt: 2 }));
    dropScanQueueCacheForTests();

    await flushOfflineScanQueue();
    expect(library).toHaveLength(1);
    expect(await readScanQueue()).toEqual([]);
    expect(lookup).toHaveBeenCalledOnce();
  });

  it('waits offline, retries, and lets the reader discard a failed scan', async () => {
    const { lookup, setOnline, setNow } = harness();
    lookup.mockRejectedValue(new Error('offline'));
    await queueCapturedScan({ isbn: '9780306406157', source: 'manual' });

    setOnline(false);
    dropScanQueueCacheForTests();
    const offline = await flushOfflineScanQueue();
    expect(offline.added).toBe(0);
    expect(lookup).not.toHaveBeenCalled();
    expect((await readScanQueue())[0].status).toBe('pending');

    setOnline(true);
    const first = await flushOfflineScanQueue();
    expect(first.pending).toBe(1);
    expect((await readScanQueue())[0].attempts).toBe(1);

    setNow(1_000 + limits.baseDelayMs);
    const second = await flushOfflineScanQueue();
    expect(second.failed).toBe(1);
    const failed = (await readScanQueue())[0];
    expect(failed.status).toBe('failed');

    await discardFailedScan(failed.id);
    expect(await readScanQueue()).toEqual([]);
  });

  it('retries a failed scan immediately', async () => {
    const { lookup, repo, library } = harness();
    await repo.put(queued({
      status: 'failed',
      attempts: 2,
      lastError: 'offline',
      isbn: '9780306406157',
      dedupeKey: scanDedupeKey('9780306406157'),
    }));
    dropScanQueueCacheForTests();
    lookup.mockResolvedValue({
      title: 'Neuromancer',
      authors: ['William Gibson'],
      pageCount: 271,
      thumbnail: '',
      isbn: '9780306406157',
      source: 'google_books',
    });

    await retryFailedScan('scan-1');
    expect((await readScanQueue())[0].status).toBe('pending');
    await flushOfflineScanQueue();
    expect(library[0].title).toBe('Neuromancer');
  });

  it('leaves a waiting scan in place when discard is asked for the wrong id', async () => {
    const { repo } = harness();
    await repo.put(queued());
    dropScanQueueCacheForTests();
    await discardFailedScan('scan-1');
    expect(await readScanQueue()).toHaveLength(1);
  });

  it('saves a review copy when the lookup has no match', async () => {
    const { lookup, library } = harness();
    lookup.mockResolvedValue(null);
    await queueCapturedScan({ isbn: '9780553213119', source: 'ocr' });
    await flushOfflineScanQueue();
    expect(library[0]).toMatchObject({ title: 'Unknown Title', needsReview: true });
    expect(await readScanQueue()).toEqual([]);
  });

  it('does not add the book when local data is cleared during the lookup', async () => {
    const { lookup, library } = harness();
    let finish: (value: null) => void = () => {};
    lookup.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await queueCapturedScan({ isbn: '9780141036144', source: 'scan' });
    const flushing = flushOfflineScanQueue();
    await vi.waitFor(() => expect(lookup).toHaveBeenCalled());
    invalidateOfflineScanQueue();
    finish(null);
    await flushing;
    expect(library).toHaveLength(0);
  });

  it('uploads a restored scan only after cloud linking was accepted', () => {
    useAuthStore.setState({ user: null, pendingCloudLink: false });
    expect(maySyncRestoredLibrary()).toBe(false);

    useAuthStore.setState({
      user: { id: 'reader' } as never,
      pendingCloudLink: true,
    });
    useBookStore.setState({
      books: [{
        id: 'local',
        isbn: '9780141036144',
        title: '1984',
        author: 'George Orwell',
        pageCount: 328,
        amazonLink: '',
        coverImg: '',
        status: 'to-read',
        notes: '',
        dateAdded: '2020-01-01T00:00:00.000Z',
        shelfIds: [],
      }],
      shelves: [],
    });
    expect(maySyncRestoredLibrary()).toBe(false);

    setCloudLinkDecision('reader', 'later');
    useAuthStore.setState({ pendingCloudLink: false });
    expect(maySyncRestoredLibrary()).toBe(false);

    setCloudLinkDecision('reader', 'merged');
    expect(maySyncRestoredLibrary()).toBe(true);

    useBookStore.setState({ books: [], shelves: [] });
    useAuthStore.setState({ user: null, pendingCloudLink: false });
    localStorage.removeItem('spine-scanner.cloud-link');
  });

  it('resumes a scan that was left syncing when the app closed', async () => {
    const { lookup, repo, library } = harness();
    await repo.put(queued({ status: 'syncing' }));
    dropScanQueueCacheForTests();
    lookup.mockResolvedValue({
      title: '1984',
      authors: ['George Orwell'],
      pageCount: 328,
      thumbnail: '',
      isbn: '9780141036144',
      source: 'google_books',
    });
    await flushOfflineScanQueue();
    expect(library[0].title).toBe('1984');
  });
});
