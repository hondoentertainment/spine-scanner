import { create } from 'zustand';
import { persist, type PersistStorage } from 'zustand/middleware';
import type { BookEntry, Shelf } from './types';
import { normalizeBookEntry, normalizeBooks, updateBookForStatus, updateBookProgress } from './bookState';
import { lendBook as applyLend, mergeLoanLedgers, returnBook as applyReturn } from './loans';
import { normalizePhysicalLocation } from './physicalLocation';
import { migrateBooks } from './schemaMigrations';
import { switchLibraryAccount, type AccountLibrary } from './libraryAccount';

export interface LibraryPersisted {
  books: BookEntry[];
  shelves: Shelf[];
  /** Account the visible books belong to. Absent on libraries saved before account switching. */
  ownerId?: string | null;
  ownerUnassigned?: boolean;
  librariesByAccount?: Record<string, AccountLibrary>;
}

export interface CreateLibraryStoreOptions {
  /** Web updates the profile streak. Mobile can omit this until reading sessions are shared. */
  onReadingActivity?: () => void;
  /** Defaults to localStorage. Pass AsyncStorage (via createJSONStorage) on device. */
  storage?: PersistStorage<LibraryPersisted>;
}

function pickBetterTitle(a: string, b: string): string {
  const ta = a.trim();
  const tb = b.trim();
  const la = ta.toLowerCase();
  const lb = tb.toLowerCase();
  if (!tb) return ta;
  if (!ta) return tb;
  if (la === 'unknown title' || la === 'review isbn entry') return tb;
  if (lb === 'unknown title' || lb === 'review isbn entry') return ta;
  return ta.length >= tb.length ? ta : tb;
}

function pickBetterAuthor(a: string, b: string): string {
  const ta = a.trim();
  const tb = b.trim();
  const la = ta.toLowerCase();
  const lb = tb.toLowerCase();
  if (!tb) return ta;
  if (!ta) return tb;
  if (la === 'unknown author' || la === 'manual entry') return tb;
  if (lb === 'unknown author' || lb === 'manual entry') return ta;
  return ta.length >= tb.length ? ta : tb;
}

interface BookStore {
  books: BookEntry[];
  shelves: Shelf[];
  addBook: (book: BookEntry) => void;
  removeBook: (id: string) => void;
  updateBook: (id: string, updates: Partial<Omit<BookEntry, 'id'>>) => void;
  updateBookStatus: (id: string, status: BookEntry['status']) => void;
  updateBookNotes: (id: string, notes: string) => void;
  updateReadingProgress: (id: string, pagesFinished: number) => void;
  markNeedsReview: (id: string, needsReview: boolean, reason?: string) => void;
  bulkUpdateBooks: (ids: string[], updates: Partial<Omit<BookEntry, 'id'>>) => void;
  bulkUpdateStatus: (ids: string[], status: BookEntry['status']) => void;
  bulkAssignShelf: (ids: string[], shelfId: string) => void;
  bulkUnassignShelf: (ids: string[], shelfId: string) => void;
  /** Record who has this copy, and since when. Optional due date. Does nothing without a name. */
  lendBook: (id: string, input: { lentTo: string; dueAt?: string | null; lentAt?: string }) => void;
  /** Record that the current loan was returned. Keeps the row in the ledger. */
  markBookReturned: (id: string, returnedAt?: string) => void;
  /** Set physical room / case / shelf on the selected books. Omitted fields stay as they are. */
  bulkAssignLocation: (
    ids: string[],
    location: Partial<Pick<BookEntry, 'locationRoom' | 'locationCase' | 'locationShelf'>>,
  ) => void;
  bulkRemoveBooks: (ids: string[]) => void;
  setBooks: (books: BookEntry[]) => void;
  addShelf: (shelf: Shelf) => void;
  updateShelf: (id: string, updates: Partial<Omit<Shelf, 'id'>>) => void;
  removeShelf: (id: string) => void;
  setShelves: (shelves: Shelf[]) => void;
  assignShelf: (bookId: string, shelfId: string) => void;
  unassignShelf: (bookId: string, shelfId: string) => void;
  /** Merge duplicate rows into one entry (keep `keepId`, drop others). */
  mergeBooks: (keepId: string, removeIds: string[]) => void;
  /** Account the visible books belong to. Null is the signed-out scratch list. */
  ownerId: string | null;
  /** True when persisted books predate account parking and have no recorded owner. */
  ownerUnassigned: boolean;
  /** Libraries parked for accounts that are not signed in. Never merged into the current upload. */
  librariesByAccount: Record<string, AccountLibrary>;
  /**
   * Show this account's library. Another account's cached rows are parked
   * first so a later refresh cannot upload them under the new user id.
   * Null parks the current account and clears the visible list.
   * A signed-out library that has no owner stays visible.
   */
  claimAccount: (userId: string | null) => void;
}

export function createLibraryStore(options: CreateLibraryStoreOptions = {}) {
  const onReadingActivity = options.onReadingActivity ?? (() => {});
  return create<BookStore>()(
  persist(
    (set) => ({
      books: [],
      shelves: [],
      ownerId: null,
      ownerUnassigned: false,
      librariesByAccount: {},
      claimAccount: (userId) => set((state) => switchLibraryAccount(state, userId)),
      addBook: (book) => set((state) => ({ books: [normalizeBookEntry(book), ...state.books] })),
      removeBook: (id) => set((state) => ({ books: state.books.filter((b) => b.id !== id) })),
      updateBook: (id, updates) =>
        set((state) => ({
          books: state.books.map((b) => (b.id === id ? normalizeBookEntry({ ...b, ...updates }) : b)),
        })),
      updateBookStatus: (id, status) => {
        let bookUpdated = false;
        set((state) => {
          bookUpdated = state.books.some((b) => b.id === id);
          return { books: state.books.map((b) => (b.id === id ? updateBookForStatus(b, status) : b)) };
        });
        if (bookUpdated && (status === 'read' || status === 'reading')) {
          onReadingActivity();
        }
      },
      updateBookNotes: (id, notes) =>
        set((state) => ({
          books: state.books.map((b) => (b.id === id ? { ...b, notes } : b)),
        })),
      updateReadingProgress: (id, pagesFinished) => {
        let bookUpdated = false;
        set((state) => {
          const hasBook = state.books.some((b) => b.id === id);
          bookUpdated = hasBook;
          return { books: state.books.map((b) => (b.id === id ? updateBookProgress(b, pagesFinished) : b)) };
        });
        if (pagesFinished > 0 && bookUpdated) {
          onReadingActivity();
        }
      },
      markNeedsReview: (id, needsReview, reason = '') =>
        set((state) => ({
          books: state.books.map((b) => (
            b.id === id
              ? normalizeBookEntry({
                ...b,
                needsReview,
                reviewReason: needsReview ? reason || b.reviewReason : '',
              })
              : b
          )),
        })),
      bulkUpdateBooks: (ids, updates) =>
        set((state) => ({
          books: state.books.map((b) => (ids.includes(b.id) ? normalizeBookEntry({ ...b, ...updates }) : b)),
        })),
      bulkUpdateStatus: (ids, status) => {
        let anyUpdated = false;
        set((state) => {
          const idSet = new Set(ids);
          anyUpdated = state.books.some((b) => idSet.has(b.id));
          return { books: state.books.map((b) => (idSet.has(b.id) ? updateBookForStatus(b, status) : b)) };
        });
        if (anyUpdated && (status === 'read' || status === 'reading')) {
          onReadingActivity();
        }
      },
      bulkAssignShelf: (ids, shelfId) =>
        set((state) => ({
          books: state.books.map((b) =>
            ids.includes(b.id) && !(b.shelfIds || []).includes(shelfId)
              ? normalizeBookEntry({ ...b, shelfIds: [...(b.shelfIds || []), shelfId] })
              : b
          ),
        })),
      bulkUnassignShelf: (ids, shelfId) =>
        set((state) => ({
          books: state.books.map((b) =>
            ids.includes(b.id)
              ? normalizeBookEntry({ ...b, shelfIds: (b.shelfIds || []).filter((sid) => sid !== shelfId) })
              : b
          ),
        })),
      lendBook: (id, input) =>
        set((state) => ({
          books: state.books.map((book) => (
            book.id === id ? normalizeBookEntry(applyLend(book, input)) : book
          )),
        })),
      markBookReturned: (id, returnedAt) =>
        set((state) => ({
          books: state.books.map((book) => (
            book.id === id ? normalizeBookEntry(applyReturn(book, returnedAt)) : book
          )),
        })),
      bulkAssignLocation: (ids, location) =>
        set((state) => {
          const idSet = new Set(ids);
          const trimmed = normalizePhysicalLocation(location);
          return {
            books: state.books.map((book) => {
              if (!idSet.has(book.id)) return book;
              return normalizeBookEntry({
                ...book,
                ...(location.locationRoom !== undefined ? { locationRoom: trimmed.locationRoom } : {}),
                ...(location.locationCase !== undefined ? { locationCase: trimmed.locationCase } : {}),
                ...(location.locationShelf !== undefined ? { locationShelf: trimmed.locationShelf } : {}),
              });
            }),
          };
        }),
      bulkRemoveBooks: (ids) => set((state) => ({ books: state.books.filter((b) => !ids.includes(b.id)) })),
      setBooks: (books) => set({ books: normalizeBooks(books) }),
      addShelf: (shelf) => set((state) => ({ shelves: [...state.shelves, shelf] })),
      updateShelf: (id, updates) =>
        set((state) => ({
          shelves: state.shelves.map((s) => (s.id === id ? { ...s, ...updates } : s)),
        })),
      removeShelf: (id) =>
        set((state) => ({
          shelves: state.shelves.filter((s) => s.id !== id),
          // Also remove this shelf from all books
          books: state.books.map((b) => ({
            ...b,
            shelfIds: (b.shelfIds || []).filter((sid) => sid !== id),
          })),
        })),
      setShelves: (shelves) => set({ shelves }),
      assignShelf: (bookId, shelfId) =>
        set((state) => ({
          books: state.books.map((b) =>
            b.id === bookId && !(b.shelfIds || []).includes(shelfId)
              ? { ...b, shelfIds: [...(b.shelfIds || []), shelfId] }
              : b
          ),
        })),
      unassignShelf: (bookId, shelfId) =>
        set((state) => ({
          books: state.books.map((b) =>
            b.id === bookId
              ? normalizeBookEntry({ ...b, shelfIds: (b.shelfIds || []).filter((sid) => sid !== shelfId) })
              : b
          ),
        })),
      mergeBooks: (keepId, removeIds) =>
        set((state) => {
          const keep = state.books.find((b) => b.id === keepId);
          if (!keep) return state;
          const toRemove = new Set(removeIds.filter((id) => id !== keepId));
          let merged: BookEntry = { ...keep };
          for (const other of state.books) {
            if (!toRemove.has(other.id)) continue;
            merged = {
              ...merged,
              title: pickBetterTitle(merged.title, other.title),
              author: pickBetterAuthor(merged.author, other.author),
              pageCount: Math.max(merged.pageCount || 0, other.pageCount || 0),
              coverImg: merged.coverImg?.trim() ? merged.coverImg : other.coverImg,
              shelfIds: [...new Set([...(merged.shelfIds || []), ...(other.shelfIds || [])])],
              notes: [merged.notes, other.notes].filter((n) => n?.trim()).join('\n---\n'),
              highlights: [...(merged.highlights || []), ...(other.highlights || [])],
              seriesName: merged.seriesName?.trim() || other.seriesName?.trim() || undefined,
              seriesIndex: merged.seriesIndex ?? other.seriesIndex,
              rating: merged.rating ?? other.rating,
              amazonLink: merged.amazonLink?.trim() ? merged.amazonLink : other.amazonLink,
              locationRoom: normalizePhysicalLocation(merged).locationRoom || normalizePhysicalLocation(other).locationRoom,
              locationCase: normalizePhysicalLocation(merged).locationCase || normalizePhysicalLocation(other).locationCase,
              locationShelf: normalizePhysicalLocation(merged).locationShelf || normalizePhysicalLocation(other).locationShelf,
              ...mergeLoanLedgers(merged, other),
            };
          }
          const rest = state.books.filter((b) => b.id !== keepId && !toRemove.has(b.id));
          return { books: [normalizeBookEntry(merged), ...rest] };
        }),
    }),
    {
      name: 'spine-scanner-storage',
      ...(options.storage
        ? { storage: options.storage as unknown as PersistStorage<BookStore> }
        : {}),
      merge: (persistedState, currentState) => {
        const p = persistedState as LibraryPersisted | undefined;
        const persistedBooks = p?.books ?? currentState.books;
        const migratedBooks = migrateBooks(persistedBooks);
        const librariesByAccount: Record<string, AccountLibrary> = {};
        for (const [accountId, library] of Object.entries(p?.librariesByAccount ?? {})) {
          if (!library || typeof library !== 'object') continue;
          librariesByAccount[accountId] = {
            books: normalizeBooks(migrateBooks(Array.isArray(library.books) ? library.books : [])),
            shelves: Array.isArray(library.shelves) ? library.shelves : [],
          };
        }
        const ownerFieldPresent = Boolean(p && Object.prototype.hasOwnProperty.call(p, 'ownerId'));
        const shelves = p?.shelves ?? currentState.shelves;
        const ownerUnassigned = Boolean(
          p?.ownerUnassigned
          || (!ownerFieldPresent && (migratedBooks.length > 0 || shelves.length > 0)),
        );
        return {
          ...currentState,
          books: normalizeBooks(migratedBooks),
          shelves,
          ownerId: typeof p?.ownerId === 'string' ? p.ownerId : null,
          ownerUnassigned,
          librariesByAccount,
        };
      },
    }
  )
);
}
