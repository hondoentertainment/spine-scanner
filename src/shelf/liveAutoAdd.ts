import { parseSpineText } from './parseSpineText.ts';
import type { LiveSpineTrack, SpineOrientation } from './liveSpineLook.ts';
import type { ShelfReviewItem } from './types.ts';
import { isValidIsbn, normalizeToIsbn13 } from '../utils/isbnValidation.ts';

export const LIVE_MIN_HITS = 3;
export const LIVE_MIN_STABLE_READS = 2;
export const LIVE_MIN_CONFIDENCE = 0.68;

export interface LiveRecognition {
  title: string;
  author: string;
  isbn: string;
  confidence: number;
}

const UNKNOWN_TITLE = 'unknown title';
const UNKNOWN_AUTHOR = 'unknown author';

export function normalizeLiveTitle(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function recognitionKey(input: { isbn?: string; title?: string; author?: string }): string {
  const isbn = (input.isbn ?? '').replace(/[^0-9Xx]/g, '').replace(/x$/i, 'X');
  if ((isbn.length === 10 || isbn.length === 13) && isValidIsbn(isbn)) {
    return `isbn:${normalizeToIsbn13(isbn)}`;
  }
  const title = normalizeLiveTitle(input.title ?? '');
  if (!title || title === UNKNOWN_TITLE) return '';
  const author = normalizeLiveTitle(input.author ?? '');
  return `title:${title}|${author && author !== UNKNOWN_AUTHOR ? author : ''}`;
}

export function readLiveRecognition(text: string, ocrConfidence?: number): LiveRecognition {
  const parsed = parseSpineText(text);
  let confidence = parsed.confidence;
  if (typeof ocrConfidence === 'number') {
    confidence = Math.max(0, Math.min(1, (confidence + ocrConfidence / 100) / 2));
  }
  return {
    title: parsed.title,
    author: parsed.author,
    isbn: parsed.isbn ?? '',
    confidence,
  };
}

export function applyLiveRecognition(
  track: LiveSpineTrack,
  recognition: LiveRecognition,
): LiveSpineTrack {
  const key = recognitionKey(recognition);
  const same = Boolean(key) && key === track.recognitionKey;
  return {
    ...track,
    title: recognition.title,
    author: recognition.author,
    isbn: recognition.isbn,
    readConfidence: recognition.confidence,
    recognitionKey: key,
    stableReads: key ? (same ? track.stableReads + 1 : 1) : 0,
  };
}

export function isConfidentLiveRead(track: LiveSpineTrack): boolean {
  if (!track.recognitionKey) return false;
  if (recognitionKey(track).startsWith('isbn:')) {
    return track.readConfidence >= 0.75;
  }
  if (normalizeLiveTitle(track.title) === UNKNOWN_TITLE || !track.title.trim()) return false;
  return false; // OCR title guesses require review, never automatic writes.
}

/** Outlines stay up for a weak read. Auto-add waits until the read is stable. */
export function isReadyToAutoAdd(track: LiveSpineTrack): boolean {
  if (track.added || track.skippedDuplicate) return false;
  if (track.misses > 0) return false;
  if (track.hits < LIVE_MIN_HITS) return false;
  if (track.stableReads < LIVE_MIN_STABLE_READS) return false;
  return isConfidentLiveRead(track);
}

/**
 * Pick the next spine to read. Unread tracks go first, then the one whose last
 * attempt is oldest, so an unreadable spine cannot monopolize OCR.
 */
export function pickNextLiveOcrTrack(tracks: LiveSpineTrack[], autoAddEnabled = false): LiveSpineTrack | undefined {
  return tracks
    .filter((track) => {
      if (track.misses > 0 || track.hits < 2 || track.added || track.skippedDuplicate) return false;
      // Shelf review can rest a settled ISBN. Auto mode must keep trying until
      // the add is actually resolved (added/duplicate/skipped above), not just
      // eligible: a transient write failure can leave a confident track pending.
      if (recognitionKey(track).startsWith('isbn:')) return autoAddEnabled || !isReadyToAutoAdd(track);
      // Title-only reads never auto-add; keep the existing bounded orientation search.
      return !(track.stableReads >= LIVE_MIN_STABLE_READS
        && track.readConfidence >= 0.72 && (track.ocrAttempts ?? 0) >= 3);
    })
    .sort((a, b) => (
      a.lastOcrAt - b.lastOcrAt
      || a.stableReads - b.stableReads
      || b.detectConfidence - a.detectConfidence
    ))[0];
}

export function liveTitleLabel(track: LiveSpineTrack): string {
  const title = track.title.trim();
  if (!title || normalizeLiveTitle(title) === UNKNOWN_TITLE) return '';
  return title;
}

/**
 * Remembers spines already converted while they stay in view, so a still
 * camera does not add the same book on every detection tick.
 */
export class LiveAddGuard {
  private readonly seen = new Set<string>();

  has(key: string): boolean {
    return Boolean(key) && this.seen.has(key);
  }

  mark(key: string): void {
    if (key) this.seen.add(key);
  }

  /** Drop keys that left the frame so a later pass can use library duplicate checks. */
  retain(activeKeys: Iterable<string>): void {
    const keep = new Set([...activeKeys].filter(Boolean));
    for (const key of [...this.seen]) {
      if (!keep.has(key)) this.seen.delete(key);
    }
  }

  clear(): void {
    this.seen.clear();
  }
}

export function titleAuthorExists(
  title: string,
  author: string,
  books: Array<{ title: string; author: string }>,
): boolean {
  const wantTitle = normalizeLiveTitle(title);
  if (!wantTitle || wantTitle === UNKNOWN_TITLE) return false;
  const wantAuthor = normalizeLiveTitle(author);
  return books.some((book) => {
    if (normalizeLiveTitle(book.title) !== wantTitle) return false;
    if (!wantAuthor || wantAuthor === UNKNOWN_AUTHOR) return true;
    return normalizeLiveTitle(book.author) === wantAuthor;
  });
}

/** Try the opposite direction and upright lettering when the first read is weak.
 * A good read repeats on a fresh frame before it can be trusted. */
export function nextLiveOrientation(track: LiveSpineTrack): SpineOrientation {
  if (track.preferredOrientation && track.readConfidence >= LIVE_MIN_CONFIDENCE
      && (track.isbn || (track.ocrAttempts ?? 0) >= 3)) return track.preferredOrientation;
  const box = track.observedBox ?? track.box;
  const orientations: SpineOrientation[] = box.height > box.width * 1.15
    ? ['clockwise', 'counterclockwise', 'upright']
    : ['upright', 'clockwise', 'counterclockwise'];
  return orientations[(track.ocrAttempts ?? 0) % orientations.length];
}

/** Try raw images first, then alternate raw and enhanced orientation rounds.
 * A pending Auto write continues cycling, so a recoverable enhanced read
 * cannot be stranded by subsequently unsuccessful raw retries. */
export function shouldEnhanceLiveOcr(track: LiveSpineTrack): boolean {
  const attempts = track.ocrAttempts ?? 0;
  return attempts >= 3 && Math.floor(attempts / 3) % 2 === 1;
}

export interface LiveReviewCandidate extends LiveRecognition {
  trackId: string;
  previewUrl: string;
  stableReads: number;
  rawText: string;
}

export const MAX_LIVE_REVIEW_ROWS = 100;

export function isReviewableLiveRead(track: LiveSpineTrack): boolean {
  return Boolean(track.recognitionKey) && track.readConfidence >= 0.52
    && (Boolean(track.isbn) || /[\p{L}]{2}/u.test(track.title) && normalizeLiveTitle(track.title) !== UNKNOWN_TITLE);
}

const isUserOwned = (row: ShelfReviewItem): boolean =>
  !row.liveReview || row.liveReview.userEdited === true;

const matchesLiveIdentity = (row: ShelfReviewItem, key: string): boolean =>
  Boolean(key) && (recognitionKey(row) === key || row.liveReview?.sourceKey === key);

/** Auto mode must not write around a pending explicit review decision/edit. */
export function hasUserReviewedLiveCandidate(rows: ShelfReviewItem[], candidate: LiveRecognition & { trackId: string }): boolean {
  const key = recognitionKey(candidate);
  return rows.some((row) => isUserOwned(row)
    && (row.id === candidate.trackId || matchesLiveIdentity(row, key)));
}

/** Keep the best read for each spine across camera movement. Same catalog
 * identity across separate tracks is one suggestion, not a second copy.
 * User-owned rows take precedence over automatic guesses. */
export function collectLiveReviewRow(rows: ShelfReviewItem[], candidate: LiveReviewCandidate): ShelfReviewItem[] {
  const key = recognitionKey(candidate);
  if (!key) return rows;
  const id = candidate.trackId;
  const byTrack = rows.findIndex((row) => row.id === id);
  // Keep the original OCR identity even if a person corrects the title/ISBN.
  // Prefer a user-owned match when a new track converges on an existing row.
  const ownedIdentity = rows.findIndex((row) => isUserOwned(row) && matchesLiveIdentity(row, key));
  const byIdentity = ownedIdentity >= 0 ? ownedIdentity : rows.findIndex((row) => matchesLiveIdentity(row, key));
  const index = byTrack >= 0 ? byTrack : byIdentity;
  const previous = rows[index];
  if (previous && isUserOwned(previous)) return rows;
  const corroborated = candidate.stableReads >= LIVE_MIN_STABLE_READS && candidate.confidence >= 0.72;
  // A later low-quality alternate orientation must not erase a useful read.
  if (previous && previous.confidence > candidate.confidence + 0.05) return rows;
  if (ownedIdentity >= 0) {
    // Only discard a conflicting automatic suggestion, never a reviewed row.
    return byTrack >= 0 ? rows.filter((_, i) => i !== byTrack) : rows;
  }
  if (index < 0 && rows.length >= MAX_LIVE_REVIEW_ROWS) return rows;
  const next: ShelfReviewItem = {
    id: previous?.id ?? id,
    title: candidate.title || 'Unknown Title',
    author: candidate.author || 'Unknown Author',
    isbn: candidate.isbn,
    pageCount: 0,
    coverImg: '',
    previewUrl: candidate.previewUrl,
    confidence: candidate.confidence,
    decision: corroborated || previous?.decision === 'accept' && recognitionKey(previous) === key ? 'accept' : 'reject',
    metadataSource: 'manual',
    detectionMethod: 'ocr',
    needsReview: true,
    reviewReason: corroborated
      ? 'Repeated live read. Verify the title, author and edition before adding.'
      : 'Unconfirmed live read. Check or edit it, then choose Keep.',
    rawText: candidate.rawText,
    liveReview: { sourceKey: key },
  };
  if (index < 0) return [...rows, next];
  if (byIdentity >= 0 && byTrack >= 0 && byIdentity !== byTrack) {
    return rows.filter((_, i) => i !== byIdentity).map((row) => row.id === previous.id ? next : row);
  }
  return rows.map((row, i) => i === index ? next : row);
}

export function applyLiveOcrAttempt(track: LiveSpineTrack, recognition: LiveRecognition, orientation: SpineOrientation, at: number): LiveSpineTrack {
  const key = recognitionKey(recognition);
  const priorKey = track.recognitionKey;
  const keepPrior = Boolean(priorKey) && key !== priorKey && (!key || recognition.confidence < track.readConfidence - 0.05);
  const next = keepPrior ? track : applyLiveRecognition(track, recognition);
  return { ...next, lastOcrAt: at, ocrAttempts: (track.ocrAttempts ?? 0) + 1,
    preferredOrientation: keepPrior ? track.preferredOrientation : orientation };
}
