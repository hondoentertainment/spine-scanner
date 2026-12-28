import { describe, expect, it } from 'vitest';
import type { BookEntry, Shelf } from '../../types.ts';
import { reconcileInFlightLibrary } from '../reconcileInFlightLibrary.ts';

const book = (id: string, extra: Partial<BookEntry> = {}): BookEntry => ({
  id, title: id, isbn: '', author: '', notes: '', pageCount: 10,
  status: 'to-read', coverImg: '', amazonLink: '', dateAdded: '2026-01-01', shelfIds: [], ...extra,
});
const shelf = (id: string): Shelf => ({ id, name: id, color: '#456789' });

describe('reconcileInFlightLibrary', () => {
  it('preserves new scans, concurrent edits and explicit local removals alongside cloud-only books', () => {
    const a = book('a');
    const removed = book('removed');
    const existingShelf = shelf('existing');
    const before = { books: [a, removed], shelves: [existingShelf] };
    const current = { books: [{ ...a, notes: 'edited during upload' }, book('scanned')], shelves: [shelf('new')] };
    const pulled = { books: [book('a', { locationRoom: 'Cloud room' }), removed, book('cloud')], shelves: [existingShelf, shelf('remote')] };
    const result = reconcileInFlightLibrary(before, current, pulled);
    expect(result.changedDuringSync).toBe(true);
    expect(result.books.map((row) => row.id).sort()).toEqual(['a', 'cloud', 'scanned']);
    expect(result.books.find((row) => row.id === 'a')).toMatchObject({ notes: 'edited during upload', locationRoom: 'Cloud room' });
    expect(result.shelves.map((row) => row.id).sort()).toEqual(['new', 'remote']);
  });
  it('uses the pulled snapshot when no device edits occurred during the request', () => {
    const before = { books: [book('a')], shelves: [] };
    const pulled = { books: [book('a'), book('b')], shelves: [shelf('s')] };
    expect(reconcileInFlightLibrary(before, before, pulled)).toEqual({ ...pulled, changedDuringSync: false });
  });
});
