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
 * Point the visible library at `userId`.
 * A previous account's rows are parked and are not left in the visible list.
 * Signed-out scans (ownerId null, owner assigned) stay visible and are adopted
 * by the next account. A library saved before account parking is not scratch:
 * signing out parks it, and a later sign-in does not silently adopt it.
 * Passing null parks the current account and leaves an empty scratch list.
 */
export function switchLibraryAccount(state: AccountLibraryState, userId: string | null): AccountLibraryState {
  if (state.ownerId === userId && !state.ownerUnassigned) return state;

  const librariesByAccount = { ...state.librariesByAccount };
  if (state.ownerId) {
    librariesByAccount[state.ownerId] = copyLibrary(state.books, state.shelves);
  } else if (state.ownerUnassigned && hasLibraryRows(state) && !userId) {
    librariesByAccount[LEGACY_UNOWNED_LIBRARY_ID] = copyLibrary(state.books, state.shelves);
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

  const parked = librariesByAccount[userId] ?? emptyLibrary();
  delete librariesByAccount[userId];

  // Session restore after an upgrade: bind the unowned library to the account
  // that is already signed in. Do not treat it as scratch for a later user.
  if (state.ownerUnassigned && !state.ownerId) {
    return {
      ownerId: userId,
      ownerUnassigned: false,
      books: normalizeBooks(migrateBooks(mergeBooksLists(state.books, parked.books))),
      shelves: mergeShelvesLists(state.shelves, parked.shelves),
      librariesByAccount,
    };
  }

  const unownedBooks = state.ownerId ? [] : state.books;
  const unownedShelves = state.ownerId ? [] : state.shelves;

  return {
    ownerId: userId,
    ownerUnassigned: false,
    books: normalizeBooks(migrateBooks(mergeBooksLists(unownedBooks, parked.books))),
    shelves: mergeShelvesLists(unownedShelves, parked.shelves),
    librariesByAccount,
  };
}
