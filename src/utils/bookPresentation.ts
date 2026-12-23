import type { BookEntry } from '../types.ts';
import {
  GENERIC_CLOTH_COVER_DATA_URL,
  buildClothCoverDataUrl,
  isClothCoverDataUrl,
} from './clothCover.ts';

/** Generic cloth placeholder. Prefer `getBookCoverSrc` with a title when one is known. */
export const FALLBACK_COVER_DATA_URL = GENERIC_CLOTH_COVER_DATA_URL;

export interface LibraryInsights {
  totalBooks: number;
  readingCount: number;
  readCount: number;
  toReadCount: number;
  dnfCount: number;
  reviewCount: number;
  totalPages: number;
  pagesRead: number;
  completionRate: number;
  recentlyAdded: BookEntry[];
  currentlyReading: BookEntry | null;
  /** Books marked read with `finishedAt` in the current calendar year. */
  finishedThisYear: number;
  /** Sum of page counts for books finished this calendar year. */
  pagesReadThisYear: number;
}

export function getBookCoverSrc(coverImg?: string, title?: string, author?: string): string {
  if (hasRealCover(coverImg)) return coverImg!.trim();
  if (title?.trim() || author?.trim()) return buildClothCoverDataUrl(title, author);
  return FALLBACK_COVER_DATA_URL;
}

export function hasRealCover(coverImg?: string): boolean {
  const trimmed = coverImg?.trim();
  if (!trimmed) return false;
  if (trimmed === FALLBACK_COVER_DATA_URL) return false;
  if (isClothCoverDataUrl(trimmed)) return false;
  return true;
}

export function getLibraryInsights(books: BookEntry[]): LibraryInsights {
  const readingCount = books.filter((book) => book.status === 'reading').length;
  const readCount = books.filter((book) => book.status === 'read').length;
  const toReadCount = books.filter((book) => book.status === 'to-read').length;
  const dnfCount = books.filter((book) => book.status === 'dnf').length;
  const reviewCount = books.filter((book) => book.needsReview).length;
  const totalPages = books.reduce((sum, book) => sum + (book.pageCount || 0), 0);
  const pagesRead = books
    .reduce((sum, book) => sum + (book.status === 'read' ? (book.pageCount || 0) : (book.pagesFinished || 0)), 0);
  const recentlyAdded = [...books]
    .sort((a, b) => Date.parse(b.dateAdded) - Date.parse(a.dateAdded))
    .slice(0, 3);
  const currentlyReading =
    [...books]
      .filter((book) => book.status === 'reading')
      .sort((a, b) => Date.parse(b.dateAdded) - Date.parse(a.dateAdded))[0] ?? null;

  const calendarYear = new Date().getFullYear();
  const finishedThisYearBooks = books.filter((book) => {
    if (book.status !== 'read' || !book.finishedAt) return false;
    return new Date(book.finishedAt).getFullYear() === calendarYear;
  });
  const finishedThisYear = finishedThisYearBooks.length;
  const pagesReadThisYear = finishedThisYearBooks.reduce((sum, book) => sum + (book.pageCount || 0), 0);

  return {
    totalBooks: books.length,
    readingCount,
    readCount,
    toReadCount,
    dnfCount,
    reviewCount,
    totalPages,
    pagesRead,
    completionRate: books.length ? Math.round((readCount / books.length) * 100) : 0,
    recentlyAdded,
    currentlyReading,
    finishedThisYear,
    pagesReadThisYear,
  };
}

export function getActiveLibraryFilterLabels(options: {
  searchTerm: string;
  statusFilter: BookEntry['status'] | 'all';
  shelfName?: string | null;
}): string[] {
  const labels: string[] = [];
  const trimmedSearch = options.searchTerm.trim();

  if (trimmedSearch) {
    labels.push(`Search: ${trimmedSearch}`);
  }

  if (options.statusFilter !== 'all') {
    labels.push(`Status: ${options.statusFilter.replace('-', ' ')}`);
  }

  if (options.shelfName) {
    labels.push(`Shelf: ${options.shelfName}`);
  }

  return labels;
}
