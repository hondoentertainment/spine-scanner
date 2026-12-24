import type { ParsedSpineText } from './parseSpineText.ts';
import type { ShelfMetadataHit } from './types.ts';

export interface LiveMatchResult {
  title: string;
  author: string;
  isbn: string;
  confidence: number;
  catalogConfirmed: boolean;
  hit: ShelfMetadataHit | null;
  reason: string;
}

const COMPANION_RE = /\b(sparknotes|cliffsnotes|study guide|summary|summaries|companion|analysis|secrets of|notes on|workbook|quiz)\b/i;

export function normalizeMatchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isCompanionTitle(title: string): boolean {
  return COMPANION_RE.test(title);
}

const tokenSet = (value: string): Set<string> => new Set(normalizeMatchText(value).split(' ').filter(Boolean));

const levenshtein = (a: string, b: string): number => {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = rows[0];
    rows[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const current = rows[i];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i] = Math.min(rows[i] + 1, rows[i - 1] + 1, prev + cost);
      prev = current;
    }
  }
  return rows[a.length] ?? Math.max(a.length, b.length);
};

export function titleSimilarity(a: string, b: string): number {
  const left = normalizeMatchText(a);
  const right = normalizeMatchText(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  const aTokens = tokenSet(a);
  const bTokens = tokenSet(b);
  const leftSubset = [...aTokens].every((token) => bTokens.has(token));
  const rightSubset = [...bTokens].every((token) => aTokens.has(token));
  const lengthRatio = Math.min(left.length, right.length) / Math.max(left.length, right.length);
  if ((leftSubset || rightSubset) && aTokens.size !== bTokens.size && lengthRatio >= 0.6) {
    return Math.min(0.55, Math.min(aTokens.size, bTokens.size) / Math.max(aTokens.size, bTokens.size));
  }
  const compactLeft = left.replace(/\s/g, '');
  const compactRight = right.replace(/\s/g, '');
  if (compactLeft.length > 3 && compactRight.length > 3) {
    const dist = levenshtein(compactLeft, compactRight);
    const edit = 1 - dist / Math.max(compactLeft.length, compactRight.length);
    if (edit >= 0.68 && Math.min(compactLeft.length, compactRight.length) / Math.max(compactLeft.length, compactRight.length) >= 0.75) {
      return edit;
    }
    const [hay, needle] = compactLeft.length >= compactRight.length
      ? [compactLeft, compactRight]
      : [compactRight, compactLeft];
    if (needle.length >= 5 && hay.length >= needle.length * 2.4) {
      let best = 0;
      for (let i = 0; i <= hay.length - needle.length; i++) {
        const window = hay.slice(i, i + needle.length);
        const windowEdit = 1 - levenshtein(window, needle) / needle.length;
        if (windowEdit > best) best = windowEdit;
      }
      if (best >= 0.68) return best;
    }
  }
  if (left.length > 3 && right.length > 3) {
    const dist = levenshtein(left, right);
    const edit = 1 - dist / Math.max(left.length, right.length);
    if (edit >= 0.68) return edit;
  }
  let overlap = 0;
  for (const token of aTokens) if (bTokens.has(token)) overlap++;
  const union = new Set([...aTokens, ...bTokens]).size || 1;
  return overlap / union;
}

export function authorSimilarity(a: string, b: string): number {
  const left = normalizeMatchText(a);
  const right = normalizeMatchText(b);
  if (!left || !right || left === 'unknown author' || right === 'unknown author') return 0;
  if (left === right) return 1;
  if (left.replace(/\s/g, '') === right.replace(/\s/g, '')) return 0.96;
  return titleSimilarity(a, b);
}

export function scoreCatalogHit(
  parsed: Pick<ParsedSpineText, 'title' | 'author' | 'isbn'>,
  hit: ShelfMetadataHit,
): number {
  if (isCompanionTitle(hit.title) && !isCompanionTitle(parsed.title)) return 0;
  const titleScore = titleSimilarity(parsed.title, hit.title);
  const authorScore = parsed.author && parsed.author !== 'Unknown Author'
    ? authorSimilarity(parsed.author, hit.author)
    : 0.4;
  const isbnScore = parsed.isbn && hit.isbn && parsed.isbn.replace(/[^0-9X]/gi, '') === hit.isbn.replace(/[^0-9X]/gi, '')
    ? 1
    : 0;
  if (titleScore < 0.62 && isbnScore === 0) return titleScore * 0.4;
  return titleScore * 0.7 + authorScore * 0.25 + isbnScore * 0.05;
}

/**
 * Decide whether a catalog hit is the same book the spine named.
 * Companion editions, sequels, and subset titles lose unless the spine asked for them.
 */
export function liveMatch(
  parsed: ParsedSpineText,
  hit: ShelfMetadataHit | null,
): LiveMatchResult {
  if (!hit) {
    return {
      title: parsed.title,
      author: parsed.author,
      isbn: parsed.isbn ?? '',
      confidence: parsed.confidence,
      catalogConfirmed: false,
      hit: null,
      reason: 'no-catalog-hit',
    };
  }
  const score = scoreCatalogHit(parsed, hit);
  const blob = `${parsed.title} ${parsed.author}`;
  const titleScore = Math.max(
    titleSimilarity(parsed.title, hit.title),
    titleSimilarity(blob, hit.title),
  );
  const exactTitle = normalizeMatchText(parsed.title) === normalizeMatchText(hit.title);
  const confirmed = (exactTitle || score >= 0.68 || titleScore >= 0.72) && !isCompanionTitle(hit.title)
    && titleSimilarity(parsed.title, hit.title) >= 0.55;
  return {
    title: confirmed ? hit.title : parsed.title,
    author: confirmed ? hit.author : parsed.author,
    isbn: confirmed ? (hit.isbn || parsed.isbn || '') : (parsed.isbn ?? ''),
    confidence: confirmed ? Math.min(0.97, Math.max(parsed.confidence, score)) : parsed.confidence * 0.8,
    catalogConfirmed: confirmed,
    hit: confirmed ? hit : null,
    reason: confirmed ? 'catalog-confirmed' : 'catalog-rejected',
  };
}

export function pickBestCatalogHit(
  parsed: ParsedSpineText,
  hits: ShelfMetadataHit[],
): ShelfMetadataHit | null {
  const query = normalizeMatchText(`${parsed.title} ${parsed.author === 'Unknown Author' ? '' : parsed.author}`);
  const queryTokens = query.split(' ').filter(Boolean);
  const fuzzyContains = (title: string): boolean => {
    const titleTokens = normalizeMatchText(title).split(' ').filter((token) => token.length >= 3 && !['the', 'and', 'of'].includes(token));
    if (titleTokens.length === 0) return ` ${query} `.includes(` ${normalizeMatchText(title)} `);
    return titleTokens.every((token) => queryTokens.some((candidate) => (
      candidate === token || (token.length >= 4 && candidate.length >= 4 && 1 - levenshtein(candidate, token) / Math.max(candidate.length, token.length) >= 0.75)
    )));
  };
  const contained = hits
    .filter((hit) => !isCompanionTitle(hit.title) && (
      ` ${query} `.includes(` ${normalizeMatchText(hit.title)} `) || fuzzyContains(hit.title)
    ))
    .sort((a, b) => normalizeMatchText(b.title).length - normalizeMatchText(a.title).length);
  if (contained[0]) return contained[0];

  let best: ShelfMetadataHit | null = null;
  let bestScore = 0;
  for (const hit of hits) {
    const exact = normalizeMatchText(parsed.title) === normalizeMatchText(hit.title) ? 0.2 : 0;
    const score = scoreCatalogHit(parsed, hit) + exact;
    if (score > bestScore) {
      best = hit;
      bestScore = score;
    }
  }
  return bestScore >= 0.68 ? best : null;
}
