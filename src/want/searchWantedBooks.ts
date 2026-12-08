import { editionKey } from '../recommendations/rank.ts';
import { searchGoogleBooks, searchOpenLibrary } from '../recommendations/sources.ts';
import type { CatalogCandidate } from '../recommendations/types.ts';

function sameBook(left: CatalogCandidate, right: CatalogCandidate): boolean {
  if (left.isbn && right.isbn && left.isbn === right.isbn) return true;
  const leftEdition = editionKey(left.title, left.author);
  return Boolean(leftEdition) && leftEdition === editionKey(right.title, right.author);
}

function prefer(current: CatalogCandidate, next: CatalogCandidate): CatalogCandidate {
  if (!current.isbn && next.isbn) return next;
  if (!current.coverImg && next.coverImg) return { ...current, coverImg: next.coverImg };
  return current;
}

export function mergeCatalogHits(groups: CatalogCandidate[][]): CatalogCandidate[] {
  const merged: CatalogCandidate[] = [];
  for (const group of groups) {
    for (const hit of group) {
      if (!hit.title.trim() || !hit.author.trim()) continue;
      const existing = merged.find((item) => sameBook(item, hit));
      if (!existing) {
        merged.push(hit);
        continue;
      }
      const index = merged.indexOf(existing);
      merged[index] = prefer(existing, hit);
    }
  }
  return merged.slice(0, 8);
}

/** Title search for books the reader does not own yet. Open Library and Google Books. */
export async function searchBooksToWant(query: string, fetchImpl: typeof fetch = fetch): Promise<CatalogCandidate[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const [openLibrary, google] = await Promise.all([
    searchOpenLibrary({ q: trimmed, limit: '8' }, fetchImpl),
    searchGoogleBooks(trimmed, fetchImpl),
  ]);
  return mergeCatalogHits([
    openLibrary.ok ? openLibrary.value : [],
    google.ok ? google.value : [],
  ]);
}
