import { validatedCatalogIsbn } from './catalogRanking.ts';

export interface ParsedSpineText {
  title: string;
  author: string;
  isbn: string | null;
  confidence: number;
  /** Several different printed identifiers in one crop: do not choose an edition. */
  conflictingIsbns?: boolean;
}

const looksLikeAuthor = (line: string): boolean => {
  if (/^(the|a|an)\b/i.test(line)) return false;
  const words = line.split(/\s+/);
  if (words.length < 2 || words.length > 4) return false;
  return words.every((word) => /^[A-Z][a-zA-Z.'’-]*$/.test(word) || /^[A-Z]\.$/.test(word));
};

const isIsbnLine = (line: string, isbn: string | null): boolean => {
  if (/^isbn\b/i.test(line)) return true;
  const digits = line.replace(/[^0-9Xx]/g, '');
  if (isbn && digits.includes(isbn)) return true;
  return digits.length >= 10 && digits.length <= 13 && digits.length / Math.max(line.replace(/\s/g, '').length, 1) > 0.6;
};

/** Only direct printed, checksum-valid book identifiers count as edition
 * evidence on a shelf. Do not turn a repaired digit or arbitrary EAN into a book.
 * Equivalent ISBN-10/13 representations collapse to a single identity. */
export function directShelfIsbns(raw: string): string[] {
  const found = new Set<string>();
  for (const line of raw.slice(0, 8000).split(/[\r\n]/)) {
    const clean = line.replace(/\bISBN(?:[- ]?1[03])?[:=\s]*/gi, '');
    for (const match of clean.matchAll(/[0-9][0-9Xx \u00a0-]{8,40}[0-9Xx]/g)) {
      const isbn = validatedCatalogIsbn(match[0]);
      if (isbn) found.add(isbn);
    }
  }
  return [...found];
}

const isNoiseLine = (line: string): boolean =>
  /^(?:a novel|a memoir|new york times bestseller|national bestseller|international bestseller|published by .+|copyright .+)$/i.test(line)
  || !/\p{L}{2}/u.test(line);

/**
 * Turn one spine's OCR block into a title, author, and ISBN candidate.
 * ISBN parsing reuses the single-spine extractor so checksum rules stay shared.
 */
export function parseSpineText(raw: string): ParsedSpineText {
  const text = (raw ?? '').replace(/\r/g, '\n');
  const identifiers = directShelfIsbns(text);
  const isbn = identifiers.length === 1 ? identifiers[0] : null;
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => !isIsbnLine(line, isbn) && !isNoiseLine(line));

  let author = '';
  const byLine = lines.find((line) => /^by\s+/i.test(line));
  if (byLine) {
    author = byLine.replace(/^by\s+/i, '').trim();
  } else {
    const nameLines = lines.filter((line) => looksLikeAuthor(line));
    if (nameLines.length === 1 && lines.length > 1) {
      author = nameLines[0];
    } else if (nameLines.length > 1) {
      const sorted = nameLines.slice().sort((a, b) => a.length - b.length);
      if (sorted[1].length - sorted[0].length >= 3) author = sorted[0];
    }
  }

  const titlePool = lines
    .filter((line) => line !== byLine && line !== author)
    .map((line) => line.replace(/^by\s+/i, '').trim())
    .filter(Boolean);
  const title = titlePool.slice().sort((a, b) => b.length - a.length)[0] ?? '';

  let confidence = 0.3;
  if (title) confidence += 0.3;
  if (author) confidence += 0.15;
  if (isbn) confidence += 0.25;

  return {
    title: title || 'Unknown Title',
    author: author || 'Unknown Author',
    isbn,
    confidence: Math.min(identifiers.length > 1 ? 0.55 : 0.95, confidence),
    ...(identifiers.length > 1 ? { conflictingIsbns: true } : {}),
  };
}
