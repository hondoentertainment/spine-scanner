import { beforeEach, describe, expect, it } from 'vitest';
import { useBookStore } from '../../store/useBookStore';
import { importShelfBooks, shelfItemsToBooks } from '../reviewImport';
import type { ShelfReviewItem } from '../types';

const item = (overrides: Partial<ShelfReviewItem> = {}): ShelfReviewItem => ({
  id: 'spine-1',
  title: 'Kindred',
  author: 'Octavia Butler',
  isbn: '9780807083697',
  pageCount: 264,
  coverImg: '',
  previewUrl: '',
  confidence: 0.91,
  decision: 'accept',
  metadataSource: 'open_library',
  detectionMethod: 'ocr',
  needsReview: false,
  reviewReason: '',
  rawText: 'Kindred',
  ...overrides,
});

describe('shelf photo batch location assignment', () => {
  beforeEach(() => {
    useBookStore.setState({ books: [], shelves: [] });
  });

  it('assigns the active shelf tag to every accepted book in the review batch', () => {
    const { books } = shelfItemsToBooks(
      [
        item(),
        item({ id: 'spine-2', title: 'Parable of the Sower', isbn: '9780446675505' }),
        item({ id: 'spine-3', title: 'Skipped', isbn: '9780141036144', decision: 'reject' }),
      ],
      [],
      {
        now: '2026-12-24T00:00:00.000Z',
        createId: (() => {
          let n = 0;
          return () => `book-${++n}`;
        })(),
        location: { locationRoom: 'Study', locationCase: 'Oak', locationShelf: '2' },
      },
    );

    expect(books).toHaveLength(2);
    expect(books.every((book) => (
      book.locationRoom === 'Study' && book.locationCase === 'Oak' && book.locationShelf === '2'
    ))).toBe(true);

    importShelfBooks(
      [item({ isbn: '9780441172719', title: 'Dune' })],
      [],
      useBookStore.getState().addBook,
      { location: { locationRoom: 'Hall', locationCase: 'Pine', locationShelf: '1' } },
    );
    expect(useBookStore.getState().books[0]).toMatchObject({
      title: 'Dune',
      locationRoom: 'Hall',
      locationCase: 'Pine',
      locationShelf: '1',
    });
  });
});
