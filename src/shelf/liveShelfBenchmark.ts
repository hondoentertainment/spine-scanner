import { isValidIsbn, normalizeToIsbn13 } from '../utils/isbnValidation.ts';

export interface ShelfBenchmarkBook {
  title?: string;
  author?: string;
  isbn?: string;
}

export interface ShelfBenchmarkInput {
  expected: ShelfBenchmarkBook[];
  observed: ShelfBenchmarkBook[];
}

/** Unknown or missing strings cannot be counted as a verified identity. */
function textKey(book: ShelfBenchmarkBook): string | null {
  const normalize = (value?: string) => (value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const title = normalize(book.title);
  const author = normalize(book.author);
  if (!title || !author || title === 'unknown title' || author === 'unknown author') return null;
  return JSON.stringify([title, author]);
}

function isbnKey(book: ShelfBenchmarkBook): string | null {
  const isbn = (book.isbn ?? '').replace(/[-\s]/g, '').toUpperCase();
  return isValidIsbn(isbn) ? normalizeToIsbn13(isbn) : null;
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function scoreIdentities(expected: (string | null)[], observed: (string | null)[]) {
  const count = (keys: (string | null)[]) => {
    const counts = new Map<string, number>();
    for (const key of keys) if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
  };
  const want = count(expected);
  const got = count(observed);
  const expectedCount = expected.filter((key) => key !== null).length;
  let matched = 0;
  let duplicateSuggestions = 0;
  let repeatedUnknownSuggestions = 0;
  for (const [key, copies] of got) {
    const expectedCopies = want.get(key) ?? 0;
    matched += Math.min(expectedCopies, copies);
    if (expectedCopies > 0) duplicateSuggestions += Math.max(0, copies - expectedCopies);
    else repeatedUnknownSuggestions += Math.max(0, copies - 1);
  }
  const recognizedCount = observed.filter((key) => key !== null).length;
  return {
    expectedCount,
    observedCount: observed.length,
    recognizedCount,
    matched,
    missed: expectedCount - matched,
    unmatched: observed.length - matched,
    duplicateSuggestions,
    repeatedUnknownSuggestions,
    unrecognized: observed.length - recognizedCount,
    precision: ratio(matched, observed.length),
    recall: ratio(matched, expectedCount),
  };
}

/** Compare a pre-edit review snapshot to shelf truth. Two independent metrics
 * avoid claiming edition accuracy from a title match. Matching is one-to-one,
 * including physically repeated editions; unmatched observations remain visible. */
export function scoreLiveShelf(input: ShelfBenchmarkInput) {
  const expectedTitleAuthors = input.expected.map(textKey);
  if (expectedTitleAuthors.some((key) => key === null)) throw new Error('Each expected book needs a known title and author.');
  if (input.expected.some((book) => book.isbn?.trim() && !isbnKey(book))) {
    throw new Error('Ground-truth ISBNs must be checksum-valid or omitted.');
  }
  const observedIsbns = input.observed.map(isbnKey);
  return {
    expectedBooks: input.expected.length,
    observedSuggestions: input.observed.length,
    titleAuthor: scoreIdentities(expectedTitleAuthors, input.observed.map(textKey)),
    // ISBN-less observations are recorded separately, not counted as incorrect
    // edition guesses. Only ground-truth books with a supplied ISBN can match.
    edition: scoreIdentities(input.expected.map(isbnKey), observedIsbns.filter((key) => key !== null)),
    observedMissingIsbn: input.observed.filter((book) => !book.isbn?.trim()).length,
    observedInvalidIsbn: input.observed.filter((book) => book.isbn?.trim() && !isbnKey(book)).length,
  };
}

export function parseShelfBenchmarkInput(raw: unknown): ShelfBenchmarkInput {
  if (!raw || typeof raw !== 'object') throw new Error('Input must contain expected and observed arrays.');
  const input = raw as Record<string, unknown>;
  const books = (value: unknown): ShelfBenchmarkBook[] => {
    if (!Array.isArray(value)) throw new Error('Expected and observed must be arrays.');
    return value.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Each book must be an object.');
      const result: ShelfBenchmarkBook = {};
      for (const field of ['title', 'author', 'isbn'] as const) {
        const fieldValue = (entry as Record<string, unknown>)[field];
        if (fieldValue === undefined) continue;
        if (typeof fieldValue !== 'string') throw new Error(`Book ${field} must be a string (preserve leading zeros).`);
        result[field] = fieldValue;
      }
      return result;
    });
  };
  return { expected: books(input.expected), observed: books(input.observed) };
}
