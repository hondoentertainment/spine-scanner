import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearDeletedAccountLocalData } from '../clearDeletedAccountLocalData';
import { useBookStore } from '../../store/useBookStore';
import { useWantStore } from '../../store/useWantStore';
import { useSyncQueue } from '../../store/useSyncQueue';
import { getCloudLinkDecision, setCloudLinkDecision } from '../../lib/cloudLink';
import {
  clearOfflineScanQueue,
  configureScanQueueForTests,
  queueCapturedScan,
  readScanQueue,
} from '../../offline/scanQueueService';
import { createMemoryScanQueueRepository } from '../../offline/scanQueueRepository';
import type { BookEntry } from '../../types';

const book = (id: string, title: string): BookEntry => ({
  id,
  isbn: '9780141036144',
  title,
  author: 'Author',
  pageCount: 100,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
});

describe('clearDeletedAccountLocalData', () => {
  beforeEach(async () => {
    localStorage.clear();
    configureScanQueueForTests({ repository: createMemoryScanQueueRepository() });
    await clearOfflineScanQueue();
    useBookStore.setState({
      books: [book('visible', 'Visible')],
      shelves: [{ id: 's1', name: 'Mine', color: '#6366f1' }],
      ownerId: 'user-self',
      librariesByAccount: {
        'user-self': { books: [book('parked-self', 'Parked self')], shelves: [] },
        'user-other': { books: [book('parked-other', 'Parked other')], shelves: [] },
      },
    });
    useWantStore.setState({
      items: [{
        id: 'w1',
        isbn: '',
        title: 'Wanted',
        author: 'Author',
        coverImg: '',
        pageCount: 0,
        seriesName: '',
        source: 'search',
        addedAt: '2026-01-15T00:00:00.000Z',
      }],
      ownerId: 'user-self',
      listsByAccount: {
        'user-other': [{
          id: 'w2',
          isbn: '',
          title: 'Other wanted',
          author: 'Author',
          coverImg: '',
          pageCount: 0,
          seriesName: '',
          source: 'search',
          addedAt: '2026-01-15T00:00:00.000Z',
        }],
      },
    });
    useSyncQueue.setState({ pendingChanges: 3 });
    setCloudLinkDecision('user-self', 'merged');
    setCloudLinkDecision('user-other', 'later');
  });

  afterEach(async () => {
    await clearOfflineScanQueue();
    configureScanQueueForTests(null);
  });

  it('clears the deleted account and leaves another parked account', () => {
    clearDeletedAccountLocalData('user-self');

    expect(useBookStore.getState().books).toEqual([]);
    expect(useBookStore.getState().shelves).toEqual([]);
    expect(useBookStore.getState().librariesByAccount['user-self']).toBeUndefined();
    expect(useBookStore.getState().librariesByAccount['user-other']?.books[0]?.title).toBe('Parked other');
    expect(useWantStore.getState().items).toEqual([]);
    expect(useWantStore.getState().listsByAccount['user-other']?.[0]?.title).toBe('Other wanted');
    expect(useSyncQueue.getState().pendingChanges).toBe(0);
    expect(getCloudLinkDecision('user-self')).toBeNull();
    expect(getCloudLinkDecision('user-other')).toBe('later');
  });

  it('clears saved scans so they cannot restore the deleted library', async () => {
    await queueCapturedScan({ isbn: '9780141036144', source: 'barcode' });
    expect(await readScanQueue()).toHaveLength(1);

    clearDeletedAccountLocalData('user-self');
    await clearOfflineScanQueue();

    expect(await readScanQueue()).toEqual([]);
  });
});
