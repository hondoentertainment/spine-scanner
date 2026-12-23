/** Whole-star rating stored on a book. Unrated books omit the field. */
export const MIN_BOOK_RATING = 1;
export const MAX_BOOK_RATING = 5;

/**
 * Accept a 1–5 whole-star rating from local state or a cloud row.
 * Null, empty, fractions, and out-of-range values are treated as unrated.
 */
export function parseBookRating(value: unknown): number | undefined {
  if (value == null || value === '') return undefined;
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(numeric) || numeric < MIN_BOOK_RATING || numeric > MAX_BOOK_RATING) {
    return undefined;
  }
  return numeric;
}

/** Next rating after tapping a star. Tapping the current star clears it. */
export function nextBookRating(current: number | undefined, tapped: number): number | undefined {
  const next = parseBookRating(tapped);
  if (next == null) return parseBookRating(current);
  return parseBookRating(current) === next ? undefined : next;
}
