import { useBookStore } from '../store/useBookStore.ts';
import { useProfileStore } from '../store/useProfileStore.ts';
import { useSyncQueue } from '../store/useSyncQueue.ts';
import { useAnalyticsStore } from '../store/useAnalyticsStore.ts';
import { DEFAULT_PREFERENCES } from '../types.ts';
import { clearOfflineScanQueue, invalidateOfflineScanQueue } from '../offline/scanQueueService.ts';
import { clearRecommendationCache } from '../recommendations/cache.ts';
import { useWantStore } from '../store/useWantStore.ts';
import { FOLLOWED_SHELVES_KEY, clearFollowedShelves } from '../sharing/followedShelves.ts';

/** localStorage keys used by zustand persist (reference for support / diagnostics). */
export const SPINE_LOCAL_STORAGE_KEYS = [
  'spine-scanner-storage',
  'spine-scanner-preferences',
  'spine-scanner-sync-queue',
  'spine-scanner-analytics',
  'spine-scanner-want',
  FOLLOWED_SHELVES_KEY,
] as const;

/**
 * Resets library, preferences, sync queue, and analytics in memory and persisted storage (via zustand).
 * Does not sign the user out or delete cloud data.
 */
export function clearLocalAppData(): void {
  invalidateOfflineScanQueue();
  clearRecommendationCache();
  useBookStore.setState({ books: [], shelves: [], ownerId: null, ownerUnassigned: false, librariesByAccount: {} });
  useProfileStore.setState({ preferences: { ...DEFAULT_PREFERENCES } });
  useSyncQueue.getState().reset();
  useAnalyticsStore.getState().clearAll();
  useWantStore.setState({ items: [], ownerId: null, listsByAccount: {} });
  clearFollowedShelves();
  void clearOfflineScanQueue();
}
