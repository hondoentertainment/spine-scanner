import type { BookEntry, MetadataSource } from '../types.ts';
import { generateAmazonLink } from '../utils/amazonLink.ts';
import { normalizeToIsbn13 } from '../utils/isbnValidation.ts';

/** How many captures we keep, and how much photo data they may use. */
export const SCAN_QUEUE_LIMITS = {
  maxItems: 20,
  maxBytes: 32 * 1024 * 1024,
  maxPhotoBytes: 1_500_000,
  maxAttempts: 5,
  baseDelayMs: 2_000,
  maxDelayMs: 5 * 60_000,
} as const;

export type ScanQueueLimits = typeof SCAN_QUEUE_LIMITS;

export type ScanQueueStatus = 'pending' | 'syncing' | 'failed';

export type ScanCaptureSource = 'scan' | 'manual' | 'ocr' | 'barcode' | 'suggestion' | 'photo';

export interface QueuedScan {
  id: string;
  dedupeKey: string;
  isbn: string;
  source: ScanCaptureSource;
  photo?: Blob;
  photoBytes: number;
  status: ScanQueueStatus;
  attempts: number;
  nextAttemptAt: number;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
  locationRoom?: string;
  locationCase?: string;
  locationShelf?: string;
}

export interface ScanLookupMetadata {
  title: string;
  authors: string[];
  pageCount: number;
  thumbnail: string;
  isbn: string;
  source: MetadataSource;
}

export type EnqueueResult =
  | { status: 'queued'; item: QueuedScan }
  | { status: 'duplicate'; item: QueuedScan }
  | { status: 'full' };

export interface IncomingScan {
  id: string;
  isbn: string;
  source: ScanCaptureSource;
  photo?: Blob;
  /** Failures that already happened before the item was stored, such as a lookup that just threw. */
  attempts?: number;
  nextAttemptAt?: number;
  lastError?: string;
  locationRoom?: string;
  locationCase?: string;
  locationShelf?: string;
}

export function scanDedupeKey(isbn: string): string {
  return `isbn:${normalizeToIsbn13(isbn)}`;
}

/** Delay before attempt N (1-based) is allowed to run again. */
export function retryDelayMs(attempts: number, limits: ScanQueueLimits = SCAN_QUEUE_LIMITS): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(limits.baseDelayMs * (2 ** exponent), limits.maxDelayMs);
}

export function queuePhotoBytes(items: readonly QueuedScan[]): number {
  return items.reduce((sum, item) => sum + item.photoBytes, 0);
}

function withoutOversizedPhoto(photo: Blob | undefined, limits: ScanQueueLimits): { photo?: Blob; photoBytes: number } {
  if (!photo || photo.size <= 0) return { photoBytes: 0 };
  if (photo.size > limits.maxPhotoBytes) return { photoBytes: 0 };
  return { photo, photoBytes: photo.size };
}

/**
 * Decide whether a capture fits, dropping the oldest failed rows first.
 * Pending and syncing rows are kept: those scans have not landed in the library yet.
 */
export function planEnqueue(
  existing: readonly QueuedScan[],
  incoming: IncomingScan,
  now: number,
  limits: ScanQueueLimits = SCAN_QUEUE_LIMITS,
): { items: QueuedScan[]; result: EnqueueResult } {
  const isbn = normalizeToIsbn13(incoming.isbn);
  const dedupeKey = scanDedupeKey(isbn);
  const keptPhoto = withoutOversizedPhoto(incoming.photo, limits);
  const current = existing.find((item) => item.dedupeKey === dedupeKey);
  if (current) {
    const incomingHasLocation = Boolean(incoming.locationRoom || incoming.locationCase || incoming.locationShelf);
    const withUpdate = {
      ...current,
      ...(!current.photo && keptPhoto.photo
        ? { photo: keptPhoto.photo, photoBytes: keptPhoto.photoBytes }
        : {}),
      ...(incomingHasLocation
        ? {
          locationRoom: incoming.locationRoom,
          locationCase: incoming.locationCase,
          locationShelf: incoming.locationShelf,
        }
        : {}),
      updatedAt: now,
    };
    const items = existing.map((item) => (item.id === current.id ? withUpdate : { ...item }));
    return { items, result: { status: 'duplicate', item: withUpdate } };
  }

  const items = existing.map((item) => ({ ...item }));
  const candidateBytes = keptPhoto.photoBytes;
  if (candidateBytes > limits.maxBytes) {
    return { items, result: { status: 'full' } };
  }

  while (items.length + 1 > limits.maxItems || queuePhotoBytes(items) + candidateBytes > limits.maxBytes) {
    const failed = items
      .filter((item) => item.status === 'failed')
      .sort((a, b) => a.createdAt - b.createdAt);
    const oldest = failed[0];
    if (!oldest) return { items: existing.map((item) => ({ ...item })), result: { status: 'full' } };
    const index = items.findIndex((item) => item.id === oldest.id);
    items.splice(index, 1);
  }

  const item: QueuedScan = {
    id: incoming.id,
    dedupeKey,
    isbn,
    source: incoming.source,
    photo: keptPhoto.photo,
    photoBytes: keptPhoto.photoBytes,
    status: 'pending',
    attempts: incoming.attempts ?? 0,
    nextAttemptAt: incoming.nextAttemptAt ?? 0,
    lastError: incoming.lastError,
    createdAt: now,
    updatedAt: now,
    ...(incoming.locationRoom ? { locationRoom: incoming.locationRoom } : {}),
    ...(incoming.locationCase ? { locationCase: incoming.locationCase } : {}),
    ...(incoming.locationShelf ? { locationShelf: incoming.locationShelf } : {}),
  };
  items.push(item);
  return { items, result: { status: 'queued', item } };
}

export function bookFromQueuedLookup(
  item: QueuedScan,
  metadata: ScanLookupMetadata,
  bookId: string,
  now: number,
): BookEntry {
  const isbn = normalizeToIsbn13(metadata.isbn || item.isbn);
  return {
    id: bookId,
    isbn,
    title: metadata.title,
    author: metadata.authors.join(', '),
    pageCount: metadata.pageCount,
    amazonLink: generateAmazonLink(isbn),
    coverImg: metadata.thumbnail,
    status: 'to-read',
    notes: '',
    dateAdded: new Date(now).toISOString(),
    shelfIds: [],
    metadataSource: metadata.source,
    ...(item.locationRoom ? { locationRoom: item.locationRoom } : {}),
    ...(item.locationCase ? { locationCase: item.locationCase } : {}),
    ...(item.locationShelf ? { locationShelf: item.locationShelf } : {}),
  };
}

export function bookFromQueuedMiss(item: QueuedScan, bookId: string, now: number): BookEntry {
  return {
    id: bookId,
    isbn: item.isbn,
    title: 'Unknown Title',
    author: 'Unknown Author',
    pageCount: 0,
    amazonLink: generateAmazonLink(item.isbn),
    coverImg: '',
    status: 'to-read',
    notes: '',
    dateAdded: new Date(now).toISOString(),
    shelfIds: [],
    needsReview: true,
    reviewReason: 'Saved offline. Details were not found when the scan synced.',
    metadataSource: 'manual',
    ...(item.locationRoom ? { locationRoom: item.locationRoom } : {}),
    ...(item.locationCase ? { locationCase: item.locationCase } : {}),
    ...(item.locationShelf ? { locationShelf: item.locationShelf } : {}),
  };
}

export type LookupOutcome =
  | { kind: 'found'; metadata: ScanLookupMetadata }
  | { kind: 'missing' }
  | { kind: 'network'; message: string };

export interface ProcessStep {
  /** Row to write back. Null deletes it. */
  item: QueuedScan | null;
  book: BookEntry | null;
}

/** What one queue row should do after a lookup attempt. The caller checks the library first. */
export function decideAfterLookup(
  item: QueuedScan,
  outcome: LookupOutcome,
  now: number,
  bookId: string,
  limits: ScanQueueLimits = SCAN_QUEUE_LIMITS,
): ProcessStep {
  if (outcome.kind === 'found') {
    return { item: null, book: bookFromQueuedLookup(item, outcome.metadata, bookId, now) };
  }
  if (outcome.kind === 'missing') {
    return { item: null, book: bookFromQueuedMiss(item, bookId, now) };
  }

  const attempts = item.attempts + 1;
  const failed = attempts >= limits.maxAttempts;
  return {
    item: {
      ...item,
      status: failed ? 'failed' : 'pending',
      attempts,
      nextAttemptAt: failed ? 0 : now + retryDelayMs(attempts, limits),
      lastError: outcome.message || 'Could not reach the book lookup.',
      updatedAt: now,
    },
    book: null,
  };
}

export function recoverInterrupted(items: readonly QueuedScan[], now: number): QueuedScan[] {
  return items.map((item) => (
    item.status === 'syncing'
      ? { ...item, status: 'pending', updatedAt: now }
      : item
  ));
}

export function isDue(item: QueuedScan, now: number): boolean {
  return item.status === 'pending' && item.nextAttemptAt <= now;
}

export function markSyncing(item: QueuedScan, now: number): QueuedScan {
  return { ...item, status: 'syncing', updatedAt: now };
}

export function retryFailedItem(item: QueuedScan, now: number): QueuedScan | null {
  if (item.status !== 'failed') return null;
  return {
    ...item,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    lastError: undefined,
    updatedAt: now,
  };
}

export interface ScanQueueSummary {
  pending: number;
  syncing: number;
  failed: number;
  state: 'idle' | ScanQueueStatus;
  label: string;
}

function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function summarizeScanQueue(items: readonly QueuedScan[]): ScanQueueSummary {
  const pending = items.filter((item) => item.status === 'pending').length;
  const syncing = items.filter((item) => item.status === 'syncing').length;
  const failed = items.filter((item) => item.status === 'failed').length;
  if (syncing > 0) {
    return {
      pending,
      syncing,
      failed,
      state: 'syncing',
      label: `Syncing ${countLabel(syncing, 'saved scan', 'saved scans')}`,
    };
  }
  if (failed > 0 && pending > 0) {
    return {
      pending,
      syncing,
      failed,
      state: 'failed',
      label: `${countLabel(pending, 'scan', 'scans')} waiting · ${countLabel(failed, 'scan', 'scans')} couldn't sync`,
    };
  }
  if (failed > 0) {
    return {
      pending,
      syncing,
      failed,
      state: 'failed',
      label: `${countLabel(failed, "scan couldn't sync", "scans couldn't sync")}`,
    };
  }
  if (pending > 0) {
    return {
      pending,
      syncing,
      failed,
      state: 'pending',
      label: `${countLabel(pending, 'scan', 'scans')} saved on this device`,
    };
  }
  return { pending: 0, syncing: 0, failed: 0, state: 'idle', label: '' };
}

export function isConnectivityError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (error instanceof TypeError) return true;
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /network|offline|failed to fetch|timeout|abort|load failed/i.test(message);
}
