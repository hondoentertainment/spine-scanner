import { describe, expect, it, vi } from 'vitest';
import { fetchBookMetadata } from '../../../packages/shared/src/fetchBookMetadata.ts';

describe('strict edition lookup for shelf scanning', () => {
  const isbn = '9780306406157';
  it('selects a later verified Google result rather than relabeling the first edition', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => new Response(JSON.stringify(String(url).includes('googleapis.com') ? {
      totalItems: 2, items: [
        { volumeInfo: { title: 'Wrong edition', industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780441478125' }] } },
        { volumeInfo: { title: 'Correct edition', industryIdentifiers: [{ type: 'ISBN_10', identifier: '0306406152' }] } },
      ],
    } : {})));
    try { expect(await fetchBookMetadata(isbn, true)).toMatchObject({ isbn, title: 'Correct edition' }); }
    finally { fetchSpy.mockRestore(); }
  });

  it('rejects unverified Google results and contradictory Open Library identities', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => new Response(JSON.stringify(String(url).includes('googleapis.com') ? {
      totalItems: 1, items: [{ volumeInfo: { title: 'Unknown edition' } }],
    } : { [`ISBN:${isbn}`]: { title: 'Contradictory', identifiers: { isbn_13: ['9780441478125'] } } })));
    try { expect(await fetchBookMetadata(isbn, true)).toBeNull(); }
    finally { fetchSpy.mockRestore(); }
  });
});
