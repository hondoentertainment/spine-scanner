import { isValidIsbn } from '../utils/isbnValidation.ts';

/** Digits plus a trailing X, with hyphens and spaces removed. */
export function cleanIsbnInput(value: string): string {
  return value.toUpperCase().replace(/[^0-9X]/g, '');
}

export type IsbnEntryIssue = 'empty' | 'length' | 'checksum';

/**
 * Why a typed ISBN cannot be used.
 * Returns null when the value is a checksum-valid ISBN-10 or ISBN-13.
 */
export function isbnEntryIssue(value: string): IsbnEntryIssue | null {
  const cleaned = cleanIsbnInput(value);
  if (!cleaned) return 'empty';
  if (cleaned.length !== 10 && cleaned.length !== 13) return 'length';
  if (!isValidIsbn(cleaned)) return 'checksum';
  return null;
}

/** A checksum-valid ISBN-10 or ISBN-13, or null. */
export function parseIsbnEntry(value: string): string | null {
  if (isbnEntryIssue(value) !== null) return null;
  return cleanIsbnInput(value);
}

/**
 * Pull a checksum-valid ISBN out of a barcode payload.
 * Accepts a bare EAN-13, an ISBN-10, or text that contains a complete one.
 * A 13-digit code that fails its checksum is rejected whole. Its first ten
 * digits are not treated as an ISBN-10.
 */
export function isbnFromBarcodeText(raw: string): string | null {
  const direct = parseIsbnEntry(raw);
  if (direct) return direct;

  const cleaned = cleanIsbnInput(raw);
  if (cleaned.length === 10 || cleaned.length === 13) return null;

  const isbn13 = raw.match(/(?:978|979)\d{10}(?!\d)/);
  if (isbn13 && isValidIsbn(isbn13[0])) return isbn13[0];

  const isbn10 = raw.toUpperCase().match(/(?:^|[^0-9])(\d{9}[0-9X])(?![0-9])/);
  if (isbn10 && isValidIsbn(isbn10[1])) return isbn10[1];

  return null;
}

export function isbnEntryMessage(issue: IsbnEntryIssue): string {
  if (issue === 'length') return 'Enter a 10 or 13 digit ISBN.';
  if (issue === 'checksum') return 'That ISBN checksum is not valid.';
  return 'Enter an ISBN.';
}
