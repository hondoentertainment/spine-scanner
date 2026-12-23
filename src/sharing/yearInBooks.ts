import type { BookEntry } from '../types.ts';
import { getBookCoverSrc, hasRealCover } from '../utils/bookPresentation.ts';
import { pluralize } from '../utils/plural.ts';

/** Covers drawn on the share image. Real covers are preferred over placeholders. */
export const YEAR_CARD_COVER_LIMIT = 5;

export interface YearInBooksStats {
  currentYear: number;
  booksRead: number;
  totalPages: number;
  avgPages: number;
  /** Full month name, such as "January". Empty when nothing was finished. */
  busiestMonth: string;
  busiestMonthCount: number;
  /** Home-card label, such as "January (2 books)". Empty when nothing was finished. */
  busiestMonthLabel: string;
  /**
   * Cover URLs for the share image, newest finished books first.
   * Real covers fill the row. With none, up to three placeholders are used.
   */
  coverSrcs: string[];
}

function finishedThisYear(books: BookEntry[], year: number): BookEntry[] {
  return books
    .filter((book) => {
      if (book.status !== 'read' || !book.finishedAt) return false;
      return new Date(book.finishedAt).getFullYear() === year;
    })
    .sort((a, b) => Date.parse(b.finishedAt as string) - Date.parse(a.finishedAt as string));
}

/** Real covers first. Placeholders only when the year has no real cover art. */
export function selectYearCoverSrcs(finishedNewestFirst: BookEntry[]): string[] {
  const real = finishedNewestFirst.filter((book) => hasRealCover(book.coverImg)).slice(0, YEAR_CARD_COVER_LIMIT);
  if (real.length > 0) {
    return real.map((book) => book.coverImg.trim());
  }
  return finishedNewestFirst
    .slice(0, Math.min(3, finishedNewestFirst.length))
    .map((book) => getBookCoverSrc(book.coverImg, book.title, book.author));
}

/**
 * Reading year behind the home card and the share image.
 * Uses the same local dates as the card: `finishedAt` in the calendar year of `now`.
 */
export function getYearInBooksStats(books: BookEntry[], now: Date = new Date()): YearInBooksStats {
  const currentYear = now.getFullYear();
  const finished = finishedThisYear(books, currentYear);
  const booksRead = finished.length;
  const totalPages = finished.reduce((sum, book) => sum + (book.pageCount || 0), 0);
  const avgPages = booksRead > 0 ? Math.round(totalPages / booksRead) : 0;

  let busiestMonth = '';
  let busiestMonthCount = 0;
  let busiestMonthLabel = '';
  if (booksRead > 0) {
    const counts = new Array<number>(12).fill(0);
    for (const book of finished) {
      const month = new Date(book.finishedAt as string).getMonth();
      if (month >= 0 && month < 12) counts[month] += 1;
    }
    let bestMonth = 0;
    counts.forEach((count, index) => {
      if (count > busiestMonthCount) {
        busiestMonthCount = count;
        bestMonth = index;
      }
    });
    busiestMonth = new Date(currentYear, bestMonth, 1).toLocaleString(undefined, { month: 'long' });
    busiestMonthLabel = `${busiestMonth} (${pluralize(busiestMonthCount, 'book')})`;
  }

  return {
    currentYear,
    booksRead,
    totalPages,
    avgPages,
    busiestMonth,
    busiestMonthCount,
    busiestMonthLabel,
    coverSrcs: selectYearCoverSrcs(finished),
  };
}
