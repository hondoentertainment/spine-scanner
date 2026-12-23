import type { BookEntry } from '../types.ts';
import { generateAmazonLink } from '../utils/amazonLink.ts';
import { isValidIsbn, normalizeToIsbn13 } from '../utils/isbnValidation.ts';
import { isAlreadyInLibrary } from '../recommendations/rank.ts';
import { safeCoverUrl } from '../sharing/publicShare.ts';

export type WantSource = 'search' | 'isbn' | 'recommendation';

export interface WantedBook {
  id: string;
  isbn: string;
  title: string;
  author: string;
  coverImg: string;
  pageCount: number;
  seriesName: string;
  source: WantSource;
  addedAt: string;
  /** When true, a public want-to-read share omits this book. */
  hideFromShare?: boolean;
}

export interface WantAccountState {
  items: WantedBook[];
  ownerId: string | null;
  listsByAccount: Record<string, WantedBook[]>;
}

export interface WantDraft {
  title: string;
  author: string;
  isbn?: string;
  coverImg?: string;
  pageCount?: number;
  seriesName?: string;
  source: WantSource;
}

type LibraryIdentity = { title: string; author: string; isbn: string };

function createId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);
}

export function wantedBook(draft: WantDraft, now = new Date()): WantedBook | null {
  const title = draft.title.trim();
  const author = draft.author.trim();
  if (!title || !author) return null;
  const rawIsbn = (draft.isbn ?? '').replace(/[^0-9Xx]/g, '').replace(/x$/i, 'X');
  const isbn = rawIsbn && isValidIsbn(rawIsbn) ? normalizeToIsbn13(rawIsbn) : '';
  const pageCount = draft.pageCount && draft.pageCount > 0 ? Math.round(draft.pageCount) : 0;
  return {
    id: createId(),
    isbn,
    title,
    author,
    coverImg: safeCoverUrl(draft.coverImg),
    pageCount,
    seriesName: draft.seriesName?.trim() ?? '',
    source: draft.source,
    addedAt: now.toISOString(),
  };
}

export type AddWantResult =
  | { status: 'added'; items: WantedBook[] }
  | { status: 'owned' | 'wanted' | 'invalid'; items: WantedBook[] };

export function addWantedBook(
  items: WantedBook[],
  draft: WantDraft,
  library: LibraryIdentity[],
  now = new Date(),
): AddWantResult {
  const book = wantedBook(draft, now);
  if (!book) return { status: 'invalid', items };
  if (isAlreadyInLibrary(book, library)) return { status: 'owned', items };
  if (isAlreadyInLibrary(book, items)) return { status: 'wanted', items };
  return { status: 'added', items: [book, ...items] };
}

export function removeWantedBook(items: WantedBook[], id: string): WantedBook[] {
  return items.filter((item) => item.id !== id);
}

/** A wanted book becomes an owned library row. Notes stay empty. */
export function toLibraryBook(item: WantedBook, now = new Date()): BookEntry {
  const id = createId();
  const isbn = item.isbn && isValidIsbn(item.isbn) ? item.isbn : '';
  const photo = !isbn;
  return {
    id,
    isbn: photo ? `photo-${id}` : isbn,
    isPhotoOnly: photo,
    title: item.title,
    author: item.author,
    pageCount: item.pageCount,
    amazonLink: photo ? '' : generateAmazonLink(isbn),
    coverImg: item.coverImg,
    status: 'to-read',
    notes: '',
    dateAdded: now.toISOString(),
    shelfIds: [],
    ...(item.seriesName ? { seriesName: item.seriesName } : {}),
    ...(photo ? { needsReview: true, reviewReason: 'Moved from your want-to-read list without an ISBN.' } : {}),
    ...(item.hideFromShare ? { hideFromShare: true } : {}),
  };
}

/**
 * Park the previous account's list and show the next account's list.
 * A signed-out scratch list is adopted by the next sign-in when that
 * account has nothing saved. Signing out leaves the visible list alone.
 */
/**
 * Keep every book from either list. The device copy wins when the same id,
 * ISBN, or title and author appears in both. Remote-only books are kept,
 * so a new browser does not treat its short list as the whole account.
 */
export function mergeWantLists(local: WantedBook[], remote: WantedBook[]): WantedBook[] {
  const seenIds = new Set<string>();
  const seenEditions = new Set<string>();
  const merged: WantedBook[] = [];
  const push = (item: WantedBook) => {
    const edition = `${item.isbn}|${item.title.trim().toLowerCase()}|${item.author.trim().toLowerCase()}`;
    if (seenIds.has(item.id) || seenEditions.has(edition)) return;
    seenIds.add(item.id);
    seenEditions.add(edition);
    merged.push(item);
  };
  for (const item of local) push(item);
  for (const item of remote) push(item);
  return merged;
}

export function switchWantAccount(state: WantAccountState, userId: string | null): WantAccountState {
  if (userId === null || userId === state.ownerId) return state;
  const listsByAccount = { ...state.listsByAccount };
  if (state.ownerId) listsByAccount[state.ownerId] = state.items;
  const parked = listsByAccount[userId];
  const items = parked ?? (state.ownerId === null ? state.items : []);
  return { items, ownerId: userId, listsByAccount };
}
