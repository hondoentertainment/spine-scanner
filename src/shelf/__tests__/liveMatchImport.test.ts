import { describe, expect, it } from 'vitest';
import { bookFromConfirmedLiveMatch, libraryForLiveAdd, validLiveIsbn } from '../liveMatchImport.ts';
import type { BookEntry } from '../../types.ts';

const book = (patch: Partial<BookEntry> = {}): BookEntry => ({
  id: 'book-1',
  isbn: '9780807083697',
  title: 'Kindred',
  author: 'Octavia Butler',
  pageCount: 264,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-01T00:00:00.000Z',
  shelfIds: [],
  ...patch,
});

describe('confirmed live match import', () => {
  it('ignores the book being replaced during duplicate checks', () => {
    expect(libraryForLiveAdd([book(), book({ id: 'book-2', isbn: '9780446675505' })], 'book-1').map((entry) => entry.id))
      .toEqual(['book-2']);
  });

  it('stores the selected no-ISBN match without substituting another title', () => {
    const stored = bookFromConfirmedLiveMatch({
      title: 'Parable of the Sower',
      author: 'Octavia E. Butler',
      isbn: '',
      pageCount: 299,
      coverImg: 'https://example.test/parable.jpg',
      metadataSource: 'open_library',
    }, 'new-1');
    expect(stored).toMatchObject({
      title: 'Parable of the Sower',
      author: 'Octavia E. Butler',
      pageCount: 299,
      coverImg: 'https://example.test/parable.jpg',
      metadataSource: 'open_library',
      isPhotoOnly: true,
    });
    expect(validLiveIsbn('')).toBe('');
  });

  it('stores a confirmed ISBN match with the selected metadata', () => {
    expect(bookFromConfirmedLiveMatch({
      title: 'Kindred',
      author: 'Octavia E. Butler',
      isbn: '978-0-8070-8369-7',
      pageCount: 264,
      coverImg: 'https://example.test/kindred.jpg',
      metadataSource: 'google_books',
    }, 'new-2')).toMatchObject({
      isbn: '9780807083697',
      title: 'Kindred',
      pageCount: 264,
      coverImg: 'https://example.test/kindred.jpg',
      metadataSource: 'google_books',
    });
  });
});
