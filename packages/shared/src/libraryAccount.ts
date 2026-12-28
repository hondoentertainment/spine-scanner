import type { BookEntry, Shelf } from './types';
import { normalizeBooks } from './bookState';
import { migrateBooks } from './schemaMigrations';
import { mergeBooksLists, mergeShelvesLists } from './libraryMerge';

export interface AccountLibrary {
  books: BookEntry[];
  shelves: Shelf[];
}

/** Parked copy of a library saved before account ownership was recorded. */
export const LEGACY_UNOWNED_LIBRARY_ID = '__legacy_unowned__';

/** Visible library plus the copies parked for other accounts. */
export interface AccountLibraryState {
  books: BookEntry[];
  shelves: Shelf[];
  /** Account the visible books belong to. Null is a signed-out scratch list. */
  ownerId: string | null;
  /**
   * True when this library was saved before account parking and has no owner.
   * Those rows must not be treated as signed-out scratch for the next account.
   */
  ownerUnassigned: boolean;
  librariesByAccount: Record<string, AccountLibrary>;
}

function emptyLibrary(): AccountLibrary {
  return { books: [], shelves: [] };
}

function copyLibrary(books: BookEntry[], shelves: Shelf[]): AccountLibrary {
  return { books: [...books], shelves: [...shelves] };
}

function hasLibraryRows(state: Pick<AccountLibraryState, 'books' | 'shelves'>): boolean {
  return state.books.length > 0 || state.shelves.length > 0;
}

/**
 * Keep a pre-parking library on screen for the account that is already signed in.
 * A later sign-in still goes through `switchLibraryAccount`, which parks it.
 */
export function bindRestoredLibrary<T extends AccountLibraryState>(state: T, userId: string): T {
  if (!state.ownerUnassigned || state.ownerId) return state;
  return { ...state, ownerId: userId, ownerUnassigned: false };
}

/**
 * Point the visible library at `userId`.
 * A previous account's rows are parked and are not left in the visible list.
 * Signed-out scans (ownerId null, owner assigned) stay visible and are adopted
 * by the next account. A library saved before account parking stays visible
 * while signed out, and a later sign-in parks it instead of adopting it.
 * Passing null parks the current account and leaves an empty scratch list.
 */
export function switchLibraryAccount(state: AccountLibraryState, userId: string | null): AccountLibraryState {
  if (state.ownerId === userId && !state.ownerUnassigned) return state;

  // Signed-out local libraries, including ones saved before account parking,
  // stay on this device until someone signs in.
  if (!userId && !state.ownerId) return state;

  const librariesByAccount = { ...state.librariesByAccount };
  if (state.ownerId) {
    librariesByAccount[state.ownerId] = copyLibrary(state.books, state.shelves);
  }

  if (!userId) {
    return {
      ownerId: null,
      ownerUnassigned: false,
      books: [],
      shelves: [],
      librariesByAccount,
    };
  }

  // A pre-parking library is not scratch for the signing-in account.
  if (state.ownerUnassigned && !state.ownerId && hasLibraryRows(state)) {
    librariesByAccount[LEGACY_UNOWNED_LIBRARY_ID] = copyLibrary(state.books, state.shelves);
  }

  const parked = librariesByAccount[userId] ?? emptyLibrary();
  delete librariesByAccount[userId];

  const unownedBooks = state.ownerId || state.ownerUnassigned ? [] : state.books;
  const unownedShelves = state.ownerId || state.ownerUnassigned ? [] : state.shelves;

  return {
    ownerId: userId,
    ownerUnassigned: false,
    books: normalizeBooks(migrateBooks(mergeBooksLists(unownedBooks, parked.books))),
    shelves: mergeShelvesLists(unownedShelves, parked.shelves),
    librariesByAccount,
  };
}
