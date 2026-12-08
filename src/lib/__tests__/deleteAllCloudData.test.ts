import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * Phase 34: `deleteAllCloudData` removes all of a user's rows in the cloud.
 * We mock the Supabase client at module scope and use per-test mocks for
 * `delete().eq()` so we can simulate success and per-table failure.
 */

interface DeleteEqMock {
  delete: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
}

const tableMocks: Record<string, DeleteEqMock> = {
  share_links: makeTable(),
  want_to_read: makeTable(),
  books: makeTable(),
  shelves: makeTable(),
  profiles: makeTable(),
};

function makeTable(): DeleteEqMock {
  const eq = vi.fn().mockResolvedValue({ error: null });
  const del = vi.fn(() => ({ eq }));
  return { delete: del, eq };
}

vi.mock('../supabase', () => ({
  supabase: {
    from: (table: string) => ({
      delete: () => tableMocks[table].delete(),
    }),
  },
}));

vi.mock('../errorMonitoring', () => ({
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
}));

// Import AFTER the mocks so the implementation picks them up.
import { deleteAllCloudData } from '../syncBooks';
import { captureException } from '../errorMonitoring';

beforeEach(() => {
  for (const table of Object.keys(tableMocks)) {
    const fresh = makeTable();
    tableMocks[table].delete = fresh.delete;
    tableMocks[table].eq = fresh.eq;
  }
  vi.mocked(captureException).mockClear();
});

describe('deleteAllCloudData', () => {
  it('calls delete on share links, the want list, books, shelves, and profiles for the user', async () => {
    const ok = await deleteAllCloudData('user-123');

    expect(ok).toBe(true);
    expect(tableMocks.share_links.delete).toHaveBeenCalledTimes(1);
    expect(tableMocks.share_links.eq).toHaveBeenCalledWith('user_id', 'user-123');
    expect(tableMocks.want_to_read.delete).toHaveBeenCalledTimes(1);
    expect(tableMocks.want_to_read.eq).toHaveBeenCalledWith('user_id', 'user-123');
    expect(tableMocks.books.delete).toHaveBeenCalledTimes(1);
    expect(tableMocks.books.eq).toHaveBeenCalledWith('user_id', 'user-123');
    expect(tableMocks.shelves.delete).toHaveBeenCalledTimes(1);
    expect(tableMocks.shelves.eq).toHaveBeenCalledWith('user_id', 'user-123');
    expect(tableMocks.profiles.delete).toHaveBeenCalledTimes(1);
    // Profile uses primary key `id`, not `user_id`.
    expect(tableMocks.profiles.eq).toHaveBeenCalledWith('id', 'user-123');
  });

  it('returns true on full success', async () => {
    await expect(deleteAllCloudData('user-1')).resolves.toBe(true);
  });

  it('returns false when the books delete fails and reports the error', async () => {
    tableMocks.books.eq.mockResolvedValueOnce({ error: { message: 'books boom' } });

    const ok = await deleteAllCloudData('user-1');

    expect(ok).toBe(false);
    expect(captureException).toHaveBeenCalledOnce();
    // Share links and the want list are removed first. Books failing stops the rest.
    expect(tableMocks.share_links.delete).toHaveBeenCalled();
    expect(tableMocks.want_to_read.delete).toHaveBeenCalled();
    expect(tableMocks.shelves.delete).not.toHaveBeenCalled();
    expect(tableMocks.profiles.delete).not.toHaveBeenCalled();
  });

  it('returns false when the shelves delete fails', async () => {
    tableMocks.shelves.eq.mockResolvedValueOnce({ error: { message: 'shelves boom' } });

    const ok = await deleteAllCloudData('user-1');

    expect(ok).toBe(false);
    expect(captureException).toHaveBeenCalledOnce();
    // Books succeeded; profiles must not run after shelves fails.
    expect(tableMocks.books.delete).toHaveBeenCalled();
    expect(tableMocks.profiles.delete).not.toHaveBeenCalled();
  });

  it('still deletes the library when the new tables are not in this database yet', async () => {
    tableMocks.share_links.eq.mockResolvedValueOnce({
      error: { message: 'Could not find the table public.share_links in the schema cache' },
    });
    tableMocks.want_to_read.eq.mockResolvedValueOnce({
      error: { code: '42P01', message: 'relation "want_to_read" does not exist' },
    });

    await expect(deleteAllCloudData('user-1')).resolves.toBe(true);
    expect(tableMocks.books.delete).toHaveBeenCalled();
    expect(tableMocks.profiles.delete).toHaveBeenCalled();
  });

  it('returns false when the profile delete fails', async () => {
    tableMocks.profiles.eq.mockResolvedValueOnce({ error: { message: 'profile boom' } });

    const ok = await deleteAllCloudData('user-1');

    expect(ok).toBe(false);
    expect(captureException).toHaveBeenCalledOnce();
    expect(tableMocks.books.delete).toHaveBeenCalled();
    expect(tableMocks.shelves.delete).toHaveBeenCalled();
  });
});
