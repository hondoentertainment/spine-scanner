import { describe, expect, it, vi } from 'vitest';
import { matchLiveReviewWorks, applyLiveReviewMatches, canMatchLiveReviewWork, REVIEW_BATCH_TIMEOUT_MS } from '../reviewCatalogBatch.ts';
import { collectLiveReviewRow } from '../liveAutoAdd.ts';
const row = (id: string) => collectLiveReviewRow([], { trackId: id, title: 'Harbr Field Notes',
  author: 'Avery North', isbn: '', confidence: 0.82, stableReads: 2, previewUrl: '', rawText: 'Harbr Field Notes' })[0];

const printed = { trackId: 'edition', title: 'Unknown Title', author: 'Unknown Author', isbn: '9780807083697',
  confidence: 0.8, stableReads: 1, previewUrl: 'crop', rawText: 'ISBN 9780807083697' };
const edition = { title: 'Kindred', author: 'Octavia E. Butler', isbn: '0-8070-8369-0',
  thumbnail: 'cover', pageCount: 264, source: 'open_library' as const };

describe('live review catalog batch', () => {
  it('matches works without assigning editions or changing decisions; preserves changed and removed rows', async () => {
    const first = row('first'); const second = row('second'); const removed = row('removed');
    const lookup = vi.fn(async () => ({ title: 'Harbor Field Notes', author: 'Avery North',
      isbn: '9780306406157', thumbnail: 'wrong-cover', pageCount: 220, source: 'google_books' as const,
      match: { level: 'strong' as const, score: 0.94, titleScore: 0.92, authorScore: 1, sources: ['google_books' as const] } }));
    const matches = await matchLiveReviewWorks([first, second, removed], lookup);
    const changed = { ...second, title: 'User correction', decision: 'reject' as const };
    const result = applyLiveReviewMatches([first, changed], matches);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ title: 'Harbor Field Notes', isbn: '', pageCount: 0, coverImg: '', decision: first.decision, needsReview: true });
    expect(result[1]).toBe(changed);
  });

  it('fills missing details by a literal ISBN-10/13 equivalent without affecting Skip, OCR evidence or confidence', async () => {
    const rows = collectLiveReviewRow([], printed);
    const byTitle = vi.fn();
    const byIsbn = vi.fn(async () => edition);
    const matches = await matchLiveReviewWorks(rows, byTitle, undefined, byIsbn);
    const updated = applyLiveReviewMatches(rows, matches);
    expect(byIsbn).toHaveBeenCalledExactlyOnceWith('9780807083697');
    expect(byTitle).not.toHaveBeenCalled();
    expect(updated[0]).toMatchObject({ ...rows[0], title: 'Kindred', author: 'Octavia E. Butler',
      coverImg: 'cover', pageCount: 264, metadataSource: 'open_library', decision: 'reject', needsReview: true,
      reviewReason: expect.stringContaining('Catalog ISBN matched') });
    expect(canMatchLiveReviewWork(updated[0])).toBe(false);
    expect(await matchLiveReviewWorks(updated, byTitle, undefined, byIsbn)).toHaveLength(0);
    expect(byIsbn).toHaveBeenCalledTimes(1);
  });

  it.each([
    { isbn: '9780441172719' }, { isbn: '9780807083698' }, { isbn: '' },
    { author: 'Frank Herbert' }, { title: 'Dune' }, { title: 'Kindred Vol. 2' }, { title: 'Unknown Title' },
  ])('leaves a competing or unverified catalog result untouched %o', async (patch) => {
    const rows = collectLiveReviewRow([], { ...printed, title: 'Kindred', author: 'Octavia Butler', stableReads: 2 });
    const byTitle = vi.fn();
    const matches = await matchLiveReviewWorks(rows, byTitle, undefined, async () => ({ ...edition, ...patch }));
    expect(matches.size).toBe(0);
    expect(byTitle).not.toHaveBeenCalled();
    expect(applyLiveReviewMatches(rows, matches)[0]).toBe(rows[0]);
  });

  it('preserves known text, page count, cover and Keep when a catalog record has fewer details', async () => {
    const [item] = collectLiveReviewRow([], { ...printed, title: 'Kindred', author: 'Octavia E. Butler', stableReads: 2 });
    const existing = { ...item, pageCount: 264, coverImg: 'sharp-cover' };
    const matches = await matchLiveReviewWorks([existing], undefined, undefined,
      async () => ({ ...edition, author: 'Unknown Author', thumbnail: '', pageCount: 0 }));
    expect(matches.get(existing)).toMatchObject({ title: 'Kindred', author: 'Octavia E. Butler',
      coverImg: 'sharp-cover', pageCount: 264, decision: 'accept', needsReview: true });
  });

  it('never queries invalid, edited or unproven identifiers and ignores removals, edits and cancellation during a batch', async () => {
    const [item] = collectLiveReviewRow([], printed);
    const edited = { ...item, liveReview: { ...item.liveReview!, userEdited: true } };
    const byIsbn = vi.fn(async () => edition);
    const byTitle = vi.fn();
    const removed = { ...item, id: 'removed' };
    const matches = await matchLiveReviewWorks([
      item, removed, edited, { ...item, isbn: '12345' }, { ...item, isbn: '9780441172719' },
      { ...item, confidence: 0.3 }, { ...item, liveReview: undefined },
    ], byTitle, undefined, byIsbn);
    expect(byIsbn).toHaveBeenCalledTimes(2);
    expect(byTitle).not.toHaveBeenCalled();
    expect(applyLiveReviewMatches([edited], matches)).toEqual([edited]);
    const controller = new AbortController();
    const cancelled = await matchLiveReviewWorks([item], byTitle, controller.signal, async () => {
      controller.abort();
      return edition;
    });
    expect(cancelled.size).toBe(0);
  });

  it('preserves enriched editions and corrected works after resuming, but still revokes conflicting editions', async () => {
    const [isbnRow] = collectLiveReviewRow([], { ...printed, stableReads: 2 });
    const work = { ...row('work'), decision: 'reject' as const };
    const rows = [isbnRow, work];
    const matches = await matchLiveReviewWorks(rows, async () => ({
      ...edition, title: 'Harbor Field Notes', author: 'Avery North',
      match: { level: 'strong', score: 0.94, titleScore: 0.92, authorScore: 1, sources: ['open_library'] },
    }), undefined, async () => edition);
    const updated = applyLiveReviewMatches(rows, matches);
    const resumed = collectLiveReviewRow(collectLiveReviewRow(updated,
      { ...printed, trackId: 'alias', confidence: 0.99, stableReads: 2 }),
      { ...printed, trackId: 'work', title: work.title, author: work.author, isbn: '', confidence: 0.99, stableReads: 2 });
    expect(resumed).toHaveLength(2);
    expect(resumed[0]).toMatchObject({ title: 'Kindred', coverImg: 'cover', pageCount: 264, decision: 'accept' });
    expect(resumed[1]).toMatchObject({ title: 'Harbor Field Notes', detectionMethod: 'text-search', isbn: '', decision: 'reject' });
    expect(resumed.filter(canMatchLiveReviewWork)).toHaveLength(0);
    const conflicted = collectLiveReviewRow(resumed, { ...printed, trackId: 'alias', isbn: '', conflictingIsbns: true });
    expect(conflicted[0]).toMatchObject({ title: 'Kindred', isbn: '', pageCount: 0, coverImg: '', decision: 'reject' });
  });

  it.each(['deadline', 'cancel'])('returns partial matches at %s without waiting for or applying late responses', async (end) => {
    vi.useFakeTimers();
    try {
      const [item] = collectLiveReviewRow([], printed);
      const rows = [item, { ...item, id: 'slow' }, { ...item, id: 'slower' }, { ...item, id: 'queued' }];
      const controller = new AbortController();
      let release!: (result: typeof edition) => void;
      const stalled = new Promise<typeof edition>((resolve) => { release = resolve; });
      const lookup = vi.fn(() => stalled).mockResolvedValueOnce(edition);
      const pending = matchLiveReviewWorks(rows, undefined, controller.signal, lookup);
      await vi.advanceTimersByTimeAsync(0);
      expect(lookup).toHaveBeenCalledTimes(3);
      if (end === 'cancel') controller.abort();
      else await vi.advanceTimersByTimeAsync(REVIEW_BATCH_TIMEOUT_MS);
      const matches = await pending;
      expect([...matches.keys()]).toEqual([item]);
      expect(vi.getTimerCount()).toBe(0);
      release(edition);
      await vi.advanceTimersByTimeAsync(0);
      expect([...matches.keys()]).toEqual([item]);
      expect(lookup).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
