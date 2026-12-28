import { describe, expect, it } from 'vitest';
import type { BookEntry } from '../../types.ts';
import {
  bookFromQueuedLookup,
  bookFromQueuedMiss,
  decideAfterLookup,
  isConnectivityError,
  isDue,
  planEnqueue,
  recoverInterrupted,
  retryDelayMs,
  retryFailedItem,
  SCAN_QUEUE_LIMITS,
  scanDedupeKey,
  summarizeScanQueue,
  type QueuedScan,
} from '../scanQueueLogic.ts';

function row(overrides: Partial<QueuedScan> = {}): QueuedScan {
  return {
    id: overrides.id ?? 'scan-1',
    dedupeKey: overrides.dedupeKey ?? scanDedupeKey('9780141036144'),
    isbn: overrides.isbn ?? '9780141036144',
    source: 'scan',
    photoBytes: 0,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function incoming(id: string, isbn = '9780141036144', photo?: Blob) {
  return { id, isbn, source: 'scan' as const, photo };
}

describe('scan queue logic', () => {
  it('keeps a shelf tag on a queued scan and stamps it onto the added book', () => {
    const planned = planEnqueue([], {
      id: 'scan-loc',
      isbn: '9780141036144',
      source: 'scan',
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '2',
    }, 10);
    expect(planned.result.status).toBe('queued');
    const item = planned.items[0];
    expect(item).toMatchObject({
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '2',
    });
    expect(bookFromQueuedLookup(item, {
      title: '1984',
      authors: ['George Orwell'],
      pageCount: 328,
      thumbnail: '',
      isbn: '9780141036144',
      source: 'google_books',
    }, 'book-1', 20)).toMatchObject({
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '2',
    });
  });

  it('backs off and then stops lengthening the wait', () => {
    expect(retryDelayMs(1)).toBe(2_000);
    expect(retryDelayMs(2)).toBe(4_000);
    expect(retryDelayMs(3)).toBe(8_000);
    expect(retryDelayMs(20)).toBe(SCAN_QUEUE_LIMITS.maxDelayMs);
  });

  it('updates a duplicate queued scan with the later shelf tag', () => {
    const first = planEnqueue([], incoming('a'), 10);
    const second = planEnqueue(first.items, {
      id: 'b',
      isbn: '9780141036144',
      source: 'scan',
      locationRoom: 'Hall',
      locationCase: 'Pine',
      locationShelf: '1',
    }, 20);
    expect(second.result.status).toBe('duplicate');
    expect(second.items).toHaveLength(1);
    expect(second.items[0]).toMatchObject({
      id: 'a',
      locationRoom: 'Hall',
      locationCase: 'Pine',
      locationShelf: '1',
    });
  });

  it('stores one row per ISBN and keeps a later photo', () => {
    const first = planEnqueue([], incoming('a', '978-0-14-103614-4'), 10);
    expect(first.result.status).toBe('queued');
    if (first.result.status !== 'queued') return;
    expect(first.result.item.isbn).toBe('9780141036144');
    expect(first.result.item.dedupeKey).toBe('isbn:9780141036144');

    const photo = new Blob(['spine'], { type: 'image/jpeg' });
    const second = planEnqueue(first.items, incoming('b', '9780141036144', photo), 20);
    expect(second.result.status).toBe('duplicate');
    expect(second.items).toHaveLength(1);
    expect(second.items[0].photo).toBe(photo);
    expect(second.items[0].photoBytes).toBe(photo.size);
    expect(second.items[0].id).toBe('a');
  });

  it('drops an oversized photo but still saves the ISBN', () => {
    const huge = new Blob([new Uint8Array(SCAN_QUEUE_LIMITS.maxPhotoBytes + 1)]);
    const planned = planEnqueue([], incoming('a', '9780141036144', huge), 10);
    expect(planned.result.status).toBe('queued');
    expect(planned.items[0].photo).toBeUndefined();
    expect(planned.items[0].photoBytes).toBe(0);
  });

  it('evicts the oldest failed scan when the queue is full', () => {
    const limits = { ...SCAN_QUEUE_LIMITS, maxItems: 2 };
    const existing = [
      row({ id: 'old-fail', status: 'failed', createdAt: 1 }),
      row({ id: 'keep', isbn: '9780306406157', dedupeKey: scanDedupeKey('9780306406157'), status: 'pending', createdAt: 2 }),
    ];
    const planned = planEnqueue(existing, incoming('new', '9780553213119'), 30, limits);
    expect(planned.result.status).toBe('queued');
    expect(planned.items.map((item) => item.id)).toEqual(['keep', 'new']);
  });

  it('refuses a new scan when every stored scan still needs to sync', () => {
    const limits = { ...SCAN_QUEUE_LIMITS, maxItems: 1 };
    const existing = [row({ id: 'pending', status: 'pending' })];
    const planned = planEnqueue(existing, incoming('new', '9780306406157'), 30, limits);
    expect(planned.result.status).toBe('full');
    expect(planned.items.map((item) => item.id)).toEqual(['pending']);
  });

  it('frees byte budget by dropping a failed photo first', () => {
    const limits = { ...SCAN_QUEUE_LIMITS, maxBytes: 100, maxPhotoBytes: 80 };
    const bulky = new Blob([new Uint8Array(80)]);
    const existing = [row({ id: 'failed-photo', status: 'failed', photo: bulky, photoBytes: 80 })];
    const nextPhoto = new Blob([new Uint8Array(80)]);
    const planned = planEnqueue(existing, incoming('new', '9780306406157', nextPhoto), 5, limits);
    expect(planned.result.status).toBe('queued');
    expect(planned.items).toHaveLength(1);
    expect(planned.items[0].id).toBe('new');
  });

  it('adds a looked-up book and a review copy when nothing is found', () => {
    const item = row();
    const found = decideAfterLookup(item, {
      kind: 'found',
      metadata: {
        title: '1984',
        authors: ['George Orwell'],
        pageCount: 328,
        thumbnail: 'https://example.com/cover.jpg',
        isbn: item.isbn,
        source: 'google_books',
      },
    }, 50, 'book-1');
    expect(found.item).toBeNull();
    expect(found.book).toMatchObject({
      id: 'book-1',
      isbn: item.isbn,
      title: '1984',
      author: 'George Orwell',
      pageCount: 328,
      coverImg: 'https://example.com/cover.jpg',
      metadataSource: 'google_books',
    });

    const missing = decideAfterLookup(item, { kind: 'missing' }, 50, 'book-2');
    expect(missing.item).toBeNull();
    expect(missing.book).toMatchObject({
      title: 'Unknown Title',
      needsReview: true,
      metadataSource: 'manual',
    });
  });

  it('retries with backoff and then marks the scan failed', () => {
    const limits = { ...SCAN_QUEUE_LIMITS, maxAttempts: 2, baseDelayMs: 10, maxDelayMs: 50 };
    const first = decideAfterLookup(row(), { kind: 'network', message: 'offline' }, 100, 'book', limits);
    expect(first.book).toBeNull();
    expect(first.item).toMatchObject({ status: 'pending', attempts: 1, nextAttemptAt: 110, lastError: 'offline' });

    const second = decideAfterLookup(first.item!, { kind: 'network', message: 'still offline' }, 200, 'book', limits);
    expect(second.item).toMatchObject({ status: 'failed', attempts: 2, nextAttemptAt: 0 });
  });

  it('turns an interrupted sync back into a waiting scan', () => {
    const [item] = recoverInterrupted([row({ status: 'syncing' })], 40);
    expect(item.status).toBe('pending');
    expect(item.updatedAt).toBe(40);
    expect(isDue(item, 40)).toBe(true);
    expect(isDue(row({ nextAttemptAt: 500 }), 40)).toBe(false);
  });

  it('retries only failed rows', () => {
    expect(retryFailedItem(row({ status: 'pending' }), 10)).toBeNull();
    expect(retryFailedItem(row({ status: 'failed', attempts: 5, lastError: 'nope' }), 10)).toMatchObject({
      status: 'pending',
      attempts: 0,
      nextAttemptAt: 0,
      lastError: undefined,
    });
  });

  it('describes pending, syncing, and failed counts', () => {
    expect(summarizeScanQueue([]).state).toBe('idle');
    expect(summarizeScanQueue([row()]).label).toBe('1 scan saved on this device');
    expect(summarizeScanQueue([row(), row({ id: 'b', isbn: '9780306406157', dedupeKey: 'isbn:9780306406157' })]).label)
      .toBe('2 scans saved on this device');
    expect(summarizeScanQueue([row({ status: 'syncing' })]).state).toBe('syncing');
    expect(summarizeScanQueue([row({ status: 'failed' })]).label).toBe("1 scan couldn't sync");
    const mixed = summarizeScanQueue([row(), row({ id: 'b', isbn: '9780306406157', dedupeKey: 'isbn:9780306406157', status: 'failed' })]);
    expect(mixed.state).toBe('failed');
    expect(mixed.label).toContain('waiting');
    expect(mixed.label).toContain("couldn't sync");
  });

  it('treats fetch failures as connectivity problems', () => {
    expect(isConnectivityError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isConnectivityError(new Error('Network error'))).toBe(true);
    expect(isConnectivityError(new Error('checksum'))).toBe(false);
  });

  it('builds library rows without sharing the queue id', () => {
    const item = row();
    const lookedUp = bookFromQueuedLookup(item, {
      title: 'Title',
      authors: ['A', 'B'],
      pageCount: 12,
      thumbnail: '',
      isbn: item.isbn,
      source: 'open_library',
    }, 'library-id', 80);
    const missed = bookFromQueuedMiss(item, 'other-id', 80);
    const stored: BookEntry[] = [lookedUp, missed];
    expect(stored.map((book) => book.id)).toEqual(['library-id', 'other-id']);
    expect(lookedUp.author).toBe('A, B');
  });
});
