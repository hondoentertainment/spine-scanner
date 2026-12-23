import { getUserEditedFields, withUserEditedFields } from '../lib/userEditedFields.ts';
import type { BookEntry, LoanLedgerEntry, MetadataSource, Shelf, UserEditedFields } from '../types.ts';
import { SHELF_COLORS } from '../types.ts';
import { lendingFields } from './loans.ts';
import { parseBookRating } from '../../packages/shared/src/rating.ts';
import { buildCsv, parseCsv } from './csv.ts';

/**
 * Full Spine Scanner library CSV.
 * Goodreads cannot carry a room, case, shelf, or loan. This file can, and
 * `parseSpineLibraryCsv` reads it back. Two copies of one ISBN both survive
 * because each row keeps its id.
 */

export const SPINE_CSV_HEADERS = [
  'Id',
  'ISBN',
  'Title',
  'Author',
  'Page Count',
  'Status',
  'Notes',
  'Date Added',
  'Started',
  'Finished',
  'Last Progress',
  'Pages Finished',
  'Series',
  'Series Index',
  'Highlights',
  'Location Room',
  'Location Case',
  'Location Shelf',
  'Shelf Ids',
  'Shelf Names',
  'Loan Status',
  'Lent To',
  'Lent At',
  'Due Date',
  'Returned At',
  'Loan History',
  'Cover',
  'Amazon Link',
  'Metadata Source',
  'Photo Only',
  'Needs Review',
  'Review Reason',
  'Shelves',
  'Edited Fields',
  'Rating',
] as const;

const SPINE_HEADER_MARKERS = ['title', 'date added', 'location room', 'location case', 'location shelf', 'loan status'];

const STATUSES = new Set<BookEntry['status']>(['to-read', 'reading', 'read', 'dnf']);

const METADATA_SOURCES = new Set<MetadataSource>(['google_books', 'open_library', 'manual']);

export interface SpineLibraryProblem {
  row: number;
  message: string;
}

export interface SpineLibraryParse {
  books: BookEntry[];
  /** Shelf definitions referenced by the imported rows, including duplicates. */
  shelves: Shelf[];
  duplicateCount: number;
  problems: SpineLibraryProblem[];
  totalRows: number;
  missingIsbnCount: number;
}

const EDITED_KEYS = ['title', 'author', 'pageCount', 'coverImg'] as const;

/** Adds shelf definitions that this library does not already have. Existing ids are left as they are. */
export function mergeShelfDefinitions(existing: readonly Shelf[], incoming: readonly Shelf[]): Shelf[] {
  const known = new Set(existing.map((shelf) => shelf.id));
  const merged = [...existing];
  for (const shelf of incoming) {
    if (!shelf.id || known.has(shelf.id)) continue;
    merged.push(shelf);
    known.add(shelf.id);
  }
  return merged;
}

function text(value: string | null | undefined): string {
  return value ?? '';
}

function flagCell(value: boolean | undefined): string {
  if (value === true) return 'true';
  if (value === false) return 'false';
  return '';
}

function shelvesForBook(book: BookEntry, shelves: readonly Shelf[]): Shelf[] {
  const byId = new Map(shelves.map((shelf) => [shelf.id, shelf]));
  return (book.shelfIds ?? [])
    .map((id) => byId.get(id))
    .filter((shelf): shelf is Shelf => shelf != null);
}

function shelfNames(book: BookEntry, shelves: readonly Shelf[]): string {
  return shelvesForBook(book, shelves).map((shelf) => shelf.name).join(' | ');
}

function editedFieldsCell(book: BookEntry): string {
  const fields = getUserEditedFields(book);
  const compact: UserEditedFields = {};
  for (const key of EDITED_KEYS) {
    if (fields[key]) compact[key] = true;
  }
  return Object.keys(compact).length > 0 ? JSON.stringify(compact) : '';
}

function loanStatus(book: BookEntry): 'on-loan' | 'returned' | 'available' {
  const lending = lendingFields(book);
  if (lending.loan) return 'on-loan';
  if (lending.loanLedger.length > 0) return 'returned';
  return 'available';
}

export function exportToSpineScannerCSV(books: readonly BookEntry[], shelves: readonly Shelf[] = []): string {
  const rows = books.map((book) => {
    const lending = lendingFields(book);
    return [
      book.id,
      text(book.isbn),
      text(book.title),
      text(book.author),
      book.pageCount ? String(book.pageCount) : '',
      book.status,
      text(book.notes),
      text(book.dateAdded),
      text(book.startedAt),
      text(book.finishedAt),
      text(book.lastProgressAt),
      book.pagesFinished == null ? '' : String(book.pagesFinished),
      text(book.seriesName),
      book.seriesIndex == null ? '' : String(book.seriesIndex),
      JSON.stringify(book.highlights ?? []),
      text(book.locationRoom),
      text(book.locationCase),
      text(book.locationShelf),
      JSON.stringify(book.shelfIds ?? []),
      shelfNames(book, shelves),
      loanStatus(book),
      lending.lentTo,
      lending.lentAt,
      lending.dueAt,
      lending.returnedAt,
      JSON.stringify(lending.loanLedger),
      text(book.coverImg),
      text(book.amazonLink),
      text(book.metadataSource),
      flagCell(book.isPhotoOnly),
      flagCell(book.needsReview),
      text(book.reviewReason),
      JSON.stringify(shelvesForBook(book, shelves)),
      editedFieldsCell(book),
      book.rating == null ? '' : String(book.rating),
    ];
  });
  return buildCsv(SPINE_CSV_HEADERS, rows);
}

function headerIndex(headers: string[]): Map<string, number> {
  const index = new Map<string, number>();
  headers.forEach((header, position) => {
    const key = header.trim().toLowerCase();
    if (!index.has(key)) index.set(key, position);
  });
  return index;
}

function isSpineHeader(headers: string[]): boolean {
  const names = new Set(headers.map((header) => header.trim().toLowerCase()));
  return SPINE_HEADER_MARKERS.every((name) => names.has(name));
}

/** Header-only check so a Goodreads file is rejected before the whole sheet is parsed. */
function isSpineScannerCsv(csv: string): boolean {
  const source = csv.charCodeAt(0) === 0xfeff ? csv.slice(1) : csv;
  const lineEnd = source.search(/\r?\n/);
  const headerLine = lineEnd === -1 ? source : source.slice(0, lineEnd);
  return isSpineHeader(parseCsv(headerLine)[0] ?? []);
}

function column(row: string[], index: Map<string, number>, name: string): string {
  const position = index.get(name);
  if (position === undefined) return '';
  return row[position] ?? '';
}

function readStringList(raw: string, label: string): { ok: true; value: string[] } | { ok: false; message: string } {
  const textValue = raw.trim();
  if (!textValue) return { ok: true, value: [] };
  try {
    const parsed: unknown = JSON.parse(textValue);
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
      return { ok: false, message: `${label} could not be read.` };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, message: `${label} could not be read.` };
  }
}

function isLedgerEntry(value: unknown): value is LoanLedgerEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.lentTo === 'string'
    && typeof entry.lentAt === 'string'
    && typeof entry.dueAt === 'string'
    && typeof entry.returnedAt === 'string';
}

function readLedger(raw: string): { ok: true; value: LoanLedgerEntry[] } | { ok: false; message: string } {
  const textValue = raw.trim();
  if (!textValue) return { ok: true, value: [] };
  try {
    const parsed: unknown = JSON.parse(textValue);
    if (!Array.isArray(parsed) || parsed.some((item) => !isLedgerEntry(item))) {
      return { ok: false, message: 'Loan history could not be read.' };
    }
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, message: 'Loan history could not be read.' };
  }
}

function readWholeNumber(raw: string, label: string, blank: number | undefined): { ok: true; value: number | undefined } | { ok: false; message: string } {
  const textValue = raw.trim();
  if (!textValue) return { ok: true, value: blank };
  const value = Number(textValue);
  if (!Number.isInteger(value) || value < 0) return { ok: false, message: `${label} must be a whole number.` };
  return { ok: true, value };
}

function readDecimal(raw: string, label: string): { ok: true; value: number | undefined } | { ok: false; message: string } {
  const textValue = raw.trim();
  if (!textValue) return { ok: true, value: undefined };
  const value = Number(textValue);
  if (!Number.isFinite(value)) return { ok: false, message: `${label} must be a number.` };
  return { ok: true, value };
}

function readFlag(raw: string): boolean | undefined {
  const value = raw.trim().toLowerCase();
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

function readDate(raw: string): string | null {
  const value = raw.trim();
  return value ? value : null;
}

function readEdited(raw: string): { ok: true; fields: UserEditedFields | undefined } | { ok: false; message: string } {
  const textValue = raw.trim();
  if (!textValue) return { ok: true, fields: undefined };
  try {
    const parsed: unknown = JSON.parse(textValue);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, message: 'Edited fields could not be read.' };
    }
    const record = parsed as Record<string, unknown>;
    const fields: UserEditedFields = {};
    for (const key of EDITED_KEYS) {
      if (!(key in record)) continue;
      if (typeof record[key] !== 'boolean') return { ok: false, message: 'Edited fields could not be read.' };
      if (record[key]) fields[key] = true;
    }
    return { ok: true, fields: Object.keys(fields).length > 0 ? fields : undefined };
  } catch {
    return { ok: false, message: 'Edited fields could not be read.' };
  }
}

function isShelfDefinition(value: unknown): value is Shelf {
  if (!value || typeof value !== 'object') return false;
  const shelf = value as Record<string, unknown>;
  return typeof shelf.id === 'string' && shelf.id.trim() !== ''
    && typeof shelf.name === 'string'
    && typeof shelf.color === 'string';
}

function shelvesFromNames(ids: string[], namesCell: string): Shelf[] {
  const names = namesCell.split(' | ').map((name) => name.trim()).filter(Boolean);
  if (names.length === 0 || names.length !== ids.length) return [];
  return ids.map((id, position) => ({
    id,
    name: names[position],
    color: SHELF_COLORS[0],
  }));
}

function readShelves(
  row: string[],
  index: Map<string, number>,
  shelfIds: string[],
): { ok: true; shelves: Shelf[] } | { ok: false; message: string } {
  const raw = column(row, index, 'shelves').trim();
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed) || parsed.some((item) => !isShelfDefinition(item))) {
        return { ok: false, message: 'Shelves could not be read.' };
      }
      return { ok: true, shelves: parsed };
    } catch {
      return { ok: false, message: 'Shelves could not be read.' };
    }
  }
  return { ok: true, shelves: shelvesFromNames(shelfIds, column(row, index, 'shelf names')) };
}

function rowToBook(row: string[], index: Map<string, number>): { book: BookEntry; shelves: Shelf[] } | { problem: string } {
  const title = column(row, index, 'title');
  if (title.trim() === '') return { problem: 'Missing a title.' };

  const status = column(row, index, 'status').trim() as BookEntry['status'];
  if (!STATUSES.has(status)) return { problem: 'Status must be to-read, reading, read, or dnf.' };

  const pageCount = readWholeNumber(column(row, index, 'page count'), 'Page count', 0);
  if (!pageCount.ok) return { problem: pageCount.message };
  const pagesFinished = readWholeNumber(column(row, index, 'pages finished'), 'Pages finished', undefined);
  if (!pagesFinished.ok) return { problem: pagesFinished.message };
  const seriesIndex = readDecimal(column(row, index, 'series index'), 'Series index');
  if (!seriesIndex.ok) return { problem: seriesIndex.message };
  const ratingRaw = column(row, index, 'rating').trim();
  const rating = ratingRaw ? parseBookRating(ratingRaw) : undefined;
  if (ratingRaw && rating == null) return { problem: 'Rating must be a whole number from 1 to 5.' };

  const highlights = readStringList(column(row, index, 'highlights'), 'Highlights');
  if (!highlights.ok) return { problem: highlights.message };
  const shelfIds = readStringList(column(row, index, 'shelf ids'), 'Shelf ids');
  if (!shelfIds.ok) return { problem: shelfIds.message };
  const shelfDefinitions = readShelves(row, index, shelfIds.value);
  if (!shelfDefinitions.ok) return { problem: shelfDefinitions.message };
  const ledger = readLedger(column(row, index, 'loan history'));
  if (!ledger.ok) return { problem: ledger.message };
  const edited = readEdited(column(row, index, 'edited fields'));
  if (!edited.ok) return { problem: edited.message };

  const source = column(row, index, 'metadata source').trim();
  const metadataSource = METADATA_SOURCES.has(source as MetadataSource) ? source as MetadataSource : undefined;
  const seriesName = column(row, index, 'series');
  const id = column(row, index, 'id').trim() || crypto.randomUUID();

  const draft: BookEntry = {
    id,
    isbn: column(row, index, 'isbn'),
    title,
    author: column(row, index, 'author'),
    pageCount: pageCount.value ?? 0,
    amazonLink: column(row, index, 'amazon link'),
    coverImg: column(row, index, 'cover'),
    status,
    notes: column(row, index, 'notes'),
    dateAdded: column(row, index, 'date added').trim(),
    shelfIds: shelfIds.value,
    startedAt: readDate(column(row, index, 'started')),
    finishedAt: readDate(column(row, index, 'finished')),
    lastProgressAt: readDate(column(row, index, 'last progress')),
    ...(pagesFinished.value !== undefined ? { pagesFinished: pagesFinished.value } : {}),
    ...(seriesName ? { seriesName } : {}),
    ...(seriesIndex.value !== undefined ? { seriesIndex: seriesIndex.value } : {}),
    highlights: highlights.value,
    ...(rating != null ? { rating } : {}),
    locationRoom: column(row, index, 'location room'),
    locationCase: column(row, index, 'location case'),
    locationShelf: column(row, index, 'location shelf'),
    lentTo: column(row, index, 'lent to'),
    lentAt: column(row, index, 'lent at'),
    dueAt: column(row, index, 'due date'),
    returnedAt: column(row, index, 'returned at'),
    loanLedger: ledger.value,
    loan: null,
    ...(metadataSource ? { metadataSource } : {}),
    isPhotoOnly: readFlag(column(row, index, 'photo only')),
    needsReview: readFlag(column(row, index, 'needs review')),
    reviewReason: column(row, index, 'review reason'),
  };

  return {
    book: { ...draft, ...lendingFields(draft), ...withUserEditedFields(draft, edited.fields) },
    shelves: shelfDefinitions.shelves,
  };
}

/** Returns null when the header is not a Spine Scanner library export. */
export function parseSpineLibraryCsv(csv: string, existing: readonly BookEntry[] = []): SpineLibraryParse | null {
  if (!isSpineScannerCsv(csv)) return null;
  const table = parseCsv(csv);
  if (table.length === 0 || !isSpineHeader(table[0])) return null;

  const index = headerIndex(table[0]);
  const seenIds = new Set(existing.map((book) => book.id).filter(Boolean));
  const books: BookEntry[] = [];
  const shelves: Shelf[] = [];
  const seenShelfIds = new Set<string>();
  const problems: SpineLibraryProblem[] = [];
  let duplicateCount = 0;
  let totalRows = 0;
  let missingIsbnCount = 0;

  table.slice(1).forEach((row, offset) => {
    if (row.every((cell) => cell === '')) return;
    totalRows += 1;
    const rowNumber = offset + 2;
    const parsed = rowToBook(row, index);
    if ('problem' in parsed) {
      problems.push({ row: rowNumber, message: parsed.problem });
      return;
    }
    for (const shelf of parsed.shelves) {
      if (seenShelfIds.has(shelf.id)) continue;
      seenShelfIds.add(shelf.id);
      shelves.push(shelf);
    }
    if (seenIds.has(parsed.book.id)) {
      duplicateCount += 1;
      return;
    }
    seenIds.add(parsed.book.id);
    if (!parsed.book.isbn.trim()) missingIsbnCount += 1;
    books.push(parsed.book);
  });

  return { books, shelves, duplicateCount, problems, totalRows, missingIsbnCount };
}
