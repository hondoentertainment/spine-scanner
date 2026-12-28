import { isReadyToAutoAdd, liveTitleLabel, recognitionKey } from './liveAutoAdd.ts';
import type { CoverMappedBox, LiveSpineTrack } from './liveSpineLook.ts';
import type { ShelfMetadataHit } from './types.ts';

const UNKNOWN_TITLE = 'unknown title';
const UNKNOWN_AUTHOR = 'unknown author';

export const LIVE_TAP_MIN_PX = 44;

export interface LiveSessionAdd {
  id: string;
  title: string;
  isbn: string;
  trackId: string;
  recognitionKey: string;
  replacedBook?: import('../types.ts').BookEntry;
}

export interface LiveFixTarget {
  track: LiveSpineTrack;
  previewUrl: string;
}

/** Grow a mapped outline so a finger can hit it without covering the whole frame. */
export function expandLiveTapBox(
  box: CoverMappedBox,
  minSize = LIVE_TAP_MIN_PX,
): CoverMappedBox {
  const width = Math.max(box.width, minSize);
  const height = Math.max(box.height, minSize);
  return {
    left: box.left - (width - box.width) / 2,
    top: box.top - (height - box.height) / 2,
    width,
    height,
  };
}

export function liveMatchQuery(track: Pick<LiveSpineTrack, 'title' | 'author'>): string {
  const title = track.title.trim();
  const author = track.author.trim();
  const unknownTitle = !title || title.toLowerCase() === UNKNOWN_TITLE;
  const unknownAuthor = !author || author.toLowerCase() === UNKNOWN_AUTHOR;
  if (unknownTitle) return unknownAuthor ? '' : author;
  return unknownAuthor ? title : `${title} ${author}`;
}

export function liveSpineTapLabel(track: LiveSpineTrack, index: number): string {
  const title = liveTitleLabel(track);
  if (track.added && title) return `Fix added spine ${index + 1}, ${title}`;
  if (title) return `Fix spine ${index + 1}, ${title}`;
  return `Fix spine ${index + 1}, unread`;
}

/** Outlined spines that Live Look did not convert with a confident auto-add. */
export function needsLiveReview(track: LiveSpineTrack): boolean {
  if (track.misses > 0) return false;
  if (track.added || track.skippedSession || track.skippedDuplicate) return false;
  if (track.hits < 2) return false;
  return !isReadyToAutoAdd(track);
}

export function sessionTraySummary(added: number, review: number): string {
  return `${added} added · ${review} to review`;
}

export function candidateKey(hit: Pick<ShelfMetadataHit, 'isbn' | 'title' | 'author'>): string {
  return (hit.isbn || `${hit.title}|${hit.author}`).toLowerCase();
}

/**
 * Session skip list. Survives a spine leaving the frame so Undo does not
 * immediately re-add the same book when the outline comes back.
 */
export class LiveSessionSkip {
  private readonly trackIds = new Set<string>();
  private readonly keys = new Set<string>();

  skip(track: Pick<LiveSpineTrack, 'trackId' | 'recognitionKey' | 'isbn' | 'title' | 'author'>): void {
    this.trackIds.add(track.trackId);
    const key = track.recognitionKey || recognitionKey(track);
    if (key) this.keys.add(key);
  }

  has(track: Pick<LiveSpineTrack, 'trackId' | 'recognitionKey' | 'isbn' | 'title' | 'author'>): boolean {
    if (this.trackIds.has(track.trackId)) return true;
    const key = track.recognitionKey || recognitionKey(track);
    return Boolean(key) && this.keys.has(key);
  }

  release(track: Pick<LiveSpineTrack, 'trackId' | 'recognitionKey' | 'isbn' | 'title' | 'author'>): void {
    this.trackIds.delete(track.trackId);
    const key = track.recognitionKey || recognitionKey(track);
    if (key) this.keys.delete(key);
  }

  apply(tracks: LiveSpineTrack[]): LiveSpineTrack[] {
    return tracks.map((track) => (
      this.has(track)
        ? { ...track, skippedSession: true, added: false, addedBookId: '' }
        : track
    ));
  }

  clear(): void {
    this.trackIds.clear();
    this.keys.clear();
  }
}
