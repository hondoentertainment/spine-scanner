import { describe, expect, it } from 'vitest';
import type { BookEntry } from '../../types.ts';
import { FALLBACK_COVER_DATA_URL } from '../../utils/bookPresentation.ts';
import { getYearInBooksStats, selectYearCoverSrcs, YEAR_CARD_COVER_LIMIT } from '../yearInBooks.ts';

function book(overrides: Partial<BookEntry> = {}): BookEntry {
  return {
    id: overrides.id ?? 'book',
    isbn: '9780141036144',
    title: '1984',
    author: 'George Orwell',
    pageCount: 100,
    amazonLink: '',
    coverImg: '',
    status: 'read',
    notes: '',
    dateAdded: '2026-01-01T00:00:00.000Z',
    shelfIds: [],
    finishedAt: '2026-01-15T00:00:00.000Z',
    ...overrides,
  };
}

describe('getYearInBooksStats', () => {
  const now = new Date('2026-12-17T12:00:00.000Z');
  const january = new Date(2026, 0, 1).toLocaleString(undefined, { month: 'long' });
  const march = new Date(2026, 2, 1).toLocaleString(undefined, { month: 'long' });

  it('counts finished books in the calendar year and ignores the rest', () => {
    const stats = getYearInBooksStats([
      book({ id: 'jan', pageCount: 100, finishedAt: '2026-01-10T00:00:00.000Z' }),
      book({ id: 'mar', pageCount: 51, finishedAt: '2026-03-02T00:00:00.000Z' }),
      book({ id: 'last-year', finishedAt: '2025-12-31T00:00:00.000Z' }),
      book({ id: 'reading', status: 'reading', finishedAt: null }),
      book({ id: 'dnf', status: 'dnf', finishedAt: '2026-06-01T00:00:00.000Z' }),
      book({ id: 'no-date', finishedAt: null }),
      book({ id: 'bad-date', finishedAt: 'not-a-date' }),
    ], now);

    expect(stats.currentYear).toBe(2026);
    expect(stats.booksRead).toBe(2);
    expect(stats.totalPages).toBe(151);
    expect(stats.avgPages).toBe(76);
    expect(stats.busiestMonth).toBe(january);
    expect(stats.busiestMonthCount).toBe(1);
    expect(stats.busiestMonthLabel).toBe(`${january} (1 book)`);
  });

  it('keeps the earlier month when two months tie for busiest', () => {
    const stats = getYearInBooksStats([
      book({ id: 'mar-a', finishedAt: '2026-03-02T00:00:00.000Z' }),
      book({ id: 'mar-b', finishedAt: '2026-03-20T00:00:00.000Z' }),
      book({ id: 'jan-a', finishedAt: '2026-01-04T00:00:00.000Z' }),
      book({ id: 'jan-b', finishedAt: '2026-01-18T00:00:00.000Z' }),
    ], now);

    expect(stats.busiestMonth).toBe(january);
    expect(stats.busiestMonthLabel).toBe(`${january} (2 books)`);
    expect(stats.avgPages).toBe(100);
  });

  it('uses the later month when it has more finishes', () => {
    const stats = getYearInBooksStats([
      book({ id: 'jan', finishedAt: '2026-01-04T00:00:00.000Z' }),
      book({ id: 'mar-a', finishedAt: '2026-03-02T00:00:00.000Z' }),
      book({ id: 'mar-b', finishedAt: '2026-03-20T00:00:00.000Z' }),
    ], now);

    expect(stats.busiestMonth).toBe(march);
    expect(stats.busiestMonthCount).toBe(2);
  });

  it('returns an empty year for a shelf with nothing finished', () => {
    const stats = getYearInBooksStats([], now);
    expect(stats.booksRead).toBe(0);
    expect(stats.totalPages).toBe(0);
    expect(stats.avgPages).toBe(0);
    expect(stats.busiestMonth).toBe('');
    expect(stats.busiestMonthLabel).toBe('');
    expect(stats.coverSrcs).toEqual([]);
  });

  it('prefers real covers, newest first, and caps the row', () => {
    const finished = [
      book({ id: 'new-blank', finishedAt: '2026-08-01T00:00:00.000Z', coverImg: '  ' }),
      book({ id: 'cover-a', finishedAt: '2026-07-01T00:00:00.000Z', coverImg: 'https://covers.example/a.jpg' }),
      book({ id: 'fallback', finishedAt: '2026-06-01T00:00:00.000Z', coverImg: FALLBACK_COVER_DATA_URL }),
      ...Array.from({ length: YEAR_CARD_COVER_LIMIT }, (_, index) => book({
        id: `extra-${index}`,
        finishedAt: `2026-05-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
        coverImg: `https://covers.example/${index}.jpg`,
      })),
    ];

    expect(selectYearCoverSrcs(finished)).toEqual([
      'https://covers.example/a.jpg',
      ...Array.from({ length: YEAR_CARD_COVER_LIMIT - 1 }, (_, index) => `https://covers.example/${index}.jpg`),
    ]);
  });

  it('uses placeholders when the year has no real covers', () => {
    const srcs = selectYearCoverSrcs([
      book({ id: 'a', coverImg: '' }),
      book({ id: 'b', coverImg: FALLBACK_COVER_DATA_URL }),
      book({ id: 'c', coverImg: '   ' }),
      book({ id: 'd', coverImg: '' }),
    ]);
    expect(srcs).toHaveLength(3);
    expect(srcs.every((src) => src.startsWith('data:image/svg+xml'))).toBe(true);
    expect(decodeURIComponent(srcs[0])).toContain('1984');
  });
});
