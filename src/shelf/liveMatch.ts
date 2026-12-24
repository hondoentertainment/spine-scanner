import type { ShelfMetadataHit } from './types.ts';

const STOPWORDS = new Set([
  'a', 'an', 'the', 'of', 'and', 'or', 'to', 'in', 'on', 'for', 'by', 'with',
]);

export const compactLiveText = (value: string): string => (
  value.toLowerCase().replace(/[^a-z0-9]+/g, '')
);

export const liveTokens = (value: string): string[] => (
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token))
);

const tokenAgrees = (token: string, ocrTokens: string[], compactOcr: string): boolean => {
  if (compactOcr.includes(token)) return true;
  return ocrTokens.some((ocr) => (
    ocr === token
    || (token.length >= 5 && ocr.length >= 5 && (ocr.startsWith(token) || token.startsWith(ocr)))
  ));
};

const STUDY_GUIDE = /sparknotes|cliffsnotes|study guide|summary and analysis|workbook/i;

const primaryAuthorTokens = (author: string): string[] => (
  liveTokens(author.split(/,| and /i)[0] ?? author)
);

export interface LiveMatchScore {
  ok: boolean;
  score: number;
  titleCoverage: number;
  extraTitleTokens: number;
}

/**
 * A catalog hit is usable only when the spine text actually supports it.
 * Extra title words that never appeared on the spine are treated as a different book.
 */
export function scoreLiveCatalogHit(
  hit: Pick<ShelfMetadataHit, 'title' | 'author'>,
  ocrText: string,
  parsed?: { title?: string; author?: string },
): LiveMatchScore {
  const parsedAuthor = parsed?.author && !/^unknown author$/i.test(parsed.author) ? parsed.author : '';
  const evidence = [ocrText, parsed?.title, parsedAuthor].filter(Boolean).join(' ');
  const compactOcr = compactLiveText(evidence);
  const ocrTokens = liveTokens(evidence);
  const titleTokens = liveTokens(hit.title);
  if (titleTokens.length === 0 || compactOcr.length < 3) {
    return { ok: false, score: 0, titleCoverage: 0, extraTitleTokens: titleTokens.length };
  }

  const matchedTitle = titleTokens.filter((token) => tokenAgrees(token, ocrTokens, compactOcr));
  const titleCoverage = matchedTitle.length / titleTokens.length;
  const extraTitleTokens = titleTokens.length - matchedTitle.length;
  const compactTitle = compactLiveText(hit.title);
  const titleContained = compactTitle.length >= 3 && (
    compactOcr.includes(compactTitle)
    || titleTokens.every((token) => compactOcr.includes(token) || tokenAgrees(token, ocrTokens, compactOcr))
  );

  const authorTokens = liveTokens(hit.author).filter((token) => token !== 'unknown' && token !== 'author');
  const matchedAuthor = authorTokens.filter((token) => tokenAgrees(token, ocrTokens, compactOcr));
  const authorCoverage = authorTokens.length === 0 ? 0 : matchedAuthor.length / authorTokens.length;
  const leadAuthor = primaryAuthorTokens(hit.author);
  const leadAuthorCoverage = leadAuthor.length === 0
    ? 0
    : leadAuthor.filter((token) => tokenAgrees(token, ocrTokens, compactOcr)).length / leadAuthor.length;

  const distinctiveTitle = titleTokens.some((token) => token.length >= 4) || titleTokens.length >= 2;
  const extraAuthorTokens = authorTokens.length - matchedAuthor.length;
  const ocrHasAuthorEvidence = leadAuthor.some((token) => tokenAgrees(token, ocrTokens, compactOcr))
    || authorTokens.some((token) => tokenAgrees(token, ocrTokens, compactOcr));
  const studyGuide = STUDY_GUIDE.test(`${hit.title} ${hit.author}`) && !STUDY_GUIDE.test(evidence);
  const leadAuthorCompact = compactLiveText(leadAuthor.join(' '));
  const ocrTitleTokens = ocrTokens.filter((token) => {
    if (authorTokens.some((authorToken) => (
      tokenAgrees(authorToken, [token], token) || token.includes(authorToken) || authorToken.includes(token)
    ))) return false;
    if (leadAuthor.length > 0 && leadAuthor.every((authorToken) => token.includes(authorToken))) return false;
    if (leadAuthorCompact.length >= 4 && (token.includes(leadAuthorCompact) || leadAuthorCompact.includes(token))) {
      return false;
    }
    return token !== 'unknown' && token !== 'author';
  });
  const unmatchedOcrTitleTokens = ocrTitleTokens.filter((token) => (
    token.length >= 4
    && !titleTokens.some((titleToken) => tokenAgrees(titleToken, [token], token) || token.includes(titleToken) || titleToken.includes(token))
    && !compactTitle.includes(token)
  ));
  const ocrTitleCoverage = ocrTitleTokens.length === 0
    ? titleCoverage
    : (ocrTitleTokens.length - unmatchedOcrTitleTokens.length) / ocrTitleTokens.length;
  const leftoverAfterTitle = ocrTokens.filter((token) => (
    token !== 'unknown'
    && token !== 'author'
    && !titleTokens.some((titleToken) => tokenAgrees(titleToken, [token], token) || token.includes(titleToken))
  ));
  const ok = distinctiveTitle
    && extraTitleTokens === 0
    && unmatchedOcrTitleTokens.length === 0
    && !studyGuide
    && (titleCoverage >= 0.99 || titleContained)
    && (
      authorTokens.length === 0
      || (ocrHasAuthorEvidence && leadAuthorCoverage >= 0.5)
      || (!ocrHasAuthorEvidence && leftoverAfterTitle.length === 0 && titleContained)
    );

  const score = titleCoverage * 0.4
    + ocrTitleCoverage * 0.25
    + leadAuthorCoverage * 0.2
    + authorCoverage * 0.1
    + (titleContained ? 0.05 : 0)
    - extraAuthorTokens * 0.04;
  return { ok, score, titleCoverage, extraTitleTokens };
}

export function pickVerifiedLiveHit(
  hits: ShelfMetadataHit[],
  ocrText: string,
  parsed?: { title?: string; author?: string },
): ShelfMetadataHit | null {
  let best: { hit: ShelfMetadataHit; score: number } | null = null;
  for (const hit of hits) {
    const scored = scoreLiveCatalogHit(hit, ocrText, parsed);
    if (!scored.ok) continue;
    if (!best || scored.score > best.score) best = { hit, score: scored.score };
  }
  return best?.hit ?? null;
}

/** Keep the catalog title, but drop contributor names that never appeared on the spine. */
export function canonicalizeLiveHit(
  hit: ShelfMetadataHit,
  ocrText: string,
): ShelfMetadataHit {
  const compactOcr = compactLiveText(ocrText);
  const ocrTokens = liveTokens(ocrText);
  const authors = hit.author.split(',').map((part) => part.trim()).filter(Boolean);
  const kept = authors.filter((name) => {
    if (STUDY_GUIDE.test(name)) return false;
    const tokens = liveTokens(name);
    return tokens.length > 0 && tokens.every((token) => tokenAgrees(token, ocrTokens, compactOcr));
  });
  return {
    ...hit,
    author: (kept.length > 0 ? kept : authors.slice(0, 1)).join(', ') || hit.author,
  };
}

export function isUsableLiveTitle(title: string): boolean {
  const tokens = liveTokens(title);
  const letters = title.replace(/[^a-zA-Z]/g, '');
  return letters.length >= 3 && tokens.length >= 1;
}
