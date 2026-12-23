import { describe, it, expect } from 'vitest';
import { isMissingLocationColumnError, mergeBooksLists, mergeShelvesLists, missingOptionalBookColumns, toBookEntry, toBookRow } from '../syncBooks';
import type { BookEntry, Shelf } from '../../types';

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'b1',
  isbn: '9780141036144',
  title: 'Test Book',
  author: 'Test Author',
  pageCount: 200,
  amazonLink: 'https://amazon.com',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

const makeShelf = (overrides: Partial<Shelf> = {}): Shelf => ({
  id: 's1',
  name: 'Fiction',
  color: '#6366f1',
  ...overrides,
});

// ─── mergeBooksLists ────────────────────────────────────────────

describe('mergeBooksLists', () => {
  it('returns empty array when both lists are empty', () => {
    expect(mergeBooksLists([], [])).toEqual([]);
  });

  it('returns local books when remote is empty', () => {
    const local = [makeBook({ id: 'b1' })];
    const result = mergeBooksLists(local, []);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('b1');
  });

  it('returns remote books when local is empty', () => {
    const remote = [makeBook({ id: 'b1' })];
    const result = mergeBooksLists([], remote);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('b1');
  });

  it('merges unique books from both lists', () => {
    const local = [makeBook({ id: 'b1', dateAdded: '2026-01-01T00:00:00.000Z' })];
    const remote = [makeBook({ id: 'b2', dateAdded: '2026-01-02T00:00:00.000Z' })];
    const result = mergeBooksLists(local, remote);
    expect(result).toHaveLength(2);
    expect(result.map(b => b.id)).toContain('b1');
    expect(result.map(b => b.id)).toContain('b2');
  });

  it('local wins on conflict (same ID)', () => {
    const local = [makeBook({ id: 'b1', title: 'Local Title' })];
    const remote = [makeBook({ id: 'b1', title: 'Remote Title' })];
    const result = mergeBooksLists(local, remote);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe('Local Title');
  });

  it('sorts merged result by dateAdded descending', () => {
    const local = [makeBook({ id: 'b1', dateAdded: '2026-01-01T00:00:00.000Z' })];
    const remote = [makeBook({ id: 'b2', dateAdded: '2026-02-01T00:00:00.000Z' })];
    const result = mergeBooksLists(local, remote);
    expect(result[0].id).toBe('b2');
    expect(result[1].id).toBe('b1');
  });

  it('handles multiple books with overlapping IDs', () => {
    const local = [
      makeBook({ id: 'b1', title: 'Local B1', dateAdded: '2026-01-01T00:00:00.000Z' }),
      makeBook({ id: 'b2', title: 'Local B2', dateAdded: '2026-01-02T00:00:00.000Z' }),
    ];
    const remote = [
      makeBook({ id: 'b2', title: 'Remote B2', dateAdded: '2026-01-02T00:00:00.000Z' }),
      makeBook({ id: 'b3', title: 'Remote B3', dateAdded: '2026-01-03T00:00:00.000Z' }),
    ];
    const result = mergeBooksLists(local, remote);
    expect(result).toHaveLength(3);
    // b2 should have local title
    expect(result.find(b => b.id === 'b2')?.title).toBe('Local B2');
    // b3 from remote is included
    expect(result.find(b => b.id === 'b3')?.title).toBe('Remote B3');
  });

  it('preserves shelfIds during merge', () => {
    const local = [makeBook({ id: 'b1', shelfIds: ['s1', 's2'] })];
    const remote = [makeBook({ id: 'b2', shelfIds: ['s3'] })];
    const result = mergeBooksLists(local, remote);
    expect(result.find(b => b.id === 'b1')?.shelfIds).toEqual(['s1', 's2']);
    expect(result.find(b => b.id === 'b2')?.shelfIds).toEqual(['s3']);
  });
});

// ─── mergeShelvesLists ──────────────────────────────────────────

describe('mergeShelvesLists', () => {
  it('returns empty array when both lists are empty', () => {
    expect(mergeShelvesLists([], [])).toEqual([]);
  });

  it('returns local shelves when remote is empty', () => {
    const local = [makeShelf({ id: 's1' })];
    const result = mergeShelvesLists(local, []);
    expect(result).toHaveLength(1);
  });

  it('returns remote shelves when local is empty', () => {
    const remote = [makeShelf({ id: 's1' })];
    const result = mergeShelvesLists([], remote);
    expect(result).toHaveLength(1);
  });

  it('merges unique shelves from both lists', () => {
    const local = [makeShelf({ id: 's1', name: 'Fiction' })];
    const remote = [makeShelf({ id: 's2', name: 'Non-Fiction' })];
    const result = mergeShelvesLists(local, remote);
    expect(result).toHaveLength(2);
  });

  it('local wins on conflict (same ID)', () => {
    const local = [makeShelf({ id: 's1', name: 'Local Name', color: '#ff0000' })];
    const remote = [makeShelf({ id: 's1', name: 'Remote Name', color: '#00ff00' })];
    const result = mergeShelvesLists(local, remote);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('Local Name');
    expect(result[0].color).toBe('#ff0000');
  });
});

// ─── Converter round-trip ───────────────────────────────────────

describe('toBookEntry / toBookRow', () => {
  it('round-trips a book through row conversion', () => {
    const book = makeBook({ id: 'rt-1', shelfIds: ['s1', 's2'] });
    const row = { ...toBookRow(book, 'user-123'), updated_at: new Date().toISOString() };
    const restored = toBookEntry(row);

    expect(restored.id).toBe(book.id);
    expect(restored.isbn).toBe(book.isbn);
    expect(restored.title).toBe(book.title);
    expect(restored.author).toBe(book.author);
    expect(restored.pageCount).toBe(book.pageCount);
    expect(restored.status).toBe(book.status);
    expect(restored.shelfIds).toEqual(book.shelfIds);
    expect(restored.locationRoom).toBe('');
    expect(restored.locationCase).toBe('');
    expect(restored.locationShelf).toBe('');
    expect(restored.seriesName).toBeUndefined();
    expect(restored.seriesIndex).toBeUndefined();
    expect(restored.highlights).toEqual([]);
    expect(restored.rating).toBeUndefined();
  });

  it('round-trips series, highlights, and rating and treats null cloud columns as unset', () => {
    const book = makeBook({
      seriesName: ' The Expanse ',
      seriesIndex: 1.5,
      highlights: [' The stars are better ', '', 'Hold the door'],
      rating: 4,
    });
    const row = { ...toBookRow(book, 'user-123'), updated_at: '2026-01-01T00:00:00.000Z' };
    expect(row.series_name).toBe('The Expanse');
    expect(row.series_index).toBe(1.5);
    expect(row.highlights).toEqual(['The stars are better', 'Hold the door']);
    expect(row.rating).toBe(4);

    const restored = toBookEntry(row);
    expect(restored.seriesName).toBe('The Expanse');
    expect(restored.seriesIndex).toBe(1.5);
    expect(restored.highlights).toEqual(['The stars are better', 'Hold the door']);
    expect(restored.rating).toBe(4);

    const cleared = toBookRow(makeBook({ seriesName: '  ', highlights: [], rating: undefined }), 'user-123');
    expect(cleared.series_name).toBeNull();
    expect(cleared.series_index).toBeNull();
    expect(cleared.highlights).toEqual([]);
    expect(cleared.rating).toBeNull();

    const legacy = toBookEntry({
      id: 'legacy-series',
      user_id: 'user-123',
      isbn: '',
      title: 'Old',
      author: '',
      page_count: 0,
      amazon_link: '',
      cover_img: '',
      status: 'to-read',
      notes: 'keep',
      date_added: '',
      shelf_ids: [],
      series_name: null,
      series_index: null,
      highlights: null,
      rating: null,
      updated_at: '',
    });
    expect(legacy.seriesName).toBeUndefined();
    expect(legacy.seriesIndex).toBeUndefined();
    expect(legacy.highlights).toEqual([]);
    expect(legacy.rating).toBeUndefined();

    const invalid = toBookEntry({
      ...row,
      series_index: 'not-a-number',
      highlights: 'nope',
      rating: 9,
    });
    expect(invalid.seriesIndex).toBeUndefined();
    expect(invalid.highlights).toEqual([]);
    expect(invalid.rating).toBeUndefined();
  });

  it('round-trips a physical location and defaults missing columns to empty strings', () => {
    const book = makeBook({
      locationRoom: ' Study ',
      locationCase: 'Oak',
      locationShelf: '2',
    });
    const row = { ...toBookRow(book, 'user-123'), updated_at: '2026-01-01T00:00:00.000Z' };
    expect(row.location_room).toBe('Study');
    expect(row.location_case).toBe('Oak');
    expect(row.location_shelf).toBe('2');

    const restored = toBookEntry(row);
    expect(restored.locationRoom).toBe('Study');
    expect(restored.locationCase).toBe('Oak');
    expect(restored.locationShelf).toBe('2');

    const legacy = toBookEntry({
      id: 'legacy',
      user_id: 'user-123',
      isbn: '',
      title: 'Old',
      author: '',
      page_count: 0,
      amazon_link: '',
      cover_img: '',
      status: 'to-read',
      notes: 'keep',
      date_added: '',
      shelf_ids: [],
      updated_at: '',
    });
    expect(legacy.title).toBe('Old');
    expect(legacy.notes).toBe('keep');
    expect(legacy.locationRoom).toBe('');
    expect(legacy.locationCase).toBe('');
    expect(legacy.locationShelf).toBe('');
    expect(legacy.lentTo).toBe('');
    expect(legacy.loanLedger).toEqual([]);
    expect(legacy.loan ?? null).toBeNull();
  });

  it('round-trips lending history and closes an open ledger row when the loan column was cleared', () => {
    const book = makeBook({
      lentTo: 'Ada',
      lentAt: '2026-10-01T00:00:00.000Z',
      dueAt: '2026-10-10',
      returnedAt: '',
      loan: { borrowerName: 'Ada', lentAt: '2026-10-01T00:00:00.000Z', dueAt: '2026-10-10' },
      loanLedger: [{ lentTo: 'Ada', lentAt: '2026-10-01T00:00:00.000Z', dueAt: '2026-10-10', returnedAt: '' }],
    });
    const row = { ...toBookRow(book, 'user-123'), updated_at: '2026-10-01T00:00:00.000Z' };
    expect(row.loan_ledger).toEqual(book.loanLedger);
    expect(row.loan?.borrowerName).toBe('Ada');

    const restored = toBookEntry(row);
    expect(restored.lentTo).toBe('Ada');
    expect(restored.loan?.borrowerName).toBe('Ada');
    expect(restored.title).toBe('Test Book');

    const returned = toBookEntry({
      ...row,
      loan: null,
      updated_at: '2026-10-20T00:00:00.000Z',
    });
    expect(returned.loan).toBeNull();
    expect(returned.returnedAt).toBe('2026-10-20T00:00:00.000Z');
    expect(returned.lentTo).toBe('Ada');
  });

  it('toBookRow includes user_id', () => {
    const row = toBookRow(makeBook(), 'user-456');
    expect(row.user_id).toBe('user-456');
  });

  it('detects a missing physical-location column without treating other errors as schema drift', () => {
    expect(isMissingLocationColumnError({
      code: 'PGRST204',
      message: "Could not find the 'location_room' column of 'books' in the schema cache",
    })).toBe(true);
    expect(isMissingLocationColumnError({
      code: '42703',
      message: 'column "location_case" of relation "books" does not exist',
    })).toBe(true);
    expect(isMissingLocationColumnError(new Error('upsert boom'))).toBe(false);
    expect(missingOptionalBookColumns({
      code: 'PGRST204',
      message: "Could not find the 'loan_ledger' column of 'books' in the schema cache",
    })).toEqual(['loan_ledger']);
    expect(missingOptionalBookColumns({
      code: 'PGRST204',
      message: "Could not find the 'series_name' column of 'books' in the schema cache",
    })).toEqual(['series_name', 'series_index', 'highlights', 'rating']);
    expect(missingOptionalBookColumns({
      code: '42703',
      message: 'column "rating" of relation "books" does not exist',
    })).toEqual(['series_name', 'series_index', 'highlights', 'rating']);
    expect(missingOptionalBookColumns(new Error('upsert boom'))).toEqual([]);
  });

  it('toBookEntry defaults shelfIds to empty array when null', () => {
    const row = {
      id: 'x', user_id: 'u', isbn: '', title: '', author: '',
      page_count: 0, amazon_link: '', cover_img: '', status: 'to-read',
      notes: '', date_added: '', shelf_ids: null as unknown as string[],
      updated_at: '',
    };
    const entry = toBookEntry(row);
    expect(entry.shelfIds).toEqual([]);
  });
});
