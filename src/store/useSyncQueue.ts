import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { BookConflictSnapshot } from '../lib/bookConflicts.ts';
import type { BookEntry } from '../types.ts';

const SYNC_FAILED_RECENT_MS = 90_000;
const MAX_SYNC_HISTORY = 20;
const MAX_PENDING_MUTATIONS = 30;

export interface SyncHistoryEntry {
  id: string;
  at: string;
  outcome: 'synced' | 'failed';
  pendingChanges: number;
  conflictCount: number;
}

export interface PendingMutation {
  id: string;
  at: string;
  label: string;
}

function nextHistory(
  history: SyncHistoryEntry[],
  outcome: SyncHistoryEntry['outcome'],
  pendingChanges: number,
  conflictCount: number,
): SyncHistoryEntry[] {
  const entry: SyncHistoryEntry = {
    id: `${Date.now()}-${history.length}-${outcome}`,
    at: new Date().toISOString(),
    outcome,
    pendingChanges,
    conflictCount,
  };
  return [entry, ...history].slice(0, MAX_SYNC_HISTORY);
}

interface SyncQueueStore {
  /** Number of local mutations since the last successful cloud sync */
  pendingChanges: number;
  /** Timestamp of the last successful sync (ISO string or null) */
  lastSyncedAt: string | null;
  /** Timestamp when sync last failed (ms) – used to show Retry in AuthPanel */
  lastSyncFailedAt: number | null;
  /** Whether a sync flush is currently in progress */
  flushing: boolean;
  /** JSON snapshot of books[] saved before the last sync push */
  lastGoodSnapshot: string | null;
  /** Timestamp when the snapshot was taken */
  lastGoodSnapshotAt: string | null;
  /** Whether a conflict was detected in the last sync (remote had newer data for ≥1 book) */
  hadConflictLastSync: boolean;
  /** IDs of the specific books whose local and remote versions differed in the last sync. */
  lastConflictBookIds: string[];
  /** Both copies for books the user can still choose between. */
  bookConflicts: BookConflictSnapshot[];
  /** Account scope of conflict snapshots; never retain another account’s conflicts. */
  conflictAccountId: string | null;
  /** Unresolved conflict copies parked while another account is signed in. */
  conflictsByAccount: Record<string, BookConflictSnapshot[]>;
  /** Explicit local book deletions waiting to be removed from the cloud. */
  pendingBookDeletes: string[];
  /** Explicit local shelf deletions waiting to be removed from the cloud. */
  pendingShelfDeletes: string[];
  /** Account that owns the pending deletions. */
  deleteAccountId: string | null;
  /** Pending deletions parked for accounts that are not signed in. */
  deletesByAccount: Record<string, { books: string[]; shelves: string[] }>;
  /** Newest-first record of recent sync attempts. */
  syncHistory: SyncHistoryEntry[];
  /** Labels for local edits that have not been pushed yet. */
  pendingMutations: PendingMutation[];
  /** Whether sync recently failed (within SYNC_FAILED_RECENT_MS) */
  syncFailedRecently: () => boolean;
  /** Mark that a local mutation happened (increment pending count) */
  markDirty: (label?: string) => void;
  /** Mark that a sync completed successfully */
  markSynced: () => void;
  /** Mark that sync failed – enables Retry UI */
  markSyncFailed: () => void;
  /** Set flushing state */
  setFlushing: (flushing: boolean) => void;
  /** Reset the queue (e.g. on sign-out) */
  reset: () => void;
  /** Save a snapshot of current books (call before pushing) */
  saveSnapshot: (books: BookEntry[]) => void;
  /** Clear the snapshot (call after restore so the button disappears) */
  clearSnapshot: () => void;
  /** Mark that a conflict was detected (keeps the boolean flag in sync with the id list). */
  markConflict: (had: boolean) => void;
  /** Record the specific book ids that conflicted in the last sync; also updates the flag. */
  setConflictBookIds: (ids: string[]) => void;
  /** Record both copies of each conflicted book. */
  setBookConflicts: (conflicts: BookConflictSnapshot[], accountId?: string) => void;
  /** Drop one resolved conflict. Clears the flag when none remain. */
  resolveBookConflict: (bookId: string) => void;
  /** Park this account's unresolved conflicts and deletions, then clear the visible copies. */
  parkAccountSyncState: (accountId: string) => void;
  /** Restore parked conflicts and deletions for the account that just signed in. */
  restoreAccountSyncState: (accountId: string | null) => void;
  /** Remember an explicit book deletion so a later union cannot resurrect it. */
  noteBookDeletes: (ids: string[], accountId: string) => void;
  /** Remember an explicit shelf deletion so a later union cannot resurrect it. */
  noteShelfDeletes: (ids: string[], accountId: string) => void;
  /** Drop deletions that the cloud has confirmed. */
  clearConfirmedDeletes: (accountId: string, books: string[], shelves: string[]) => void;
  /** Forget pending deletions for copies the reader restored locally. */
  forgetBookDeletes: (ids: string[]) => void;
}

export const useSyncQueue = create<SyncQueueStore>()(
  persist(
    (set, get) => ({
      pendingChanges: 0,
      lastSyncedAt: null,
      lastSyncFailedAt: null,
      flushing: false,
      lastGoodSnapshot: null,
      lastGoodSnapshotAt: null,
      hadConflictLastSync: false,
      lastConflictBookIds: [],
      bookConflicts: [],
      conflictAccountId: null,
      conflictsByAccount: {},
      pendingBookDeletes: [],
      pendingShelfDeletes: [],
      deleteAccountId: null,
      deletesByAccount: {},
      syncHistory: [],
      pendingMutations: [],

      syncFailedRecently: () => {
        const t = get().lastSyncFailedAt;
        return t != null && Date.now() - t < SYNC_FAILED_RECENT_MS;
      },

      markDirty: (label) =>
        set((state) => ({
          pendingChanges: state.pendingChanges + 1,
          pendingMutations: label
            ? [
                ...state.pendingMutations,
                { id: `${Date.now()}-${state.pendingMutations.length}`, at: new Date().toISOString(), label },
              ].slice(-MAX_PENDING_MUTATIONS)
            : state.pendingMutations,
        })),

      markSynced: () =>
        set((state) => ({
          pendingChanges: 0,
          pendingMutations: [],
          lastSyncedAt: new Date().toISOString(),
          lastSyncFailedAt: null,
          syncHistory: nextHistory(state.syncHistory, 'synced', state.pendingChanges, state.lastConflictBookIds.length),
        })),

      markSyncFailed: () =>
        set((state) => ({
          lastSyncFailedAt: Date.now(),
          syncHistory: nextHistory(state.syncHistory, 'failed', state.pendingChanges, state.lastConflictBookIds.length),
        })),

      setFlushing: (flushing) => set({ flushing }),

      reset: () =>
        set({
          pendingChanges: 0,
          lastSyncedAt: null,
          lastSyncFailedAt: null,
          flushing: false,
          lastGoodSnapshot: null,
          lastGoodSnapshotAt: null,
          hadConflictLastSync: false,
          lastConflictBookIds: [],
          bookConflicts: [],
          conflictAccountId: null,
          conflictsByAccount: {},
          pendingBookDeletes: [],
          pendingShelfDeletes: [],
          deleteAccountId: null,
          deletesByAccount: {},
          syncHistory: [],
          pendingMutations: [],
        }),

      saveSnapshot: (books) =>
        set({
          lastGoodSnapshot: JSON.stringify(books),
          lastGoodSnapshotAt: new Date().toISOString(),
        }),

      clearSnapshot: () => set({ lastGoodSnapshot: null, lastGoodSnapshotAt: null }),

      markConflict: (had) =>
        set({
          hadConflictLastSync: had,
          ...(had ? {} : { lastConflictBookIds: [], bookConflicts: [] }),
        }),

      setConflictBookIds: (ids) =>
        set((state) => ({
          hadConflictLastSync: ids.length > 0,
          lastConflictBookIds: ids,
          bookConflicts: state.bookConflicts.filter((conflict) => ids.includes(conflict.bookId)),
        })),

      setBookConflicts: (conflicts, accountId) =>
        set((state) => {
          const scope = accountId ?? state.conflictAccountId;
          // An unchanged retry must not discard unresolved copies. A new
          // conflict for the same ID retains the first unresolved remote copy.
          const previous = scope === state.conflictAccountId ? state.bookConflicts : [];
          const byId = new Map(previous.map((conflict) => [conflict.bookId, conflict]));
          for (const conflict of conflicts) {
            const earlier = byId.get(conflict.bookId);
            byId.set(conflict.bookId, earlier ? { ...conflict, remote: earlier.remote } : conflict);
          }
          const bookConflicts = [...byId.values()];
          return {
            conflictAccountId: scope,
            hadConflictLastSync: bookConflicts.length > 0,
            lastConflictBookIds: bookConflicts.map((conflict) => conflict.bookId),
            bookConflicts,
          };
        }),

      resolveBookConflict: (bookId) =>
        set((state) => {
          const bookConflicts = state.bookConflicts.filter((conflict) => conflict.bookId !== bookId);
          const lastConflictBookIds = state.lastConflictBookIds.filter((id) => id !== bookId);
          return {
            bookConflicts,
            lastConflictBookIds,
            hadConflictLastSync: lastConflictBookIds.length > 0,
          };
        }),

      parkAccountSyncState: (accountId) =>
        set((state) => {
          const conflictsByAccount = { ...state.conflictsByAccount };
          if (state.conflictAccountId === accountId && state.bookConflicts.length > 0) {
            conflictsByAccount[accountId] = state.bookConflicts;
          }
          const deletesByAccount = { ...state.deletesByAccount };
          if (state.deleteAccountId === accountId && (state.pendingBookDeletes.length > 0 || state.pendingShelfDeletes.length > 0)) {
            deletesByAccount[accountId] = {
              books: state.pendingBookDeletes,
              shelves: state.pendingShelfDeletes,
            };
          }
          return {
            pendingChanges: 0,
            lastSyncedAt: null,
            lastSyncFailedAt: null,
            flushing: false,
            lastGoodSnapshot: null,
            lastGoodSnapshotAt: null,
            hadConflictLastSync: false,
            lastConflictBookIds: [],
            bookConflicts: [],
            conflictAccountId: null,
            conflictsByAccount,
            pendingBookDeletes: [],
            pendingShelfDeletes: [],
            deleteAccountId: null,
            deletesByAccount,
            syncHistory: [],
            pendingMutations: [],
          };
        }),

      restoreAccountSyncState: (accountId) =>
        set((state) => {
          if (!accountId) {
            return {
              bookConflicts: [],
              conflictAccountId: null,
              lastConflictBookIds: [],
              hadConflictLastSync: false,
              pendingBookDeletes: [],
              pendingShelfDeletes: [],
              deleteAccountId: null,
            };
          }
          const parkedConflicts = state.conflictsByAccount[accountId] ?? [];
          // Conflicts saved before account parking have no account id. Keep
          // those unresolved copies for the account that is signing in.
          const visibleConflicts = parkedConflicts.length > 0
            ? parkedConflicts
            : (state.conflictAccountId == null ? state.bookConflicts : []);
          const parkedDeletes = state.deletesByAccount[accountId] ?? { books: [], shelves: [] };
          const visibleDeletes = parkedDeletes.books.length > 0 || parkedDeletes.shelves.length > 0
            ? parkedDeletes
            : (state.deleteAccountId == null
              ? { books: state.pendingBookDeletes, shelves: state.pendingShelfDeletes }
              : { books: [], shelves: [] });
          const conflictsByAccount = { ...state.conflictsByAccount };
          delete conflictsByAccount[accountId];
          const deletesByAccount = { ...state.deletesByAccount };
          delete deletesByAccount[accountId];
          return {
            conflictAccountId: accountId,
            bookConflicts: visibleConflicts,
            lastConflictBookIds: visibleConflicts.map((conflict) => conflict.bookId),
            hadConflictLastSync: visibleConflicts.length > 0,
            pendingBookDeletes: visibleDeletes.books,
            pendingShelfDeletes: visibleDeletes.shelves,
            deleteAccountId: accountId,
            conflictsByAccount,
            deletesByAccount,
          };
        }),

      noteBookDeletes: (ids, accountId) =>
        set((state) => {
          if (ids.length === 0) return state;
          const deletesByAccount = { ...state.deletesByAccount };
          if (state.deleteAccountId && state.deleteAccountId !== accountId) {
            deletesByAccount[state.deleteAccountId] = {
              books: state.pendingBookDeletes,
              shelves: state.pendingShelfDeletes,
            };
          }
          const pendingBookDeletes = state.deleteAccountId === accountId
            ? [...new Set([...state.pendingBookDeletes, ...ids])]
            : [...new Set([...(deletesByAccount[accountId]?.books ?? []), ...ids])];
          const pendingShelfDeletes = state.deleteAccountId === accountId
            ? state.pendingShelfDeletes
            : (deletesByAccount[accountId]?.shelves ?? []);
          delete deletesByAccount[accountId];
          return { pendingBookDeletes, pendingShelfDeletes, deleteAccountId: accountId, deletesByAccount };
        }),

      noteShelfDeletes: (ids, accountId) =>
        set((state) => {
          if (ids.length === 0) return state;
          const deletesByAccount = { ...state.deletesByAccount };
          if (state.deleteAccountId && state.deleteAccountId !== accountId) {
            deletesByAccount[state.deleteAccountId] = {
              books: state.pendingBookDeletes,
              shelves: state.pendingShelfDeletes,
            };
          }
          const pendingShelfDeletes = state.deleteAccountId === accountId
            ? [...new Set([...state.pendingShelfDeletes, ...ids])]
            : [...new Set([...(deletesByAccount[accountId]?.shelves ?? []), ...ids])];
          const pendingBookDeletes = state.deleteAccountId === accountId
            ? state.pendingBookDeletes
            : (deletesByAccount[accountId]?.books ?? []);
          delete deletesByAccount[accountId];
          return { pendingBookDeletes, pendingShelfDeletes, deleteAccountId: accountId, deletesByAccount };
        }),

      clearConfirmedDeletes: (accountId, books, shelves) =>
        set((state) => {
          if (state.deleteAccountId !== accountId) return state;
          const dropBooks = new Set(books);
          const dropShelves = new Set(shelves);
          return {
            pendingBookDeletes: state.pendingBookDeletes.filter((id) => !dropBooks.has(id)),
            pendingShelfDeletes: state.pendingShelfDeletes.filter((id) => !dropShelves.has(id)),
          };
        }),

      forgetBookDeletes: (ids) =>
        set((state) => {
          const drop = new Set(ids);
          return { pendingBookDeletes: state.pendingBookDeletes.filter((id) => !drop.has(id)) };
        }),
    }),
    {
      name: 'spine-scanner-sync-queue',
      // Persist sync state and snapshot fields; omit transient flushing
      partialize: (state) => ({
        pendingChanges: state.pendingChanges,
        lastSyncedAt: state.lastSyncedAt,
        lastGoodSnapshot: state.lastGoodSnapshot,
        lastGoodSnapshotAt: state.lastGoodSnapshotAt,
        hadConflictLastSync: state.hadConflictLastSync,
        lastConflictBookIds: state.lastConflictBookIds,
        bookConflicts: state.bookConflicts,
        conflictAccountId: state.conflictAccountId,
        conflictsByAccount: state.conflictsByAccount,
        pendingBookDeletes: state.pendingBookDeletes,
        pendingShelfDeletes: state.pendingShelfDeletes,
        deleteAccountId: state.deleteAccountId,
        deletesByAccount: state.deletesByAccount,
        syncHistory: state.syncHistory,
        pendingMutations: state.pendingMutations,
      }),
    }
  )
);
