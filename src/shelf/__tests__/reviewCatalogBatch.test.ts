import { describe, expect, it, vi } from 'vitest';
import { matchLiveReviewWorks, applyLiveReviewMatches } from '../reviewCatalogBatch.ts';
import { collectLiveReviewRow } from '../liveAutoAdd.ts';
const row = (id: string) => collectLiveReviewRow([], { trackId: id, title: 'Harbr Field Notes',
  author: 'Avery North', isbn: '', confidence: 0.82, stableReads: 2, previewUrl: '', rawText: 'Harbr Field Notes' })[0];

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
});
