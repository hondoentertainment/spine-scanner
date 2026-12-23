import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { BookEntry, Shelf } from '../../types';
import {
  BOOKSHELF_GROUP_STORAGE_KEY,
  groupBooksForBookshelf,
  hashString,
  loadBookshelfGroupBy,
  locationGroupLabel,
  saveBookshelfGroupBy,
  seriesGroupLabel,
  spineClothForBook,
  spineMetricsForBook,
  splitBooksOntoPlanks,
  bookshelfStatusLabel,
} from '../bookshelf';

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'b1',
  isbn: '9780141036144',
  title: '1984',
  author: 'George Orwell',
  pageCount: 328,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

const fiction: Shelf = { id: 'shelf-1', name: 'Fiction', color: '#6366f1' };

describe('bookshelf helpers', () => {
  beforeEach(() => {
    localStorage.removeItem(BOOKSHELF_GROUP_STORAGE_KEY);
  });

  it('hashes the same string to the same value', () => {
    expect(hashString('1984')).toBe(hashString('1984'));
    expect(hashString('1984')).not.toBe(hashString('Dune'));
  });

  it('picks a deterministic cloth color from title and author', () => {
    const first = spineClothForBook({ title: '1984', author: 'George Orwell' });
    const second = spineClothForBook({ title: '1984', author: 'George Orwell' });
    const other = spineClothForBook({ title: 'Dune', author: 'Frank Herbert' });
    expect(first).toEqual(second);
    expect(first.background).toMatch(/^#/);
    expect(other.background).not.toBe(first.background);
  });

  it('makes thicker, taller spines for longer books', () => {
    const short = spineMetricsForBook(makeBook({ id: 'short', pageCount: 80 }));
    const long = spineMetricsForBook(makeBook({ id: 'long', pageCount: 800 }));
    expect(long.heightPx).toBeGreaterThan(short.heightPx);
    expect(long.widthPx).toBeGreaterThan(short.widthPx);
  });

  it('groups by physical location, named shelf, then unassigned', () => {
    const books = [
      makeBook({ id: 'study', title: 'Dune', locationRoom: 'Study', locationShelf: '2' }),
      makeBook({ id: 'named', title: 'Kindred', shelfIds: ['shelf-1'] }),
      makeBook({ id: 'loose', title: 'Notes' }),
    ];
    const groups = groupBooksForBookshelf(books, 'location', [fiction]);
    expect(groups.map((group) => group.label)).toEqual([
      'Fiction',
      'Study · Shelf 2',
      'Unassigned',
    ]);
    expect(locationGroupLabel(books[2], [fiction])).toBe('Unassigned');
  });

  it('groups by series and sorts volumes', () => {
    const books = [
      makeBook({ id: 'two', title: 'Caliban\'s War', seriesName: 'The Expanse', seriesIndex: 2 }),
      makeBook({ id: 'one', title: 'Leviathan Wakes', seriesName: 'The Expanse', seriesIndex: 1 }),
      makeBook({ id: 'solo', title: '1984' }),
    ];
    const groups = groupBooksForBookshelf(books, 'series');
    expect(groups.map((group) => group.label)).toEqual(['The Expanse', 'No series']);
    expect(groups[0].books.map((book) => book.id)).toEqual(['one', 'two']);
    expect(seriesGroupLabel(books[2])).toBe('No series');
  });

  it('orders series volumes with a missing index after numbered copies', () => {
    const groups = groupBooksForBookshelf([
      makeBook({ id: 'plain-b', title: 'B Side', seriesName: 'Mix' }),
      makeBook({ id: 'numbered', title: 'A Side', seriesName: 'Mix', seriesIndex: 1 }),
      makeBook({ id: 'plain-a', title: 'C Side', seriesName: 'Mix' }),
    ], 'series');
    expect(groups[0].books.map((book) => book.id)).toEqual(['numbered', 'plain-b', 'plain-a']);
  });

  it('keeps the current filtered order when grouping as all', () => {
    const books = [
      makeBook({ id: 'b', title: 'B' }),
      makeBook({ id: 'a', title: 'A' }),
    ];
    expect(groupBooksForBookshelf(books, 'all')[0].books.map((book) => book.id)).toEqual(['b', 'a']);
  });

  it('returns no groups for an empty filtered list', () => {
    expect(groupBooksForBookshelf([], 'location')).toEqual([]);
  });

  it('splits a long shelf onto extra planks', () => {
    const books = Array.from({ length: 5 }, (_, index) => makeBook({ id: `b${index}` }));
    expect(splitBooksOntoPlanks(books, 2)).toHaveLength(3);
    expect(splitBooksOntoPlanks([], 2)).toEqual([[]]);
  });

  it('labels every reading status', () => {
    expect(bookshelfStatusLabel('to-read')).toBe('Want to read');
    expect(bookshelfStatusLabel('reading')).toBe('Reading');
    expect(bookshelfStatusLabel('read')).toBe('Read');
    expect(bookshelfStatusLabel('dnf')).toBe('DNF');
  });

  it('falls back when localStorage is unavailable', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(loadBookshelfGroupBy()).toBe('location');
    expect(() => saveBookshelfGroupBy('all')).not.toThrow();
    getItem.mockRestore();
    setItem.mockRestore();
  });

  it('persists the grouping choice in localStorage', () => {
    expect(loadBookshelfGroupBy()).toBe('location');
    saveBookshelfGroupBy('series');
    expect(localStorage.getItem(BOOKSHELF_GROUP_STORAGE_KEY)).toBe('series');
    expect(loadBookshelfGroupBy()).toBe('series');
    localStorage.setItem(BOOKSHELF_GROUP_STORAGE_KEY, 'nope');
    expect(loadBookshelfGroupBy()).toBe('location');
  });
});
