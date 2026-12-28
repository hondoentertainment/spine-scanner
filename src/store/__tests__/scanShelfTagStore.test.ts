import { beforeEach, describe, expect, it } from 'vitest';
import type { BookEntry } from '../../types';
import { useBookStore } from '../useBookStore';
import {
  resetScanShelfTagStore,
  useScanShelfTagStore,
  withActiveScanShelfLocation,
} from '../useScanShelfTagStore';

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'live-1',
  isbn: '9780141036144',
  title: 'Dune',
  author: 'Herbert',
  pageCount: 400,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-01T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

describe('scan shelf tag store', () => {
  beforeEach(() => {
    resetScanShelfTagStore();
    useBookStore.setState({ books: [], shelves: [] });
  });

  it('stamps live-look adds with the active shelf tag and records the session batch', () => {
    useScanShelfTagStore.getState().setLocation({
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '3',
    });
    const placed = withActiveScanShelfLocation(makeBook());
    useBookStore.getState().addBook(placed);
    useScanShelfTagStore.getState().rememberBatch([placed.id]);

    expect(placed.locationRoom).toBe('Study');
    expect(placed.locationShelf).toBe('3');
    expect(useScanShelfTagStore.getState().lastBatchIds).toEqual(['live-1']);
  });

  it('retags the just-scanned batch when the shelf changes', () => {
    useBookStore.getState().addBook(makeBook({
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '3',
    }));
    useScanShelfTagStore.getState().rememberBatch(['live-1'], 'replace');
    useScanShelfTagStore.getState().setLocation({
      locationRoom: 'Hall',
      locationCase: 'Pine',
      locationShelf: '1',
    });

    expect(useScanShelfTagStore.getState().applyToLastBatch()).toBe(1);
    expect(useBookStore.getState().books[0]).toMatchObject({
      locationRoom: 'Hall',
      locationCase: 'Pine',
      locationShelf: '1',
    });
  });

  it('drops remembered batch ids at a scan-session boundary', () => {
    useBookStore.getState().addBook(makeBook({
      id: 'old',
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '3',
    }));
    useBookStore.getState().addBook(makeBook({ id: 'new', title: 'Later scan' }));
    useScanShelfTagStore.getState().rememberBatch(['old'], 'replace');
    useScanShelfTagStore.getState().clearLastBatch();
    useScanShelfTagStore.getState().rememberBatch(['new']);
    useScanShelfTagStore.getState().setLocation({
      locationRoom: 'Hall',
      locationCase: 'Pine',
      locationShelf: '1',
    });

    expect(useScanShelfTagStore.getState().applyToLastBatch()).toBe(1);
    expect(useBookStore.getState().books.find((book) => book.id === 'old')).toMatchObject({
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '3',
    });
    expect(useBookStore.getState().books.find((book) => book.id === 'new')).toMatchObject({
      locationRoom: 'Hall',
      locationCase: 'Pine',
      locationShelf: '1',
    });
  });

  it('ignores a late remember from a scan session that already ended', () => {
    const ended = useScanShelfTagStore.getState().scanSession;
    useScanShelfTagStore.getState().rememberBatch(['old'], 'append', ended);
    useScanShelfTagStore.getState().clearLastBatch();
    useScanShelfTagStore.getState().rememberBatch(['new']);
    useScanShelfTagStore.getState().rememberBatch(['late'], 'append', ended);

    expect(useScanShelfTagStore.getState().lastBatchIds).toEqual(['new']);
  });
});
