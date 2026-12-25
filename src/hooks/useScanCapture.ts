import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { ManualIsbnFormHandle } from '../components/ManualIsbnForm.tsx';
import { useToast } from '../components/Toast.tsx';
import { pushBooks } from '../lib/syncBooks.ts';
import { isConnectivityError, type ScanCaptureSource } from '../offline/scanQueueLogic.ts';
import { photoBlobForQueue } from '../offline/scanQueuePhoto.ts';
import { queueCapturedScan } from '../offline/scanQueueService.ts';
import { titleAuthorExists } from '../shelf/liveAutoAdd.ts';
import { importShelfBooks } from '../shelf/reviewImport.ts';
import { lookupShelfCandidates } from '../shelf/shelfLookup.ts';
import { canonicalizeLiveHit, pickVerifiedLiveHit } from '../shelf/liveMatch.ts';
import type { ShelfMetadataHit, ShelfReviewItem } from '../shelf/types.ts';
import { useAnalyticsStore } from '../store/useAnalyticsStore.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import { useBookStore } from '../store/useBookStore.ts';
import { useProfileStore } from '../store/useProfileStore.ts';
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
  ocrText?: string;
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

  const handlePhotoCapture = useCallback((imageDataUrl: string) => {
    const id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Math.random().toString(36).substring(2);
    const newBook = createPhotoOnlyBook({ id, coverImg: imageDataUrl });
    addBook(newBook);
    track('book_added', { method: 'photo' });
    setRecentAdd({ title: newBook.title, isbn: newBook.isbn });
    toast(`Added ${newBook.title}`, 'success', 6000, undefined, {
      label: 'View',
      onClick: () => navigate(`/library?isbn=${encodeURIComponent(newBook.isbn)}`),
    });
    if (user && online) {
      void pushBooks(user.id, [...books, newBook]).catch(() => toast('Cloud sync failed. Changes saved locally.', 'warning'));
    }
  }, [addBook, books, user, online, toast, track, navigate]);

  const handleShelfImport = useCallback((items: ShelfReviewItem[]) => {
    const current = useBookStore.getState().books;
    const { added, skippedDuplicates } = importShelfBooks(items, current, addBook);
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
    if (user && online) {
      const next = useBookStore.getState().books;
      void pushBooks(user.id, next).catch(() => toast('Cloud sync failed. Changes saved locally.', 'warning'));
    }
    return true;
  }, [addBook, navigate, online, toast, track, user]);

  const handleLiveAutoAdd = useCallback(async (request: LiveAutoAddRequest): Promise<LiveAutoAddResult> => {
    const current = useBookStore.getState().books;
    const rawIsbn = request.isbn.replace(/[^0-9Xx]/g, '').replace(/x$/i, 'X');
    const validIsbn = (rawIsbn.length === 10 || rawIsbn.length === 13) && isValidIsbn(rawIsbn)
      ? normalizeToIsbn13(rawIsbn)
      : '';

    if (validIsbn && isbnExistsInLibrary(validIsbn, current)) {
      toast('Already in your library. Keep scanning.', 'info');
      return { status: 'duplicate' };
    }
    if (!validIsbn && titleAuthorExists(request.title, request.author, current)) {
      toast('Already in your library. Keep scanning.', 'info');
      return { status: 'duplicate' };
    }

    const createId = () => (
      typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Math.random().toString(36).substring(2)
    );

    const finishAdd = (book: BookEntry): LiveAutoAddResult => {
      addBook(book);
      track('book_added', { method: 'live_spine', isbn: book.isbn });
      if (batchMode) batchBooksAddedRef.current += 1;
      setRecentAdd({ title: book.title, isbn: book.isbn });
      if (user && online) {
        const next = useBookStore.getState().books;
        void pushBooks(user.id, next).catch(() => toast('Cloud sync failed. Changes saved locally.', 'warning'));
      }
      return { status: 'added', book };
    };

    const queueLiveIsbn = async (alreadyFailed: boolean): Promise<LiveAutoAddResult> => {
      const photo = await photoBlobForQueue(request.previewUrl).catch(() => undefined);
      const queued = await queueCapturedScan({
        isbn: validIsbn,
        source: 'ocr',
        photo,
        alreadyFailed,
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
      return queueLiveIsbn(false);
    }

    if (validIsbn) {
      try {
        const metadata = await lookupByIsbn(validIsbn);
        if (metadata) {
          const storedIsbn = normalizeToIsbn13(metadata.isbn);
          if (isbnExistsInLibrary(storedIsbn, useBookStore.getState().books)) {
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
          });
        }
        if (takeLookupMiss() === 'network' || !isOnline()) {
          return queueLiveIsbn(true);
        }
      } catch (err) {
        if (isConnectivityError(err) || !isOnline()) {
          return queueLiveIsbn(true);
        }
      }
    }

    let title = request.title.trim() || 'Unknown Title';
    let author = request.author.trim() || 'Unknown Author';
    let isbn = validIsbn;
    let pageCount = 0;
    let coverImg = request.previewUrl || '';
    let metadataSource: BookEntry['metadataSource'] = 'manual';
    let verifiedHit = false;

    const ocrText = (request.ocrText || `${title} ${author}`).trim();
    if (!isbn && title !== 'Unknown Title' && online && isOnline()) {
      try {
        const titleTokens = ocrText
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .split(/\s+/)
          .filter((token) => token.length >= 4)
          .sort((a, b) => b.length - a.length);
        const queries = [
          [ocrText || title, author === 'Unknown Author' ? '' : author],
          [title, author === 'Unknown Author' ? '' : author],
          [title, ''],
          ...titleTokens.slice(0, 2).map((token) => [token, ''] as [string, string]),
        ];
        const hits: ShelfMetadataHit[] = [];
        const seen = new Set<string>();
        for (const [queryTitle, queryAuthor] of queries) {
          if (!queryTitle || queryTitle === 'Unknown Title') continue;
          const found = await lookupShelfCandidates(queryTitle, queryAuthor);
          for (const candidate of found) {
            const key = (candidate.isbn || `${candidate.title}|${candidate.author}`).toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            hits.push(candidate);
          }
          if (pickVerifiedLiveHit(hits, ocrText, { title, author })) break;
        }
        const picked = pickVerifiedLiveHit(hits, ocrText, { title, author });
        const hit = picked ? canonicalizeLiveHit(picked, ocrText) : null;
        if (hit) {
          verifiedHit = true;
          title = hit.title || title;
          author = hit.author || author;
          pageCount = hit.pageCount || 0;
          if (hit.thumbnail) coverImg = hit.thumbnail;
          metadataSource = hit.source;
          const hitIsbn = hit.isbn.replace(/[^0-9Xx]/g, '');
          if ((hitIsbn.length === 10 || hitIsbn.length === 13) && isValidIsbn(hitIsbn)) {
            isbn = normalizeToIsbn13(hitIsbn);
            if (isbnExistsInLibrary(isbn, useBookStore.getState().books)) {
              toast('Already in your library. Keep scanning.', 'info');
              return { status: 'duplicate' };
            }
          }
        }
      } catch {
        /* Keep the on-device read when lookup is unreachable. */
      }
    }

    // Live conversion only writes a confirmed book. A weak OCR mashup or an
    // unverified first search hit stays outlined instead of entering the library.
    if (!isbn && !verifiedHit) {
      return { status: 'skipped' };
    }

    if (isbn) {
      return finishAdd({
        id: createId(),
        isbn,
        title,
        author,
        pageCount,
        amazonLink: generateAmazonLink(isbn),
        coverImg,
        status: 'to-read',
        notes: '',
        dateAdded: new Date().toISOString(),
        shelfIds: [],
        needsReview: title === 'Unknown Title' || author === 'Unknown Author',
        reviewReason: title === 'Unknown Title' || author === 'Unknown Author'
          ? 'Added from a live spine. Confirm the details.'
          : '',
        metadataSource,
      });
    }

    const id = createId();
    return finishAdd({
      id,
      isbn: `photo-${id}`,
      isPhotoOnly: true,
      title,
      author,
      pageCount,
      amazonLink: '',
      coverImg,
      status: 'to-read',
      notes: '',
      dateAdded: new Date().toISOString(),
      shelfIds: [],
      needsReview: true,
      reviewReason: 'Matched from the spine text. Confirm the edition if needed.',
      metadataSource,
    });
  }, [addBook, batchMode, lookupByIsbn, online, takeLookupMiss, toast, track, user]);

  const handleUndoLiveAdd = useCallback((bookId: string) => {
    const book = useBookStore.getState().books.find((entry) => entry.id === bookId);
    if (!book) return;
    removeBook(bookId);
    setRecentAdd((current) => (current?.isbn === book.isbn ? null : current));
    toast(`Removed ${book.title}`, 'info');
    if (user && online) {
      const next = useBookStore.getState().books;
      void pushBooks(user.id, next).catch(() => toast('Cloud sync failed. Changes saved locally.', 'warning'));
    }
  }, [online, removeBook, toast, user]);

  useEffect(() => {
    if (!batchMode) batchBooksAddedRef.current = 0;
  }, [batchMode]);

  // B5: when a batch-scan session ends (user leaves the scanner), surface a
  // session summary so multi-book sessions get a clear closing confirmation.
  const prevPathRef = useRef(location.pathname);
  useEffect(() => {
    const prevPath = prevPathRef.current;
    prevPathRef.current = location.pathname;
    if (prevPath === '/scan' && location.pathname !== '/scan' && batchBooksAddedRef.current > 0) {
      toast(batchSummaryMessage(batchBooksAddedRef.current), 'success', 5000);
      batchBooksAddedRef.current = 0;
    }
  }, [location.pathname, toast]);

  const addBookAndOpen = useCallback((newBook: BookEntry, trackMethod: string) => {
    addBook(newBook);
    track('book_added', { method: trackMethod, isbn: newBook.isbn });
    if (batchMode) batchBooksAddedRef.current += 1;
    setRecentAdd({ title: newBook.title, isbn: newBook.isbn });
    toast(`Added ${newBook.title}`, 'success', 6000, undefined, {
      label: 'View',
      onClick: () => navigate(`/library?isbn=${encodeURIComponent(newBook.isbn)}`),
    });

    if (user && online) {
      void pushBooks(user.id, [...books, newBook]).catch(() => toast('Cloud sync failed. Changes saved locally.', 'warning'));
    }
  }, [addBook, batchMode, books, navigate, online, toast, track, user]);

  const saveForLater = async (
    isbn: string,
    options: ScanRequestOptions,
    alreadyFailed: boolean,
  ): Promise<ScanHandlerResult> => {
    const photo = await photoBlobForQueue(options.imageDataUrl).catch(() => undefined);
    const result = await queueCapturedScan({
      isbn,
      source: options.source ?? 'scan',
      photo,
      alreadyFailed,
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

      addBookAndOpen(reviewBook, 'manual_review');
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
        addBookAndOpen(newBook, options.source === 'manual' ? 'manual' : 'scan');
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
          addBookAndOpen(newBook, options.source === 'manual' ? 'manual_no_metadata' : 'scan_no_metadata');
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
