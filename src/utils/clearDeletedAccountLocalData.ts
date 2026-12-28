import { useBookStore } from '../store/useBookStore.ts';
import { useWantStore } from '../store/useWantStore.ts';
import { useSyncQueue } from '../store/useSyncQueue.ts';
import { clearCloudLinkDecision } from '../lib/cloudLink.ts';
import { clearOfflineScanQueue, invalidateOfflineScanQueue } from '../offline/scanQueueService.ts';
import { clearFollowedShelves } from '../sharing/followedShelves.ts';

/**
 * Drops this device's copy of one account after that account is deleted.
 * Parked libraries for other accounts stay. Device theme and scanner
 * preferences stay, because they are not owned by the deleted account.
 */
export function clearDeletedAccountLocalData(userId: string): void {
  invalidateOfflineScanQueue();
  const books = useBookStore.getState();
  const librariesByAccount = { ...books.librariesByAccount };
  delete librariesByAccount[userId];
  useBookStore.setState({
    books: [],
    shelves: [],
    ownerId: books.ownerId === userId ? null : books.ownerId,
    librariesByAccount,
  });

  const want = useWantStore.getState();
  const listsByAccount = { ...want.listsByAccount };
  delete listsByAccount[userId];
  const clearingVisibleWant = want.ownerId === userId || want.ownerId === null;
  useWantStore.setState({
    items: clearingVisibleWant ? [] : want.items,
    ownerId: want.ownerId === userId ? null : want.ownerId,
    listsByAccount,
  });

  useSyncQueue.getState().reset();
  clearCloudLinkDecision(userId);
  clearFollowedShelves();
  void clearOfflineScanQueue();
}
