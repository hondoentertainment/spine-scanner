import type { BookEntry } from '../types.ts';
import { isOnLoan } from './loans.ts';
import { formatPhysicalLocation, matchesPhysicalLocation, normalizePhysicalLocation } from './physicalLocation.ts';

export interface LibraryBookFilter {
  searchTerm?: string;
  status?: BookEntry['status'] | 'all';
  shelfId?: string | null;
  reviewOnly?: boolean;
  seriesName?: string | null;
  lentOnly?: boolean;
  minPages?: number | null;
  maxPages?: number | null;
  minRating?: number | null;
  locationRoom?: string | null;
  locationCase?: string | null;
  locationShelf?: string | null;
}

function includesFold(value: string, loweredSearch: string): boolean {
  return value.toLowerCase().includes(loweredSearch);
}

function locationHaystack(book: BookEntry): string {
  const location = normalizePhysicalLocation(book);
  return `${location.locationRoom} ${location.locationCase} ${location.locationShelf} ${formatPhysicalLocation(book)}`.toLowerCase();
}

function borrowerHaystack(book: BookEntry): string {
  return [
    book.lentTo ?? '',
    book.loan?.borrowerName ?? '',
    ...(book.loanLedger ?? []).map((entry) => entry.lentTo),
  ].join(' ').toLowerCase();
}

/**
 * Case-insensitive library search.
 * Title, author, ISBN, and series are checked before notes and highlights so a
 * title hit does not scan a long note. Location and borrower strings are built
 * only when the earlier fields miss. Highlighting stays in the rendered row,
 * which the virtualized list already limits to the books on screen.
 */
export function matchesLibrarySearch(book: BookEntry, loweredSearch: string): boolean {
  if (!loweredSearch) return true;
  if (includesFold(book.title, loweredSearch)) return true;
  if (includesFold(book.author, loweredSearch)) return true;
  if (book.isbn.includes(loweredSearch)) return true;
  if (book.seriesName && includesFold(book.seriesName, loweredSearch)) return true;
  if (book.notes && includesFold(book.notes, loweredSearch)) return true;
  const highlights = book.highlights;
  if (highlights) {
    for (let index = 0; index < highlights.length; index += 1) {
      const line = highlights[index];
      if (typeof line === 'string' && line && includesFold(line, loweredSearch)) return true;
    }
  }
  if (locationHaystack(book).includes(loweredSearch)) return true;
  if (borrowerHaystack(book).includes(loweredSearch)) return true;
  return false;
}

/** Books that match the library toolbar: status, virtual shelf, and physical room / case / shelf. */
export function filterLibraryBooks(books: BookEntry[], filter: LibraryBookFilter): BookEntry[] {
  const loweredSearch = filter.searchTerm?.trim().toLowerCase() ?? '';
  const status = filter.status ?? 'all';
  const shelfId = filter.shelfId ?? null;
  const seriesName = filter.seriesName ?? null;
  const minPages = filter.minPages ?? null;
  const maxPages = filter.maxPages ?? null;
  const minRating = filter.minRating ?? null;

  return books.filter((book) => {
    const matchesSearch = matchesLibrarySearch(book, loweredSearch);
    const matchesStatus = status === 'all' || book.status === status;
    const matchesShelf = !shelfId || (book.shelfIds || []).includes(shelfId);
    const matchesReview = !filter.reviewOnly || book.needsReview === true;
    const matchesMin = minPages == null || (book.pageCount || 0) >= minPages;
    const matchesMax = maxPages == null || (book.pageCount || 0) <= maxPages;
    const matchesRating = minRating == null || (book.rating ?? 0) >= minRating;
    const matchesSeries = !seriesName || book.seriesName?.trim() === seriesName;
    const matchesLoan = !filter.lentOnly || isOnLoan(book);
    const matchesLocation = matchesPhysicalLocation(book, filter);
    return matchesSearch && matchesStatus && matchesShelf && matchesReview && matchesMin && matchesMax && matchesRating && matchesSeries && matchesLoan && matchesLocation;
  });
}
