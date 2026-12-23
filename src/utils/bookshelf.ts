import type { BookEntry, Shelf } from '../types.ts';
import { formatPhysicalLocation } from './physicalLocation.ts';

export type BookshelfGroupBy = 'location' | 'series' | 'all';

export const BOOKSHELF_GROUP_STORAGE_KEY = 'spine-scanner-bookshelf-group';
export const BOOKSHELF_PLANK_SIZE = 36;

export interface BookshelfCloth {
  background: string;
  foreground: string;
}

export interface BookshelfSpineMetrics {
  heightPx: number;
  widthPx: number;
  cloth: BookshelfCloth;
}

export interface BookshelfGroup {
  id: string;
  label: string;
  books: BookEntry[];
}

const CLOTH_PALETTE: BookshelfCloth[] = [
  { background: '#3d4f3a', foreground: '#f4efe4' },
  { background: '#6b2d3c', foreground: '#f7efe8' },
  { background: '#2c3e5a', foreground: '#eef3f8' },
  { background: '#5c4a32', foreground: '#f6f0e6' },
  { background: '#4a3d5c', foreground: '#f3eef8' },
  { background: '#2f4f4a', foreground: '#eef6f4' },
  { background: '#7a3b2e', foreground: '#f8efe9' },
  { background: '#3a3a38', foreground: '#f2f0ea' },
  { background: '#8a6a3b', foreground: '#2a2114' },
  { background: '#1f3d4d', foreground: '#e8f2f6' },
  { background: '#4d3b2f', foreground: '#f5eee6' },
  { background: '#314e3f', foreground: '#eef5f0' },
];

const UNASSIGNED_LABEL = 'Unassigned';
const NO_SERIES_LABEL = 'No series';
const ALL_LABEL = 'All books';

/** FNV-1a 32-bit hash so the same title and author always pick the same cloth. */
export function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function isBookshelfGroupBy(value: unknown): value is BookshelfGroupBy {
  return value === 'location' || value === 'series' || value === 'all';
}

export function loadBookshelfGroupBy(): BookshelfGroupBy {
  try {
    const stored = localStorage.getItem(BOOKSHELF_GROUP_STORAGE_KEY);
    return isBookshelfGroupBy(stored) ? stored : 'location';
  } catch {
    return 'location';
  }
}

export function saveBookshelfGroupBy(value: BookshelfGroupBy): void {
  try {
    localStorage.setItem(BOOKSHELF_GROUP_STORAGE_KEY, value);
  } catch {
    // Private mode or blocked storage should not break the library.
  }
}

export function spineClothForBook(book: Pick<BookEntry, 'title' | 'author'>): BookshelfCloth {
  const hash = hashString(`${book.title.trim().toLowerCase()}\0${book.author.trim().toLowerCase()}`);
  return CLOTH_PALETTE[hash % CLOTH_PALETTE.length];
}

function pageFactor(pageCount: number): number {
  if (!Number.isFinite(pageCount) || pageCount <= 0) return 0.35;
  return Math.min(1, Math.max(0.08, pageCount / 900));
}

export function spineMetricsForBook(book: Pick<BookEntry, 'id' | 'title' | 'author' | 'pageCount'>): BookshelfSpineMetrics {
  const hash = hashString(`${book.id}\0${book.title}`);
  const pages = pageFactor(book.pageCount);
  const jitter = hash % 7;
  return {
    heightPx: Math.round(138 + pages * 64 + jitter),
    widthPx: Math.round(30 + pages * 14 + (hash % 3)),
    cloth: spineClothForBook(book),
  };
}

export function locationGroupLabel(book: BookEntry, shelves: Shelf[]): string {
  const physical = formatPhysicalLocation(book);
  if (physical) return physical;
  const named = shelves.find((shelf) => book.shelfIds.includes(shelf.id));
  if (named?.name.trim()) return named.name.trim();
  return UNASSIGNED_LABEL;
}

export function seriesGroupLabel(book: BookEntry): string {
  const name = book.seriesName?.trim();
  return name || NO_SERIES_LABEL;
}

function compareGroupLabels(a: string, b: string, trailing: string): number {
  if (a === trailing && b !== trailing) return 1;
  if (b === trailing && a !== trailing) return -1;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function sortSeriesBooks(books: BookEntry[]): BookEntry[] {
  return [...books].sort((left, right) => {
    const leftIndex = left.seriesIndex;
    const rightIndex = right.seriesIndex;
    if (leftIndex != null && rightIndex != null && leftIndex !== rightIndex) {
      return leftIndex - rightIndex;
    }
    if (leftIndex != null && rightIndex == null) return -1;
    if (leftIndex == null && rightIndex != null) return 1;
    return left.title.localeCompare(right.title, undefined, { sensitivity: 'base' });
  });
}

export function groupBooksForBookshelf(
  books: BookEntry[],
  groupBy: BookshelfGroupBy,
  shelves: Shelf[] = [],
): BookshelfGroup[] {
  if (books.length === 0) return [];

  if (groupBy === 'all') {
    return [{ id: 'all', label: ALL_LABEL, books: [...books] }];
  }

  const buckets = new Map<string, BookEntry[]>();
  for (const book of books) {
    const label = groupBy === 'series' ? seriesGroupLabel(book) : locationGroupLabel(book, shelves);
    const list = buckets.get(label) ?? [];
    list.push(book);
    buckets.set(label, list);
  }

  const trailing = groupBy === 'series' ? NO_SERIES_LABEL : UNASSIGNED_LABEL;
  return [...buckets.entries()]
    .sort(([left], [right]) => compareGroupLabels(left, right, trailing))
    .map(([label, groupBooks]) => ({
      id: `${groupBy}:${label}`,
      label,
      books: groupBy === 'series' ? sortSeriesBooks(groupBooks) : groupBooks,
    }));
}

export function splitBooksOntoPlanks(books: BookEntry[], plankSize = BOOKSHELF_PLANK_SIZE): BookEntry[][] {
  if (books.length === 0) return [[]];
  const size = Math.max(1, plankSize);
  const planks: BookEntry[][] = [];
  for (let index = 0; index < books.length; index += size) {
    planks.push(books.slice(index, index + size));
  }
  return planks;
}

export function bookshelfStatusLabel(status: BookEntry['status']): string {
  if (status === 'to-read') return 'Want to read';
  if (status === 'dnf') return 'DNF';
  if (status === 'reading') return 'Reading';
  return 'Read';
}
