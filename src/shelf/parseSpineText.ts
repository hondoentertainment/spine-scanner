import { extractIsbnCandidates } from '../utils/ocr.ts';
import { isValidIsbn } from '../utils/isbnValidation.ts';

export interface ParsedSpineText {
  title: string;
  author: string;
  isbn: string | null;
  confidence: number;
}

const FIRST_NAMES = [
  'OCTAVIA', 'FRANK', 'URSULA', 'GEORGE', 'ALDOUS', 'JANE', 'WILLIAM', 'ISAAC',
  'TONI', 'HARPER', 'RAY', 'MARGARET', 'DAN', 'ORSON', 'DOUGLAS', 'KURT',
  'VICTOR', 'GABRIEL', 'MILAN', 'UMBERTO', 'FYODOR', 'LEO',
];

const looksLikeAuthor = (line: string): boolean => {
  if (/^(the|a|an)\b/i.test(line)) return false;
  const words = line.split(/\s+/);
  if (words.length < 2 || words.length > 4) return false;
  const titleCase = words.every((word) => /^[A-Z][a-zA-Z.'’-]*$/.test(word) || /^[A-Z]\.$/.test(word));
  const allCapsName = words.length <= 3 && words.every((word) => /^[A-Z][A-Z.'’-]*$/.test(word) || /^[A-Z]\.$/.test(word));
  return titleCase || allCapsName;
};

const isIsbnLine = (line: string, isbn: string | null): boolean => {
  if (/^isbn\b/i.test(line)) return true;
  const digits = line.replace(/[^0-9Xx]/g, '');
  if (isbn && digits.includes(isbn)) return true;
  return digits.length >= 10 && digits.length <= 13 && digits.length / Math.max(line.replace(/\s/g, '').length, 1) > 0.6;
};

const splitFusedAuthor = (value: string, allowRepair: boolean): string => {
  if (!allowRepair) return value;
  const compact = value.replace(/\s+/g, '');
  if (compact.length < 8 || /\s/.test(value.trim())) return value;
  if (compact !== compact.toUpperCase()) return value;
  const upper = compact.toUpperCase();
  for (const first of FIRST_NAMES) {
    if (first.length < 3) continue;
    if (upper.startsWith(first) && upper.length >= first.length + 4) {
      const rest = compact.slice(first.length);
      const prettyFirst = first[0] + first.slice(1).toLowerCase();
      const prettyRest = rest[0].toUpperCase() + rest.slice(1).toLowerCase();
      return `${prettyFirst} ${prettyRest}`;
    }
  }
  return value;
};

const splitAuthorTitleLine = (line: string): { title: string; author: string } | null => {
  const words = line.trim().split(/\s+/);
  if (words.length < 3) return null;
  const first = words[0].replace(/[^A-Za-z]/g, '').toUpperCase();
  if (!FIRST_NAMES.includes(first)) return null;
  for (let authorWords = 2; authorWords <= 3 && authorWords < words.length; authorWords++) {
    const author = words.slice(0, authorWords).join(' ');
    const title = words.slice(authorWords).join(' ');
    if (looksLikeAuthor(author) && title.length >= 3) {
      return { title, author };
    }
  }
  return null;
};

/**
 * Turn one spine's OCR block into a title, author, and ISBN candidate.
 * ISBN parsing reuses the single-spine extractor so checksum rules stay shared.
 */
export function parseSpineText(raw: string): ParsedSpineText {
  const text = (raw ?? '').replace(/\r/g, '\n');
  const isbn = extractIsbnCandidates(text).find((candidate) => isValidIsbn(candidate)) ?? null;
  const rawLines = text
    .split('\n')
    .map((line) => line.trim().replace(/\bF\s+Oundation\b/i, 'Foundation').replace(/\bOune\b/g, 'Dune'))
    .filter(Boolean)
    .filter((line) => !isIsbnLine(line, isbn));
  const allowFusedRepair = rawLines.length > 1;
  const lines = rawLines.map((line) => splitFusedAuthor(line, allowFusedRepair));

  let author = '';
  let forcedTitle = '';
  const byLine = lines.find((line) => /^by\s+/i.test(line));
  if (byLine) {
    author = byLine.replace(/^by\s+/i, '').trim();
  } else {
    const nameLines = lines.filter((line) => looksLikeAuthor(line));
    if (nameLines.length === 1 && lines.length > 1) {
      author = nameLines[0];
    } else if (nameLines.length > 1) {
      author = nameLines.slice().sort((a, b) => a.length - b.length)[0];
    }
  }

  if (!author && lines.length === 1) {
    const split = splitAuthorTitleLine(lines[0]);
    if (split) {
      author = split.author;
      forcedTitle = split.title;
    }
  }

  const titlePool = lines
    .filter((line) => line !== byLine && line !== author)
    .map((line) => line.replace(/^by\s+/i, '').trim())
    .filter(Boolean);
  const titled = titlePool.filter((line) => !looksLikeAuthor(line) || /^(the|a|an)\b/i.test(line));
  const title = forcedTitle
    || (titled.slice().sort((a, b) => b.length - a.length)[0]
      ?? titlePool.slice().sort((a, b) => b.length - a.length)[0]
      ?? '');

  let confidence = 0.3;
  if (title) confidence += 0.3;
  if (author) confidence += 0.15;
  if (isbn) confidence += 0.25;

  return {
    title: title || 'Unknown Title',
    author: author || 'Unknown Author',
    isbn,
    confidence: Math.min(0.95, confidence),
  };
}
