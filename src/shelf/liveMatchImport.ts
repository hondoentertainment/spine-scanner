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

/** Store the match the reader picked, without running title search again. */
export function bookFromConfirmedLiveMatch(
  request: ConfirmedLiveMatch,
  id: string,
): BookEntry | null {
  const title = request.title.trim() || 'Unknown Title';
  const author = request.author.trim() || 'Unknown Author';
  const isbn = validLiveIsbn(request.isbn);
  const pageCount = request.pageCount ?? 0;
  const coverImg = request.coverImg || request.previewUrl || '';
  const metadataSource: MetadataSource = request.metadataSource ?? 'manual';

  if (isbn) {
    return {
      id,
      isbn,
      title,
      author,
      pageCount,
      amazonLink: generateAmazonLink(isbn),
      coverImg,
      status: 'to-read',
      notes: '',
      dateAdded: new Date().toISOString(),
      shelfIds: [],
      metadataSource,
    };
  }

  if (title === 'Unknown Title') return null;

  return {
    id,
    isbn: `photo-${id}`,
    isPhotoOnly: true,
    title,
    author,
    pageCount,
    amazonLink: '',
    coverImg,
    status: 'to-read',
    notes: '',
    dateAdded: new Date().toISOString(),
    shelfIds: [],
    needsReview: true,
    reviewReason: 'Live spine had no confirmed ISBN. Add details when you can.',
    metadataSource,
  };
}
