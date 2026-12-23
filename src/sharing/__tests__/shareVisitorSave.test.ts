import { beforeEach, describe, expect, it } from 'vitest';
import {
  consumeWantShareDirty,
  readWantedItems,
  saveSharedBookToWantList,
  sharedBookSaveStatus,
  WANT_SHARE_DIRTY_KEY,
  WANT_STORAGE_KEY,
} from '../shareVisitorSave';

const dune = { title: 'Dune', author: 'Frank Herbert', coverImg: 'https://covers.example/dune.jpg' };

describe('save shared book to want to read', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('saves a shared book into the persisted want list', () => {
    expect(saveSharedBookToWantList(dune)).toBe('added');
    expect(readWantedItems().map((item) => item.title)).toEqual(['Dune']);
    expect(localStorage.getItem(WANT_SHARE_DIRTY_KEY)).toBe('1');
    const stored = JSON.parse(localStorage.getItem(WANT_STORAGE_KEY) ?? '{}') as { state?: { items?: unknown[] } };
    expect(stored.state?.items).toHaveLength(1);
  });

  it('does not add the same shared book twice', () => {
    expect(saveSharedBookToWantList(dune)).toBe('added');
    expect(saveSharedBookToWantList(dune)).toBe('wanted');
    expect(readWantedItems()).toHaveLength(1);
    expect(sharedBookSaveStatus(dune)).toBe('wanted');
  });

  it('does not save a book the visitor already owns', () => {
    localStorage.setItem('spine-scanner-storage', JSON.stringify({
      state: {
        books: [{ title: 'Dune', author: 'Frank Herbert', isbn: '9780441172719' }],
        shelves: [],
      },
      version: 0,
    }));
    expect(saveSharedBookToWantList(dune)).toBe('owned');
    expect(readWantedItems()).toHaveLength(0);
  });

  it('clears the share dirty flag after a signed-in sync consumes it', () => {
    saveSharedBookToWantList(dune);
    expect(consumeWantShareDirty()).toBe(true);
    expect(consumeWantShareDirty()).toBe(false);
  });
});
