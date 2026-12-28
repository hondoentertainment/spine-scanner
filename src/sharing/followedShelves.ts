import { canonicalIsbn } from '../recommendations/rank.ts';
import {
  isShareSlug,
  parsePublicShare,
  type PublicBook,
  type PublicShareResult,
  type ShareTargetKind,
} from './publicShare.ts';
import { fetchPublicShare } from './shareClient.ts';

export const FOLLOWED_SHELVES_KEY = 'spine-scanner-followed-shelves';
const CHANGE_EVENT = 'spine-followed-shelves-changed';

export type FollowedBook = PublicBook & { isbn?: string };

export interface FollowedShelf {
  slug: string;
  label: string;
  shareTitle: string;
  kind: ShareTargetKind;
  lastSyncedAt: string | null;
  books: FollowedBook[];
  unavailable?: boolean;
}

export type BorrowRequestStatus = 'requested' | 'borrowed';

export interface BorrowRequest {
  id: string;
  slug: string;
  friendLabel: string;
  title: string;
  author: string;
  askedAt: string;
  status: BorrowRequestStatus;
}

export interface FollowedShelvesState {
  shelves: FollowedShelf[];
  borrowRequests: BorrowRequest[];
}

export type LibraryMatchBook = {
  title: string;
  author: string;
  isbn?: string;
};

export type FollowedBookFilter = 'all' | 'in-common' | 'not-owned';

export class FollowShareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FollowShareError';
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

function createId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);
}

/** Pull a 32-character share slug out of a raw slug or a `/s/:slug` URL. */
export function parseShareSlugInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (isShareSlug(trimmed)) return trimmed;
  const fromPath = trimmed.match(/\/s\/([0-9a-f]{32})(?:[/?#]|$)/i);
  if (fromPath && isShareSlug(fromPath[1].toLowerCase())) return fromPath[1].toLowerCase();
  try {
    const url = new URL(trimmed, 'https://spine.local');
    const match = url.pathname.match(/\/s\/([0-9a-f]{32})\/?$/i);
    if (match && isShareSlug(match[1].toLowerCase())) return match[1].toLowerCase();
  } catch {
    return null;
  }
  return null;
}

export function followedBookFromPublic(book: PublicBook & { isbn?: string }): FollowedBook {
  const isbn = canonicalIsbn(book.isbn);
  return {
    title: book.title,
    author: book.author,
    coverImg: book.coverImg,
    ...(isbn ? { isbn } : {}),
  };
}

function parseFollowedBook(value: unknown): FollowedBook | null {
  const parsed = parsePublicShare({
    found: true,
    kind: 'shelf',
    title: 'Shared shelf',
    books: [value],
  });
  if (!parsed.found || parsed.books.length === 0) return null;
  const row = asRecord(value);
  const isbn = typeof row?.isbn === 'string' ? canonicalIsbn(row.isbn) : '';
  return followedBookFromPublic({ ...parsed.books[0], ...(isbn ? { isbn } : {}) });
}

function parseFollowedShelf(value: unknown): FollowedShelf | null {
  const row = asRecord(value);
  if (!row) return null;
  const slug = typeof row.slug === 'string' ? row.slug.trim().toLowerCase() : '';
  if (!isShareSlug(slug)) return null;
  const kind = row.kind === 'want_to_read' ? 'want_to_read' : 'shelf';
  const shareTitle = typeof row.shareTitle === 'string' && row.shareTitle.trim()
    ? row.shareTitle.trim()
    : kind === 'want_to_read' ? 'Want to read' : 'Shared shelf';
  const label = typeof row.label === 'string' && row.label.trim() ? row.label.trim() : shareTitle;
  const lastSyncedAt = typeof row.lastSyncedAt === 'string' && row.lastSyncedAt ? row.lastSyncedAt : null;
  const books = Array.isArray(row.books)
    ? row.books.flatMap((entry) => {
      const book = parseFollowedBook(entry);
      return book ? [book] : [];
    })
    : [];
  return {
    slug,
    label,
    shareTitle,
    kind,
    lastSyncedAt,
    books,
    ...(row.unavailable === true ? { unavailable: true } : {}),
  };
}

function parseBorrowRequest(value: unknown): BorrowRequest | null {
  const row = asRecord(value);
  if (!row) return null;
  const id = typeof row.id === 'string' ? row.id : '';
  const slug = typeof row.slug === 'string' ? row.slug.trim().toLowerCase() : '';
  const title = typeof row.title === 'string' ? row.title.trim() : '';
  const author = typeof row.author === 'string' ? row.author.trim() : '';
  const friendLabel = typeof row.friendLabel === 'string' && row.friendLabel.trim()
    ? row.friendLabel.trim()
    : 'Friend';
  const askedAt = typeof row.askedAt === 'string' ? row.askedAt : '';
  const status = row.status === 'borrowed' ? 'borrowed' : row.status === 'requested' ? 'requested' : null;
  if (!id || !isShareSlug(slug) || !title || !askedAt || !status) return null;
  return { id, slug, friendLabel, title, author: author || 'Unknown author', askedAt, status };
}

let memoryFallback: FollowedShelvesState | null = null;

function cloneState(state: FollowedShelvesState): FollowedShelvesState {
  return {
    shelves: state.shelves.map((shelf) => ({
      ...shelf,
      books: shelf.books.map((book) => ({ ...book })),
    })),
    borrowRequests: state.borrowRequests.map((request) => ({ ...request })),
  };
}

function usesDefaultStorage(storage: Pick<Storage, 'getItem'>): boolean {
  return typeof localStorage !== 'undefined' && storage === localStorage;
}

export function readFollowedShelves(
  storage: Pick<Storage, 'getItem'> = localStorage,
): FollowedShelvesState {
  if (usesDefaultStorage(storage) && memoryFallback) return cloneState(memoryFallback);
  try {
    const raw = storage.getItem(FOLLOWED_SHELVES_KEY);
    if (!raw) return { shelves: [], borrowRequests: [] };
    const parsed = JSON.parse(raw) as unknown;
    const row = asRecord(parsed);
    const shelves = Array.isArray(row?.shelves)
      ? row.shelves.flatMap((entry) => {
        const shelf = parseFollowedShelf(entry);
        return shelf ? [shelf] : [];
      })
      : [];
    const borrowRequests = Array.isArray(row?.borrowRequests)
      ? row.borrowRequests.flatMap((entry) => {
        const request = parseBorrowRequest(entry);
        return request ? [request] : [];
      })
      : [];
    return { shelves, borrowRequests };
  } catch {
    return { shelves: [], borrowRequests: [] };
  }
}

function notifyFollowedShelves(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function writeFollowedShelves(
  state: FollowedShelvesState,
  storage: Pick<Storage, 'setItem'> = localStorage,
): FollowedShelvesState {
  const next: FollowedShelvesState = {
    shelves: state.shelves.map((shelf) => ({
      ...shelf,
      books: shelf.books.map((book) => followedBookFromPublic(book)),
    })),
    borrowRequests: state.borrowRequests.map((request) => ({ ...request })),
  };
  try {
    storage.setItem(FOLLOWED_SHELVES_KEY, JSON.stringify(next));
    if (typeof localStorage !== 'undefined' && storage === localStorage) memoryFallback = null;
  } catch {
    // Private mode can block storage. Keep the follow in memory until reload.
    if (typeof localStorage !== 'undefined' && storage === localStorage) memoryFallback = cloneState(next);
  }
  notifyFollowedShelves();
  return next;
}

export function clearFollowedShelves(
  storage: Pick<Storage, 'removeItem'> = localStorage,
): void {
  if (typeof localStorage !== 'undefined' && storage === localStorage) {
    memoryFallback = { shelves: [], borrowRequests: [] };
  }
  try {
    storage.removeItem(FOLLOWED_SHELVES_KEY);
    if (typeof localStorage !== 'undefined' && storage === localStorage) memoryFallback = null;
  } catch {
    // Private mode can block storage. The in-memory list is already empty.
  }
  notifyFollowedShelves();
}

export function subscribeFollowedShelves(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = () => onChange();
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function findFollowedShelf(
  slug: string,
  storage: Pick<Storage, 'getItem'> = localStorage,
): FollowedShelf | null {
  return readFollowedShelves(storage).shelves.find((shelf) => shelf.slug === slug) ?? null;
}

export function isFollowingShare(
  slug: string,
  storage: Pick<Storage, 'getItem'> = localStorage,
): boolean {
  return Boolean(findFollowedShelf(slug, storage));
}

function shelfFromShare(
  slug: string,
  label: string,
  share: Extract<PublicShareResult, { found: true }>,
  now: Date,
  previous?: FollowedShelf,
): FollowedShelf {
  const shareTitle = share.title;
  const nextLabel = label.trim() || previous?.label || shareTitle;
  return {
    slug,
    label: nextLabel,
    shareTitle,
    kind: share.kind,
    lastSyncedAt: now.toISOString(),
    books: share.books.map((book) => followedBookFromPublic(book)),
  };
}

export async function followShareLink(
  input: string,
  label: string,
  options: {
    storage?: Pick<Storage, 'getItem' | 'setItem'>;
    fetchShare?: (slug: string) => Promise<PublicShareResult>;
    cached?: PublicShareResult;
    now?: Date;
  } = {},
): Promise<FollowedShelf> {
  const slug = parseShareSlugInput(input);
  if (!slug) throw new FollowShareError('Paste a Spine Scanner share link or its 32-character code.');
  const storage = options.storage ?? localStorage;
  const now = options.now ?? new Date();
  let share = options.cached ?? null;
  if (!share) {
    const fetchShare = options.fetchShare ?? fetchPublicShare;
    try {
      share = await fetchShare(slug);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not load this share link.';
      throw new FollowShareError(message);
    }
  }
  if (!share.found) throw new FollowShareError('This link is no longer available.');
  const latest = readFollowedShelves(storage);
  const previous = latest.shelves.find((shelf) => shelf.slug === slug);
  const nextShelf = shelfFromShare(slug, label, share, now, previous);
  const shelves = previous
    ? latest.shelves.map((shelf) => (shelf.slug === slug ? nextShelf : shelf))
    : [nextShelf, ...latest.shelves];
  writeFollowedShelves({ ...latest, shelves }, storage);
  return nextShelf;
}

export function unfollowShareLink(
  slug: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): FollowedShelvesState {
  const current = readFollowedShelves(storage);
  return writeFollowedShelves({
    ...current,
    shelves: current.shelves.filter((shelf) => shelf.slug !== slug),
  }, storage);
}

export function renameFollowedShelf(
  slug: string,
  label: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): FollowedShelf | null {
  const current = readFollowedShelves(storage);
  const nextLabel = label.trim();
  if (!nextLabel) return findFollowedShelf(slug, storage);
  let updated: FollowedShelf | null = null;
  const shelves = current.shelves.map((shelf) => {
    if (shelf.slug !== slug) return shelf;
    updated = { ...shelf, label: nextLabel };
    return updated;
  });
  writeFollowedShelves({ ...current, shelves }, storage);
  return updated;
}

export async function refreshFollowedShelf(
  slug: string,
  options: {
    storage?: Pick<Storage, 'getItem' | 'setItem'>;
    fetchShare?: (slug: string) => Promise<PublicShareResult>;
    now?: Date;
  } = {},
): Promise<FollowedShelf> {
  const storage = options.storage ?? localStorage;
  const started = readFollowedShelves(storage);
  if (!started.shelves.some((shelf) => shelf.slug === slug)) {
    throw new FollowShareError('Follow this shelf before refreshing it.');
  }
  const fetchShare = options.fetchShare ?? fetchPublicShare;
  const now = options.now ?? new Date();
  let share: PublicShareResult;
  try {
    share = await fetchShare(slug);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Could not refresh this shelf.';
    throw new FollowShareError(message);
  }
  const latest = readFollowedShelves(storage);
  const previous = latest.shelves.find((shelf) => shelf.slug === slug);
  if (!previous) throw new FollowShareError('Follow this shelf before refreshing it.');
  const nextShelf: FollowedShelf = share.found
    ? shelfFromShare(slug, previous.label, share, now, previous)
    : {
      ...previous,
      lastSyncedAt: now.toISOString(),
      unavailable: true,
    };
  writeFollowedShelves({
    ...latest,
    shelves: latest.shelves.map((shelf) => (shelf.slug === slug ? nextShelf : shelf)),
  }, storage);
  return nextShelf;
}

const EDITION_SUFFIX_TOKENS = [
  'anniversary edition',
  'paperback',
  'hardcover',
  'hardback',
  'unabridged',
  'abridged',
  'edition',
];

/** Fold Latin accents only, so Japanese dakuten and other script marks stay distinct. */
function foldLatinMarks(value: string): string {
  return value.normalize('NFD').replace(/(\p{Script=Latin})(\p{M}+)/gu, '$1').normalize('NFC');
}

const AUTHOR_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'phd', 'md']);

function authorMatchText(author: string): string {
  const trimmed = author.trim();
  const comma = trimmed.indexOf(',');
  if (comma <= 0) return normalizeShareMatchText(trimmed);
  const left = trimmed.slice(0, comma).trim();
  const right = trimmed.slice(comma + 1).trim();
  const suffix = normalizeShareMatchText(right).replace(/\s+/g, '');
  if (!left || !right || AUTHOR_SUFFIXES.has(suffix) || right.includes(',')) {
    return normalizeShareMatchText(trimmed);
  }
  return normalizeShareMatchText(`${right} ${left}`);
}

/** Lowercase and keep letters from every script so non-Latin titles stay distinct. */
export function normalizeShareMatchText(value: string): string {
  if (!value) return '';
  let out = foldLatinMarks(value);
  out = out.toLowerCase();
  out = out.replace(/\([^)]*\)/g, ' ');
  out = out.replace(/\[[^\]]*\]/g, ' ');
  out = out.replace(/\{[^}]*\}/g, ' ');
  out = out.replace(/[:,;\-–—_/\\.!?'"`]/g, ' ');
  out = out.replace(/[^\p{L}\p{N}\s]/gu, ' ');
  out = out.replace(/\s+/g, ' ').trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const token of EDITION_SUFFIX_TOKENS) {
      if (out === token) {
        out = '';
        changed = true;
        break;
      }
      const suffix = ` ${token}`;
      if (out.endsWith(suffix)) {
        out = out.slice(0, -suffix.length).trim();
        changed = true;
        break;
      }
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function bookMatchKey(title: string, author: string): string {
  return `${normalizeShareMatchText(title)}|${authorMatchText(author)}`;
}

function hasMeaningfulMatchKey(title: string, author: string): boolean {
  return Boolean(normalizeShareMatchText(title) && authorMatchText(author));
}

/** True when two books share a canonical ISBN, or the same normalized title and author. */
export function booksMatch(left: LibraryMatchBook, right: LibraryMatchBook): boolean {
  const leftIsbn = canonicalIsbn(left.isbn);
  const rightIsbn = canonicalIsbn(right.isbn);
  if (leftIsbn && rightIsbn && leftIsbn === rightIsbn) return true;
  if (!hasMeaningfulMatchKey(left.title, left.author) || !hasMeaningfulMatchKey(right.title, right.author)) {
    return false;
  }
  return bookMatchKey(left.title, left.author) === bookMatchKey(right.title, right.author);
}

export function isBookInCommon(book: LibraryMatchBook, library: LibraryMatchBook[]): boolean {
  return library.some((owned) => booksMatch(book, owned));
}

export function booksInCommon(
  friendBooks: LibraryMatchBook[],
  library: LibraryMatchBook[],
): LibraryMatchBook[] {
  return friendBooks.filter((book) => isBookInCommon(book, library));
}

export function filterFollowedBooks(
  books: FollowedBook[],
  options: {
    query?: string;
    filter?: FollowedBookFilter;
    library: LibraryMatchBook[];
  },
): FollowedBook[] {
  const query = options.query?.trim().toLowerCase() ?? '';
  const filter = options.filter ?? 'all';
  return books.filter((book) => {
    if (query) {
      const haystack = `${book.title} ${book.author} ${book.isbn ?? ''}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    const common = isBookInCommon(book, options.library);
    if (filter === 'in-common') return common;
    if (filter === 'not-owned') return !common;
    return true;
  });
}

export function trackBorrowRequest(
  input: {
    slug: string;
    friendLabel: string;
    title: string;
    author: string;
    status?: BorrowRequestStatus;
  },
  options: {
    storage?: Pick<Storage, 'getItem' | 'setItem'>;
    now?: Date;
  } = {},
): BorrowRequest {
  const storage = options.storage ?? localStorage;
  const current = readFollowedShelves(storage);
  const title = input.title.trim();
  const author = input.author.trim() || 'Unknown author';
  const existing = current.borrowRequests.find((request) => (
    request.slug === input.slug
    && bookMatchKey(request.title, request.author) === bookMatchKey(title, author)
  ));
  const next: BorrowRequest = existing
    ? {
      ...existing,
      friendLabel: input.friendLabel.trim() || existing.friendLabel,
      status: input.status ?? existing.status,
    }
    : {
      id: createId(),
      slug: input.slug,
      friendLabel: input.friendLabel.trim() || 'Friend',
      title,
      author,
      askedAt: (options.now ?? new Date()).toISOString(),
      status: input.status ?? 'requested',
    };
  const borrowRequests = existing
    ? current.borrowRequests.map((request) => (request.id === existing.id ? next : request))
    : [next, ...current.borrowRequests];
  writeFollowedShelves({ ...current, borrowRequests }, storage);
  return next;
}

export function findBorrowRequest(
  slug: string,
  title: string,
  author: string,
  storage: Pick<Storage, 'getItem'> = localStorage,
): BorrowRequest | null {
  const key = bookMatchKey(title, author);
  return readFollowedShelves(storage).borrowRequests.find((request) => (
    request.slug === slug && bookMatchKey(request.title, request.author) === key
  )) ?? null;
}

export function updateBorrowRequestStatus(
  id: string,
  status: BorrowRequestStatus,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): BorrowRequest | null {
  const current = readFollowedShelves(storage);
  let updated: BorrowRequest | null = null;
  const borrowRequests = current.borrowRequests.map((request) => {
    if (request.id !== id) return request;
    updated = { ...request, status };
    return updated;
  });
  writeFollowedShelves({ ...current, borrowRequests }, storage);
  return updated;
}
