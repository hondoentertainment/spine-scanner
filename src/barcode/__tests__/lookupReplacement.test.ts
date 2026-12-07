import { beforeEach, describe, expect, it, vi } from 'vitest';
import { lookupReplacementByIsbn } from '../lookupReplacement.ts';

vi.mock('../../../packages/shared/src/bookLookup.ts', () => ({
  lookupBookByIsbn: vi.fn(),
}));

import { lookupBookByIsbn } from '../../../packages/shared/src/bookLookup.ts';

const lookup = vi.mocked(lookupBookByIsbn);

describe('lookupReplacementByIsbn', () => {
  beforeEach(() => {
    lookup.mockReset();
  });

  it('maps the scanner metadata payload onto a shelf match', async () => {
    lookup.mockResolvedValue({
      meta: {
        title: 'The Left Hand of Darkness',
        authors: ['Ursula K. Le Guin'],
        pageCount: 304,
        thumbnail: 'https://covers.example/left-hand.jpg',
        isbn: '9780441478125',
        source: 'google_books',
      },
      google: null,
      openLibrary: null,
    });

    await expect(lookupReplacementByIsbn('9780441478125')).resolves.toEqual({
      title: 'The Left Hand of Darkness',
      author: 'Ursula K. Le Guin',
      pageCount: 304,
      thumbnail: 'https://covers.example/left-hand.jpg',
      isbn: '9780441478125',
      source: 'google_books',
    });
    expect(lookup).toHaveBeenCalledWith('9780441478125');
  });

  it('returns null when nothing matches or the lookup throws', async () => {
    lookup.mockResolvedValueOnce(null);
    await expect(lookupReplacementByIsbn('9780306406157')).resolves.toBeNull();

    lookup.mockRejectedValueOnce(new Error('offline'));
    await expect(lookupReplacementByIsbn('9780306406157')).resolves.toBeNull();
  });
});
