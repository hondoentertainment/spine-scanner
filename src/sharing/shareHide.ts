import { upsertUserBook } from '../../packages/shared/src/booksApi.ts';
import { e2eHooksEnabled } from '../lib/e2eHooks.ts';
import { supabase } from '../lib/supabase.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import { useBookStore } from '../store/useBookStore.ts';
import { useWantStore } from '../store/useWantStore.ts';
import type { BookEntry } from '../types.ts';
import type { WantedBook } from '../want/wantList.ts';
import { toPublicBooks } from './publicShare.ts';
import {
  refreshPublishedShareBooks,
  revokeAllActiveShares,
  ShareRequestError,
  shareDirectoryAvailable,
} from './shareClient.ts';

export const HIDE_SHARE_PENDING_KEY = 'spine-scanner-share-hide-pending';

export interface ShareHideResult {
  persisted: boolean;
  revoked: boolean;
  message: string;
}

function missingHideColumn(error: unknown): boolean {
  const message = error instanceof Error
    ? error.message
    : error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
      ? error.message
      : '';
  return /hide_from_share|database update/i.test(message);
}

function markHidePending(pending: boolean): void {
  try {
    if (pending) localStorage.setItem(HIDE_SHARE_PENDING_KEY, '1');
    else localStorage.removeItem(HIDE_SHARE_PENDING_KEY);
  } catch {
    // Private mode can block storage. The in-memory hide still applies on this device.
  }
}

export function shareHidePending(): boolean {
  try {
    return localStorage.getItem(HIDE_SHARE_PENDING_KEY) === '1';
  } catch {
    return false;
  }
}

async function refreshLocalPublishedBooks(userId: string): Promise<void> {
  if (!shareDirectoryAvailable()) return;
  const books = useBookStore.getState().books;
  const shelves = useBookStore.getState().shelves;
  for (const shelf of shelves) {
    const shelfBooks = books.filter((book) => (book.shelfIds || []).includes(shelf.id));
    await refreshPublishedShareBooks({
      userId,
      target: 'shelf',
      shelfId: shelf.id,
      books: shelfBooks.map((book) => ({
        title: book.title,
        author: book.author,
        coverImg: book.coverImg,
        hideFromShare: book.hideFromShare === true,
      })),
    });
  }
  const wanted = useWantStore.getState().items;
  await refreshPublishedShareBooks({
    userId,
    target: 'want_to_read',
    shelfId: null,
    books: wanted.map((book) => ({
      title: book.title,
      author: book.author,
      coverImg: book.coverImg,
      hideFromShare: book.hideFromShare === true,
    })),
  });
}

async function revokeBecauseHideCannotPersist(userId: string): Promise<ShareHideResult> {
  try {
    await revokeAllActiveShares(userId);
    markHidePending(false);
    return {
      persisted: false,
      revoked: true,
      message: 'This copy cannot save hidden books on the server yet, so public links were turned off. Hidden books stay off those pages.',
    };
  } catch {
    markHidePending(true);
    return {
      persisted: false,
      revoked: false,
      message: 'Could not turn off the public link. Hidden books may still appear until sharing is updated.',
    };
  }
}

async function persistOwnedHide(userId: string, book: BookEntry): Promise<void> {
  if (!supabase || e2eHooksEnabled()) return;
  const error = await upsertUserBook(supabase, userId, book);
  if (error) throw new ShareRequestError(error.message);
}

async function persistWantedHide(userId: string, itemId: string): Promise<void> {
  if (!supabase || e2eHooksEnabled()) return;
  const item = useWantStore.getState().items.find((entry) => entry.id === itemId);
  const hidden = item?.hideFromShare === true;
  const { error } = await supabase
    .from('want_to_read')
    .update({ hide_from_share: hidden })
    .eq('user_id', userId)
    .eq('id', itemId);
  if (!error) return;
  if (/hide_from_share/i.test(error.message ?? '') && !hidden) return;
  if (/hide_from_share/i.test(error.message ?? '') && hidden) {
    throw new ShareRequestError('Hiding a book from shared links needs a database update.');
  }
  throw new ShareRequestError(error.message);
}

let hideWriteChain: Promise<void> = Promise.resolve();

function enqueueHideWrite(task: () => Promise<ShareHideResult>): Promise<ShareHideResult> {
  const run = hideWriteChain.then(task, task);
  hideWriteChain = run.then(() => undefined, () => undefined);
  return run;
}

/**
 * Save a hide choice. If the database cannot store it, revoke public links
 * so a book marked hidden is not left on an existing share.
 */
export async function applyShareHideChange(options: {
  hidden: boolean;
  ownedBook?: BookEntry;
  wanted?: WantedBook;
}): Promise<ShareHideResult> {
  if (options.ownedBook) {
    useBookStore.getState().updateBook(options.ownedBook.id, { hideFromShare: options.hidden });
  }
  if (options.wanted) {
    useWantStore.getState().setWantedHidden(options.wanted.id, options.hidden);
  }

  return enqueueHideWrite(async () => {
    const userId = useAuthStore.getState().user?.id ?? null;
    if (!userId || !shareDirectoryAvailable()) {
      return { persisted: true, revoked: false, message: '' };
    }

    try {
      if (options.ownedBook) {
        const next = useBookStore.getState().books.find((book) => book.id === options.ownedBook?.id);
        if (next) await persistOwnedHide(userId, next);
      }
      if (options.wanted) await persistWantedHide(userId, options.wanted.id);
      await refreshLocalPublishedBooks(userId);
      markHidePending(false);
      return { persisted: true, revoked: false, message: '' };
    } catch (cause) {
      const hiding = useBookStore.getState().books.some((book) => book.hideFromShare)
        || useWantStore.getState().items.some((item) => item.hideFromShare);
      if (hiding && missingHideColumn(cause)) {
        return revokeBecauseHideCannotPersist(userId);
      }
      if (hiding) {
        return revokeBecauseHideCannotPersist(userId);
      }
      return {
        persisted: false,
        revoked: false,
        message: cause instanceof ShareRequestError ? cause.message : 'Could not update sharing for this book.',
      };
    }
  });
}

/** Visible books for a share panel, after hidden titles are removed. */
export function visibleShareBooks(books: Array<BookEntry | WantedBook>) {
  return toPublicBooks(books);
}
