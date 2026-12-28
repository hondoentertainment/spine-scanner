import { describe, expect, it } from 'vitest';
import {
  expandLiveTapBox,
  LiveSessionSkip,
  liveMatchQuery,
  needsLiveReview,
  sessionTraySummary,
} from '../liveSession.ts';
import type { LiveSpineTrack } from '../liveSpineLook.ts';

const track = (patch: Partial<LiveSpineTrack> = {}): LiveSpineTrack => ({
  trackId: 'live-1',
  box: { x: 10, y: 8, width: 70, height: 84 },
  detectConfidence: 0.8,
  hits: 3,
  misses: 0,
  title: 'Kindred',
  author: 'Octavia Butler',
  isbn: '9780807083697',
  readConfidence: 0.4,
  recognitionKey: 'isbn:9780807083697',
  stableReads: 1,
  added: false,
  skippedDuplicate: false,
  skippedSession: false,
  addedBookId: '',
  previewUrl: '',
  lastOcrAt: 20,
  ...patch,
});

describe('live session helpers', () => {
  it('builds a search query from the spine read', () => {
    expect(liveMatchQuery({ title: 'Kindred', author: 'Octavia Butler' })).toBe('Kindred Octavia Butler');
    expect(liveMatchQuery({ title: 'Unknown Title', author: 'Unknown Author' })).toBe('');
  });

  it('grows a small outline to a 44px tap target', () => {
    expect(expandLiveTapBox({ left: 10, top: 20, width: 18, height: 30 })).toEqual({
      left: -3,
      top: 13,
      width: 44,
      height: 44,
    });
  });

  it('lists outlined spines that were not auto-added', () => {
    expect(needsLiveReview(track())).toBe(true);
    expect(needsLiveReview(track({ added: true }))).toBe(false);
    expect(needsLiveReview(track({ skippedSession: true }))).toBe(false);
    expect(needsLiveReview(track({ skippedDuplicate: true }))).toBe(false);
    expect(sessionTraySummary(3, 2)).toBe('3 added · 2 to review');
  });

  it('keeps an undone spine skipped for the rest of the session', () => {
    const skip = new LiveSessionSkip();
    const current = track();
    skip.skip(current);
    expect(skip.has(current)).toBe(true);
    expect(skip.apply([current])[0]).toMatchObject({ skippedSession: true, added: false });

    const returned = track({ trackId: 'live-9' });
    expect(skip.has(returned)).toBe(true);
    skip.release(current);
    expect(skip.has(current)).toBe(false);
  });
});
