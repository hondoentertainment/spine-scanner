import { describe, expect, it } from 'vitest';
import {
  applyLiveRecognition,
  applyLiveOcrAttempt,
  collectLiveReviewRow,
  hasUserReviewedLiveCandidate,
  nextLiveOrientation,
  isReadyToAutoAdd,
  LiveAddGuard,
  LiveReviewRejections,
  pickNextLiveOcrTrack,
  readLiveRecognition,
  recognitionKey,
  titleAuthorExists,
  summarizeVisibleRows,
  resolveLiveRowFocus,
  isReviewableLiveRead,
  retryVisibleLiveReads,
  LIVE_UNREADABLE_ATTEMPTS,
} from '../liveAutoAdd.ts';
import { detectLiveSpineRegions, updateLiveTracks, type LiveSpineTrack } from '../liveSpineLook.ts';
import { shelfRowImage } from './imageFixture.ts';

const seedTrack = (): LiveSpineTrack => {
  const nextTrackNumber = { current: 0 };
  const [track] = updateLiveTracks([], detectLiveSpineRegions(shelfRowImage()).slice(0, 1), nextTrackNumber);
  return { ...track, hits: 3 };
};

describe('live auto conversion', () => {
  it('reads a confident spine title and ISBN', () => {
    const recognition = readLiveRecognition(
      'The Left Hand of Darkness\nby Ursula K. Le Guin\nISBN 978-0-441-47812-5',
      88,
    );
    expect(recognition.title).toBe('The Left Hand of Darkness');
    expect(recognition.isbn).toBe('9780441478125');
    expect(recognitionKey(recognition)).toBe('isbn:9780441478125');
  });

  it('does not auto-add a low-confidence outline', () => {
    const track = applyLiveRecognition(seedTrack(), {
      title: 'Unknown Title',
      author: 'Unknown Author',
      isbn: '',
      confidence: 0.3,
    });
    expect(isReadyToAutoAdd(track)).toBe(false);
  });

  it('adds a spine only after the recognition is stable and confident', () => {
    let track = seedTrack();
    const recognition = {
      title: 'Kindred',
      author: 'Octavia Butler',
      isbn: '9780807083697',
      confidence: 0.86,
    };
    track = applyLiveRecognition(track, recognition);
    expect(track.stableReads).toBe(1);
    expect(isReadyToAutoAdd(track)).toBe(false);

    track = applyLiveRecognition(track, recognition);
    expect(track.stableReads).toBe(2);
    expect(isReadyToAutoAdd(track)).toBe(true);
  });

  it('never auto-adds even a confident repeated title without a verified ISBN', () => {
    const read = { title: 'Kindred', author: 'Octavia Butler', isbn: '', confidence: 0.99 };
    const track = applyLiveRecognition(applyLiveRecognition(seedTrack(), read), read);
    expect(isReadyToAutoAdd(track)).toBe(false);
  });

  it('confirms a strong first title and byline in the same direction and leaves them for review', () => {
    const read = readLiveRecognition('Kindred\nby Octavia Butler', 96);
    const first = applyLiveOcrAttempt(seedTrack(), read, 'clockwise', 1);
    expect(nextLiveOrientation(first)).toBe('clockwise');
    const second = applyLiveOcrAttempt(first, read, 'clockwise', 2);
    expect(pickNextLiveOcrTrack([second])).toBeUndefined();
    expect(isReadyToAutoAdd(second)).toBe(false);
    expect(isReviewableLiveRead(applyLiveRecognition(seedTrack(),
      readLiveRecognition('DV 10H IVIOITISOTL\nBy Ee Ma', 39)))).toBe(false);
  });

  it('tries both spine directions and upright before repeating the best read', () => {
    const seed = { ...seedTrack(), observedBox: { x: 0, y: 0, width: 20, height: 100 } };
    const weak = { title: 'Unknown Title', author: 'Unknown Author', isbn: '', confidence: 0.1 };
    const good = { title: 'Kindred', author: 'Octavia Butler', isbn: '', confidence: 0.91 };
    expect(nextLiveOrientation(seed)).toBe('clockwise');
    const first = applyLiveOcrAttempt(seed, weak, 'clockwise', 1);
    expect(nextLiveOrientation(first)).toBe('counterclockwise');
    const second = applyLiveOcrAttempt(first, good, 'counterclockwise', 2);
    expect(nextLiveOrientation(second)).toBe('upright');
    const third = applyLiveOcrAttempt(second, weak, 'upright', 3);
    expect(third.title).toBe('Kindred');
    expect(third.stableReads).toBe(1);
    expect(nextLiveOrientation(third)).toBe('counterclockwise');
  });

  it('retains results across pans, deduplicates by identity and requires corroboration', () => {
    const candidate = { trackId: 'live-1', title: 'Kindred', author: 'Octavia Butler', isbn: '',
      confidence: 0.84, stableReads: 1, previewUrl: '', rawText: 'Kindred' };
    const first = collectLiveReviewRow([], candidate);
    expect(first[0]).toMatchObject({ decision: 'reject', needsReview: true });
    const repeated = collectLiveReviewRow(first, { ...candidate, stableReads: 2 });
    expect(repeated[0]).toMatchObject({ decision: 'accept', needsReview: true });
    const panned = collectLiveReviewRow(repeated, { ...candidate, trackId: 'live-2' });
    expect(panned).toHaveLength(1);
    expect(panned[0].decision).toBe('accept');
    const more = collectLiveReviewRow(panned, { ...candidate, trackId: 'live-3', title: 'Dune', author: 'Frank Herbert' });
    expect(more.map((row) => row.title)).toEqual(['Kindred', 'Dune']);
  });

  it('corroborates a stronger stored read with a weaker repeat without downgrading its metadata or reason', () => {
    const first = { trackId: 'live-1', title: 'Kindred', author: 'Octavia Butler', isbn: '9780807083697',
      confidence: 0.94, stableReads: 1, previewUrl: 'sharp', rawText: 'strong text' };
    const rows = collectLiveReviewRow([], first);
    expect(rows[0].decision).toBe('reject');
    const weak = { ...first, title: 'Kmdred', confidence: 0.76, stableReads: 2,
      previewUrl: 'blurred', rawText: 'weak text' };
    const confirmed = collectLiveReviewRow(rows, weak);
    expect(confirmed[0]).toMatchObject({
      title: first.title, confidence: first.confidence, previewUrl: first.previewUrl,
      rawText: first.rawText, decision: 'accept', needsReview: true,
      reviewReason: expect.stringContaining('Repeated live read'),
    });
    const later = collectLiveReviewRow(confirmed, { ...weak, trackId: 'live-2', stableReads: 1 });
    expect(later).toEqual([{ ...confirmed[0], liveReview: { ...confirmed[0].liveReview, trackIds: ['live-2'] } }]);
    expect(collectLiveReviewRow(confirmed, { ...weak, isbn: '9780441172719', title: 'Dune' })).toEqual(confirmed);
  });

  it('does not promote a weak repeat below the corroboration threshold or override an explicit Skip', () => {
    const first = { trackId: 'live-1', title: 'Kindred', author: 'Octavia Butler', isbn: '',
      confidence: 0.94, stableReads: 1, previewUrl: 'sharp', rawText: 'strong text' };
    const rows = collectLiveReviewRow([], first);
    expect(collectLiveReviewRow(rows, { ...first, confidence: 0.71, stableReads: 2 })[0].decision).toBe('reject');
    const skipped = [{ ...rows[0], liveReview: { sourceKey: recognitionKey(first), userEdited: true } }];
    expect(collectLiveReviewRow(skipped, { ...first, confidence: 0.76, stableReads: 2 })).toEqual(skipped);
  });

  it('remembers a rejected source and corrected identity across new tracks, but not unrelated books', () => {
    const candidate = { trackId: 'live-1', title: 'Kmdred', author: 'Octavia Butler', isbn: '',
      confidence: 0.84, stableReads: 2, previewUrl: '', rawText: 'Kmdred' };
    const [row] = collectLiveReviewRow([], candidate);
    const rejections = new LiveReviewRejections();
    rejections.remember({ ...row, title: 'Kindred', isbn: '9780807083697' });
    expect(rejections.has({ ...candidate, trackId: 'live-2' })).toBe(true);
    expect(rejections.has({ ...candidate, trackId: 'live-3', title: 'Kindred', isbn: '0807083690' })).toBe(true);
    expect(rejections.has({ ...candidate, title: 'Another title' })).toBe(true);
    expect(rejections.has({ ...candidate, trackId: 'live-4', title: 'Dune', isbn: '9780441172719' })).toBe(false);
    expect(new LiveReviewRejections().has(candidate)).toBe(false);
  });

  it('blocks a title-only rejection that later acquires an ISBN but allows distinct known editions', () => {
    const candidate = { trackId: 'live-1', title: 'Kindred', author: 'Octavia Butler', isbn: '',
      confidence: 0.84, stableReads: 2, previewUrl: '', rawText: 'Kindred' };
    const [row] = collectLiveReviewRow([], candidate);
    const rejections = new LiveReviewRejections();
    rejections.remember(row);
    expect(rejections.has({ ...candidate, trackId: 'live-2', isbn: '9780807083697' })).toBe(true);
    const editionRejections = new LiveReviewRejections();
    editionRejections.remember({ ...row, isbn: '9780807083697', liveReview: { sourceKey: 'isbn:9780807083697' } });
    expect(editionRejections.has({ ...candidate, trackId: 'live-2' })).toBe(true);
    expect(editionRejections.has({ ...candidate, trackId: 'live-2', isbn: '9780441172719' })).toBe(false);
  });

  it.each([0.72, 0.73, 0.749])('retries corroborated ISBN reads at %s until auto-add is ready', (confidence) => {
    const recognition = { title: 'Kindred', author: 'Octavia Butler', isbn: '9780807083697', confidence };
    const first = applyLiveOcrAttempt(seedTrack(), recognition, 'clockwise', 1);
    const second = applyLiveOcrAttempt(first, recognition, 'clockwise', 2);
    expect(second.stableReads).toBe(2);
    expect(isReadyToAutoAdd(second)).toBe(false);
    expect(pickNextLiveOcrTrack([second])).toBe(second);
    const improved = applyLiveOcrAttempt(second, { ...recognition, confidence: 0.75 }, 'clockwise', 3);
    expect(isReadyToAutoAdd(improved)).toBe(true);
    expect(pickNextLiveOcrTrack([improved])).toBeUndefined();
  });

  it('schedules a ready ISBN in Auto mode until the add resolves, but rests it in review mode', () => {
    const recognition = { title: 'Kindred', author: 'Octavia Butler', isbn: '9780807083697', confidence: 0.8 };
    const first = applyLiveOcrAttempt(seedTrack(), recognition, 'clockwise', 1);
    const ready = applyLiveOcrAttempt(first, recognition, 'clockwise', 2);
    expect(isReadyToAutoAdd(ready)).toBe(true);
    expect(pickNextLiveOcrTrack([ready], true)).toBe(ready);
    expect(pickNextLiveOcrTrack([ready], false)).toBeUndefined();
    expect(pickNextLiveOcrTrack([{ ...ready, added: true }], true)).toBeUndefined();
    expect(pickNextLiveOcrTrack([{ ...ready, skippedDuplicate: true }], true)).toBeUndefined();

    // A pending retry should not monopolize the OCR queue.
    const unread = { ...seedTrack(), trackId: 'live-other', lastOcrAt: 0 };
    expect(pickNextLiveOcrTrack([ready, unread], true)).toBe(unread);
  });

  it('keeps retrying a borderline ISBN after three attempts, but lets settled title reads rest', () => {
    const isbn = { title: 'Kindred', author: 'Octavia Butler', isbn: '9780807083697', confidence: 0.73 };
    const read = { ...isbn, isbn: '' };
    const retry = (recognition: typeof isbn) => [1, 2, 3].reduce(
      (track, at) => applyLiveOcrAttempt(track, recognition, 'clockwise', at), seedTrack(),
    );
    const isbnTrack = retry(isbn);
    const titleTrack = retry(read);
    expect(pickNextLiveOcrTrack([isbnTrack])).toBe(isbnTrack);
    expect(pickNextLiveOcrTrack([titleTrack])).toBeUndefined();
    expect(isReadyToAutoAdd(titleTrack)).toBe(false);
  });

  it('retains a user-corrected match, including cover and organization, across subsequent frames and pans', () => {
    const candidate = { trackId: 'live-1', title: 'Kmdred', author: 'Octavia Butler', isbn: '',
      confidence: 0.84, stableReads: 2, previewUrl: 'old-crop', rawText: 'Kmdred' };
    const [row] = collectLiveReviewRow([], candidate);
    const edited = {
      ...row, title: 'Kindred', author: 'Octavia E. Butler', isbn: '9780807083697',
      pageCount: 264, coverImg: 'verified-cover', status: 'reading' as const, shelfIds: ['fiction'],
      metadataSource: 'manual' as const, needsReview: false, reviewReason: '',
      liveReview: { sourceKey: recognitionKey(candidate), userEdited: true },
    };
    const rows = [edited];
    const better = { ...candidate, confidence: 0.99, previewUrl: 'fresh-crop' };
    expect(collectLiveReviewRow(rows, better)).toEqual(rows);
    expect(collectLiveReviewRow(rows, { ...better, trackId: 'live-2' })).toEqual(rows);
    expect(collectLiveReviewRow(rows, { ...better, trackId: 'live-3', title: edited.title,
      author: edited.author, isbn: edited.isbn })).toEqual(rows);
  });

  it('preserves an explicit Skip through identity collisions with an automatic suggestion', () => {
    const candidate = { trackId: 'live-1', title: 'Kindred', author: 'Octavia Butler', isbn: '',
      confidence: 0.84, stableReads: 1, previewUrl: '', rawText: 'Kindred' };
    const [row] = collectLiveReviewRow([], candidate);
    const skipped = { ...row, liveReview: { sourceKey: recognitionKey(candidate), userEdited: true } };
    const other = { ...candidate, trackId: 'live-2', title: 'Dune', author: 'Frank Herbert' };
    const rows = collectLiveReviewRow([skipped], other);
    expect(collectLiveReviewRow(rows, { ...candidate, trackId: 'live-2', stableReads: 2, confidence: 0.98 }))
      .toEqual([skipped]);
    const editedOther = { ...rows[1], liveReview: { sourceKey: recognitionKey(other), userEdited: true } };
    const protectedRows = [skipped, editedOther];
    expect(collectLiveReviewRow(protectedRows, { ...candidate, trackId: 'live-2', stableReads: 2, confidence: 0.98 }))
      .toEqual(protectedRows);
  });

  it('does not add the same spine again while it stays in view', () => {
    const guard = new LiveAddGuard();
    const key = recognitionKey({ isbn: '9780807083697', title: 'Kindred', author: 'Octavia Butler' });
    expect(guard.has(key)).toBe(false);
    guard.mark(key);
    expect(guard.has(key)).toBe(true);

    let track = seedTrack();
    const recognition = {
      title: 'Kindred',
      author: 'Octavia Butler',
      isbn: '9780807083697',
      confidence: 0.9,
    };
    track = applyLiveRecognition(applyLiveRecognition(track, recognition), recognition);
    expect(isReadyToAutoAdd(track)).toBe(true);
    expect(isReadyToAutoAdd({ ...track, skippedSession: true })).toBe(false);
    expect(guard.has(recognitionKey(track))).toBe(true);

    guard.retain([key]);
    expect(guard.has(key)).toBe(true);
    guard.retain([]);
    expect(guard.has(key)).toBe(false);
  });

  it('does not let an unreadable spine monopolize OCR', () => {
    const unread = { ...seedTrack(), trackId: 'live-unread', detectConfidence: 0.7, lastOcrAt: 0, stableReads: 0 };
    const failed = {
      ...seedTrack(),
      trackId: 'live-failed',
      detectConfidence: 0.95,
      lastOcrAt: 50,
      stableReads: 0,
    };
    const once = {
      ...seedTrack(),
      trackId: 'live-once',
      detectConfidence: 0.8,
      lastOcrAt: 40,
      stableReads: 1,
    };
    expect(pickNextLiveOcrTrack([failed, once, unread])?.trackId).toBe('live-unread');
    expect(pickNextLiveOcrTrack([failed, once])?.trackId).toBe('live-once');
  });

  it('respects an existing library title when the live read has no ISBN', () => {
    expect(titleAuthorExists('Kindred', 'Octavia Butler', [
      { title: 'Kindred', author: 'Octavia E. Butler' },
    ])).toBe(false);
    expect(titleAuthorExists('Kindred', 'Octavia Butler', [
      { title: 'Kindred', author: 'Octavia Butler' },
    ])).toBe(true);
  });
  it('focuses and retries a single visible row without losing other rows', () => {
    const first = { ...seedTrack(), rowIndex: 1, trackId: 'a', ocrAttempts: LIVE_UNREADABLE_ATTEMPTS };
    const second = { ...seedTrack(), rowIndex: 2, trackId: 'b', ocrAttempts: LIVE_UNREADABLE_ATTEMPTS };
    const pending = { ...seedTrack(), rowIndex: 2, trackId: 'c', clipped: true };
    expect(pickNextLiveOcrTrack([first, second, pending], false, 1)).toBeUndefined();
    expect(summarizeVisibleRows([first, second, pending])).toEqual([
      { rowIndex: 1, detected: 1, readable: 0, unreadable: 1, pending: 0, clipped: 0, completed: 0 },
      { rowIndex: 2, detected: 2, readable: 0, unreadable: 1, pending: 1, clipped: 1, completed: 0 },
    ]);
    const retried = retryVisibleLiveReads([first, second, pending], 1);
    expect(pickNextLiveOcrTrack(retried, false, 1)?.trackId).toBe('a');
    expect(retried[1]).toBe(second);
  });

  it('resets accumulated evidence after conflicting ISBNs and never auto-adds clipped tracks', () => {
    const read = readLiveRecognition('Kindred\n9780807083697', 98);
    const ready = applyLiveRecognition(applyLiveRecognition(seedTrack(), read), read);
    expect(isReadyToAutoAdd(ready)).toBe(true);
    expect(isReadyToAutoAdd({ ...ready, clipped: true })).toBe(false);
    const next = applyLiveOcrAttempt(ready, readLiveRecognition('9780807083697\n9780306406157', 99), 'clockwise', 8);
    expect(next.stableReads).toBe(0);
    expect(isReadyToAutoAdd(next)).toBe(false);
  });

  it('follows row anchors after renumbering and does not jump to an unrelated row', () => {
    const a = { ...seedTrack(), trackId: 'a', rowIndex: 2 };
    const b = { ...seedTrack(), trackId: 'b', rowIndex: 2 };
    expect(resolveLiveRowFocus([a, b], 2, ['a', 'b'])).toBe(2);
    expect(resolveLiveRowFocus([{ ...a, rowIndex: 1 }, { ...b, rowIndex: 1 }], 2, ['a', 'b'])).toBe(1);
    expect(resolveLiveRowFocus([{ ...a, rowIndex: 1 }, { ...b, rowIndex: 3 }], 2, ['a', 'b'])).toBe(0);
    expect(resolveLiveRowFocus([{ ...a, trackId: 'unrelated' }], 2, ['a', 'b'])).toBe(0);
    expect(pickNextLiveOcrTrack([a, b], false, 0)).toBeUndefined();
  });
  it('recognizes numeric titles for review without treating them as an edition', () => {
    const track = applyLiveRecognition(seedTrack(), readLiveRecognition('1984\nGeorge Orwell', 90));
    expect(isReviewableLiveRead(track)).toBe(true);
    expect(isReadyToAutoAdd(track)).toBe(false);
  });
  it('keeps a literal ISBN when complementary title text appears without increasing corroboration', () => {
    const id = readLiveRecognition('ISBN 9780306406157', 95);
    const first = applyLiveRecognition(seedTrack(), id);
    const next = applyLiveOcrAttempt(first, readLiveRecognition('Field Notes\nby Avery North', 95), 'upright', 1);
    expect(next).toMatchObject({ isbn: '9780306406157', title: 'Field Notes', author: 'Avery North', stableReads: first.stableReads });
    expect(isReadyToAutoAdd(next)).toBe(false);
    const confirmed = applyLiveOcrAttempt(next, id, 'clockwise', 2);
    expect(confirmed).toMatchObject({ isbn: '9780306406157', title: 'Field Notes', author: 'Avery North', stableReads: 2 });
    expect(isReadyToAutoAdd(confirmed)).toBe(true);
  });
  it('requires two fresh complete reads after an actual clipped read, even with a new ISBN', () => {
    const read = readLiveRecognition('Kindred\n9780807083697', 98);
    const ready = applyLiveRecognition(applyLiveRecognition(seedTrack(), read), read);
    const clipped = applyLiveOcrAttempt({ ...ready, clipped: true }, read, 'clockwise', 1);
    expect(clipped.stableReads).toBe(0);
    const changed = applyLiveOcrAttempt(clipped, readLiveRecognition('Field Notes\n9780306406157', 98), 'clockwise', 2);
    expect(changed.stableReads).toBe(0);
    const fresh = applyLiveOcrAttempt({ ...clipped, clipped: false }, read, 'clockwise', 3);
    expect(fresh.stableReads).toBe(1);
    expect(isReadyToAutoAdd(fresh)).toBe(false);
    expect(isReadyToAutoAdd(applyLiveOcrAttempt(fresh, read, 'clockwise', 4))).toBe(true);
  });
  it('fills gaps with weaker text without replacing reliable fields or trusting placeholders on a stronger read', () => {
    const first = { trackId: 'a', title: 'Unknown Title', author: 'Octavia Butler', isbn: '9780807083697',
      confidence: 0.92, stableReads: 1, previewUrl: 'sharp', rawText: '9780807083697' };
    const richer = { ...first, title: 'Kindred', author: 'Octavia Butlcr', confidence: 0.72, previewUrl: 'blur' };
    const rows = collectLiveReviewRow(collectLiveReviewRow([], first), richer);
    expect(rows[0]).toMatchObject({ title: 'Kindred', author: 'Octavia Butler', decision: 'reject', confidence: 0.92, previewUrl: 'sharp' });
    const stronger = { ...first, confidence: 0.98, author: '  unknown   author ', stableReads: 2 };
    expect(collectLiveReviewRow(rows, stronger)[0]).toMatchObject({
      title: 'Kindred', author: 'Octavia Butler', decision: 'accept', confidence: 0.98,
    });
  });
  it('revokes a deduplicated suggestion on conflicting evidence from any contributing track', () => {
    const first = { trackId: 'a', title: 'Kindred', author: 'Octavia Butler', isbn: '9780807083697',
      confidence: 0.92, stableReads: 2, previewUrl: 'sharp', rawText: 'Kindred' };
    const panned = { ...first, trackId: 'b', confidence: 0.54, stableReads: 1 };
    const unreadable = { ...panned, trackId: 'c', isbn: '', title: 'Unknown Title', author: 'Unknown Author', unreadable: true };
    let rows = collectLiveReviewRow(collectLiveReviewRow([], first), panned);
    expect(collectLiveReviewRow(rows, { ...unreadable, trackId: 'b' })).toEqual(rows);
    rows = collectLiveReviewRow(collectLiveReviewRow(rows, unreadable), { ...panned, trackId: 'c' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'a', decision: 'accept', confidence: 0.92, liveReview: { trackIds: ['b', 'c'] } });
    for (const trackId of ['a', 'b', 'c']) {
      const conflict = { ...unreadable, trackId, conflictingIsbns: true, unreadable: false };
      const conflicted = collectLiveReviewRow(rows, conflict);
      expect(conflicted).toHaveLength(1);
      expect(conflicted[0]).toMatchObject({ id: 'a', title: 'Kindred', author: 'Octavia Butler', isbn: '',
        decision: 'reject', confidence: 0, needsReview: true, reviewReason: expect.stringContaining('Conflicting') });
    }
  });
  it('honors edits and Skip through previously merged track IDs even when the OCR identity changes', () => {
    const first = { trackId: 'a', title: 'Kindred', author: 'Octavia Butler', isbn: '9780807083697',
      confidence: 0.92, stableReads: 2, previewUrl: 'sharp', rawText: 'Kindred' };
    const [row] = collectLiveReviewRow(collectLiveReviewRow([], first), { ...first, trackId: 'b' });
    const edited = { ...row, decision: 'reject' as const, liveReview: { ...row.liveReview!, userEdited: true } };
    const changed = { ...first, trackId: 'b', title: 'Dune', author: 'Frank Herbert', isbn: '9780441172719' };
    expect(hasUserReviewedLiveCandidate([edited], changed)).toBe(true);
    expect(collectLiveReviewRow([edited], changed)).toEqual([edited]);
    expect(collectLiveReviewRow([edited], { ...changed, conflictingIsbns: true })).toEqual([edited]);
    const rejected = new LiveReviewRejections();
    rejected.remember(edited);
    expect(rejected.has(changed)).toBe(true);
    expect(rejected.has({ ...changed, trackId: 'c' })).toBe(false);
  });
  it('revokes a provisional accepted row after contradictory edition evidence but preserves explicit user changes', () => {
    const candidate = { trackId: 'a', title: 'Kindred', author: 'Octavia Butler', isbn: '9780807083697',
      confidence: 0.9, stableReads: 2, previewUrl: 'crop', rawText: 'Kindred' };
    const [accepted] = collectLiveReviewRow([], candidate);
    expect(accepted.decision).toBe('accept');
    const conflict = { ...candidate, conflictingIsbns: true, isbn: '', confidence: 0, stableReads: 0 };
    const [review] = collectLiveReviewRow([accepted], conflict);
    expect(review).toMatchObject({ isbn: '', decision: 'reject', needsReview: true, reviewReason: expect.stringContaining('Conflicting') });
    const edited = { ...accepted, liveReview: { ...accepted.liveReview!, userEdited: true } };
    expect(collectLiveReviewRow([edited], conflict)).toEqual([edited]);
  });

});
