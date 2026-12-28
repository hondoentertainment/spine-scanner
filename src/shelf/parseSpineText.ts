import { validatedCatalogIsbn } from './catalogRanking.ts';

export interface ParsedSpineText {
  title: string;
  author: string;
  isbn: string | null;
  confidence: number;
  /** Several different printed identifiers in one crop: do not choose an edition. */
  conflictingIsbns?: boolean;
}

const TITLE_WORD = /^(the|a|an|and|of|to|in|on|for|from|with)$/i;

const looksLikeAuthor = (line: string): boolean => {
  if (/^(the|a|an)\b/i.test(line)) return false;
  if (/\d/.test(line)) return false;
  const words = line.split(/\s+/);
  if (words.length < 2 || words.length > 4) return false;
  if (words.some((word) => TITLE_WORD.test(word))) return false;
  return words.every((word) => /^[A-Z][a-zA-Z.'’-]*$/.test(word) || /^[A-Z]\.$/.test(word) || /^[A-Z]\.[A-Z]\.?$/.test(word));
};

const personNameScore = (line: string): number => {
  if (!looksLikeAuthor(line)) return 0;
  const words = line.split(/\s+/);
  let score = 2;
  if (words.length === 3) score += 1;
  if (words.some((word) => /^[A-Z]\.$/.test(word) || /^[A-Z]\.[A-Z]\.?$/.test(word))) score += 2;
  return score;
};

/** Prefer a complete ISBN-13 over an overlapping ISBN-10. Never slice
 * digits out of an uninterrupted invalid identifier. */
function extractRun(run: string, found: Set<string>): string {
  const groups = run.split(/[ \u00a0-]+/);
  const used = new Set<number>();
  for (const length of [13, 10]) {
    for (let i = 0; i < groups.length; i++) {
      let value = '';
      for (let j = i; j < groups.length && !used.has(j); j++) {
        value += groups[j];
        if (value.length > length) break;
        if (value.length !== length) continue;
        const isbn = validatedCatalogIsbn(value);
        if (isbn) {
          found.add(isbn);
          for (let k = i; k <= j; k++) used.add(k);
        }
        break;
      }
    }
  }
  if (!used.size) return run;
  // A five-digit price supplement after an ISBN is not a title.
  return groups.map((group, i) => used.has(i) || (used.has(i - 1) && /^\d{5}$/.test(group))
    ? '\n' : group).join(' ');
}

/** Keep printed evidence and text extraction in sync. An ISBN splits an
 * OCR line into separate text fragments so a title and by-line can survive. */
function readPrintedSpine(raw: string) {
  const found = new Set<string>();
  const lines: string[] = [];
  for (const line of raw.slice(0, 8000).split(/[\r\n]/)) {
    const chunks = line.split(/\bISBN(?:[- ]?1[03](?!\d))?[:=\s]*/i);
    for (const [index, chunk] of chunks.entries()) {
      const identifiers = new Set<string>();
      const text = chunk.replace(/[0-9][0-9Xx]*(?:[ \u00a0-]+[0-9Xx]+)*/g, run => extractRun(run, identifiers));
      for (const isbn of identifiers) found.add(isbn);
      // An unreadable labelled identifier is not title or author evidence.
      if (index === 0 || identifiers.size) lines.push(...text.split('\n'));
    }
  }
  return { identifiers: [...found], lines };
}

/** Only checksum-valid printed identifiers count as edition evidence.
 * Equivalent ISBN-10/13 representations collapse to a single identity. */
export function directShelfIsbns(raw: string): string[] {
  return readPrintedSpine(raw).identifiers;
}

/** A short or numeric book title is legitimate (e.g. 1984, 1Q84, a
 * single ideograph); reject punctuation-only noise and long numeric junk. */
export const isReadableSpineTitle = (line: string): boolean =>
  /\p{L}/u.test(line) || /^\d{1,8}$/.test(line.trim());

const isNoiseLine = (line: string): boolean => {
  if (!isReadableSpineTitle(line)) return true;
  if (/^(?:by|a novel|a memoir|new york times bestseller|national bestseller|international bestseller|published by .+|copyright .+)$/i.test(line)) return true;
  // OCR often confuses zero and O or one and I in a printed code. Reject
  // the noisy token without repairing it into an edition or a short title.
  const code = line.replace(/[\s-]/g, '');
  if (/^[\dXxOoIlSB]{10,}$/.test(code) && (code.match(/\d/g)?.length ?? 0) >= 7) return true;
  const price = line.replace(/\b(?:price|us|usd|can|cad|gbp|eur|rrp)\b/gi, '');
  return price !== line && /\d/.test(price) && /^[\d\s$£€.,/:-]*$/.test(price);
};

/**
 * Turn one spine's OCR block into a title, author, and ISBN candidate.
 * ISBN parsing reuses the single-spine extractor so checksum rules stay shared.
 */
export function parseSpineText(raw: string): ParsedSpineText {
  const { identifiers, lines: fragments } = readPrintedSpine(raw ?? '');
  const isbn = identifiers.length === 1 ? identifiers[0] : null;
  const lines = fragments
    .map((line) => line.replace(/^[\s.:|–—-]+|[\s.:|–—-]+$/g, ''))
    .filter((line) => !isNoiseLine(line));

  let author = '';
  const byLine = lines.find((line) => /^by\s+/i.test(line));
  if (byLine) {
    author = byLine.replace(/^by\s+/i, '').trim();
  } else {
    const nameLines = lines.filter((line) => looksLikeAuthor(line));
    if (nameLines.length === 1 && lines.length > 1) {
      const other = lines.filter((line) => line !== nameLines[0]).sort((a, b) => b.length - a.length)[0] ?? '';
      const otherWords = other.split(/\s+/).filter(Boolean);
      const nameWords = nameLines[0].split(/\s+/).filter(Boolean);
      const shortTitle = otherWords.length <= 1 || /^\d/.test(other);
      const otherLooksLikeTitle = /^(the|a|an)\b/i.test(other) || otherWords.length > nameWords.length;
      // A digit-bearing fragment is not a title, even when it has more words.
      const numericTitle = /^\d{1,8}$/.test(other.trim());
      if ((numericTitle || !/\d/.test(other)) && (shortTitle || otherLooksLikeTitle || nameLines[0].length <= other.length)) {
        author = nameLines[0];
      }
    } else if (nameLines.length > 1) {
      const ranked = nameLines.slice().sort((a, b) => personNameScore(b) - personNameScore(a) || a.length - b.length);
      if (personNameScore(ranked[0]) > personNameScore(ranked[1]) || ranked[1].length - ranked[0].length >= 3) {
        author = ranked[0];
      }
    }
  }

  const titlePool = lines
    .filter((line) => line !== byLine && line !== author)
    .map((line) => line.replace(/^by\s+/i, '').trim())
    .filter(Boolean);
  let title = titlePool.slice().sort((a, b) => b.length - a.length)[0] ?? '';
  if (!author && title && !/^(the|a|an)\b/i.test(title)) {
    const words = title.split(/\s+/).filter(Boolean);
    for (const count of [4, 3, 2]) {
      if (words.length < count + 2) continue;
      const prefix = words.slice(0, count).join(' ');
      const restWords = words.slice(count);
      if (TITLE_WORD.test(restWords[0] ?? '')) continue;
      if (looksLikeAuthor(prefix) && restWords.length >= 2) {
        author = prefix;
        title = restWords.join(' ');
        break;
      }
    }
  }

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
