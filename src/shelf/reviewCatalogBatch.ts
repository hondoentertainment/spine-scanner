import { lookupShelfByIsbn, lookupShelfByTitleAuthor } from './shelfLookup.ts';
import { normalizeCatalogText, shelfAuthorSimilarity, shelfTitleSimilarity, validatedCatalogIsbn } from './catalogRanking.ts';
import type { ShelfReviewItem, ShelfMetadataHit } from './types.ts';

export const MAX_REVIEW_MATCHES = 20;
export const REVIEW_BATCH_TIMEOUT_MS = 15_000;

function known(value: string, placeholder: string): boolean {
  const text = normalizeCatalogText(value);
  return Boolean(text && text !== placeholder);
}

export function canMatchLiveReviewWork(item: ShelfReviewItem): boolean {
  if (!item.liveReview || item.liveReview.userEdited || item.metadataSource !== 'manual'
      || item.detectionMethod !== 'ocr' || !(item.confidence >= 0.52)) return false;
  if (item.isbn) {
    const isbn = validatedCatalogIsbn(item.isbn);
    return Boolean(isbn && item.liveReview.sourceKey === `isbn:${isbn}`);
  }
  return known(item.title, 'unknown title') && known(item.author, 'unknown author');
}

/** Only the literal edition can supply cover and page count. Abstain when
 * existing text contradicts the catalog, even for a checksum-valid read. */
function matchEdition(item: ShelfReviewItem, isbn: string, hit: ShelfMetadataHit): ShelfReviewItem | null {
  if (hit.source === 'manual' || validatedCatalogIsbn(hit.isbn) !== isbn || !known(hit.title, 'unknown title')) return null;
  const hasTitle = known(item.title, 'unknown title');
  const hasAuthor = known(item.author, 'unknown author');
  if (hasTitle && shelfTitleSimilarity(item.title, hit.title) < 0.88) return null;
  if (hasAuthor && known(hit.author, 'unknown author')
      && normalizeCatalogText(item.author) !== normalizeCatalogText(hit.author)
      && (shelfAuthorSimilarity(item.author, hit.author) ?? 0) < 0.92) return null;
  return {
    ...item,
    title: hasTitle ? item.title : hit.title.trim(),
    author: hasAuthor || !known(hit.author, 'unknown author') ? item.author : hit.author.trim(),
    pageCount: item.pageCount || (Number.isSafeInteger(hit.pageCount) && hit.pageCount > 0 ? hit.pageCount : 0),
    coverImg: item.coverImg || hit.thumbnail,
    metadataSource: hit.source,
    needsReview: true,
    reviewReason: 'Catalog ISBN matched. Check the book and edition before adding.',
  };
}

/** Text-only matches resolve works. Only printed ISBNs can resolve editions.
 * Updates apply to unchanged row objects, so edits/removals during lookup win. */
export async function matchLiveReviewWorks(
  items: ShelfReviewItem[],
  lookup: (title: string, author: string) => Promise<ShelfMetadataHit | null> = lookupShelfByTitleAuthor,
  signal?: AbortSignal,
  lookupByIsbn: (isbn: string) => Promise<ShelfMetadataHit | null> = lookupShelfByIsbn,
): Promise<Map<ShelfReviewItem, ShelfReviewItem>> {
  const eligible = items.filter(canMatchLiveReviewWork).slice(0, MAX_REVIEW_MATCHES);
  const matches = new Map<ShelfReviewItem, ShelfReviewItem>();
  if (!eligible.length || signal?.aborted) return matches;
  // Providers may outlive this review. Release the UI on cancellation or a
  // single batch deadline, and prevent late responses from changing results.
  const batch = new AbortController();
  const stop = () => batch.abort();
  const interrupted = new Promise<void>((resolve) => {
    batch.signal.addEventListener('abort', () => resolve(), { once: true });
  });
  const timer = setTimeout(stop, REVIEW_BATCH_TIMEOUT_MS);
  signal?.addEventListener('abort', stop, { once: true });
  let index = 0;
  async function worker() {
    while (!batch.signal.aborted && index < eligible.length) {
      const item = eligible[index++];
      try {
        if (item.isbn) {
          const isbn = validatedCatalogIsbn(item.isbn);
          const hit = await lookupByIsbn(isbn);
          if (!hit || batch.signal.aborted) continue;
          const matched = matchEdition(item, isbn, hit);
          if (matched) matches.set(item, matched);
          continue;
        }
        const hit = await lookup(item.title, item.author);
        if (!hit || batch.signal.aborted || hit.match?.level !== 'strong') continue;
        matches.set(item, { ...item, title: hit.title, author: hit.author,
          isbn: '', coverImg: '', pageCount: 0, metadataSource: hit.source,
          detectionMethod: 'text-search', needsReview: true,
          reviewReason: 'Catalog title and author matched. Check the work and scan or choose the physical edition.' });
      } catch { /* Unmatched rows stay unchanged. */ }
    }
  }
  try {
    await Promise.race([interrupted, Promise.all([worker(), worker()])]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
  return matches;
}

export function applyLiveReviewMatches(latest: ShelfReviewItem[], matches: Map<ShelfReviewItem, ShelfReviewItem>): ShelfReviewItem[] {
  return latest.map(item => matches.get(item) ?? item);
}
