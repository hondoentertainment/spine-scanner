import { fetchBookMetadata, type IsbnLookupResult as BookMetadata } from '../../packages/shared/src/fetchBookMetadata.ts';
import {
  chooseShelfCatalogWork,
  distinctShelfCatalogMatches,
  normalizeCatalogText,
  rankShelfCatalogMatches,
  validatedCatalogIsbn,
  type ShelfCatalogQuery,
} from './catalogRanking.ts';
import type { ShelfMetadataHit } from './types.ts';

const CATALOG_LIMIT = 5;
const QUERY_LIMIT = 256;
const REQUEST_TIMEOUT_MS = 8000;
const UNKNOWN_TITLE = 'unknown title';
const UNKNOWN_AUTHOR = 'unknown author';

export function bookMetadataToHit(meta: BookMetadata | null): ShelfMetadataHit | null {
  if (!meta) return null;
  return {
    title: meta.title || 'Unknown Title',
    author: meta.authors.filter(Boolean).join(', ') || 'Unknown Author',
    pageCount: meta.pageCount || 0,
    thumbnail: meta.thumbnail || '',
    isbn: meta.isbn || '',
    source: meta.source,
  };
}

/** ISBN lookup through the existing Google Books + Open Library pipeline. */
export async function lookupShelfByIsbn(isbn: string): Promise<ShelfMetadataHit | null> {
  try {
    const requested = validatedCatalogIsbn(isbn);
    if (!requested) return null;
    const hit = bookMetadataToHit(await fetchBookMetadata(requested, true));
    return hit && validatedCatalogIsbn(hit.isbn) === requested ? hit : null;
  } catch {
    return null;
  }
}

type JsonRecord = Record<string, unknown>;
const record = (value: unknown): JsonRecord => value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const positiveNumber = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
const author = (values: unknown): string => list(values).map(text).filter(Boolean).join(', ') || 'Unknown Author';

/** Open Library search returns work-level lists of editions. Never choose an
 * arbitrary edition; ISBN-10/13 equivalents count as a single identifier. */
function uniqueIsbn(values: unknown[]): string {
  const valid = [...new Set(values.map(text).map(validatedCatalogIsbn).filter(Boolean))];
  return valid.length === 1 ? valid[0] : '';
}

function hitFromGoogleInfo(raw: unknown): ShelfMetadataHit | null {
  const info = record(raw);
  const title = text(info.title);
  if (!title) return null;
  const isbn = uniqueIsbn(list(info.industryIdentifiers).map(record)
    .filter((id) => id.type === 'ISBN_13' || id.type === 'ISBN_10').map((id) => id.identifier));
  return {
    title,
    author: author(info.authors),
    pageCount: isbn ? positiveNumber(info.pageCount) : 0,
    thumbnail: text(record(info.imageLinks).thumbnail),
    isbn,
    source: 'google_books',
  };
}

function hitFromOpenLibraryDoc(raw: unknown): ShelfMetadataHit | null {
  const doc = record(raw);
  const title = text(doc.title);
  if (!title) return null;
  const isbn = uniqueIsbn(list(doc.isbn));
  const cover = positiveNumber(doc.cover_i);
  return {
    title,
    author: author(doc.author_name),
    // Median pages and work covers are not proof of the exact physical edition.
    pageCount: 0,
    thumbnail: cover ? `https://covers.openlibrary.org/b/id/${cover}-M.jpg` : '',
    isbn,
    source: 'open_library',
  };
}

/** Bound each provider independently, including response decoding. A slow or
 * failed provider cannot hold the other provider's results indefinitely. */
async function fetchCatalog(
  url: string,
  fetchImpl: typeof fetch,
  parse: (data: JsonRecord) => ShelfMetadataHit[],
): Promise<ShelfMetadataHit[]> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<ShelfMetadataHit[]>((resolve) => {
    timer = setTimeout(() => { controller.abort(); resolve([]); }, REQUEST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      (async () => {
        const response = await fetchImpl(url, { signal: controller.signal });
        if (!response.ok) return [];
        return parse(record(await response.json())).slice(0, CATALOG_LIMIT);
      })().catch(() => []),
      timeout,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

const cleanTitle = (value: string): string => normalizeCatalogText(value) === UNKNOWN_TITLE ? '' : value.trim().slice(0, QUERY_LIMIT);
const cleanAuthor = (value: string): string => normalizeCatalogText(value) === UNKNOWN_AUTHOR ? '' : value.trim().slice(0, QUERY_LIMIT);

async function fetchShelfCandidates(query: string, fetchImpl: typeof fetch): Promise<ShelfMetadataHit[]> {
  // Broader bounded queries accommodate imperfect OCR. Selection is controlled
  // by local title and author verification, never API result order.
  const clean = query.trim().slice(0, QUERY_LIMIT * 2);
  if (clean.length < 2) return [];
  const [google, openLibrary] = await Promise.all([
    fetchCatalog(
      `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(clean)}&maxResults=${CATALOG_LIMIT}&printType=books`,
      fetchImpl,
      (data) => list(data.items).slice(0, CATALOG_LIMIT).map((item) => hitFromGoogleInfo(record(item).volumeInfo))
        .filter((hit): hit is ShelfMetadataHit => hit !== null),
    ),
    fetchCatalog(
      `https://openlibrary.org/search.json?${new URLSearchParams({ q: clean, limit: String(CATALOG_LIMIT), fields: 'title,author_name,isbn,cover_i' }).toString()}`,
      fetchImpl,
      (data) => list(data.docs).slice(0, CATALOG_LIMIT).map(hitFromOpenLibraryDoc)
        .filter((hit): hit is ShelfMetadataHit => hit !== null),
    ),
  ]);
  return [...google, ...openLibrary];
}

/** Title search may enrich a verified work, never invent a photographed ISBN.
 * Ambiguous, weak and offline reads retain the original OCR/manual fields. */
export async function lookupShelfByTitleAuthor(
  title: string,
  authorName: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ShelfMetadataHit | null> {
  const query = { title: cleanTitle(title), author: cleanAuthor(authorName) };
  if (query.title.length < 2 || !query.author) return null;
  const candidates = await fetchShelfCandidates(`${query.title} ${query.author}`, fetchImpl);
  return chooseShelfCatalogWork(rankShelfCatalogMatches(query, candidates));
}

const SPLIT_TITLE_WORD = /^(the|a|an|and|of|to|in|on|for)$/i;

/** When OCR leaves author and title on one line, try a catalog-confirmed split.
 * A split is used only after the catalog verifies the work. */
export async function lookupShelfFromSpineText(
  raw: string,
  title: string,
  authorName: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ShelfMetadataHit | null> {
  const direct = await lookupShelfByTitleAuthor(title, authorName, fetchImpl);
  if (direct || (authorName && authorName !== 'Unknown Author')) return direct;
  const words = raw.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  for (const count of [2, 3, 4]) {
    if (words.length < count + 2) continue;
    const prefix = words.slice(0, count);
    const rest = words.slice(count);
    if (!prefix.every((word) => /^[A-Z][a-zA-Z.'’-]*$/.test(word) || /^[A-Z]\.$/.test(word))) continue;
    if (prefix.some((word) => SPLIT_TITLE_WORD.test(word))) continue;
    if (!rest.some((word) => SPLIT_TITLE_WORD.test(word) || /^[a-z]/.test(word) || rest.length >= 3)) continue;
    const hit = await lookupShelfByTitleAuthor(rest.join(' '), prefix.join(' '), fetchImpl);
    if (hit) return hit;
  }
  return null;
}

/** Explicit review search: rank against separately supplied title/author,
 * retain alternate results including lower-ranked choices, and never write. */
export async function searchShelfMatches(
  query: string,
  fetchImpl: typeof fetch = fetch,
  evidence?: ShelfCatalogQuery,
): Promise<ShelfMetadataHit[]> {
  const clean = evidence
    ? `${cleanTitle(evidence.title)} ${cleanAuthor(evidence.author)}`.trim()
    : cleanTitle(query);
  if (clean.length < 2) return [];
  const candidates = await fetchShelfCandidates(clean, fetchImpl);
  const ranked = evidence ? rankShelfCatalogMatches(evidence, candidates) : candidates;
  return distinctShelfCatalogMatches(ranked);
}
