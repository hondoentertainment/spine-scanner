import { lookupShelfByTitleAuthor } from './shelfLookup.ts';
import { normalizeCatalogText } from './catalogRanking.ts';
import type { ShelfReviewItem, ShelfMetadataHit } from './types.ts';

export const MAX_REVIEW_MATCHES = 20;

export function canMatchLiveReviewWork(item: ShelfReviewItem): boolean {
  const title = normalizeCatalogText(item.title);
  const author = normalizeCatalogText(item.author);
  return Boolean(item.liveReview && !item.liveReview.userEdited && !item.isbn
    && item.detectionMethod === 'ocr' && item.confidence >= 0.52
    && title && title !== 'unknown title' && author && author !== 'unknown author');
}

/** A review-only batch resolves works, never editions. Updates are applied
 * only to unchanged row objects, so edits/removals during lookup win. */
export async function matchLiveReviewWorks(
  items: ShelfReviewItem[],
  lookup: (title: string, author: string) => Promise<ShelfMetadataHit | null> = lookupShelfByTitleAuthor,
  signal?: AbortSignal,
): Promise<Map<ShelfReviewItem, ShelfReviewItem>> {
  const eligible = items.filter(canMatchLiveReviewWork).slice(0, MAX_REVIEW_MATCHES);
  const matches = new Map<ShelfReviewItem, ShelfReviewItem>();
  let index = 0;
  async function worker() {
    while (!signal?.aborted && index < eligible.length) {
      const item = eligible[index++];
      try {
        const hit = await lookup(item.title, item.author);
        if (!hit || signal?.aborted || hit.match?.level !== 'strong') continue;
        matches.set(item, { ...item, title: hit.title, author: hit.author,
          isbn: '', coverImg: '', pageCount: 0, metadataSource: hit.source,
          detectionMethod: 'text-search', needsReview: true,
          reviewReason: 'Catalog title and author matched. Check the work and scan or choose the physical edition.' });
      } catch { /* Unmatched rows stay unchanged. */ }
    }
  }
  await Promise.all([worker(), worker()]);
  return matches;
}

export function applyLiveReviewMatches(latest: ShelfReviewItem[], matches: Map<ShelfReviewItem, ShelfReviewItem>): ShelfReviewItem[] {
  return latest.map(item => matches.get(item) ?? item);
}
