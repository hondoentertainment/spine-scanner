import { addWantedBook, type WantedBook } from '../want/wantList.ts';

export const WANT_STORAGE_KEY = 'spine-scanner-want';
export const LIBRARY_STORAGE_KEY = 'spine-scanner-storage';
export const WANT_SHARE_DIRTY_KEY = 'spine-scanner-want-share-dirty';

export interface SharedBookDraft {
  title: string;
  author: string;
  coverImg?: string;
}

export type ShareSaveStatus = 'added' | 'owned' | 'wanted' | 'invalid';

interface PersistBlob<T> {
  state: T;
  version: number;
}

interface WantPersistState {
  items: WantedBook[];
  ownerId: string | null;
  listsByAccount: Record<string, WantedBook[]>;
}

interface LibraryIdentity {
  title: string;
  author: string;
  isbn: string;
}

function readJson(storage: Pick<Storage, 'getItem'>, key: string): unknown {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) as unknown : null;
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

export function readWantedItems(storage: Pick<Storage, 'getItem'> = localStorage): WantedBook[] {
  const blob = asRecord(readJson(storage, WANT_STORAGE_KEY));
  const state = asRecord(blob?.state) ?? blob;
  return Array.isArray(state?.items) ? state.items.filter(isWantedBook) : [];
}

export function readLibraryIdentity(storage: Pick<Storage, 'getItem'> = localStorage): LibraryIdentity[] {
  const blob = asRecord(readJson(storage, LIBRARY_STORAGE_KEY));
  const state = asRecord(blob?.state) ?? blob;
  if (!Array.isArray(state?.books)) return [];
  return state.books.flatMap((entry) => {
    const book = asRecord(entry);
    if (!book) return [];
    const title = typeof book.title === 'string' ? book.title : '';
    const author = typeof book.author === 'string' ? book.author : '';
    const isbn = typeof book.isbn === 'string' ? book.isbn : '';
    if (!title && !author) return [];
    return [{ title, author, isbn }];
  });
}

function isWantedBook(value: unknown): value is WantedBook {
  const book = asRecord(value);
  return Boolean(
    book
    && typeof book.id === 'string'
    && typeof book.title === 'string'
    && typeof book.author === 'string',
  );
}

function writeWantedItems(
  items: WantedBook[],
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): void {
  const blob = asRecord(readJson(storage, WANT_STORAGE_KEY));
  const previous = asRecord(blob?.state);
  const next: PersistBlob<WantPersistState> = {
    state: {
      items,
      ownerId: typeof previous?.ownerId === 'string' ? previous.ownerId : null,
      listsByAccount: previous?.listsByAccount && typeof previous.listsByAccount === 'object'
        ? previous.listsByAccount as Record<string, WantedBook[]>
        : {},
    },
    version: typeof blob?.version === 'number' ? blob.version : 0,
  };
  storage.setItem(WANT_STORAGE_KEY, JSON.stringify(next));
  storage.setItem(WANT_SHARE_DIRTY_KEY, '1');
}

export function sharedBookSaveStatus(
  draft: SharedBookDraft,
  storage: Pick<Storage, 'getItem'> = localStorage,
): ShareSaveStatus {
  const result = addWantedBook(
    readWantedItems(storage),
    { title: draft.title, author: draft.author, coverImg: draft.coverImg, source: 'search' },
    readLibraryIdentity(storage),
  );
  return result.status;
}

/** Save a shared title into the visitor's want-to-read list, skipping duplicates. */
export function saveSharedBookToWantList(
  draft: SharedBookDraft,
  storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
): ShareSaveStatus {
  const items = readWantedItems(storage);
  const result = addWantedBook(
    items,
    { title: draft.title, author: draft.author, coverImg: draft.coverImg, source: 'search' },
    readLibraryIdentity(storage),
  );
  if (result.status === 'added') writeWantedItems(result.items, storage);
  return result.status;
}

export function consumeWantShareDirty(storage: Pick<Storage, 'getItem' | 'removeItem'> = localStorage): boolean {
  try {
    if (storage.getItem(WANT_SHARE_DIRTY_KEY) !== '1') return false;
    storage.removeItem(WANT_SHARE_DIRTY_KEY);
    return true;
  } catch {
    return false;
  }
}
