import type { ShelfCatalogMatch, ShelfMetadataHit } from './types.ts';
import { isValidIsbn, normalizeToIsbn13 } from '../utils/isbnValidation.ts';

export type CatalogSource = 'google_books' | 'open_library';

export interface ShelfCatalogQuery {
  title: string;
  author: string;
}

const MAX_TEXT_LENGTH = 256;
const STRONG_TITLE = 0.88;
const VERIFIED_AUTHOR = 0.92;
const AMBIGUITY_MARGIN = 0.07;

/** Normalize case, typography and Latin accents without discarding other scripts. */
export function normalizeCatalogText(text: string): string {
  return text.slice(0, MAX_TEXT_LENGTH).normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC')
    .toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
}

const known = (text: string, placeholder: string): string => {
  const cleaned = normalizeCatalogText(text);
  return cleaned && cleaned !== placeholder ? cleaned : '';
};

/** Bounded adjacent-transposition edit distance; tolerates common OCR typos. */
function textSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const left = Array.from(a);
  const right = Array.from(b);
  let older = new Uint16Array(right.length + 1);
  let prior = Uint16Array.from({ length: right.length + 1 }, (_, i) => i);
  let row = new Uint16Array(right.length + 1);
  for (let i = 1; i <= left.length; i++) {
    row[0] = i;
    for (let j = 1; j <= right.length; j++) {
      row[j] = Math.min(prior[j] + 1, row[j - 1] + 1, prior[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
        row[j] = Math.min(row[j], older[j - 2] + 1);
      }
    }
    [older, prior, row] = [prior, row, older];
  }
  return 1 - prior[right.length] / Math.max(left.length, right.length);
}

const qualifier = (text: string): string => {
  const cleaned = normalizeCatalogText(text);
  const numbers = cleaned.match(/\b\d+\b/g) ?? [];
  const volumes = [...cleaned.matchAll(/\b(?:vol(?:ume)?|book|part)\s+([ivxlcdm]+|\d+)\b/g)].map((match) => match[1]);
  return JSON.stringify([numbers, volumes]);
};

export function shelfTitleSimilarity(query: string, candidate: string): number {
  const want = known(query, 'unknown title');
  const got = known(candidate, 'unknown title');
  if (!want || !got) return 0;
  if (want === got) return 1;
  // Numbers and numbered volumes are identity evidence, not OCR edit noise.
  if (qualifier(query) !== qualifier(candidate)) return 0;
  const queryParts = query.split(/:|\s[—–]\s/, 2);
  const candidateParts = candidate.split(/:|\s[—–]\s/, 2);
  if (queryParts.length === 1 && candidateParts.length > 1
      && want === normalizeCatalogText(candidateParts[0])) return 0.94;
  if (candidateParts.length === 1 && queryParts.length > 1
      && got === normalizeCatalogText(queryParts[0])) return 0.85;
  // A single changed letter on a short title can be another work.
  if (Array.from(want).length < 6 || Array.from(got).length < 6) return 0;
  const whole = textSimilarity(want, got);
  const wantTokens = want.split(' ').filter(Boolean);
  const gotTokens = got.split(' ').filter(Boolean);
  // Same word count keeps sequels and companions distinct; per-word OCR typos can still agree.
  if (wantTokens.length !== gotTokens.length || wantTokens.length < 2) return whole;
  const tokenScore = wantTokens.reduce((sum, token, index) => sum + textSimilarity(token, gotTokens[index]), 0) / wantTokens.length;
  return Math.max(whole, tokenScore);
}

function singleAuthorSimilarity(want: string, got: string): number {
  const a = want.split(' ');
  const b = got.split(' ');
  if (want === got) return a.length === 1 ? 0.68 : 1;
  if (a.length === 1 || b.length === 1) return a.at(-1) === b.at(-1) ? 0.68 : 0;
  if (a.at(-1) !== b.at(-1) && textSimilarity(a.at(-1) ?? '', b.at(-1) ?? '') < 0.84) return 0;
  // Initials and surname-only reads can rank a suggestion, but do not verify an author.
  if (a[0] !== b[0]) {
    if ((a[0].length === 1 || b[0].length === 1) && a[0][0] === b[0][0]) return 0.86;
    return textSimilarity(a[0], b[0]) >= 0.8 ? 0.82 : 0;
  }
  const leftMiddle = a.slice(1, -1);
  const rightMiddle = b.slice(1, -1);
  if (!leftMiddle.length || !rightMiddle.length) return 0.96;
  if (leftMiddle.length !== rightMiddle.length) return 0.85;
  const compatible = leftMiddle.every((name, index) => {
    const other = rightMiddle[index];
    return name === other || ((name.length === 1 || other.length === 1) && name[0] === other[0]);
  });
  return compatible ? 0.96 : 0;
}

const names = (text: string): string[] => text.split(/[,;]/).map((name) => known(name, 'unknown author')).filter(Boolean);

/** Verify each supplied author; a missing or conflicting author cannot be a strong match. */
export function shelfAuthorSimilarity(query: string, candidate: string): number | null {
  const want = names(query);
  const got = names(candidate);
  if (!want.length) return null;
  if (!got.length) return 0;
  return Math.min(...want.map((name) => Math.max(...got.map((other) => singleAuthorSimilarity(name, other)))));
}

/** Work-level agreement is deliberately distinct from edition/ISBN agreement. */
export function sameCatalogWork(a: ShelfMetadataHit, b: ShelfMetadataHit): boolean {
  const title = known(a.title, 'unknown title');
  return Boolean(title) && title === known(b.title, 'unknown title')
    && (shelfAuthorSimilarity(a.author, b.author) ?? 0) >= VERIFIED_AUTHOR
    && (shelfAuthorSimilarity(b.author, a.author) ?? 0) >= VERIFIED_AUTHOR;
}

export function validatedCatalogIsbn(value: string): string {
  const cleaned = value.replace(/[-\s]/g, '').toUpperCase();
  if (!isValidIsbn(cleaned) || /^0+$/.test(cleaned) || (cleaned.length === 13 && !/^(978|979)/.test(cleaned))) return '';
  return normalizeToIsbn13(cleaned);
}

/** Ranking scores are heuristics, not calibrated probabilities or edition confirmation. */
export function rankShelfCatalogMatches(query: ShelfCatalogQuery, candidates: ShelfMetadataHit[]): ShelfMetadataHit[] {
  const ranked = candidates.map((candidate) => {
    const titleScore = shelfTitleSimilarity(query.title, candidate.title);
    const authorScore = shelfAuthorSimilarity(query.author, candidate.author);
    const sources = [...new Set(candidates.filter((other) => sameCatalogWork(candidate, other))
      .map((hit) => hit.source).filter((source): source is CatalogSource => source === 'google_books' || source === 'open_library'))];
    if ((candidate.source === 'google_books' || candidate.source === 'open_library') && !sources.includes(candidate.source)) sources.push(candidate.source);
    const base = authorScore === null ? titleScore * 0.92 : titleScore * 0.75 + authorScore * 0.25;
    const score = Math.min(1, base + (sources.length > 1 ? 0.03 : 0));
    const titleFloor = (authorScore ?? 0) >= VERIFIED_AUTHOR ? 0.64 : STRONG_TITLE;
    const strong = titleScore >= titleFloor && (authorScore ?? 0) >= VERIFIED_AUTHOR && score >= 0.78;
    const level: ShelfCatalogMatch['level'] = strong ? 'strong'
      : titleScore >= 0.70 && (authorScore === null || authorScore >= 0.65) ? 'possible' : 'weak';
    return { ...candidate, isbn: validatedCatalogIsbn(candidate.isbn), match: { score, titleScore, authorScore, sources, level } };
  }).sort((a, b) => b.match.score - a.match.score || Number(Boolean(b.isbn)) - Number(Boolean(a.isbn)));
  return ranked;
}

/** No verified author, weak title, or competing credible works: keep the OCR/manual entry. */
export function chooseShelfCatalogWork(ranked: ShelfMetadataHit[]): ShelfMetadataHit | null {
  const top = ranked[0];
  if (top?.match?.level !== 'strong') return null;
  const near = ranked.filter((hit) => hit.match
    && top.match!.score - hit.match.score < AMBIGUITY_MARGIN
    && hit.match.titleScore >= 0.64 && (hit.match.authorScore ?? 0) >= 0.80);
  // Check pairwise: an initial omitted in one record must not bridge two
  // contradictory author identities into one work.
  if (near.some((hit, index) => near.slice(index + 1).some((other) => !sameCatalogWork(hit, other)))) return null;
  // Text recognition can establish a work, never which edition is in a photo.
  return { ...top, isbn: '', pageCount: 0, thumbnail: '' };
}

/** Keep different editions available for deliberate review; collapse equivalent ISBNs only when work agrees. */
export function distinctShelfCatalogMatches(ranked: ShelfMetadataHit[], limit = 5): ShelfMetadataHit[] {
  const result: ShelfMetadataHit[] = [];
  for (const hit of ranked) {
    if (result.some((prior) => {
      const exactIdentity = normalizeCatalogText(prior.title) === normalizeCatalogText(hit.title)
        && normalizeCatalogText(prior.author) === normalizeCatalogText(hit.author);
      return (exactIdentity || sameCatalogWork(prior, hit))
        && validatedCatalogIsbn(prior.isbn) === validatedCatalogIsbn(hit.isbn);
    })) continue;
    result.push(hit);
    if (result.length >= limit) break;
  }
  return result;
}
