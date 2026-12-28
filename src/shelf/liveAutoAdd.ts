import { isReadableSpineTitle, parseSpineText } from './parseSpineText.ts';
import type { LiveSpineTrack, SpineOrientation } from './liveSpineLook.ts';
import type { ShelfReviewItem } from './types.ts';
import { validatedCatalogIsbn } from './catalogRanking.ts';

export const LIVE_MIN_HITS = 3;
export const LIVE_MIN_STABLE_READS = 2;
export const LIVE_MIN_CONFIDENCE = 0.68;
export const LIVE_MAX_OCR_ATTEMPTS = 12;
export const LIVE_UNREADABLE_ATTEMPTS = 6;

export interface LiveRecognition {
  title: string;
  author: string;
  isbn: string;
  confidence: number;
  conflictingIsbns?: boolean;
}

const UNKNOWN_TITLE = 'unknown title';
const UNKNOWN_AUTHOR = 'unknown author';

export function normalizeLiveTitle(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** OCR placeholder strings are nonempty but carry no bibliographic evidence. */
function knownText(preferred: string, fallback: string | undefined, placeholder: string): string {
  for (const value of [preferred, fallback]) {
    if (value?.trim() && normalizeLiveTitle(value) !== placeholder) return value.trim();
  }
  return placeholder === UNKNOWN_TITLE ? 'Unknown Title' : 'Unknown Author';
}

export function recognitionKey(input: { isbn?: string; title?: string; author?: string }): string {
  const isbn = validatedCatalogIsbn(input.isbn ?? '');
  if (isbn) return `isbn:${isbn}`;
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
    // Two lines of upside-down noise can look like a title and byline.
    // Don't let structural scoring alone qualify weak text for review.
    if (!parsed.isbn && ocrConfidence < 45) confidence = Math.min(confidence, 0.5);
  }
  return {
    title: parsed.title,
    author: parsed.author,
    isbn: parsed.isbn ?? '',
    confidence: parsed.conflictingIsbns ? Math.min(confidence, 0.55) : confidence,
    conflictingIsbns: parsed.conflictingIsbns || undefined,
  };
}

export function applyLiveRecognition(
  track: LiveSpineTrack,
  recognition: LiveRecognition,
): LiveSpineTrack {
  if (recognition.conflictingIsbns) return { ...track, stableReads: 0, readConfidence: Math.min(track.readConfidence, 0.55) };
  const key = recognitionKey(recognition);
  const same = Boolean(key) && key === track.recognitionKey;
  const previous = same && key.startsWith('isbn:') ? track : undefined;
  const keepText = previous && previous.readConfidence >= recognition.confidence;
  const primary = keepText ? previous : recognition;
  const fallback = keepText ? recognition : previous;
  return {
    ...track,
    title: knownText(primary.title, fallback?.title, UNKNOWN_TITLE),
    author: knownText(primary.author, fallback?.author, UNKNOWN_AUTHOR),
    isbn: recognition.isbn,
    readConfidence: recognition.confidence,
    recognitionKey: key,
    stableReads: key && !track.clipped ? (same ? track.stableReads + 1 : 1) : 0,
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
  if (track.added || track.skippedDuplicate || track.skippedSession) return false;
  if (track.misses > 0 || track.clipped) return false;
  if (track.hits < LIVE_MIN_HITS) return false;
  if (track.stableReads < LIVE_MIN_STABLE_READS) return false;
  return isConfidentLiveRead(track);
}

/**
 * Pick the next spine to read. Unread tracks go first, then the one whose last
 * attempt is oldest, so an unreadable spine cannot monopolize OCR.
 */
export function hasExhaustedLiveRead(track: LiveSpineTrack): boolean {
  const attempts = track.ocrAttempts ?? 0;
  return attempts >= (track.recognitionKey ? LIVE_MAX_OCR_ATTEMPTS : LIVE_UNREADABLE_ATTEMPTS);
}

/** An explicitly focused row is anchored to visible track identities. If
 * the camera reframes or anchors straddle rows, pause rather than scan another
 * physical row merely because it acquired the same view-relative number. */
export function resolveLiveRowFocus(tracks: LiveSpineTrack[], focusedRow: number | null, anchors?: readonly string[]): number | null {
  if (focusedRow == null || !anchors?.length) return focusedRow;
  const ids = new Set(anchors);
  const rows = new Map<number, number>();
  for (const track of tracks) {
    if (track.misses || !ids.has(track.trackId)) continue;
    const row = track.rowIndex ?? 1;
    rows.set(row, (rows.get(row) ?? 0) + 1);
  }
  const ranked = [...rows.entries()].sort((a, b) => b[1] - a[1]);
  return ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1]) ? ranked[0][0] : 0;
}

function strongTitleAndAuthor(track: LiveSpineTrack): boolean {
  return !track.clipped && track.readConfidence >= 0.8 && Boolean(liveTitleLabel(track))
    && Boolean(track.author.trim()) && normalizeLiveTitle(track.author) !== UNKNOWN_AUTHOR;
}

export function pickNextLiveOcrTrack(tracks: LiveSpineTrack[], autoAddEnabled = false, rowIndex?: number | null): LiveSpineTrack | undefined {
  return tracks
    .filter((track) => {
      if (track.misses > 0 || track.hits < 2 || track.added || track.skippedDuplicate || track.skippedSession || hasExhaustedLiveRead(track)) return false;
      if (rowIndex != null && (track.rowIndex ?? 1) !== rowIndex) return false;
      // Shelf review can rest a settled ISBN. Auto mode must keep trying until
      // the add is actually resolved (added/duplicate/skipped above), not just
      // eligible: a transient write failure can leave a confident track pending.
      if (recognitionKey(track).startsWith('isbn:')) return autoAddEnabled || !isReadyToAutoAdd(track);
      // Title-only reads never auto-add; keep the existing bounded orientation search.
      return !(track.stableReads >= LIVE_MIN_STABLE_READS
        && track.readConfidence >= 0.72 && ((track.ocrAttempts ?? 0) >= 3 || strongTitleAndAuthor(track)));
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
  // Confirm a clear first pass before spending two turns on rotated noise.
  if (track.ocrAttempts === 1 && track.preferredOrientation && strongTitleAndAuthor(track)) {
    return track.preferredOrientation;
  }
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
  /** Exhausted OCR still creates a skipped, editable detection with a crop. */
  unreadable?: boolean;
  clipped?: boolean;
}

export const MAX_LIVE_REVIEW_ROWS = 100;

export function isReviewableLiveRead(track: LiveSpineTrack): boolean {
  return Boolean(track.recognitionKey) && track.readConfidence >= 0.52
    && (Boolean(track.isbn) || isReadableSpineTitle(track.title) && normalizeLiveTitle(track.title) !== UNKNOWN_TITLE);
}

const isUserOwned = (row: ShelfReviewItem): boolean =>
  !row.liveReview || row.liveReview.userEdited === true;

const matchesLiveIdentity = (row: ShelfReviewItem, key: string): boolean =>
  Boolean(key) && (recognitionKey(row) === key || row.liveReview?.sourceKey === key);

const matchesTrack = (row: ShelfReviewItem, id: string): boolean =>
  row.id === id || Boolean(row.liveReview?.trackIds?.includes(id));

function mergedProvenance(sourceKey: string, id: string, trackId: string,
  ...contributors: (ShelfReviewItem | undefined)[]): ShelfReviewItem['liveReview'] {
  const aliases = new Set<string>();
  for (const row of contributors) {
    if (!row) continue;
    aliases.add(row.id);
    for (const alias of row.liveReview?.trackIds ?? []) aliases.add(alias);
  }
  aliases.add(trackId);
  aliases.delete(id);
  return aliases.size ? { sourceKey, trackIds: [...aliases] } : { sourceKey };
}

/** Auto mode must not write around a pending explicit review decision/edit. */
export function hasUserReviewedLiveCandidate(rows: ShelfReviewItem[], candidate: LiveRecognition & { trackId: string }): boolean {
  const key = recognitionKey(candidate);
  return rows.some((row) => isUserOwned(row)
    && (matchesTrack(row, candidate.trackId) || matchesLiveIdentity(row, key)));
}

/** Session-scoped rejections survive batch imports and camera pans. They do
 * not occupy review queue slots or rely on a detection still being in frame. */
export class LiveReviewRejections {
  private readonly trackIds = new Set<string>();
  private readonly identities = new Set<string>();
  private readonly titles = new Set<string>();

  remember(row: ShelfReviewItem): void {
    this.trackIds.add(row.id);
    for (const id of row.liveReview?.trackIds ?? []) this.trackIds.add(id);
    const titleKey = recognitionKey({ title: row.title, author: row.author });
    if (titleKey) this.titles.add(titleKey);
    for (const key of [recognitionKey(row), row.liveReview?.sourceKey]) {
      if (key) this.identities.add(key);
    }
  }

  has(candidate: LiveRecognition & { trackId: string }): boolean {
    const key = recognitionKey(candidate);
    const titleKey = recognitionKey({ title: candidate.title, author: candidate.author });
    return this.trackIds.has(candidate.trackId)
      || Boolean(key && this.identities.has(key))
      // A title-only rejection can later acquire an ISBN after a camera pan.
      // A known-ISBN rejection does not block a different verified edition.
      || Boolean(titleKey && this.identities.has(titleKey))
      || (key.startsWith('title:') && this.titles.has(key));
  }
}

/** Keep the best read for each spine across camera movement. Same catalog
 * identity across separate tracks is one suggestion, not a second copy.
 * User-owned rows take precedence over automatic guesses. */
export function collectLiveReviewRow(rows: ShelfReviewItem[], candidate: LiveReviewCandidate): ShelfReviewItem[] {
  const id = candidate.trackId;
  const byTrack = rows.findIndex((row) => matchesTrack(row, id));
  const tracked = rows[byTrack];
  if (tracked && isUserOwned(tracked)) return rows;
  if (candidate.conflictingIsbns) {
    if (!tracked && rows.length >= MAX_LIVE_REVIEW_ROWS) return rows;
    const next: ShelfReviewItem = {
      id: tracked?.id ?? id,
      title: knownText(candidate.title, tracked?.title, UNKNOWN_TITLE),
      author: knownText(candidate.author, tracked?.author, UNKNOWN_AUTHOR), isbn: '', pageCount: 0, coverImg: '',
      previewUrl: candidate.previewUrl || tracked?.previewUrl || '', confidence: 0,
      decision: 'reject', metadataSource: 'manual', detectionMethod: 'ocr', needsReview: true,
      rawText: candidate.rawText, reviewReason: 'Conflicting printed ISBNs. Rescan the individual spine or verify its barcode.',
      liveReview: { ...tracked?.liveReview, sourceKey: '' },
    };
    return tracked ? rows.map((row, i) => i === byTrack ? next : row) : [...rows, next];
  }
  const key = recognitionKey(candidate);
  if (!key && !candidate.unreadable) return rows;
  if (!key) {
    if (tracked || rows.length >= MAX_LIVE_REVIEW_ROWS) return rows;
    return [...rows, {
      id, title: 'Unknown Title', author: 'Unknown Author', isbn: '', pageCount: 0, coverImg: '',
      previewUrl: candidate.previewUrl, confidence: 0, decision: 'reject', metadataSource: 'manual',
      detectionMethod: 'ocr', needsReview: true, rawText: candidate.rawText,
      reviewReason: 'Spine detected, but text could not be read. Move closer, edit it, or scan its barcode.',
      liveReview: { sourceKey: '' },
    }];
  }
  // Keep the original OCR identity even if a person corrects the title/ISBN.
  // Prefer a user-owned match when a new track converges on an existing row.
  const ownedIdentity = rows.findIndex((row) => isUserOwned(row) && matchesLiveIdentity(row, key));
  const byIdentity = ownedIdentity >= 0 ? ownedIdentity : rows.findIndex((row) => matchesLiveIdentity(row, key));
  // A weaker alternate identity cannot replace a useful read. A repeated read
  // of the SAME identity can corroborate it even when its confidence dips.
  if (tracked && !matchesLiveIdentity(tracked, key) && tracked.confidence > candidate.confidence + 0.05) return rows;
  if (ownedIdentity >= 0) {
    // Only discard a conflicting automatic suggestion, never a reviewed row.
    return byTrack >= 0 ? rows.filter((_, i) => i !== byTrack) : rows;
  }
  // A previously unreadable track may converge on an existing ISBN. Keep the
  // established row (and its best evidence) and fold in the newer track.
  const index = byIdentity >= 0 ? byIdentity : byTrack;
  const previous = rows[index];
  if (index < 0 && rows.length >= MAX_LIVE_REVIEW_ROWS) return rows;
  // Resuming a review must not trade verified fields or the prior decision for
  // a louder OCR guess, including the original spelling before work matching.
  const catalogMatch = byIdentity >= 0 && previous.metadataSource !== 'manual';
  const sameIdentity = Boolean(previous) && recognitionKey(previous) === key;
  const corroborated = !candidate.clipped && candidate.stableReads >= LIVE_MIN_STABLE_READS && candidate.confidence >= 0.72;
  const confirmed = corroborated || (sameIdentity && previous.decision === 'accept');
  const keepBest = sameIdentity && previous.confidence >= candidate.confidence;
  const primary = keepBest ? previous : candidate;
  const fallback = keepBest ? candidate : sameIdentity ? previous : undefined;
  const rowId = previous?.id ?? id;
  const next: ShelfReviewItem = catalogMatch ? {
    ...previous,
    liveReview: mergedProvenance(previous.liveReview?.sourceKey || key, rowId, id, previous, tracked),
  } : {
    ...(keepBest ? previous : {
      id: rowId,
      isbn: candidate.isbn,
      pageCount: 0,
      coverImg: '',
      previewUrl: candidate.previewUrl,
      confidence: candidate.confidence,
      metadataSource: 'manual',
      detectionMethod: 'ocr',
      needsReview: true,
      rawText: candidate.rawText,
    }),
    title: knownText(primary.title, fallback?.title, UNKNOWN_TITLE),
    author: knownText(primary.author, fallback?.author, UNKNOWN_AUTHOR),
    decision: confirmed ? 'accept' : 'reject',
    reviewReason: candidate.clipped && !confirmed
      ? 'Spine touches the camera boundary. Reframe or verify the complete book.'
      : confirmed ? 'Repeated live read. Verify the title, author and edition before adding.'
      : 'Unconfirmed live read. Check or edit it, then choose Keep.',
    liveReview: mergedProvenance(key, rowId, id, previous, tracked),
  };
  if (index < 0) return [...rows, next];
  if (byIdentity >= 0 && byTrack >= 0 && byIdentity !== byTrack) {
    return rows.filter((_, i) => i !== byTrack).map((row) => row.id === previous.id ? next : row);
  }
  return rows.map((row, i) => i === index ? next : row);
}

/** Schedule fairness is independent of whether a captured frame is usable. */
export function recordLiveOcrAttempt(track: LiveSpineTrack, at: number): LiveSpineTrack {
  return { ...track, lastOcrAt: at, ocrAttempts: (track.ocrAttempts ?? 0) + 1 };
}

/** Only a geometrically current result may contribute recognition evidence. */
export function applyLiveOcrResult(track: LiveSpineTrack, recognition: LiveRecognition, orientation: SpineOrientation): LiveSpineTrack {
  // A cropped sample cannot count as an independent complete-spine read,
  // even when the next detection falls back just inside the camera boundary.
  if (track.clipped && track.stableReads) track = { ...track, stableReads: 0 };
  if (recognition.conflictingIsbns) return applyLiveRecognition(track, recognition);
  const key = recognitionKey(recognition);
  const priorKey = track.recognitionKey;
  if (track.isbn && !recognition.isbn) {
    if (!key || recognition.confidence < LIVE_MIN_CONFIDENCE) return track;
    // A complementary title/author pass cannot erase a printed ISBN or
    // corroborate it. Retain the stronger text without counting another ISBN read.
    return { ...track,
      title: knownText(track.title, recognition.title, UNKNOWN_TITLE),
      author: knownText(track.author, recognition.author, UNKNOWN_AUTHOR) };
  }
  // A different literal ISBN constitutes stronger contradictory evidence
  // than a score comparison; the next identity must earn fresh reads.
  if (track.isbn && recognition.isbn && key !== priorKey) {
    return { ...applyLiveRecognition(track, recognition), preferredOrientation: orientation };
  }
  const keepPrior = Boolean(priorKey) && key !== priorKey && (!key || recognition.confidence < track.readConfidence - 0.05);
  const next = keepPrior ? track : applyLiveRecognition(track, recognition);
  return { ...next, preferredOrientation: keepPrior ? track.preferredOrientation : orientation };
}

export function applyLiveOcrAttempt(track: LiveSpineTrack, recognition: LiveRecognition, orientation: SpineOrientation, at: number): LiveSpineTrack {
  return applyLiveOcrResult(recordLiveOcrAttempt(track, at), recognition, orientation);
}


export interface VisibleRowCoverage {
  rowIndex: number;
  detected: number;
  readable: number;
  unreadable: number;
  pending: number;
  clipped: number;
  completed: number;
}

/** Counts describe the current camera view, not a global shelf inventory. */
export function summarizeVisibleRows(tracks: LiveSpineTrack[]): VisibleRowCoverage[] {
  const rows = new Map<number, VisibleRowCoverage>();
  for (const track of tracks) {
    if (track.misses || track.hits < 2) continue;
    const rowIndex = track.rowIndex ?? 1;
    const row = rows.get(rowIndex) ?? { rowIndex, detected: 0, readable: 0, unreadable: 0, pending: 0, clipped: 0, completed: 0 };
    row.detected++;
    if (track.clipped) row.clipped++;
    if (track.added || track.skippedDuplicate) row.completed++;
    else if (isReviewableLiveRead(track)) row.readable++;
    else if (hasExhaustedLiveRead(track)) row.unreadable++;
    else row.pending++;
    rows.set(rowIndex, row);
  }
  return [...rows.values()].sort((a, b) => a.rowIndex - b.rowIndex);
}

export function retryVisibleLiveReads(tracks: LiveSpineTrack[], rowIndex?: number | null): LiveSpineTrack[] {
  return tracks.map((track) => !track.misses && !track.added && !track.skippedDuplicate
    && (rowIndex == null || (track.rowIndex ?? 1) === rowIndex)
    && hasExhaustedLiveRead(track)
    ? { ...track, ocrAttempts: 0, lastOcrAt: 0, stableReads: 0, preferredOrientation: undefined }
    : track);
}
