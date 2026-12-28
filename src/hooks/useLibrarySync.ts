import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../components/Toast.tsx';
import { getCloudLinkDecision, setCloudLinkDecision, shouldOfferLocalMerge } from '../lib/cloudLink.ts';
import { addBreadcrumb, captureException } from '../lib/errorMonitoring.ts';
import { runLibraryCloudOperation } from '../lib/libraryCloudOperations.ts';
import { mergeSync, pullBooks, type LibraryMergeResult } from '../lib/syncBooks.ts';
import { reconcileInFlightLibrary, type LibrarySnapshot } from '../lib/reconcileInFlightLibrary.ts';
import { bindRestoredLibrary, LEGACY_UNOWNED_LIBRARY_ID } from '../../packages/shared/src/libraryAccount.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import { useBookStore } from '../store/useBookStore.ts';
import { useSyncQueue } from '../store/useSyncQueue.ts';
import { registerLibraryCloudRefresh, type CloudFlushResult } from './libraryCloudRefresh.ts';
import { useOnlineStatus } from './useOnlineStatus.ts';

/** First-sign-in merge, dirty tracking, and the cloud flush queue. */
export function useLibrarySync() {
  const { user, loading: authLoading } = useAuthStore();
  const { books, setBooks, shelves, setShelves } = useBookStore();
  const { pendingChanges, markDirty, markSynced, markSyncFailed, flushing, setFlushing } = useSyncQueue();
  const lastSyncFailedAt = useSyncQueue((s) => s.lastSyncFailedAt);
  const lastSyncedAt = useSyncQueue((s) => s.lastSyncedAt);
  const syncFailedRecently = lastSyncFailedAt != null && Date.now() - lastSyncFailedAt < 90_000;
  const { online, justReconnected, clearReconnected } = useOnlineStatus();
  const { toast } = useToast();
  const [mergeOffer, setMergeOffer] = useState<{ count: number } | null>(null);
  const [mergeError, setMergeError] = useState<string | null>(null);

  const initialSyncDone = useRef(false);
  const prevBooksRef = useRef(books);
  const prevShelvesRef = useRef(shelves);
  const epoch = useRef(0);
  const signedOutThisSession = useRef(false);
  const isActive = useCallback((id: string, requestEpoch: number) =>
    epoch.current === requestEpoch && useAuthStore.getState().user?.id === id, []);

  const applyResult = useCallback((before: LibrarySnapshot, merged: LibraryMergeResult) => {
    const next = reconcileInFlightLibrary(before, useBookStore.getState(), merged);
    setBooks(next.books);
    setShelves(next.shelves);
    prevBooksRef.current = useBookStore.getState().books;
    prevShelvesRef.current = useBookStore.getState().shelves;
    if ((next.changedDuringSync || merged.incomplete) && useSyncQueue.getState().pendingChanges === 0) {
      markDirty(merged.incomplete ? 'Incomplete cloud sync' : 'Library edited during sync');
    }
    // A successful pull can still leave local edits pending. That is not an
    // incomplete cloud merge, and the caller must not report it as one.
    return {
      cloudComplete: !merged.incomplete,
      changedDuringSync: next.changedDuringSync,
    };
  }, [setBooks, setShelves, markDirty]);

  useEffect(() => {
    if (authLoading) return;
    const requestEpoch = ++epoch.current;
    const userId = user?.id;
    initialSyncDone.current = false;
    setMergeOffer(null);
    setMergeError(null);
    const library = useBookStore.getState();
    if (!userId) signedOutThisSession.current = true;
    if (
      userId
      && !signedOutThisSession.current
      && library.ownerUnassigned
      && !library.ownerId
    ) {
      // Session restore: this account was already signed in when the unowned library loaded.
      useBookStore.setState(bindRestoredLibrary({
        books: library.books,
        shelves: library.shelves,
        ownerId: library.ownerId,
        ownerUnassigned: library.ownerUnassigned,
        librariesByAccount: library.librariesByAccount,
      }, userId));
    } else if (library.ownerId !== (userId ?? null) || library.ownerUnassigned) {
      // Park a previous account's library rather than uploading it under a new ID.
      if (library.ownerId) useSyncQueue.getState().parkAccountSyncState(library.ownerId);
      library.claimAccount(userId ?? null);
    }
    setFlushing(false);
    if (!userId) return;
    const queue = useSyncQueue.getState();
    if (queue.conflictAccountId !== userId) queue.restoreAccountSyncState(userId);
    const current = () => isActive(userId, requestEpoch);
    const { books: localBooks, shelves: localShelves } = useBookStore.getState();
    const legacyLibrary = useBookStore.getState().librariesByAccount[LEGACY_UNOWNED_LIBRARY_ID];
    const legacyBooks = legacyLibrary?.books ?? [];
    const legacyShelves = legacyLibrary?.shelves ?? [];
    const legacyCount = legacyBooks.length + legacyShelves.length;
    prevBooksRef.current = localBooks;
    prevShelvesRef.current = localShelves;
    const decision = getCloudLinkDecision(userId);
    const action = shouldOfferLocalMerge({
      localBookCount: localBooks.length + legacyCount,
      pendingCloudLink: useAuthStore.getState().pendingCloudLink,
      decision,
    });
    const offerLegacyLibrary = legacyCount > 0 && decision !== 'later';

    if (action === 'offer' || offerLegacyLibrary) {
      if (decision == null) setCloudLinkDecision(userId, 'offer');
      setMergeOffer({ count: localBooks.length + legacyCount });
      initialSyncDone.current = true;
      prevBooksRef.current = localBooks;
      prevShelvesRef.current = localShelves;
      return;
    }

    if (action === 'hold') {
      // A declined cloud link must not hide a parked pre-account library.
      // Keep those rows on this device without uploading them.
      if (legacyCount > 0) {
        const currentLibrary = useBookStore.getState();
        setBooks([...legacyBooks, ...currentLibrary.books]);
        setShelves([...legacyShelves, ...currentLibrary.shelves]);
        const librariesByAccount = { ...currentLibrary.librariesByAccount };
        delete librariesByAccount[LEGACY_UNOWNED_LIBRARY_ID];
        useBookStore.setState({ librariesByAccount, ownerId: userId, ownerUnassigned: false });
      }
      setMergeOffer(null);
      initialSyncDone.current = true;
      prevBooksRef.current = useBookStore.getState().books;
      prevShelvesRef.current = useBookStore.getState().shelves;
      return;
    }

    const doInitialSync = async () => {
      setFlushing(true);
      try {
        await runLibraryCloudOperation(userId, async () => {
          if (!current()) return;
          const before = useBookStore.getState();
          const merged = await mergeSync(userId, before.books, before.shelves, current);
          if (!current()) return;
          const applied = merged ? applyResult(before, merged) : null;
          if (merged && applied?.cloudComplete) {
            if (!applied.changedDuringSync) markSynced();
            setCloudLinkDecision(userId, 'merged');
            useAuthStore.setState({ pendingCloudLink: false });
          } else {
            markSyncFailed();
          }
        });
      } catch (err) {
        if (current()) {
          captureException(err, { area: 'initialLibrarySync' });
          markSyncFailed();
        }
      } finally {
        if (current()) {
          setFlushing(false);
          initialSyncDone.current = true;
          prevBooksRef.current = useBookStore.getState().books;
          prevShelvesRef.current = useBookStore.getState().shelves;
        }
      }
    };

    void doInitialSync();
    return () => { epoch.current += 1; };
    // Books are read at sign-in so a later edit does not retrigger the first merge.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, authLoading]);

  useEffect(() => {
    if (!user || !initialSyncDone.current || useBookStore.getState().ownerId !== user.id) return;
    const current = useBookStore.getState();
    if (current.books !== prevBooksRef.current || current.shelves !== prevShelvesRef.current) {
      const libraryChanged = current.books !== prevBooksRef.current;
      markDirty(libraryChanged ? 'Library edited on this device' : 'Shelves edited on this device');
    }
    prevBooksRef.current = current.books;
    prevShelvesRef.current = current.shelves;
  }, [books, shelves, user, markDirty]);

  const flushQueue = useCallback(async (
    options?: { toastOnFailure?: boolean },
  ): Promise<CloudFlushResult> => {
    if (!user) return { ok: false, reason: 'signed-out' };
    if (useSyncQueue.getState().flushing) return { ok: false, reason: 'busy' };
    const requestEpoch = epoch.current;
    const current = () => isActive(user.id, requestEpoch);
    if (!current()) return { ok: false, reason: 'signed-out' };
    const toastOnFailure = options?.toastOnFailure !== false;
    setFlushing(true);
    try {
      return await runLibraryCloudOperation<CloudFlushResult>(user.id, async () => {
        if (!current()) return { ok: false, reason: 'signed-out' };
        const before = useBookStore.getState();
        addBreadcrumb('sync', 'Attempting queue flush', {
          pendingChanges,
          hasUser: Boolean(user),
        });
        const merged = await mergeSync(user.id, before.books, before.shelves, current);
        if (!current()) return { ok: false, reason: 'signed-out' };
        const applied = merged ? applyResult(before, merged) : null;
        if (merged && applied?.cloudComplete) {
          if (!applied.changedDuringSync) markSynced();
          if (user?.id) {
            setCloudLinkDecision(user.id, 'merged');
            useAuthStore.setState({ pendingCloudLink: false });
            setMergeOffer(null);
          }
          addBreadcrumb('sync', applied.changedDuringSync ? 'Queue flush left changes pending' : 'Queue flush succeeded', {
            books: merged.books.length,
            shelves: merged.shelves.length,
          });
          return applied.changedDuringSync ? { ok: false, reason: 'pending' } : { ok: true };
        }
        if (current()) {
          markSyncFailed();
          if (toastOnFailure) toast('Sync incomplete. Your local changes are still saved.', 'error');
        }
        return { ok: false, reason: 'unreachable' };
      });
    } catch (err) {
      console.error('[sync] Flush failed:', err);
      captureException(err, {
        area: 'flushQueue',
        pendingChanges,
        localBookCount: books.length,
        localShelfCount: shelves.length,
      });
      if (current()) {
        markSyncFailed();
        if (toastOnFailure) toast('Sync failed. Will retry when online.', 'error');
      }
      return { ok: false, reason: 'failed' };
    } finally {
      if (current()) setFlushing(false);
    }
  }, [user, books, shelves, applyResult, isActive, markSynced, markSyncFailed, setFlushing, toast, pendingChanges]);

  useEffect(() => {
    registerLibraryCloudRefresh(() => flushQueue({ toastOnFailure: false }));
    return () => registerLibraryCloudRefresh(null);
  }, [flushQueue]);

  useEffect(() => {
    if (!justReconnected || useSyncQueue.getState().flushing) return;
    clearReconnected();
    const linkDecision = user?.id ? getCloudLinkDecision(user.id) : null;
    if (user && pendingChanges > 0 && !flushing && linkDecision !== 'later' && linkDecision !== 'offer') {
      void flushQueue().then((result) => {
        if (result.ok && useAuthStore.getState().user?.id === user.id && useSyncQueue.getState().pendingChanges === 0) {
          toast('Back online – changes synced', 'success');
        }
      });
    }
  }, [justReconnected, user, pendingChanges, flushing, clearReconnected, flushQueue, toast]);

  const acceptCloudMerge = useCallback(async () => {
    if (!user?.id || useSyncQueue.getState().flushing) return;
    const requestEpoch = epoch.current;
    const current = () => isActive(user.id, requestEpoch);
    setMergeError(null);
    setFlushing(true);
    try {
      await runLibraryCloudOperation(user.id, async () => {
        if (!current()) return;
        const legacy = useBookStore.getState().librariesByAccount[LEGACY_UNOWNED_LIBRARY_ID];
        if (legacy && (legacy.books.length > 0 || legacy.shelves.length > 0)) {
          const currentLibrary = useBookStore.getState();
          setBooks([...legacy.books, ...currentLibrary.books]);
          setShelves([...legacy.shelves, ...currentLibrary.shelves]);
          const librariesByAccount = { ...currentLibrary.librariesByAccount };
          delete librariesByAccount[LEGACY_UNOWNED_LIBRARY_ID];
          useBookStore.setState({ librariesByAccount, ownerId: user.id, ownerUnassigned: false });
        }
        const mergeBefore = useBookStore.getState();
        const merged = await mergeSync(user.id, mergeBefore.books, mergeBefore.shelves, current);
        if (!current()) return;
        const applied = merged ? applyResult(mergeBefore, merged) : null;
        if (!merged || !applied?.cloudComplete) {
          markSyncFailed();
          setMergeError(merged
            ? 'Sync is incomplete. Your combined library is saved on this device; some account updates may have succeeded. Retry to finish.'
            : 'Could not reach your account. Your local books are safe; account updates could not be confirmed.');
          return;
        }
        if (!applied.changedDuringSync) markSynced();
        setCloudLinkDecision(user.id, 'merged');
        useAuthStore.setState({ pendingCloudLink: false });
        setMergeOffer(null);
        toast('Merged this device into your account. Nothing was deleted.', 'success');
      });
    } catch (err) {
      if (current()) {
        captureException(err, { area: 'acceptCloudMerge' });
        markSyncFailed();
        setMergeError('Sync could not finish. Your local books are safe; retry to confirm the account updates.');
      }
    } finally {
      if (current()) setFlushing(false);
    }
  }, [user, applyResult, isActive, markSynced, markSyncFailed, setBooks, setShelves, setFlushing, toast]);

  const declineCloudMerge = useCallback(() => {
    if (user?.id) setCloudLinkDecision(user.id, 'later');
    const legacy = useBookStore.getState().librariesByAccount[LEGACY_UNOWNED_LIBRARY_ID];
    if (legacy && (legacy.books.length > 0 || legacy.shelves.length > 0)) {
      const currentLibrary = useBookStore.getState();
      setBooks([...legacy.books, ...currentLibrary.books]);
      setShelves([...legacy.shelves, ...currentLibrary.shelves]);
      const librariesByAccount = { ...currentLibrary.librariesByAccount };
      delete librariesByAccount[LEGACY_UNOWNED_LIBRARY_ID];
      useBookStore.setState({
        librariesByAccount,
        ownerId: user?.id ?? currentLibrary.ownerId,
        ownerUnassigned: false,
      });
    }
    useAuthStore.setState({ pendingCloudLink: false });
    setMergeOffer(null);
    setMergeError(null);
    toast('Your books stay on this device. Use Sync when you want them in your account.', 'info');
  }, [user, setBooks, setShelves, toast]);

  // Read-only discovery of connector imports. Never push a stale library, clear
  // pending edits, or bypass the account-scoped scan/sync serialization.
  useEffect(() => {
    const userId = user?.id;
    if (!userId || !online || authLoading) return;
    const requestEpoch = epoch.current;
    let cancelled = false;
    let running = false;
    const eligible = () => !cancelled && isActive(userId, requestEpoch)
      && initialSyncDone.current && getCloudLinkDecision(userId) === 'merged'
      && useBookStore.getState().ownerId === userId
      && !useSyncQueue.getState().flushing && document.visibilityState !== 'hidden';
    const refreshImports = async () => {
      if (running || !eligible()) return;
      running = true;
      try {
        await runLibraryCloudOperation(userId, async () => {
          if (!eligible()) return;
          const remote = await pullBooks(userId);
          if (!remote || !eligible()) return;
          const library = useBookStore.getState();
          // If an edit has not yet been observed by dirty tracking, defer the
          // import instead of resetting the ref and accidentally marking it clean.
          if (library.books !== prevBooksRef.current || library.shelves !== prevShelvesRef.current) return;
          const queue = useSyncQueue.getState();
          const excluded = new Set(library.books.map((book) => book.id));
          if (queue.deleteAccountId === userId) {
            for (const id of queue.pendingBookDeletes) excluded.add(id);
          }
          const added = remote.filter((book) => {
            if (!/^chatgpt-[0-9a-f]{64}$/.test(book.id) || excluded.has(book.id)) return false;
            excluded.add(book.id);
            return true;
          });
          if (!added.length) return;
          setBooks([...added, ...library.books]);
          prevBooksRef.current = useBookStore.getState().books;
        });
      } catch { /* Offline or inaccessible: leave the library unchanged. */ }
      finally { running = false; }
    };
    const onVisible = () => { void refreshImports(); };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(onVisible, 60_000);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [user?.id, online, authLoading, isActive, setBooks]);

  const handleSyncNow = useCallback(async () => {
    if (!user) return;
    await flushQueue();
  }, [user, flushQueue]);

  return {
    online,
    pendingChanges,
    lastSyncedAt,
    lastSyncFailedAt,
    syncFailedRecently,
    flushing,
    mergeOffer,
    mergeError,
    acceptCloudMerge,
    declineCloudMerge,
    handleSyncNow,
  };
}
