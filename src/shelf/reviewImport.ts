import type { BookEntry } from '../types.ts';
import { generateAmazonLink } from '../utils/amazonLink.ts';
import { isValidIsbn, normalizeToIsbn13 } from '../utils/isbnValidation.ts';
import { normalizeForMatching } from '../utils/editionDuplicates.ts';
import { normalizePhysicalLocation, hasPhysicalLocation, type PhysicalLocation } from '../utils/physicalLocation.ts';
import { isbnExistsInLibrary, isBookPhotoOnly } from '../utils/libraryUtils.ts';
import { stampPhysicalLocation } from '../utils/scanShelfLocations.ts';
import type { ShelfReviewItem } from './types.ts';

export interface ShelfImportResult {
  books: BookEntry[];
  skippedDuplicates: number;
}

export interface ShelfImportOptions {
  now?: string;
  createId?: () => string;
  location?: Partial<PhysicalLocation> | null;
}

const createBookId = (): string => (
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2)
);

const cleanIsbn = (value: string): string => value.replace(/[^0-9Xx]/g, '').replace(/x$/i, 'X');

export type ShelfImportDecision = 'add' | 'rejected' | 'in-library' | 'in-photo';

export interface ShelfImportPlanRow {
  item: ShelfReviewItem;
  isbn13: string | null;
  decision: ShelfImportDecision;
  /** Title/author matches at other ISBNs: advisory only, never deduplicated. */
  possibleEditions: BookEntry[];
}

/** Preview exactly the same ISBN deduplication that import will perform.
 * The first kept occurrence wins. Unconfirmed ISBNs are never deduplicated.
 * This is read-only: no IDs are allocated, and no library entries are created.
 */
export function planShelfImport(
  items: ShelfReviewItem[],
  existing: BookEntry[] = [],
): ShelfImportPlanRow[] {
  const seen = new Set<string>();
  const editionKey = (title: string, author: string) => {
    if (/^unknown(?: title| author)?$/i.test(title.trim()) || /^unknown(?: title| author)?$/i.test(author.trim())) return '';
    const t = normalizeForMatching(title);
    const a = normalizeForMatching(author);
    return t && a ? `${t}|${a}` : '';
  };
  const editions = new Map<string, BookEntry[]>();
  for (const book of existing) {
    if (isBookPhotoOnly(book) || !isValidIsbn(book.isbn)) continue;
    const key = editionKey(book.title, book.author);
    if (key) editions.set(key, [...(editions.get(key) ?? []), book]);
  }
  return items.map((item) => {
    const isbn = cleanIsbn(item.isbn);
    const isbn13 = (isbn.length === 10 || isbn.length === 13) && isValidIsbn(isbn)
      ? normalizeToIsbn13(isbn)
      : null;
    let decision: ShelfImportDecision = 'add';
    if (item.decision !== 'accept') decision = 'rejected';
    else if (isbn13 && isbnExistsInLibrary(isbn13, existing)) decision = 'in-library';
    else if (isbn13 && seen.has(isbn13)) decision = 'in-photo';
    else if (isbn13) seen.add(isbn13);
    const possibleEditions = decision === 'add' && isbn13
      ? (editions.get(editionKey(item.title, item.author)) ?? [])
        .filter((book) => normalizeToIsbn13(book.isbn) !== isbn13)
      : [];
    return { item, isbn13, decision, possibleEditions };
  });
}

/**
 * Turn accepted review rows into library entries.
 * Rejected rows are dropped. An ISBN already in the library is skipped.
 * Rows without a valid ISBN become photo-only books so they stay editable offline.
 */
export function shelfItemsToBooks(
  items: ShelfReviewItem[],
  existing: BookEntry[] = [],
  options: ShelfImportOptions = {},
): ShelfImportResult {
  const now = options.now ?? new Date().toISOString();
  const createId = options.createId ?? createBookId;
  const books: BookEntry[] = [];
  let skippedDuplicates = 0;
  for (const { item, isbn13, decision } of planShelfImport(items, existing)) {
    if (decision === 'rejected') continue;
    if (decision !== 'add') {
      skippedDuplicates += 1;
      continue;
    }
    const title = item.title.trim() || 'Unknown Title';
    const author = item.author.trim() || 'Unknown Author';

    if (isbn13) {
      const needsReview = title.toLowerCase() === 'unknown title'
        || author.toLowerCase() === 'unknown author'
        || item.detectionMethod === 'text-search'
        || item.detectionMethod === 'vision';
      const book: BookEntry = {
        id: createId(),
        isbn: isbn13,
        title,
        author,
        pageCount: Math.max(0, item.pageCount || 0),
        amazonLink: generateAmazonLink(isbn13),
        coverImg: item.coverImg || item.previewUrl || '',
        status: item.status ?? 'to-read',
        notes: '',
        dateAdded: now,
        shelfIds: item.shelfIds ?? [],
        ...(hasPhysicalLocation(item) ? normalizePhysicalLocation(item) : {}),
        needsReview,
        reviewReason: needsReview
          ? (item.reviewReason || 'Imported from a shelf photo. Confirm the details.')
          : '',
        metadataSource: needsReview && item.metadataSource === 'manual' ? 'manual' : item.metadataSource,
      };
      books.push(stampPhysicalLocation(book, options.location));
      continue;
    }

    const id = createId();
    const book: BookEntry = {
      id,
      isbn: `photo-${id}`,
      isPhotoOnly: true,
      title,
      author,
      pageCount: Math.max(0, item.pageCount || 0),
      amazonLink: '',
      coverImg: item.previewUrl || item.coverImg || '',
      status: item.status ?? 'to-read',
      notes: '',
      dateAdded: now,
      shelfIds: item.shelfIds ?? [],
      ...(hasPhysicalLocation(item) ? normalizePhysicalLocation(item) : {}),
      needsReview: true,
      reviewReason: item.reviewReason || 'Shelf photo had no confirmed ISBN. Add details when you can.',
      metadataSource: 'manual',
    };
    books.push(stampPhysicalLocation(book, options.location));
  }

  return { books, skippedDuplicates };
}

export function importShelfBooks(
  items: ShelfReviewItem[],
  existing: BookEntry[],
  addBook: (book: BookEntry) => void,
  options: ShelfImportOptions = {},
): { added: BookEntry[]; skippedDuplicates: number } {
  const { books, skippedDuplicates } = shelfItemsToBooks(items, existing, options);
  for (const book of books) addBook(book);
  return { added: books, skippedDuplicates };
}
