import type { BookEntry } from '../types.ts';
import { buildCsv } from './csv.ts';

/**
 * Goodreads library export.
 * Columns and exclusive shelves (`to-read`, `currently-reading`, `read`) match
 * a Goodreads library export, which Goodreads and StoryGraph both import.
 * ISBN cells use the Excel formula `="978..."` and are quoted per RFC 4180.
 * Dates are `YYYY/MM/DD`. A UTF-8 BOM is included so Excel keeps Unicode.
 * `dnf` has no Goodreads shelf, so the exclusive shelf is `read` and
 * Bookshelves includes `dnf` for our own importer.
 */

const HEADERS = [
    'Book Id', 'Title', 'Author', 'Author l-f', 'Additional Authors',
    'ISBN', 'ISBN13', 'My Rating', 'Average Rating',
    'Publisher', 'Binding', 'Number of Pages',
    'Year Published', 'Original Publication Year',
    'Date Read', 'Date Added',
    'Bookshelves', 'Bookshelves with positions',
    'Exclusive Shelf', 'My Review',
    'Spoiler', 'Private Notes',
    'Read Count', 'Owned Copies',
] as const;

const EXCLUSIVE_SHELF: Record<BookEntry['status'], string> = {
    reading: 'currently-reading',
    'to-read': 'to-read',
    read: 'read',
    dnf: 'read',
};

/** ISO timestamp -> YYYY/MM/DD in UTC. Empty when the input is missing or invalid. */
function goodreadsDate(iso: string | null | undefined): string {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toISOString().slice(0, 10).replace(/-/g, '/');
}

/** Goodreads ISBN cell. The formula stops Excel turning a long ISBN into a number. */
function isbnCell(isbn: string | null | undefined): string {
    const value = (isbn ?? '').trim();
    if (!value) return '';
    return `="${value}"`;
}

function bookshelvesFor(status: BookEntry['status']): string {
    if (status === 'dnf') return 'read, dnf';
    return EXCLUSIVE_SHELF[status];
}

export const exportToGoodreadsCSV = (books: readonly BookEntry[]): string => {
    const rows = books.map((book) => [
        '',
        book.title ?? '',
        book.author ?? '',
        '',
        '',
        isbnCell(book.isbn),
        isbnCell(book.isbn),
        '',
        '',
        '',
        '',
        book.pageCount ? String(book.pageCount) : '',
        '',
        '',
        goodreadsDate(book.finishedAt),
        goodreadsDate(book.dateAdded),
        bookshelvesFor(book.status),
        '',
        EXCLUSIVE_SHELF[book.status],
        book.notes ?? '',
        '',
        '',
        '',
        '',
    ]);

    return buildCsv(HEADERS, rows);
};
