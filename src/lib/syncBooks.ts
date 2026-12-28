import { supabase } from './supabase.ts';
import type { BookEntry, Shelf } from '../types.ts';
import { addBreadcrumb, captureException } from './errorMonitoring.ts';
import { pauseWantSync, wantSyncIdle } from '../want/syncWantList.ts';
import { migrateBooks } from './schemaMigrations.ts';
import { findBookConflicts } from './bookConflicts.ts';
import { withRetry } from './syncRetry.ts';
import { useSyncQueue } from '../store/useSyncQueue.ts';
import {
  fetchUserBooks,
  fetchUserShelves,
  isMissingLocationColumnError,
  missingOptionalBookColumns,
  toBookEntry,
  toBookRow,
  toShelfRow,
  upsertBookRows,
  upsertShelfRows,
} from '../../packages/shared/src/booksApi.ts';
import { mergeBooksLists, mergeShelvesLists } from '../../packages/shared/src/libraryMerge.ts';

export { toBookEntry, toBookRow, isMissingLocationColumnError, missingOptionalBookColumns, mergeBooksLists, mergeShelvesLists };

/**
 * Pull the user's full book library from Supabase.
 * Returns null if Supabase is not configured or there's an error.
 */
export async function pullBooks(userId: string): Promise<BookEntry[] | null> {
  if (!supabase) return null;

  const result = await fetchUserBooks(supabase, userId);
  if (result.error) {
    console.error('[sync] Error pulling books:', result.error.message);
    captureException(result.error, { area: 'pullBooks', userId });
    return null;
  }

  return migrateBooks(result.data);
}

/** Pull the user's shelves from Supabase. */
export async function pullShelves(userId: string): Promise<Shelf[] | null> {
  if (!supabase) return null;

  const result = await fetchUserShelves(supabase, userId);
  if (result.error) {
    console.error('[sync] Error pulling shelves:', result.error.message);
    captureException(result.error, { area: 'pullShelves', userId });
    return null;
  }

  return result.data;
}


/**
 * Upsert supplied books. Absence from a device snapshot is not a deletion.
 * Only an explicitly authoritative replacement may request stale-row pruning.
 */
export async function pushBooks(userId: string, books: BookEntry[], options: { pruneMissing?: boolean } = {}): Promise<boolean> {
  if (!supabase) return false;
  addBreadcrumb('sync', 'Pushing books', { books: books.length });

  const rows = books.map((b) => ({
    ...toBookRow(b, userId),
    updated_at: new Date().toISOString(),
  }));

  // Upsert all books (insert or update on conflict by primary key `id`)
  if (rows.length > 0) {
    try {
      await withRetry(async () => {
        await upsertBookRows(supabase!, rows);
      });
    } catch (err) {
      const error = err as Error;
      console.error('[sync] Error pushing books:', error.message);
      captureException(error, { area: 'pushBooks.upsert', userId, bookCount: books.length });
      if (books.some((book) => book.hideFromShare) && /hide_from_share/i.test(error.message)) {
        const { revokeAllActiveShares } = await import('../sharing/shareClient.ts');
        await revokeAllActiveShares(userId).catch(() => undefined);
      }
      return false;
    }
  }

  if (!options.pruneMissing) return true;

  // Only an explicitly authoritative replacement may delete absent rows.
  const localIds = books.map((b) => b.id);

  const { data: remoteBooks, error: fetchError } = await supabase
    .from('books')
    .select('id')
    .eq('user_id', userId);

  if (fetchError) {
    console.error('[sync] Error fetching remote IDs:', fetchError.message);
    captureException(fetchError, { area: 'pushBooks.fetchRemoteIds', userId });
    return false;
  }

  const remoteIds = (remoteBooks as { id: string }[]).map((r) => r.id);
  const toDelete = remoteIds.filter((id) => !localIds.includes(id));

  if (toDelete.length > 0) {
    try {
      await withRetry(async () => {
        const { error: deleteError } = await supabase!
          .from('books')
          .delete()
          .in('id', toDelete);
        if (deleteError) throw deleteError;
      });
    } catch (err) {
      const error = err as Error;
      console.error('[sync] Error deleting stale books:', error.message);
      captureException(error, { area: 'pushBooks.deleteStale', userId, staleCount: toDelete.length });
      return false;
    }
  }

  return true;
}

/** Upsert shelves, preserving rows not present on this device by default. */
export async function pushShelves(userId: string, shelves: Shelf[], options: { pruneMissing?: boolean } = {}): Promise<boolean> {
  if (!supabase) return false;
  addBreadcrumb('sync', 'Pushing shelves', { shelves: shelves.length });

  const rows = shelves.map((s) => toShelfRow(s, userId));

  if (rows.length > 0) {
    try {
      await withRetry(async () => {
        await upsertShelfRows(supabase!, rows);
      });
    } catch (err) {
      const error = err as Error;
      console.error('[sync] Error pushing shelves:', error.message);
      captureException(error, { area: 'pushShelves.upsert', userId, shelfCount: shelves.length });
      return false;
    }
  }

  if (!options.pruneMissing) return true;

  // Only an explicitly authoritative replacement may delete absent rows.
  const localIds = shelves.map((s) => s.id);

  const { data: remoteShelves, error: fetchError } = await supabase
    .from('shelves')
    .select('id')
    .eq('user_id', userId);

  if (fetchError) {
    console.error('[sync] Error fetching remote shelf IDs:', fetchError.message);
    captureException(fetchError, { area: 'pushShelves.fetchRemoteIds', userId });
    return false;
  }

  const remoteIds = (remoteShelves as { id: string }[]).map((r) => r.id);
  const toDeleteIds = remoteIds.filter((id) => !localIds.includes(id));

  if (toDeleteIds.length > 0) {
    try {
      await withRetry(async () => {
        const { error: deleteError } = await supabase!
          .from('shelves')
          .delete()
          .in('id', toDeleteIds);
        if (deleteError) throw deleteError;
      });
    } catch (err) {
      const error = err as Error;
      console.error('[sync] Error deleting stale shelves:', error.message);
      captureException(error, { area: 'pushShelves.deleteStale', userId, staleCount: toDeleteIds.length });
      return false;
    }
  }

  return true;
}

/** Explicit undo of one scanned copy; never infer deletions from a library snapshot. */
export async function deleteScannedBook(userId: string, bookId: string): Promise<boolean> {
  return deleteCloudBooks(userId, [bookId]);
}

/** Delete only the copies or shelves the reader explicitly removed. */
export async function deleteCloudBooks(userId: string, bookIds: string[]): Promise<boolean> {
  if (!supabase) return false;
  if (bookIds.length === 0) return true;
  try {
    await withRetry(async () => {
      const { error } = await supabase!.from('books').delete().eq('user_id', userId).in('id', bookIds);
      if (error) throw error;
    });
    return true;
  } catch (err) {
    captureException(err, { area: 'deleteCloudBooks', userId });
    return false;
  }
}

export async function deleteCloudShelves(userId: string, shelfIds: string[]): Promise<boolean> {
  if (!supabase) return false;
  if (shelfIds.length === 0) return true;
  try {
    await withRetry(async () => {
      const { error } = await supabase!.from('shelves').delete().eq('user_id', userId).in('id', shelfIds);
      if (error) throw error;
    });
    return true;
  } catch (err) {
    captureException(err, { area: 'deleteCloudShelves', userId });
    return false;
  }
}

function missingCloudTable(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const message = (error.message ?? '').toLowerCase();
  return error.code === 'PGRST205'
    || error.code === '42P01'
    || message.includes('schema cache')
    || message.includes('does not exist')
    || message.includes('could not find');
}

/**
 * Permanently deletes all of a user's data from Supabase.
 * Removes share links first so a public page stops working, then the
 * want-to-read list, books, shelves, and the profile row. Returns true
 * on success, false otherwise. A database that does not have the newer
 * tables yet still deletes the library.
 */
export async function deleteAllCloudData(userId: string): Promise<boolean> {
  if (!supabase) return false;
  addBreadcrumb('sync', 'Deleting all cloud data', { userId });
  pauseWantSync();
  await wantSyncIdle();

  try {
    const { error: shareError } = await supabase
      .from('share_links')
      .delete()
      .eq('user_id', userId);
    if (shareError && !missingCloudTable(shareError)) throw shareError;
  } catch (err) {
    const error = err as Error;
    console.error('[sync] Error deleting share links:', error.message);
    captureException(error, { area: 'deleteAllCloudData.shareLinks', userId });
    return false;
  }

  try {
    const { error: wantError } = await supabase
      .from('want_to_read')
      .delete()
      .eq('user_id', userId);
    if (wantError && !missingCloudTable(wantError)) throw wantError;
  } catch (err) {
    const error = err as Error;
    console.error('[sync] Error deleting want-to-read list:', error.message);
    captureException(error, { area: 'deleteAllCloudData.wantToRead', userId });
    return false;
  }

  try {
    const { error: booksError } = await supabase
      .from('books')
      .delete()
      .eq('user_id', userId);
    if (booksError) throw booksError;
  } catch (err) {
    const error = err as Error;
    console.error('[sync] Error deleting cloud books:', error.message);
    captureException(error, { area: 'deleteAllCloudData.books', userId });
    return false;
  }

  try {
    const { error: shelvesError } = await supabase
      .from('shelves')
      .delete()
      .eq('user_id', userId);
    if (shelvesError) throw shelvesError;
  } catch (err) {
    const error = err as Error;
    console.error('[sync] Error deleting cloud shelves:', error.message);
    captureException(error, { area: 'deleteAllCloudData.shelves', userId });
    return false;
  }

  try {
    const { error: profileError } = await supabase
      .from('profiles')
      .delete()
      .eq('id', userId);
    if (profileError) throw profileError;
  } catch (err) {
    const error = err as Error;
    console.error('[sync] Error deleting profile:', error.message);
    captureException(error, { area: 'deleteAllCloudData.profile', userId });
    return false;
  }

  return true;
}

/**
 * Smart merge: pulls remote, merges with local (local wins on conflict),
 * then pushes merged result back.
 */
export type LibraryMergeResult = { books: BookEntry[]; shelves: Shelf[]; incomplete?: true };

export async function mergeSync(
  userId: string,
  localBooks: BookEntry[],
  localShelves: Shelf[] = [],
  isCurrent: () => boolean = () => true,
): Promise<LibraryMergeResult | null> {
  if (!supabase) return null;
  addBreadcrumb('sync', 'Merge sync started', {
    localBooks: localBooks.length,
    localShelves: localShelves.length,
  });

  const remoteBooks = await pullBooks(userId);
  if (remoteBooks === null) return null;

  const remoteShelves = await pullShelves(userId);
  // An unreachable shelf table is not an empty cloud library. Never run
  // the destructive stale-row reconciliation against an incomplete pull.
  if (remoteShelves === null || !isCurrent()) return null;

  const queue = useSyncQueue.getState();
  const pendingBookDeletes = queue.deleteAccountId === userId ? queue.pendingBookDeletes : [];
  const pendingShelfDeletes = queue.deleteAccountId === userId ? queue.pendingShelfDeletes : [];
  const deletedBooks = new Set(pendingBookDeletes);
  const deletedShelves = new Set(pendingShelfDeletes);
  // Explicit local deletions stay deleted. A union must not resurrect them,
  // and a snapshot that omitted unseen cloud books still must not prune those.
  const visibleRemoteBooks = remoteBooks.filter((book) => !deletedBooks.has(book.id));
  const visibleRemoteShelves = remoteShelves.filter((shelf) => !deletedShelves.has(shelf.id));
  const visibleLocalBooks = localBooks.filter((book) => !deletedBooks.has(book.id));
  const visibleLocalShelves = localShelves.filter((shelf) => !deletedShelves.has(shelf.id));

  // Keep both copies so the profile can offer "this device" vs "other device".
  const conflicts = findBookConflicts(visibleLocalBooks, visibleRemoteBooks);

  const mergedBooks = migrateBooks(mergeBooksLists(visibleLocalBooks, visibleRemoteBooks));
  const mergedShelves = mergeShelvesLists(visibleLocalShelves, visibleRemoteShelves);

  // Persist both versions BEFORE any remote overwrite. A retry cannot
  // reconstruct an overwritten remote edition or note from the server.
  queue.saveSnapshot(localBooks);
  queue.setBookConflicts(conflicts, userId);

  const result: LibraryMergeResult = { books: mergedBooks, shelves: mergedShelves };
  const pushOk = await pushBooks(userId, mergedBooks);
  if (!isCurrent()) return null;
  // Even a partial write must return the safely pulled union for local use.
  // The caller applies it but retains pending changes and reports failure.
  if (!pushOk) return { ...result, incomplete: true };
  if (!await pushShelves(userId, mergedShelves)) return isCurrent() ? { ...result, incomplete: true } : null;
  if (!isCurrent()) return null;

  const booksDeleted = await deleteCloudBooks(userId, pendingBookDeletes);
  const shelvesDeleted = await deleteCloudShelves(userId, pendingShelfDeletes);
  if (!isCurrent()) return null;
  if (!booksDeleted || !shelvesDeleted) return { ...result, incomplete: true };
  useSyncQueue.getState().clearConfirmedDeletes(userId, pendingBookDeletes, pendingShelfDeletes);

  addBreadcrumb('sync', 'Merge sync completed', {
    mergedBooks: mergedBooks.length,
    mergedShelves: mergedShelves.length,
  });

  return { books: mergedBooks, shelves: mergedShelves };
}
