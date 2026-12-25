import { parseSpineText } from './parseSpineText.ts';
import type { LiveSpineTrack } from './liveSpineLook.ts';
import { isValidIsbn, normalizeToIsbn13 } from '../utils/isbnValidation.ts';
import { isUsableLiveTitle } from './liveMatch.ts';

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
  if (track.isbn && isValidIsbn(track.isbn.replace(/[^0-9Xx]/g, ''))) {
    return track.readConfidence >= 0.55;
  }
  if (normalizeLiveTitle(track.title) === UNKNOWN_TITLE || !track.title.trim()) return false;
  if (!isUsableLiveTitle(track.title)) return false;
  return track.readConfidence >= LIVE_MIN_CONFIDENCE;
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
export function pickNextLiveOcrTrack(tracks: LiveSpineTrack[]): LiveSpineTrack | undefined {
  return tracks
    .filter((track) => track.misses === 0 && track.hits >= 2 && !track.added)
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
