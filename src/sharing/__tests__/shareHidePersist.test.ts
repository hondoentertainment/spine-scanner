import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../store/useAuthStore';
import { useBookStore } from '../../store/useBookStore';
import { useWantStore } from '../../store/useWantStore';

const upsertUserBook = vi.fn();
const wantUpdate = vi.fn();
const wantReplace = vi.fn();

vi.mock('../../../packages/shared/src/booksApi.ts', () => ({
  upsertUserBook: (...args: unknown[]) => upsertUserBook(...args),
}));

vi.mock('../../lib/e2eHooks', () => ({
  e2eHooksEnabled: () => false,
}));

vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      if (table !== 'want_to_read') throw new Error(`unexpected table ${table}`);
      return {
        update: (values: unknown) => ({
          eq: () => ({
            eq: () => wantUpdate(values),
          }),
        }),
      };
    },
  },
}));

vi.mock('../shareClient', async () => {
  const actual = await vi.importActual<typeof import('../shareClient')>('../shareClient');
  return {
    ...actual,
    shareDirectoryAvailable: () => true,
    refreshPublishedShareBooks: vi.fn(async () => undefined),
    revokeAllActiveShares: vi.fn(async () => undefined),
    supabaseShareDirectory: () => ({
      replaceWanted: (...args: unknown[]) => wantReplace(...args),
    }),
  };
});

const book = {
  id: 'dune',
  isbn: '9780441172719',
  title: 'Dune',
  author: 'Frank Herbert',
  pageCount: 412,
  amazonLink: '',
  coverImg: '',
  status: 'read' as const,
  notes: '',
  dateAdded: '2026-01-01T00:00:00.000Z',
  shelfIds: ['sf'],
  hideFromShare: true,
};

describe('share hide persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    upsertUserBook.mockReset();
    wantUpdate.mockReset();
    wantReplace.mockReset();
    wantUpdate.mockResolvedValue({ error: null });
    useAuthStore.setState({ user: { id: 'ada' } as never });
    useBookStore.setState({ books: [book], shelves: [{ id: 'sf', name: 'Sci-Fi', color: '#6366f1' }] });
    useWantStore.setState({
      items: [{
        id: 'want-1',
        isbn: '',
        title: 'Dune Messiah',
        author: 'Frank Herbert',
        coverImg: '',
        pageCount: 0,
        seriesName: '',
        source: 'search',
        addedAt: '2026-01-01T00:00:00.000Z',
      }],
      ownerId: 'ada',
      listsByAccount: {},
    });
  });

  it('writes the latest hide choice after overlapping toggles', async () => {
    const { applyShareHideChange } = await import('../shareHide');
    let releaseFirst: (() => void) | undefined;
    upsertUserBook
      .mockImplementationOnce(() => new Promise((resolve) => {
        releaseFirst = () => resolve(null);
      }))
      .mockResolvedValue(null);

    const first = applyShareHideChange({ hidden: false, ownedBook: book });
    await vi.waitFor(() => expect(upsertUserBook).toHaveBeenCalledTimes(1));
    const second = applyShareHideChange({
      hidden: true,
      ownedBook: { ...book, hideFromShare: false },
    });
    releaseFirst?.();
    await Promise.all([first, second]);

    const lastBook = upsertUserBook.mock.calls.at(-1)?.[2] as { hideFromShare?: boolean };
    expect(lastBook.hideFromShare).toBe(true);
    expect(useBookStore.getState().books[0]?.hideFromShare).toBe(true);
  });

  it('updates only the selected want-to-read row', async () => {
    const { applyShareHideChange } = await import('../shareHide');
    const wanted = useWantStore.getState().items[0]!;
    await applyShareHideChange({ hidden: true, wanted });
    expect(wantUpdate).toHaveBeenCalledWith({ hide_from_share: true });
    expect(wantReplace).not.toHaveBeenCalled();
  });
});
