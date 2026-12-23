import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../store/useAuthStore';
import { useBookStore } from '../../store/useBookStore';
import { applyShareHideChange } from '../shareHide';

vi.mock('../../lib/supabase', () => ({ supabase: null }));
vi.mock('../shareClient', async () => {
  const actual = await vi.importActual<typeof import('../shareClient')>('../shareClient');
  return {
    ...actual,
    shareDirectoryAvailable: () => false,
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
};

describe('applyShareHideChange', () => {
  beforeEach(() => {
    localStorage.clear();
    useAuthStore.setState({ user: null });
    useBookStore.setState({ books: [book], shelves: [{ id: 'sf', name: 'Sci-Fi', color: '#6366f1' }] });
  });

  it('stores the hide flag on the local book', async () => {
    const result = await applyShareHideChange({ hidden: true, ownedBook: book });
    expect(result.persisted).toBe(true);
    expect(useBookStore.getState().books[0]?.hideFromShare).toBe(true);
  });
});
