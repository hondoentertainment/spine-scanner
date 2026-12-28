import { beforeEach, describe, expect, it } from 'vitest';
import type { BookEntry } from '../../types.ts';
import { useBookStore } from '../../store/useBookStore.ts';
import { importShelfBooks, planShelfImport, shelfItemsToBooks } from '../reviewImport.ts';
import { scanShelfPhoto } from '../scanShelf.ts';
import type { ShelfMetadataHit, ShelfReviewItem } from '../types.ts';
import { shelfRowImage, solidImage, fillRect } from './imageFixture.ts';

const hit = (isbn: string, title: string, author: string): ShelfMetadataHit => ({
  isbn,
  title,
  author,
  pageCount: 320,
  thumbnail: `https://covers.example/${isbn}.jpg`,
  source: 'google_books',
});

const OCR: Record<string, string> = {
  'spine-1-1': 'The Left Hand of Darkness\nUrsula K. Le Guin\n9780441478125',
  'spine-1-2': 'Nineteen Eighty-Four\nGeorge Orwell\n9780141036144',
  'spine-1-3': 'Cataloging in Publication\n9780306406157',
};

async function scanFixture(overrides: Partial<Parameters<typeof scanShelfPhoto>[1]> = {}) {
  return scanShelfPhoto(shelfRowImage(), {
    recognizeText: async (region) => ({ text: OCR[region.id] ?? '', confidence: 90 }),
    decodeBarcode: async () => null,
    lookupByIsbn: async (isbn) => {
      if (isbn === '9780441478125') return hit(isbn, 'The Left Hand of Darkness', 'Ursula K. Le Guin');
      if (isbn === '9780141036144') return hit(isbn, 'Nineteen Eighty-Four', 'George Orwell');
      if (isbn === '9780306406157') return hit(isbn, 'The ISBN Handbook', 'International ISBN Agency');
      return null;
    },
    lookupByQuery: async () => null,
    ...overrides,
  });
}

describe('shelf scan → review → import', () => {
  beforeEach(() => {
    useBookStore.setState({ books: [], shelves: [] });
  });

  it('detects three spines, looks them up, and imports only the accepted edits', async () => {
    const detected = await scanFixture();
    expect(detected.map((item) => item.title)).toEqual([
      'The Left Hand of Darkness',
      'Nineteen Eighty-Four',
      'The ISBN Handbook',
    ]);
    expect(detected.every((item) => item.decision === 'accept')).toBe(true);
    expect(detected[0].metadataSource).toBe('google_books');
    expect(detected[0].coverImg).toContain('9780441478125');
    expect(detected.every((item) => item.box && item.box.width > 0 && item.box.height > 0)).toBe(true);
    expect(detected[0].box?.x).toBeGreaterThanOrEqual(0);

    const reviewed: ShelfReviewItem[] = detected.map((item) => {
      if (item.id === 'spine-1-2') return { ...item, decision: 'reject' };
      if (item.id === 'spine-1-1') return { ...item, title: 'Left Hand of Darkness' };
      return item;
    });

    const { added, skippedDuplicates } = importShelfBooks(
      reviewed,
      [],
      useBookStore.getState().addBook,
      { now: '2026-10-12T00:00:00.000Z', createId: (() => {
        let n = 0;
        return () => `book-${++n}`;
      })() },
    );

    expect(skippedDuplicates).toBe(0);
    expect(added.map((book) => book.title)).toEqual(['Left Hand of Darkness', 'The ISBN Handbook']);
    expect(added.map((book) => book.isbn)).toEqual(['9780441478125', '9780306406157']);
    expect(useBookStore.getState().books.map((book) => book.id).sort()).toEqual(['book-1', 'book-2']);
    expect(useBookStore.getState().books.find((book) => book.isbn === '9780141036144')).toBeUndefined();
  });

  it('keeps the OCR title when metadata lookup fails', async () => {
    const detected = await scanFixture({
      lookupByIsbn: async () => {
        throw new Error('offline');
      },
    });
    expect(detected[0].title).toBe('The Left Hand of Darkness');
    expect(detected[0].author).toBe('Ursula K. Le Guin');
    expect(detected[0].isbn).toBe('9780441478125');
    expect(detected[0].metadataSource).toBe('manual');
  });

  it('enriches a title-only scan without assigning a catalog ISBN, edition cover, or page count', async () => {
    const detected = await scanFixture({
      recognizeText: async () => ({ text: 'Harbr Field Notes\nby Avery North', confidence: 80 }),
      lookupByQuery: async () => hit('9780306406157', 'Harbor Field Notes', 'Avery North'),
    });
    expect(detected[0]).toMatchObject({
      title: 'Harbor Field Notes', author: 'Avery North', isbn: '', pageCount: 0, coverImg: '',
      detectionMethod: 'text-search', metadataSource: 'google_books', needsReview: true,
      reviewReason: expect.stringContaining('choose the edition'),
    });
    const imported = shelfItemsToBooks([detected[0]], [], { createId: () => 'selected-work' });
    expect(imported.books[0]).toMatchObject({ isbn: 'photo-selected-work', isPhotoOnly: true, needsReview: true });
  });

  it('skips an ISBN that is already in the library', () => {
    const existing: BookEntry = {
      id: 'already',
      isbn: '9780441478125',
      title: 'The Left Hand of Darkness',
      author: 'Ursula K. Le Guin',
      pageCount: 300,
      amazonLink: '',
      coverImg: '',
      status: 'to-read',
      notes: '',
      dateAdded: '2026-01-01T00:00:00.000Z',
      shelfIds: [],
    };
    const items: ShelfReviewItem[] = [{
      id: 'spine-1-1',
      title: 'The Left Hand of Darkness',
      author: 'Ursula K. Le Guin',
      isbn: '9780441478125',
      pageCount: 300,
      coverImg: '',
      previewUrl: '',
      confidence: 0.9,
      decision: 'accept',
      metadataSource: 'google_books',
      detectionMethod: 'barcode',
      needsReview: false,
      reviewReason: '',
      rawText: '',
    }];
    const { books, skippedDuplicates } = shelfItemsToBooks(items, [existing], {
      now: '2026-10-12T00:00:00.000Z',
      createId: () => 'new-id',
    });
    expect(books).toEqual([]);
    expect(skippedDuplicates).toBe(1);
  });

  it('previews ISBN-10/13 equivalence, only counts kept rows, and matches actual import', async () => {
    const detected = await scanFixture();
    const existing = shelfItemsToBooks([detected[0]]).books;
    const rows: ShelfReviewItem[] = [
      detected[0],
      { ...detected[2], id: 'skipped', decision: 'reject' },
      { ...detected[2], id: 'isbn10', isbn: '0-306-40615-2' },
      { ...detected[2], id: 'isbn13' },
      { ...detected[2], id: 'unknown-one', isbn: '' },
      { ...detected[2], id: 'unknown-two', isbn: '' },
    ];
    const plan = planShelfImport(rows, existing);
    expect(plan.map(({ decision }) => decision)).toEqual([
      'in-library', 'rejected', 'add', 'in-photo', 'add', 'add',
    ]);
    expect(plan[2].isbn13).toBe('9780306406157');
    const { books, skippedDuplicates } = shelfItemsToBooks(rows, existing);
    expect(skippedDuplicates).toBe(2);
    expect(books).toHaveLength(3);
    expect(books[0].isbn).toBe('9780306406157');
    expect(books.slice(1).every((book) => book.isPhotoOnly)).toBe(true);
  });

  it('maps accepted ISBN and photo-only copies to the physical shelf and flags other editions without auto-skipping', async () => {
    const detected = await scanFixture();
    const existing = shelfItemsToBooks([detected[0]]).books;
    const location = { locationRoom: ' Living room ', locationCase: 'Case A', locationShelf: '2' };
    const rows = [
      { ...detected[0], id: 'other-edition', isbn: '9780306406157', ...location },
      { ...detected[1], id: 'photo-only', isbn: '', ...location },
    ];
    const plan = planShelfImport(rows, existing);
    expect(plan[0].decision).toBe('add');
    expect(plan[0].possibleEditions).toEqual(existing);
    const { books } = shelfItemsToBooks(rows, existing);
    expect(books).toHaveLength(2);
    expect(books.every((book) => book.locationRoom === 'Living room' && book.locationCase === 'Case A' && book.locationShelf === '2')).toBe(true);
  });

  it('saves a spine without an ISBN as a photo-only book', () => {
    const items: ShelfReviewItem[] = [{
      id: 'spine-1-1',
      title: 'Handwritten notebook',
      author: 'Ada Lovelace',
      isbn: '',
      pageCount: 0,
      coverImg: '',
      previewUrl: 'data:image/jpeg;base64,crop',
      confidence: 0.7,
      decision: 'accept',
      metadataSource: 'manual',
      detectionMethod: 'ocr',
      needsReview: true,
      reviewReason: 'No ISBN detected.',
      rawText: 'Handwritten notebook',
    }];
    const { books } = shelfItemsToBooks(items, [], {
      now: '2026-10-12T00:00:00.000Z',
      createId: () => 'photo-id',
    });
    expect(books[0]).toMatchObject({
      id: 'photo-id',
      isbn: 'photo-photo-id',
      isPhotoOnly: true,
      title: 'Handwritten notebook',
      coverImg: 'data:image/jpeg;base64,crop',
      needsReview: true,
    });
  });

  it('imports the status and shelf chosen during review', () => {
    const items: ShelfReviewItem[] = [{
      id: 'spine-1-1',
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
      status: 'reading',
      shelfIds: ['shelf-fiction'],
    }];
    const { books } = shelfItemsToBooks(items, [], {
      now: '2026-10-12T00:00:00.000Z',
      createId: () => 'kindred-1',
    });
    expect(books[0]).toMatchObject({
      title: 'Kindred',
      status: 'reading',
      shelfIds: ['shelf-fiction'],
    });
  });

  it('keeps unlocated vision suggestions separate and unchecked rather than assigning them to arbitrary boxes', async () => {
    const detected = await scanFixture({
      recognizeText: async () => ({ text: '', confidence: 0 }),
      lookupByIsbn: async () => null,
      visionBooks: [
        { title: 'The Dispossessed', author: 'Ursula K. Le Guin', isbn: '' },
        { title: 'Dune', author: 'Frank Herbert', isbn: '9780441172719' },
        { title: '', author: '', isbn: '' },
      ],
    });
    expect(detected.slice(0, 3).every((row) => row.title === 'Unknown Title' && row.box && row.decision === 'reject')).toBe(true);
    expect(detected.slice(3)).toHaveLength(2);
    expect(detected[3]).toMatchObject({ title: 'The Dispossessed', author: 'Ursula K. Le Guin', detectionMethod: 'vision', decision: 'reject', isbn: '' });
    expect(detected[3].box).toBeUndefined();
    expect(detected[4]).toMatchObject({ title: 'Dune', decision: 'reject', isbn: '' });
    expect(detected[4].box).toBeUndefined();
  });

  it('falls back to vision books when the photo has no separable spines', async () => {
    const detected = await scanShelfPhoto(solidImage(80, 40, [240, 240, 240]), {
      recognizeText: async () => ({ text: '', confidence: 0 }),
      visionBooks: [{ title: 'Kindred', author: 'Octavia Butler', isbn: '9780807083697' }],
    });
    expect(detected).toHaveLength(1);
    expect(detected[0].title).toBe('Kindred');
    expect(detected[0].detectionMethod).toBe('vision');
    expect(detected[0].needsReview).toBe(true);
  });
  it('does not replace an observed ISBN with a mismatched catalog hit', async () => {
    const detected = await scanFixture({ lookupByIsbn: async () => hit('9780306406157', 'Wrong Title', 'Wrong Author') });
    expect(detected[0]).toMatchObject({ isbn: '9780441478125', title: 'The Left Hand of Darkness', metadataSource: 'manual' });
  });

  it('requires explicit review for conflicting barcode and OCR identifiers', async () => {
    const detected = await scanFixture({ decodeBarcode: async () => '9780306406157' });
    expect(detected[0]).toMatchObject({ isbn: '', decision: 'reject', needsReview: true, reviewReason: expect.stringContaining('Conflicting') });
  });

  it('fairly reads all four rows and exposes deferred regions when detection exceeds its OCR budget', async () => {
    const image = solidImage(320, 400, [245, 245, 245]);
    for (let row = 0; row < 4; row++) {
      for (let i = 0; i < 15; i++) fillRect(image, 12 + i * 19, 10 + row * 95, 14, 75, i % 2 ? [36, 72, 168] : [170, 42, 42]);
    }
    const readRows: number[] = [];
    let coverage: unknown;
    const items = await scanShelfPhoto(image, {
      recognizeText: async region => { readRows.push(region.rowIndex ?? 1); return { text: 'Title of Book', confidence: 90 }; },
      onCoverage: value => { coverage = value; },
    });
    expect(items).toHaveLength(60);
    expect(readRows).toHaveLength(48);
    expect([...new Set(readRows)]).toEqual([1, 2, 3, 4]);
    expect(items.filter(item => item.reviewReason.includes('not read in this batch'))).toHaveLength(12);
    expect(coverage).toEqual({ detected: 60, plannedReads: 48, deferred: 12, omitted: 0 });
  });

});
