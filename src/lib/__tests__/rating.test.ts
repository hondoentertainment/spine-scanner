import { describe, expect, it } from 'vitest';
import { nextBookRating, parseBookRating } from '../../../packages/shared/src/rating.ts';
import { normalizeBookEntry } from '../../../packages/shared/src/bookState.ts';
import { mergeBooksLists } from '../../../packages/shared/src/libraryMerge.ts';
import type { BookEntry } from '../../types.ts';

const book = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'b1',
  isbn: '9780141036144',
  title: 'Test Book',
  author: 'Test Author',
  pageCount: 200,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

describe('parseBookRating', () => {
  it('accepts whole stars from 1 to 5 and rejects everything else', () => {
    expect(parseBookRating(1)).toBe(1);
    expect(parseBookRating(5)).toBe(5);
    expect(parseBookRating('4')).toBe(4);
    expect(parseBookRating(null)).toBeUndefined();
    expect(parseBookRating(undefined)).toBeUndefined();
    expect(parseBookRating('')).toBeUndefined();
    expect(parseBookRating(0)).toBeUndefined();
    expect(parseBookRating(6)).toBeUndefined();
    expect(parseBookRating(4.5)).toBeUndefined();
    expect(parseBookRating('nope')).toBeUndefined();
  });
});

describe('nextBookRating', () => {
  it('sets a tapped star and clears when the same star is tapped again', () => {
    expect(nextBookRating(undefined, 3)).toBe(3);
    expect(nextBookRating(3, 5)).toBe(5);
    expect(nextBookRating(5, 5)).toBeUndefined();
  });
});

describe('normalizeBookEntry rating', () => {
  it('keeps a valid rating and drops an invalid one', () => {
    expect(normalizeBookEntry(book({ rating: 4 })).rating).toBe(4);
    expect(normalizeBookEntry(book({ rating: 4.5 })).rating).toBeNull();
    expect(normalizeBookEntry(book()).rating).toBeUndefined();
  });

  it('keeps an explicit clear so a later cloud merge cannot restore the old rating or series', () => {
    const local = normalizeBookEntry(book({
      rating: undefined,
      seriesName: '',
      seriesIndex: undefined,
    }));
    expect(local.rating).toBeNull();
    expect(local.seriesName).toBe('');
    expect(local.seriesIndex).toBeNull();

    const remote = book({
      rating: 5,
      seriesName: 'The Expanse',
      seriesIndex: 2,
    });
    const merged = mergeBooksLists([local], [remote])[0];
    expect(merged.rating).toBeNull();
    expect(merged.seriesName).toBe('');
    expect(merged.seriesIndex).toBeNull();
  });
});
