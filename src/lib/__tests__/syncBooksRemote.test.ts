import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { BookEntry } from '../../types';

/**
 * Issue #41: branch coverage for the Supabase-backed sync operations.
 * `syncBooks.test.ts` covers the pure merge/converter functions; this file
 * covers pull/push error paths, stale-row deletion, and mergeSync's
 * conflict detection and partial-failure handling.
 */

interface TableMock {
  /** Resolves `{ data, error }` for select().eq()[.order()] chains. */
  select: ReturnType<typeof vi.fn>;
  /** Resolves `{ error }` for upsert(rows, opts). */
  upsert: ReturnType<typeof vi.fn>;
  /** Resolves `{ error }` for delete().in(col, ids). */
  deleteIn: ReturnType<typeof vi.fn>;
  deleteEq: ReturnType<typeof vi.fn>;
}

function makeTable(): TableMock {
  return {
    select: vi.fn().mockResolvedValue({ data: [], error: null }),
    upsert: vi.fn().mockResolvedValue({ error: null }),
    deleteIn: vi.fn().mockResolvedValue({ error: null }),
    deleteEq: vi.fn().mockResolvedValue({ error: null }),
  };
}

const tables: Record<string, TableMock> = {
  books: makeTable(),
  shelves: makeTable(),
};

vi.mock('../supabase', () => ({
  supabase: {
    from: (name: string) => {
      const t = tables[name];
      return {
        select: () => ({
          eq: () => ({
            order: () => t.select(),
            // pullShelves / pushBooks await the eq() chain directly.
            then: (
              onFulfilled: (v: unknown) => unknown,
              onRejected: (e: unknown) => unknown,
            ) => t.select().then(onFulfilled, onRejected),
          }),
        }),
        upsert: (...args: unknown[]) => t.upsert(...args),
        delete: () => ({
          in: (...args: unknown[]) => t.deleteIn(...args),
          eq: (...scope: unknown[]) => ({
            eq: (...id: unknown[]) => t.deleteEq(...scope, ...id),
            in: (...args: unknown[]) => t.deleteIn(...scope, ...args),
          }),
        }),
      };
    },
  },
}));

vi.mock('../syncRetry', () => ({
  withRetry: (fn: () => Promise<unknown>) => fn(),
}));

vi.mock('../errorMonitoring', () => ({
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
}));

const saveSnapshot = vi.fn();
const setBookConflicts = vi.fn();
const clearConfirmedDeletes = vi.fn();
vi.mock('../../store/useSyncQueue', () => ({
  useSyncQueue: {
    getState: () => ({
      saveSnapshot,
      setBookConflicts,
      clearConfirmedDeletes,
      deleteAccountId: null,
      pendingBookDeletes: [],
      pendingShelfDeletes: [],
    }),
  },
}));

// Import AFTER the mocks so the implementation picks them up.
import { pullBooks, pullShelves, pushBooks, pushShelves, mergeSync, deleteScannedBook } from '../syncBooks';
import { captureException } from '../errorMonitoring';

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'b1',
  isbn: '9780141036144',
  title: 'Test Book',
  author: 'Test Author',
  pageCount: 200,
  amazonLink: 'https://amazon.com',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

const makeRow = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  user_id: 'user-1',
  isbn: '9780141036144',
  title: `Title ${id}`,
  author: 'Author',
  page_count: 100,
  amazon_link: '',
  cover_img: '',
  status: 'to-read',
  notes: '',
  date_added: '2026-01-10T00:00:00.000Z',
  shelf_ids: [],
  updated_at: '2026-01-10T00:00:00.000Z',
  ...overrides,
});

beforeEach(() => {
  for (const name of Object.keys(tables)) {
    const fresh = makeTable();
    tables[name].select = fresh.select;
    tables[name].upsert = fresh.upsert;
    tables[name].deleteIn = fresh.deleteIn;
    tables[name].deleteEq = fresh.deleteEq;
  }
  vi.mocked(captureException).mockClear();
  saveSnapshot.mockClear();
  setBookConflicts.mockClear();
});

describe('pullBooks', () => {
  it('maps rows to BookEntry with defaults on success', async () => {
    tables.books.select.mockResolvedValueOnce({
      data: [makeRow('b1', { metadata_source: null, user_edited_fields: {} })],
      error: null,
    });

    const books = await pullBooks('user-1');

    expect(books).toHaveLength(1);
    expect(books![0].id).toBe('b1');
    expect(books![0].needsReview).toBe(false);
    // Null source and empty edited-fields are dropped, not stored.
    expect(books![0].metadataSource).toBeUndefined();
    expect(books![0].userEditedFields).toBeUndefined();
  });

  it('returns null and reports when the query errors', async () => {
    tables.books.select.mockResolvedValueOnce({ data: null, error: { message: 'pull boom' } });

    await expect(pullBooks('user-1')).resolves.toBeNull();
    expect(captureException).toHaveBeenCalledOnce();
  });
});

describe('pullShelves', () => {
  it('maps rows to Shelf on success', async () => {
    tables.shelves.select.mockResolvedValueOnce({
      data: [{ id: 's1', user_id: 'user-1', name: 'Fiction', color: '#f00' }],
      error: null,
    });

    await expect(pullShelves('user-1')).resolves.toEqual([
      { id: 's1', name: 'Fiction', color: '#f00' },
    ]);
  });

  it('returns null and reports when the query errors', async () => {
    tables.shelves.select.mockResolvedValueOnce({ data: null, error: { message: 'shelf boom' } });

    await expect(pullShelves('user-1')).resolves.toBeNull();
    expect(captureException).toHaveBeenCalledOnce();
  });
});

describe('pushBooks', () => {
  it('upserts only supplied IDs by default and never prunes an unseen cloud book', async () => {
    tables.books.select.mockResolvedValueOnce({ data: [{ id: 'cloud-only' }], error: null });
    await expect(pushBooks('user-1', [makeBook()])).resolves.toBe(true);
    expect(tables.books.select).not.toHaveBeenCalled();
    expect(tables.books.deleteIn).not.toHaveBeenCalled();
  });

  it('upserts local books and deletes stale remote rows', async () => {
    tables.books.select.mockResolvedValueOnce({
      data: [{ id: 'b1' }, { id: 'stale' }],
      error: null,
    });

    const ok = await pushBooks('user-1', [makeBook({ id: 'b1' })], { pruneMissing: true });

    expect(ok).toBe(true);
    expect(tables.books.upsert).toHaveBeenCalledTimes(1);
    const [rows] = tables.books.upsert.mock.calls[0] as [Array<Record<string, unknown>>];
    expect(rows[0].id).toBe('b1');
    expect(rows[0].location_room).toBe('');
    expect(rows[0].updated_at).toBeTruthy();
    expect(tables.books.deleteIn).toHaveBeenCalledWith('id', ['stale']);
  });

  it('skips the delete step when nothing is stale', async () => {
    tables.books.select.mockResolvedValueOnce({ data: [{ id: 'b1' }], error: null });

    const ok = await pushBooks('user-1', [makeBook({ id: 'b1' })], { pruneMissing: true });

    expect(ok).toBe(true);
    expect(tables.books.deleteIn).not.toHaveBeenCalled();
  });

  it('skips the upsert entirely for an empty library but still prunes remote rows', async () => {
    tables.books.select.mockResolvedValueOnce({ data: [{ id: 'stale' }], error: null });

    const ok = await pushBooks('user-1', [], { pruneMissing: true });

    expect(ok).toBe(true);
    expect(tables.books.upsert).not.toHaveBeenCalled();
    expect(tables.books.deleteIn).toHaveBeenCalledWith('id', ['stale']);
  });

  it('retries the upsert without location columns when the schema has not been migrated', async () => {
    tables.books.upsert
      .mockResolvedValueOnce({
        error: {
          code: 'PGRST204',
          message: "Could not find the 'location_shelf' column of 'books' in the schema cache",
        },
      })
      .mockResolvedValueOnce({ error: null });
    tables.books.select.mockResolvedValueOnce({ data: [{ id: 'b1' }], error: null });

    const ok = await pushBooks('user-1', [makeBook({
      id: 'b1',
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '2',
    })]);

    expect(ok).toBe(true);
    expect(tables.books.upsert).toHaveBeenCalledTimes(2);
    const first = (tables.books.upsert.mock.calls[0] as [Array<Record<string, unknown>>])[0][0];
    const second = (tables.books.upsert.mock.calls[1] as [Array<Record<string, unknown>>])[0][0];
    expect(first.location_room).toBe('Study');
    expect(second.location_room).toBeUndefined();
    expect(second.location_case).toBeUndefined();
    expect(second.location_shelf).toBeUndefined();
    expect(second.title).toBe('Test Book');
    expect(second.loan_ledger).toEqual([]);
    expect(captureException).not.toHaveBeenCalled();
  });

  it('retries the upsert without the lending ledger when that column is missing', async () => {
    tables.books.upsert
      .mockResolvedValueOnce({
        error: {
          code: 'PGRST204',
          message: "Could not find the 'loan_ledger' column of 'books' in the schema cache",
        },
      })
      .mockResolvedValueOnce({ error: null });
    tables.books.select.mockResolvedValueOnce({ data: [{ id: 'b1' }], error: null });

    const ok = await pushBooks('user-1', [makeBook({
      id: 'b1',
      locationRoom: 'Study',
      loan: { borrowerName: 'Ada', lentAt: '2026-10-01T00:00:00.000Z', dueAt: null },
    })]);

    expect(ok).toBe(true);
    expect(tables.books.upsert).toHaveBeenCalledTimes(2);
    const first = (tables.books.upsert.mock.calls[0] as [Array<Record<string, unknown>>])[0][0];
    const second = (tables.books.upsert.mock.calls[1] as [Array<Record<string, unknown>>])[0][0];
    expect(first.loan_ledger).toEqual([
      { lentTo: 'Ada', lentAt: '2026-10-01T00:00:00.000Z', dueAt: '', returnedAt: '' },
    ]);
    expect(first.location_room).toBe('Study');
    expect(second.loan_ledger).toBeUndefined();
    expect(second.loan?.borrowerName).toBe('Ada');
    expect(second.location_room).toBe('Study');
    expect(second.title).toBe('Test Book');
    expect(captureException).not.toHaveBeenCalled();
  });

  it('returns false when the upsert fails', async () => {
    tables.books.upsert.mockResolvedValueOnce({ error: new Error('upsert boom') });

    const ok = await pushBooks('user-1', [makeBook()]);

    expect(ok).toBe(false);
    expect(captureException).toHaveBeenCalledOnce();
    // Short-circuits before fetching remote IDs.
    expect(tables.books.select).not.toHaveBeenCalled();
  });

  it('returns false when fetching remote IDs fails', async () => {
    tables.books.select.mockResolvedValueOnce({ data: null, error: { message: 'fetch boom' } });

    const ok = await pushBooks('user-1', [makeBook()], { pruneMissing: true });

    expect(ok).toBe(false);
    expect(captureException).toHaveBeenCalledOnce();
    expect(tables.books.deleteIn).not.toHaveBeenCalled();
  });

  it('returns false when deleting stale rows fails', async () => {
    tables.books.select.mockResolvedValueOnce({ data: [{ id: 'stale' }], error: null });
    tables.books.deleteIn.mockResolvedValueOnce({ error: new Error('delete boom') });

    const ok = await pushBooks('user-1', [makeBook({ id: 'b1' })], { pruneMissing: true });

    expect(ok).toBe(false);
    expect(captureException).toHaveBeenCalledOnce();
  });
});

describe('explicit scan undo', () => {
  it('deletes only the selected copy in the current account', async () => {
    await expect(deleteScannedBook('user-1', 'copy-1')).resolves.toBe(true);
    expect(tables.books.deleteIn).toHaveBeenCalledWith('user_id', 'user-1', 'id', ['copy-1']);
    expect(tables.books.deleteEq).not.toHaveBeenCalled();
  });
});

describe('pushShelves', () => {
  it('upserts shelves and deletes stale remote shelves', async () => {
    tables.shelves.select.mockResolvedValueOnce({
      data: [{ id: 's1' }, { id: 'stale' }],
      error: null,
    });

    const ok = await pushShelves('user-1', [{ id: 's1', name: 'Fiction', color: '#f00' }], { pruneMissing: true });

    expect(ok).toBe(true);
    expect(tables.shelves.upsert).toHaveBeenCalledTimes(1);
    expect(tables.shelves.deleteIn).toHaveBeenCalledWith('id', ['stale']);
  });

  it('returns false when the shelf upsert fails', async () => {
    tables.shelves.upsert.mockResolvedValueOnce({ error: new Error('shelf upsert boom') });

    const ok = await pushShelves('user-1', [{ id: 's1', name: 'Fiction', color: '#f00' }]);

    expect(ok).toBe(false);
    expect(captureException).toHaveBeenCalledOnce();
  });

  it('returns false when fetching remote shelf ids fails', async () => {
    tables.shelves.select.mockResolvedValueOnce({ data: null, error: { message: 'shelf fetch boom' } });

    const ok = await pushShelves('user-1', [{ id: 's1', name: 'Fiction', color: '#f00' }], { pruneMissing: true });

    expect(ok).toBe(false);
    expect(captureException).toHaveBeenCalledOnce();
    expect(tables.shelves.deleteIn).not.toHaveBeenCalled();
  });

  it('returns false when deleting stale shelves fails', async () => {
    tables.shelves.select.mockResolvedValueOnce({ data: [{ id: 'stale' }], error: null });
    tables.shelves.deleteIn.mockResolvedValueOnce({ error: new Error('shelf delete boom') });

    const ok = await pushShelves('user-1', [{ id: 's1', name: 'Fiction', color: '#f00' }], { pruneMissing: true });

    expect(ok).toBe(false);
    expect(captureException).toHaveBeenCalledOnce();
  });
});

describe('mergeSync', () => {
  it('returns null when the initial pull fails', async () => {
    tables.books.select.mockResolvedValueOnce({ data: null, error: { message: 'pull boom' } });

    await expect(mergeSync('user-1', [makeBook()])).resolves.toBeNull();
    expect(tables.books.upsert).not.toHaveBeenCalled();
    expect(saveSnapshot).not.toHaveBeenCalled();
  });

  it('merges remote-only books with local, snapshots, and reports no conflict', async () => {
    tables.books.select
      // pullBooks
      .mockResolvedValueOnce({ data: [makeRow('remote-1')], error: null })
      // pushBooks remote-ID fetch
      .mockResolvedValueOnce({ data: [{ id: 'remote-1' }], error: null });

    const local = [makeBook({ id: 'local-1' })];
    const result = await mergeSync('user-1', local);

    expect(result).not.toBeNull();
    expect(result!.books.map((b) => b.id).sort()).toEqual(['local-1', 'remote-1']);
    expect(saveSnapshot).toHaveBeenCalledWith(local);
    expect(setBookConflicts).toHaveBeenCalledWith([], 'user-1');
  });

  it('flags a conflict when the same book differs locally and remotely', async () => {
    tables.books.select
      .mockResolvedValueOnce({
        data: [makeRow('b1', { title: 'Remote Title' })],
        error: null,
      })
      .mockResolvedValueOnce({ data: [{ id: 'b1' }], error: null });

    const local = [makeBook({ id: 'b1', title: 'Local Title' })];
    const result = await mergeSync('user-1', local);

    expect(result).not.toBeNull();
    // Local wins the merge, but the conflict is recorded.
    expect(result!.books[0].title).toBe('Local Title');
    expect(setBookConflicts).toHaveBeenCalledWith([
      expect.objectContaining({
        bookId: 'b1',
        local: expect.objectContaining({ title: 'Local Title' }),
        remote: expect.objectContaining({ title: 'Remote Title' }),
      }),
    ], 'user-1');
  });

  it('returns the pulled union as incomplete when the push fails after a successful pull', async () => {
    tables.books.select.mockResolvedValueOnce({ data: [makeRow('b1')], error: null });
    tables.books.upsert.mockResolvedValueOnce({ error: new Error('push boom') });

    await expect(mergeSync('user-1', [makeBook({ id: 'b2' })])).resolves.toMatchObject({ incomplete: true, books: expect.arrayContaining([expect.objectContaining({ id: 'b1' }), expect.objectContaining({ id: 'b2' })]) });
    // Snapshot is taken before the push attempt so recovery is possible.
    expect(saveSnapshot).toHaveBeenCalled();
    expect(setBookConflicts).toHaveBeenCalledWith([], 'user-1');
  });

  it('merges shelves and still succeeds when there are no remote shelves', async () => {
    tables.books.select
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: [], error: null });
    tables.shelves.select
      // A successful empty pull is distinct from a failed pull.
      .mockResolvedValueOnce({ data: [], error: null })
      // pushShelves remote-ID fetch
      .mockResolvedValueOnce({ data: [], error: null });

    const result = await mergeSync('user-1', [], [{ id: 's1', name: 'Fiction', color: '#f00' }]);

    expect(result).not.toBeNull();
    expect(result!.shelves).toEqual([{ id: 's1', name: 'Fiction', color: '#f00' }]);
  });
  it('aborts without any writes when the remote shelves pull fails', async () => {
    tables.shelves.select.mockResolvedValueOnce({ data: null, error: { message: 'shelves unavailable' } });
    await expect(mergeSync('user-1', [makeBook()])).resolves.toBeNull();
    expect(tables.books.upsert).not.toHaveBeenCalled();
    expect(tables.shelves.deleteIn).not.toHaveBeenCalled();
    expect(saveSnapshot).not.toHaveBeenCalled();
  });

  it('retains cloud-only rows and conflict versions before a partial shelf write', async () => {
    tables.books.select.mockResolvedValueOnce({ data: [makeRow('remote-only'), makeRow('b1', { title: 'Remote title', notes: 'Remote notes' })], error: null });
    tables.shelves.upsert.mockResolvedValueOnce({ error: { message: 'shelf write failed' } });
    const result = await mergeSync('user-1', [makeBook({ title: 'Local title' })], [{ id: 's1', name: 'Fiction', color: '#f00' }]);
    expect(result?.incomplete).toBe(true);
    expect(result?.books.map((book) => book.id).sort()).toEqual(['b1', 'remote-only']);
    expect(setBookConflicts).toHaveBeenCalledWith([expect.objectContaining({ bookId: 'b1', remote: expect.objectContaining({ notes: 'Remote notes' }) })], 'user-1');
    expect(setBookConflicts.mock.invocationCallOrder[0]).toBeLessThan(tables.books.upsert.mock.invocationCallOrder[0]);
    expect(tables.books.deleteIn).not.toHaveBeenCalled();
    expect(tables.shelves.deleteIn).not.toHaveBeenCalled();
  });

  it('does not write or snapshot after the active account changes during a pull', async () => {
    await expect(mergeSync('user-1', [makeBook()], [], () => false)).resolves.toBeNull();
    expect(tables.books.upsert).not.toHaveBeenCalled();
    expect(setBookConflicts).not.toHaveBeenCalled();
  });

});
