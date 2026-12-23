import { describe, expect, it } from 'vitest';
import type { BookEntry } from '../../types';
import {
  compareSeriesBooks,
  formatSeriesIndex,
  groupSeriesShelf,
  nextUnreadInSeries,
} from '../seriesShelf';

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: overrides.id ?? 'book-1',
  isbn: overrides.isbn ?? '9780141036144',
  title: 'Book',
  author: 'Author',
  pageCount: 200,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

describe('series index helpers', () => {
  it('formats whole and fractional indices and skips missing ones', () => {
    expect(formatSeriesIndex(2)).toBe('2');
    expect(formatSeriesIndex(1.5)).toBe('1.5');
    expect(formatSeriesIndex(undefined)).toBeNull();
    expect(formatSeriesIndex(null)).toBeNull();
    expect(formatSeriesIndex(Number.NaN)).toBeNull();
  });

  it('sorts numbered volumes first, including fractions, then unnumbered titles', () => {
    const books = [
      makeBook({ id: 'c', title: 'Companion', seriesIndex: undefined }),
      makeBook({ id: 'cleared', title: 'Cleared', seriesIndex: null }),
      makeBook({ id: 'b', title: 'Second', seriesIndex: 2 }),
      makeBook({ id: 'n', title: 'Novella', seriesIndex: 1.5 }),
      makeBook({ id: 'a', title: 'First', seriesIndex: 1 }),
    ];
    expect([...books].sort(compareSeriesBooks).map((book) => book.id)).toEqual(['a', 'n', 'b', 'cleared', 'c']);
  });
});

describe('groupSeriesShelf', () => {
  it('ignores untagged books and groups by trimmed series name', () => {
    const groups = groupSeriesShelf([
      makeBook({ id: 'solo', title: 'Standalone' }),
      makeBook({ id: 'blank', title: 'Blank', seriesName: '   ' }),
      makeBook({ id: 'd1', title: 'Dune', seriesName: ' Dune ', seriesIndex: 1, status: 'read' }),
      makeBook({ id: 'd2', title: 'Dune Messiah', seriesName: 'Dune', seriesIndex: 2, status: 'to-read' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.name).toBe('Dune');
    expect(groups[0]?.owned).toBe(2);
    expect(groups[0]?.read).toBe(1);
    expect(groups[0]?.progressPct).toBe(50);
    expect(groups[0]?.nextUnread?.id).toBe('d2');
    expect(groups[0]?.complete).toBe(false);
  });

  it('marks a fully read series complete and sorts unfinished series first', () => {
    const groups = groupSeriesShelf([
      makeBook({ id: 'a1', title: 'A1', seriesName: 'Alpha', seriesIndex: 1, status: 'read' }),
      makeBook({ id: 'a2', title: 'A2', seriesName: 'Alpha', seriesIndex: 2, status: 'read' }),
      makeBook({ id: 'b1', title: 'B1', seriesName: 'Beta', seriesIndex: 1, status: 'reading' }),
    ]);
    expect(groups.map((group) => group.name)).toEqual(['Beta', 'Alpha']);
    expect(groups[1]?.complete).toBe(true);
    expect(groups[1]?.nextUnread).toBeNull();
    expect(nextUnreadInSeries(groups[0]?.books.map((entry) => entry.book) ?? [])?.id).toBe('b1');
  });

  it('returns an empty list when nothing is tagged', () => {
    expect(groupSeriesShelf([makeBook()])).toEqual([]);
  });
});
