import { describe, expect, it, vi } from 'vitest';
import { lookupShelfByTitleAuthor, lookupShelfFromSpineText, searchShelfMatches } from '../shelfLookup.ts';

const jsonResponse = (body: unknown, ok = true) => ({
  ok,
  json: async () => body,
});

describe('lookupShelfByTitleAuthor', () => {
  it('enriches a verified Google Books work without guessing its edition', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('googleapis.com')) {
        return jsonResponse({
          items: [{
            volumeInfo: {
              title: 'The Left Hand of Darkness',
              authors: ['Ursula K. Le Guin'],
              pageCount: 304,
              imageLinks: { thumbnail: 'https://books.google.com/cover.jpg' },
              industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780441478125' }],
            },
          }],
        });
      }
      return jsonResponse({ docs: [] });
    });

    const hit = await lookupShelfByTitleAuthor('The Left Hand of Darkness', 'Ursula K. Le Guin', fetchImpl as unknown as typeof fetch);
    expect(hit).toMatchObject({
      title: 'The Left Hand of Darkness',
      author: 'Ursula K. Le Guin',
      isbn: '',
      pageCount: 0,
      thumbnail: '',
      match: { level: 'strong' },
      source: 'google_books',
    });
  });

  it('uses Open Library when Google has no hit', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('googleapis.com')) return jsonResponse({ totalItems: 0 });
      return jsonResponse({
        docs: [{
          title: 'Kindred',
          author_name: ['Octavia E. Butler'],
          number_of_pages_median: 264,
          cover_i: 42,
          isbn: ['0807083690', '9780807083697'],
        }],
      });
    });
    const hit = await lookupShelfByTitleAuthor('Kindred', 'Octavia E. Butler', fetchImpl as unknown as typeof fetch);
    expect(hit).toMatchObject({
      title: 'Kindred',
      isbn: '',
      thumbnail: '',
      match: { level: 'strong' },
      source: 'open_library',
    });
  });

  it('ranks later and cross-catalog hits over a wrong first Google result; caps each provider', async () => {
    const fetchImpl = vi.fn(async (url: string, options?: RequestInit) => {
      expect(options?.signal).toBeDefined();
      const parsed = new URL(url);
      if (url.includes('googleapis.com')) {
        expect(parsed.searchParams.get('maxResults')).toBe('5');
        return jsonResponse({ items: [
          { volumeInfo: { title: 'Harbor Field Notes', authors: ['Jordan North'] } },
          { volumeInfo: { title: 'Harbor Field Notes', authors: ['Avery North'] } },
        ] });
      }
      expect(parsed.searchParams.get('limit')).toBe('5');
      return jsonResponse({ docs: [{ title: 'Harbor Field Notes', author_name: ['Avery North'], isbn: ['9780306406157'] }] });
    });
    const hit = await lookupShelfByTitleAuthor('Harbr Field Notes', 'Avery North', fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(hit).toMatchObject({
      title: 'Harbor Field Notes', author: 'Avery North', isbn: '',
      match: { level: 'strong', sources: ['google_books', 'open_library'] },
    });
  });

  it('does not automatically enrich an incompatible author, ambiguous work, or missing author', async () => {
    const wrong = vi.fn(async () => jsonResponse({ items: [{ volumeInfo: { title: 'Kindred', authors: ['Another Author'] } }] }));
    await expect(lookupShelfByTitleAuthor('Kindred', 'Octavia Butler', wrong as unknown as typeof fetch)).resolves.toBeNull();
    const before = wrong.mock.calls.length;
    await expect(lookupShelfByTitleAuthor('Kindred', 'Unknown Author', wrong as unknown as typeof fetch)).resolves.toBeNull();
    expect(wrong).toHaveBeenCalledTimes(before);
    const ambiguous = vi.fn(async () => jsonResponse({ items: [
      { volumeInfo: { title: 'Harbor Field Notes: Winter', authors: ['Avery North'] } },
      { volumeInfo: { title: 'Harbor Field Notes: Summer', authors: ['Avery North'] } },
    ] }));
    await expect(lookupShelfByTitleAuthor('Harbor Field Notes', 'Avery North', ambiguous as unknown as typeof fetch)).resolves.toBeNull();
  });

  it('does not wait indefinitely for one provider and still uses the other', async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn((url: string) => url.includes('googleapis.com')
      ? new Promise(() => {})
      : Promise.resolve(jsonResponse({ docs: [{ title: 'Kindred', author_name: ['Octavia Butler'] }] })));
    try {
      const result = lookupShelfByTitleAuthor('Kindred', 'Octavia Butler', fetchImpl as unknown as typeof fetch);
      await vi.advanceTimersByTimeAsync(8000);
      await expect(result).resolves.toMatchObject({ title: 'Kindred', source: 'open_library' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns null offline and skips unknown titles', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('offline'));
    await expect(lookupShelfByTitleAuthor('Dune', 'Frank Herbert', fetchImpl as unknown as typeof fetch)).resolves.toBeNull();
    await expect(lookupShelfByTitleAuthor('Unknown Title', '', fetchImpl as unknown as typeof fetch)).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('confirms a one-line author and title only when the catalog agrees', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).includes('Pride')) {
        return jsonResponse({
          items: [{ volumeInfo: { title: 'Pride and Prejudice', authors: ['Jane Austen'] } }],
        });
      }
      return jsonResponse({ items: [], docs: [] });
    });
    await expect(lookupShelfFromSpineText(
      'Jane Austen Pride and Prejudice',
      'Jane Austen Pride and Prejudice',
      'Unknown Author',
      fetchImpl as unknown as typeof fetch,
    )).resolves.toMatchObject({ title: 'Pride and Prejudice', author: 'Jane Austen' });
    await expect(lookupShelfFromSpineText(
      'One Hundred Years of Solitude',
      'One Hundred Years of Solitude',
      'Unknown Author',
      fetchImpl as unknown as typeof fetch,
    )).resolves.toBeNull();
  });
});

describe('searchShelfMatches', () => {
  it('returns a few alternate books and drops duplicates', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).includes('googleapis.com')) {
        return jsonResponse({
          items: [
            {
              volumeInfo: {
                title: 'Kindred',
                authors: ['Octavia E. Butler'],
                pageCount: 264,
                industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780807083697' }],
              },
            },
            {
              volumeInfo: {
                title: 'Parable of the Sower',
                authors: ['Octavia E. Butler'],
                industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780446675505' }],
              },
            },
          ],
        });
      }
      return jsonResponse({
        docs: [{
          title: 'Kindred',
          author_name: ['Octavia E. Butler'],
          isbn: ['9780807083697'],
        }],
      });
    });

    const hits = await searchShelfMatches('Kindred Butler', fetchImpl as unknown as typeof fetch);
    expect(hits.map((hit) => hit.title)).toEqual(['Kindred', 'Parable of the Sower']);
    expect(hits[0]).toMatchObject({ isbn: '9780807083697', source: 'google_books' });
  });

  it('ranks explicit review alternatives and never picks an arbitrary Open Library work ISBN', async () => {
    const fetchImpl = vi.fn(async (url: string) => url.includes('googleapis.com')
      ? jsonResponse({ items: [
        { volumeInfo: { title: 'Harbor Field Notes', authors: ['Jordan North'], industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780306406158' }] } },
        { volumeInfo: { title: 'Harbor Field Notes', authors: ['Avery North'], industryIdentifiers: [{ type: 'ISBN_10', identifier: '0306406152' }] } },
      ] })
      : jsonResponse({ docs: [{ title: 'Harbor Field Notes', author_name: ['Avery North'], isbn: ['9780306406157', '9780807083697'] }] }));
    const hits = await searchShelfMatches('Harbr Field Notes Avery North', fetchImpl as unknown as typeof fetch,
      { title: 'Harbr Field Notes', author: 'Avery North' });
    expect(hits[0]).toMatchObject({ author: 'Avery North', isbn: '9780306406157', match: { level: 'strong' } });
    expect(hits.find((hit) => hit.source === 'open_library')).toMatchObject({ isbn: '', match: { level: 'strong' } });
    expect(hits.at(-1)).toMatchObject({ author: 'Jordan North', isbn: '', match: { level: 'weak' } });
  });

  it('returns an empty list when both catalogs fail', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('offline'));
    await expect(searchShelfMatches('Kindred', fetchImpl as unknown as typeof fetch)).resolves.toEqual([]);
    await expect(searchShelfMatches('  ', fetchImpl as unknown as typeof fetch)).resolves.toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
