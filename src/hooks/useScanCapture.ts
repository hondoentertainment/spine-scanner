import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { ManualIsbnFormHandle } from '../components/ManualIsbnForm.tsx';
import { useToast } from '../components/Toast.tsx';
import { runLibraryCloudOperation } from '../lib/libraryCloudOperations.ts';
import { deleteScannedBook, pushBooks } from '../lib/syncBooks.ts';
import { isConnectivityError, type ScanCaptureSource } from '../offline/scanQueueLogic.ts';
import { photoBlobForQueue } from '../offline/scanQueuePhoto.ts';
import { maySyncRestoredLibrary, queueCapturedScan } from '../offline/scanQueueService.ts';
import { validatedCatalogIsbn } from '../shelf/catalogRanking.ts';
import { libraryForLiveAdd } from '../shelf/liveMatchImport.ts';
import { importShelfBooks } from '../shelf/reviewImport.ts';
import type { ShelfReviewItem } from '../shelf/types.ts';
import { useAnalyticsStore } from '../store/useAnalyticsStore.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import { useBookStore } from '../store/useBookStore.ts';
import { useProfileStore } from '../store/useProfileStore.ts';
import { useSyncQueue } from '../store/useSyncQueue.ts';
import {
  activeScanShelfLocation,
  useScanShelfTagStore,
  withActiveScanShelfLocation,
} from '../store/useScanShelfTagStore.ts';
import type { BookEntry } from '../types.ts';
import { generateAmazonLink } from '../utils/amazonLink.ts';
import { batchSummaryMessage } from '../utils/batchSession.ts';
import { createPhotoOnlyBook } from '../utils/bookState.ts';
import { isValidIsbn, normalizeToIsbn13 } from '../utils/isbnValidation.ts';
import { isbnExistsInLibrary } from '../utils/libraryUtils.ts';
import { isOnline } from '../utils/network.ts';
import { useBookLookup } from './useBookLookup.ts';

export type ScanRequestOptions = {
  allowReview?: boolean;
  source?: ScanCaptureSource;
  /** Captured frame, kept with the ISBN when the lookup cannot run yet. */
  imageDataUrl?: string;
};

export type ScanHandlerResult = 'queued' | 'full' | void;

export type LiveAutoAddRequest = {
  title: string;
  author: string;
  isbn: string;
  confidence: number;
  previewUrl?: string;
  /** Keep this library entry until the replacement is stored. */
  replaceBookId?: string;
};

export type LiveAutoAddResult =
  | { status: 'added'; book: BookEntry }
  | { status: 'duplicate' }
  | { status: 'skipped' }
  | { status: 'queued' };

/** Scan, photo, and shelf-import handlers. Stays mounted so a batch summary can fire after leaving /scan. */
export function useScanCapture(online: boolean) {
  const navigate = useNavigate();
  const location = useLocation();
  const { lookupByIsbn, takeLookupMiss, loading, error } = useBookLookup();
  const { addBook, books, removeBook } = useBookStore();
  const { user } = useAuthStore();
  const { preferences } = useProfileStore();
  const { toast, confirm } = useToast();
  const { track } = useAnalyticsStore();
  const [recentAdd, setRecentAdd] = useState<{ title: string; isbn: string } | null>(null);
  const [isbnEntryActive, setIsbnEntryActive] = useState(false);
  const isbnFormRef = useRef<ManualIsbnFormHandle>(null);
  const batchMode = preferences.batchModeDefault;
  const batchBooksAddedRef = useRef(0);
  // Queue IDs, not captured rows: edits, deletes and snapshot restores may
  // happen while an earlier write or a library merge is in flight.
  const queueScanWrite = useCallback((write: { kind: 'upsert'; ids: string[] } | { kind: 'delete'; id: string }) => {
    if (!user?.id || !online || !maySyncRestoredLibrary()) return;
    const userId = user.id;
    void runLibraryCloudOperation(userId, async () => {
      const library = useBookStore.getState();
      if (useAuthStore.getState().user?.id !== userId || library.ownerId !== userId || !maySyncRestoredLibrary()) return;
      if (write.kind === 'delete') {
        // A recovery or re-add may have restored this copy while undo waited.
        if (library.books.some((book) => book.id === write.id)) return;
        if (!await deleteScannedBook(userId, write.id)) throw new Error('Cloud write incomplete');
      } else {
        const ids = new Set(write.ids);
        const queue = useSyncQueue.getState();
        const deleted = new Set(queue.deleteAccountId === userId ? queue.pendingBookDeletes : []);
        const books = library.books.filter((book) => ids.has(book.id) && !deleted.has(book.id));
        if (books.length > 0 && !await pushBooks(userId, books)) throw new Error('Cloud write incomplete');
      }
    }).catch(() => {
      if (useAuthStore.getState().user?.id === userId && useBookStore.getState().ownerId === userId) {
        const queue = useSyncQueue.getState();
        if (queue.pendingChanges === 0) queue.markDirty('Scan cloud write incomplete');
        queue.markSyncFailed();
        toast('Cloud sync failed. Changes saved locally.', 'warning');
      }
    });
  }, [user, online, toast]);

  const handlePhotoCapture = useCallback((imageDataUrl: string) => {
    const session = useScanShelfTagStore.getState().scanSession;
    const id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Math.random().toString(36).substring(2);
    const newBook = withActiveScanShelfLocation(createPhotoOnlyBook({ id, coverImg: imageDataUrl }));
    addBook(newBook);
    useScanShelfTagStore.getState().rememberBatch([newBook.id], 'append', session);
    track('book_added', { method: 'photo' });
    setRecentAdd({ title: newBook.title, isbn: newBook.isbn });
    toast(`Added ${newBook.title}`, 'success', 6000, undefined, {
      label: 'View',
      onClick: () => navigate(`/library?isbn=${encodeURIComponent(newBook.isbn)}`),
    });
    queueScanWrite({ kind: 'upsert', ids: [newBook.id] });
  }, [addBook, queueScanWrite, toast, track, navigate]);

  const handleShelfImport = useCallback((items: ShelfReviewItem[]) => {
    const session = useScanShelfTagStore.getState().scanSession;
    const current = useBookStore.getState().books;
    const { added, skippedDuplicates } = importShelfBooks(items, current, addBook, {
      location: activeScanShelfLocation(),
    });
    if (added.length > 0) {
      useScanShelfTagStore.getState().rememberBatch(added.map((book) => book.id), 'replace', session);
    }
    if (added.length === 0) {
      toast(skippedDuplicates > 0
        ? 'Those books are already in your library.'
        : 'Select at least one book to add.', 'info');
      return false;
    }
    added.forEach((book) => track('book_added', { method: 'shelf_scan', isbn: book.isbn }));
    const skippedNote = skippedDuplicates > 0 ? ` Skipped ${skippedDuplicates} duplicate ISBN${skippedDuplicates === 1 ? '' : 's'}.` : '';
    const label = added.length === 1 ? added[0].title : `${added.length} books`;
    setRecentAdd({ title: label, isbn: added[0].isbn });
    toast(`Added ${label}${skippedNote}`, 'success', 6000, undefined, {
      label: 'View',
      onClick: () => navigate(added.length === 1
        ? `/library?isbn=${encodeURIComponent(added[0].isbn)}`
        : '/library'),
    });
    queueScanWrite({ kind: 'upsert', ids: added.map((book) => book.id) });
    return true;
  }, [addBook, navigate, queueScanWrite, toast, track]);

  const handleLiveAutoAdd = useCallback(async (request: LiveAutoAddRequest): Promise<LiveAutoAddResult> => {
    const session = useScanShelfTagStore.getState().scanSession;
    const current = libraryForLiveAdd(useBookStore.getState().books, request.replaceBookId);
    const validIsbn = validatedCatalogIsbn(request.isbn);

    // Defense in depth: a title/author-only catalog work must stay in the
    // review flow even if a caller bypasses the live scheduler.
    if (!validIsbn) return { status: 'skipped' };

    if (isbnExistsInLibrary(validIsbn, current)) {
      toast('Already in your library. Keep scanning.', 'info');
      return { status: 'duplicate' };
    }
    const replacing = request.replaceBookId
      ? useBookStore.getState().books.find((book) => book.id === request.replaceBookId)
      : undefined;
    if (replacing && validatedCatalogIsbn(replacing.isbn) === validIsbn) {
      return { status: 'added', book: replacing };
    }
    const createId = () => (
      typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Math.random().toString(36).substring(2)
    );

    const finishAdd = (book: BookEntry): LiveAutoAddResult => {
      const placed = withActiveScanShelfLocation(book);
      addBook(placed);
      if (request.replaceBookId) {
        removeBook(request.replaceBookId);
        useScanShelfTagStore.getState().forgetBook(request.replaceBookId);
      }
      useScanShelfTagStore.getState().rememberBatch([placed.id], 'append', session);
      track('book_added', { method: 'live_spine', isbn: placed.isbn });
      if (batchMode) batchBooksAddedRef.current += 1;
      setRecentAdd({ title: placed.title, isbn: placed.isbn });
      queueScanWrite({ kind: 'upsert', ids: [placed.id] });
      return { status: 'added', book: placed };
    };

    const queueLiveIsbn = async (alreadyFailed: boolean): Promise<LiveAutoAddResult> => {
      const photo = await photoBlobForQueue(request.previewUrl).catch(() => undefined);
      const queuedLocation = activeScanShelfLocation();
      const queued = await queueCapturedScan({
        isbn: validIsbn,
        source: 'ocr',
        photo,
        alreadyFailed,
        ...(queuedLocation ?? {}),
      });
      if (queued.status === 'full') {
        toast('Offline queue is full. Discard a failed scan, or connect and try again.', 'error');
        return { status: 'skipped' };
      }
      if (queued.status === 'duplicate') {
        toast('That scan is already waiting to sync.', 'info');
        return { status: 'duplicate' };
      }
      toast('Saved on this device. We\'ll add it when you\'re back online.', 'info');
      return { status: 'queued' };
    };

    if (validIsbn && (!online || !isOnline())) {
      if (request.replaceBookId) {
        toast('Connect to replace this book. The current copy is still in your library.', 'info');
        return { status: 'skipped' };
      }
      return queueLiveIsbn(false);
    }

    if (validIsbn) {
      try {
        const metadata = await lookupByIsbn(validIsbn, true);
        if (metadata && validatedCatalogIsbn(metadata.isbn) === validIsbn) {
          const storedIsbn = validIsbn;
          if (isbnExistsInLibrary(storedIsbn, libraryForLiveAdd(useBookStore.getState().books, request.replaceBookId))) {
            toast('Already in your library. Keep scanning.', 'info');
            return { status: 'duplicate' };
          }
          return finishAdd({
            id: createId(),
            isbn: storedIsbn,
            title: metadata.title,
            author: metadata.authors.join(', '),
            pageCount: metadata.pageCount,
            amazonLink: generateAmazonLink(storedIsbn),
            coverImg: metadata.thumbnail,
            status: 'to-read',
            notes: '',
            dateAdded: new Date().toISOString(),
            shelfIds: [],
            metadataSource: metadata.source,
            ...(metadata.metadataConflicts?.length ? { needsReview: true, reviewReason: 'Catalog sources disagree. Verify the physical book.' } : {}),
          });
        }
        if (takeLookupMiss() === 'network' || !isOnline()) {
          if (request.replaceBookId) {
            toast('Connect to replace this book. The current copy is still in your library.', 'info');
            return { status: 'skipped' };
          }
          return queueLiveIsbn(true);
        }
      } catch (err) {
        if (isConnectivityError(err) || !isOnline()) {
          if (request.replaceBookId) {
            toast('Connect to replace this book. The current copy is still in your library.', 'info');
            return { status: 'skipped' };
          }
          return queueLiveIsbn(true);
        }
      }
    }

    const title = request.title.trim() || 'Unknown Title';
    const author = request.author.trim() || 'Unknown Author';
    return finishAdd({
      id: createId(),
      isbn: validIsbn,
      title,
      author,
      pageCount: 0,
      amazonLink: generateAmazonLink(validIsbn),
      coverImg: request.previewUrl || '',
      status: 'to-read',
      notes: '',
      dateAdded: new Date().toISOString(),
      shelfIds: [],
      needsReview: true,
      reviewReason: 'Printed ISBN read repeatedly, but the exact catalog edition could not be verified. Confirm the details.',
      metadataSource: 'manual',
    });
  }, [addBook, batchMode, lookupByIsbn, online, queueScanWrite, removeBook, takeLookupMiss, toast, track]);

  const handleUndoLiveAdd = useCallback((bookId: string) => {
    const book = useBookStore.getState().books.find((entry) => entry.id === bookId);
    if (!book) return;
    removeBook(bookId);
    useScanShelfTagStore.getState().forgetBook(bookId);
    setRecentAdd((current) => (current?.isbn === book.isbn ? null : current));
    toast(`Removed ${book.title}`, 'info');
    queueScanWrite({ kind: 'delete', id: bookId });
  }, [queueScanWrite, removeBook, toast]);

  useEffect(() => {
    if (!batchMode) batchBooksAddedRef.current = 0;
  }, [batchMode]);

  // B5: when a batch-scan session ends (user leaves the scanner), surface a
  // session summary so multi-book sessions get a clear closing confirmation.
  const prevPathRef = useRef(location.pathname);
  useEffect(() => {
    const prevPath = prevPathRef.current;
    prevPathRef.current = location.pathname;
    const scanning = (path: string) => path === '/' || path === '/scan';
    if (scanning(prevPath) && !scanning(location.pathname)) {
      if (batchBooksAddedRef.current > 0) {
        toast(batchSummaryMessage(batchBooksAddedRef.current), 'success', 5000);
        batchBooksAddedRef.current = 0;
      }
      useScanShelfTagStore.getState().clearLastBatch();
    }
  }, [location.pathname, toast]);

  const addBookAndOpen = useCallback((newBook: BookEntry, trackMethod: string, session: number) => {
    const placed = withActiveScanShelfLocation(newBook);
    addBook(placed);
    useScanShelfTagStore.getState().rememberBatch([placed.id], 'append', session);
    track('book_added', { method: trackMethod, isbn: placed.isbn });
    if (batchMode) batchBooksAddedRef.current += 1;
    setRecentAdd({ title: placed.title, isbn: placed.isbn });
    toast(`Added ${placed.title}`, 'success', 6000, undefined, {
      label: 'View',
      onClick: () => navigate(`/library?isbn=${encodeURIComponent(placed.isbn)}`),
    });

    queueScanWrite({ kind: 'upsert', ids: [placed.id] });
  }, [addBook, batchMode, navigate, queueScanWrite, toast, track]);

  const saveForLater = async (
    isbn: string,
    options: ScanRequestOptions,
    alreadyFailed: boolean,
  ): Promise<ScanHandlerResult> => {
    const photo = await photoBlobForQueue(options.imageDataUrl).catch(() => undefined);
    const queuedLocation = activeScanShelfLocation();
    const result = await queueCapturedScan({
      isbn,
      source: options.source ?? 'scan',
      photo,
      alreadyFailed,
      ...(queuedLocation ?? {}),
    });
    if (result.status === 'full') {
      toast('Offline queue is full. Discard a failed scan, or connect and try again.', 'error');
      return 'full';
    }
    if (result.status === 'duplicate') {
      toast('That scan is already waiting to sync.', 'info');
    } else {
      toast('Saved on this device. We\'ll add it when you\'re back online.', 'info');
    }
    return 'queued';
  };

  const handleScan = async (isbn: string, options: ScanRequestOptions = {}): Promise<ScanHandlerResult> => {
    const session = useScanShelfTagStore.getState().scanSession;
    const normalizedInput = isbn.replace(/[^0-9Xx]/g, '').replace(/x$/i, 'X') || isbn;
    const isChecksumValid = isValidIsbn(normalizedInput);
    const canReviewInvalid = options.allowReview === true && !isChecksumValid;

    if (preferences.warnOnDuplicateIsbn !== false && isbnExistsInLibrary(normalizedInput, books)) {
      if (batchMode && options.source !== 'manual') {
        toast('Already in your library. Keep scanning.', 'info');
        return;
      }
      const openInLibrary = await confirm({
        title: 'Book already in library',
        message: 'You already added this book. Open it in your library instead?',
        confirmLabel: 'Open in library',
        cancelLabel: 'Dismiss',
      });
      if (openInLibrary) {
        navigate(`/library?isbn=${encodeURIComponent(normalizedInput)}`);
      }
      return;
    }

    if (!isChecksumValid) {
      if (!canReviewInvalid) {
        toast('That ISBN looks incomplete. Try again or add it for review.', 'error');
        return;
      }

      const reviewBook: BookEntry = {
        id: typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Math.random().toString(36).substring(2),
        isbn: normalizedInput,
        title: 'Review ISBN Entry',
        author: 'Manual Entry',
        pageCount: 0,
        amazonLink: generateAmazonLink(normalizedInput),
        coverImg: '',
        status: 'to-read',
        notes: 'Added from manual ISBN entry. Verify the ISBN and complete the details.',
        dateAdded: new Date().toISOString(),
        shelfIds: [],
        needsReview: true,
        reviewReason: 'Manual ISBN needs verification.',
        metadataSource: 'manual',
      };

      addBookAndOpen(reviewBook, 'manual_review', session);
      return;
    }

    if (!online || !isOnline()) {
      return saveForLater(normalizedInput, options, false);
    }

    try {
      const metadata = await lookupByIsbn(normalizedInput);
      if (metadata) {
        const storedIsbn = normalizeToIsbn13(metadata.isbn);
        const newBook: BookEntry = {
          id: typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Math.random().toString(36).substring(2),
          isbn: storedIsbn,
          title: metadata.title,
          author: metadata.authors.join(', '),
          pageCount: metadata.pageCount,
          amazonLink: generateAmazonLink(storedIsbn),
          coverImg: metadata.thumbnail,
          status: 'to-read',
          notes: '',
          dateAdded: new Date().toISOString(),
          shelfIds: [],
          metadataSource: metadata.source,
        };
        addBookAndOpen(newBook, options.source === 'manual' ? 'manual' : 'scan', session);
      } else if (takeLookupMiss() === 'network' || !isOnline()) {
        return saveForLater(normalizedInput, options, true);
      } else {
        const addAnyway = await confirm({
          title: 'No metadata found',
          message: `We couldn't find details for ISBN ${normalizedInput}. Add it anyway so you can fill them in manually?`,
          confirmLabel: 'Add anyway',
          cancelLabel: 'Cancel',
        });
        if (addAnyway) {
          const storedIsbn = normalizeToIsbn13(normalizedInput);
          const newBook: BookEntry = {
            id: typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Math.random().toString(36).substring(2),
            isbn: storedIsbn,
            title: 'Unknown Title',
            author: 'Unknown Author',
            pageCount: 0,
            amazonLink: generateAmazonLink(storedIsbn),
            coverImg: '',
            status: 'to-read',
            notes: '',
            dateAdded: new Date().toISOString(),
            shelfIds: [],
            needsReview: true,
            reviewReason: 'Metadata not found. Add details manually.',
            metadataSource: 'manual',
          };
          addBookAndOpen(newBook, options.source === 'manual' ? 'manual_no_metadata' : 'scan_no_metadata', session);
        } else {
          toast('No metadata found for that ISBN.', 'error');
        }
      }
    } catch (err) {
      console.error('[App] Error during scan handler:', err);
      if (isConnectivityError(err) || !isOnline()) {
        return saveForLater(normalizedInput, options, true);
      }
      toast('Book lookup failed. Try again or add the ISBN manually.', 'error');
    }
  };

  return {
    isbnFormRef,
    loading,
    error,
    isbnEntryActive,
    setIsbnEntryActive,
    recentAdd,
    setRecentAdd,
    handleScan,
    handlePhotoCapture,
    handleShelfImport,
    handleLiveAutoAdd,
    handleUndoLiveAdd,
  };
}
