import type { BookEntry, MetadataSource } from '../types.ts';
import { generateAmazonLink } from '../utils/amazonLink.ts';
import { isValidIsbn, normalizeToIsbn13 } from '../utils/isbnValidation.ts';

export interface ConfirmedLiveMatch {
  title: string;
  author: string;
  isbn: string;
  previewUrl?: string;
  pageCount?: number;
  coverImg?: string;
  metadataSource?: MetadataSource;
}

export function libraryForLiveAdd(
  books: BookEntry[],
  replaceBookId?: string,
): BookEntry[] {
  if (!replaceBookId) return books;
  return books.filter((book) => book.id !== replaceBookId);
}

export function validLiveIsbn(isbn: string): string {
  const raw = isbn.replace(/[^0-9Xx]/g, '').replace(/x$/i, 'X');
  if ((raw.length === 10 || raw.length === 13) && isValidIsbn(raw)) {
    return normalizeToIsbn13(raw);
  }
  return '';
}

/** A confirmed live write still needs a catalog ISBN. Title-only matches stay in review. */
export function bookFromConfirmedLiveMatch(
  request: ConfirmedLiveMatch,
  id: string,
): BookEntry | null {
  const isbn = validLiveIsbn(request.isbn);
  if (!isbn) return null;
  const title = request.title.trim() || 'Unknown Title';
  const author = request.author.trim() || 'Unknown Author';
  const metadataSource: MetadataSource = request.metadataSource ?? 'manual';
  return {
    id,
    isbn,
    title,
    author,
    pageCount: request.pageCount ?? 0,
    amazonLink: generateAmazonLink(isbn),
    coverImg: request.coverImg || request.previewUrl || '',
    status: 'to-read',
    notes: '',
    dateAdded: new Date().toISOString(),
    shelfIds: [],
    metadataSource,
  };
}
