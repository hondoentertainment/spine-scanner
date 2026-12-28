import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import FriendsShelvesPage from '../FriendsShelvesPage';
import { ToastProvider } from '../Toast';
import { fetchPublicShare } from '../../sharing/shareClient';
import { FOLLOWED_SHELVES_KEY, writeFollowedShelves } from '../../sharing/followedShelves';
import { useBookStore } from '../../store/useBookStore';
import { useWantStore } from '../../store/useWantStore';

vi.mock('../../sharing/shareClient', () => ({
  fetchPublicShare: vi.fn(),
}));

const fetchShare = vi.mocked(fetchPublicShare);
const SLUG = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function renderFriends(path = '/friends') {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/friends" element={<FriendsShelvesPage />} />
          <Route path="/friends/:slug" element={<FriendsShelvesPage />} />
          <Route path="/want" element={<div>Want to Read list</div>} />
          <Route path="/s/:slug" element={<div>Public share</div>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

describe('FriendsShelvesPage', () => {
  beforeEach(() => {
    fetchShare.mockReset();
    localStorage.clear();
    useBookStore.setState({ books: [], shelves: [] });
    useWantStore.setState({ items: [], ownerId: null, listsByAccount: {} });
  });

  it('follows a pasted share link and lists the cached shelf', async () => {
    fetchShare.mockResolvedValue({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [{ title: 'Dune', author: 'Frank Herbert', coverImg: '' }],
    });
    renderFriends();
    fireEvent.change(screen.getByLabelText('Share link or slug'), {
      target: { value: `https://books.example/s/${SLUG}` },
    });
    fireEvent.change(screen.getByLabelText('Friend name'), { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Follow shelf' }));
    expect(await screen.findByRole('heading', { name: 'Dune' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ada' })).toBeInTheDocument();
    const stored = JSON.parse(localStorage.getItem(FOLLOWED_SHELVES_KEY) ?? '{}') as {
      shelves?: Array<{ slug: string; label: string }>;
    };
    expect(stored.shelves?.[0]).toMatchObject({ slug: SLUG, label: 'Ada' });
  });

  it('shows in-common books, saves Want to Read, and prepares a borrow request', async () => {
    useBookStore.setState({
      books: [{
        id: 'owned-dune',
        isbn: '9780441172719',
        title: 'Dune',
        author: 'Frank Herbert',
        pageCount: 412,
        amazonLink: '',
        coverImg: '',
        status: 'read',
        notes: '',
        dateAdded: '2026-01-01T00:00:00.000Z',
        shelfIds: [],
      }],
      shelves: [],
    });
    writeFollowedShelves({
      shelves: [{
        slug: SLUG,
        label: 'Ada',
        shareTitle: 'Sci-Fi',
        kind: 'shelf',
        lastSyncedAt: '2026-12-24T01:00:00.000Z',
        books: [
          { title: 'Dune', author: 'Frank Herbert', coverImg: '' },
          { title: 'Hyperion', author: 'Dan Simmons', coverImg: '' },
        ],
      }],
      borrowRequests: [],
    });
    renderFriends(`/friends/${SLUG}`);
    expect(screen.getByRole('heading', { name: 'Ada' })).toBeInTheDocument();
    expect(screen.getByTestId('in-common-badge')).toHaveTextContent('In common');
    fireEvent.click(screen.getByRole('button', { name: 'In common' }));
    expect(screen.getByRole('heading', { name: 'Dune' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Hyperion' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.click(screen.getByRole('button', { name: 'Want to Read' }));
    expect(useWantStore.getState().items.map((item) => item.title)).toEqual(['Hyperion']);
    fireEvent.click(screen.getAllByRole('button', { name: 'Ask to borrow' })[1]);
    const message = screen.getByLabelText('Borrow request message for Hyperion');
    expect(message).toHaveValue('Hey Ada, could I borrow Hyperion by Dan Simmons sometime?');
    fireEvent.change(message, { target: { value: 'Hey Ada, can I borrow Hyperion this weekend?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Track as requested' }));
    expect(screen.getByText('Tracked as requested.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search this shelf'), { target: { value: 'Hyperion' } });
    expect(screen.getByLabelText('Borrow request message for Hyperion')).toHaveValue(
      'Hey Ada, can I borrow Hyperion this weekend?',
    );
  });

  it('refreshes a followed shelf from the public share payload', async () => {
    writeFollowedShelves({
      shelves: [{
        slug: SLUG,
        label: 'Ada',
        shareTitle: 'Sci-Fi',
        kind: 'shelf',
        lastSyncedAt: '2026-12-24T01:00:00.000Z',
        books: [{ title: 'Dune', author: 'Frank Herbert', coverImg: '' }],
      }],
      borrowRequests: [],
    });
    fetchShare.mockResolvedValue({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [
        { title: 'Dune', author: 'Frank Herbert', coverImg: '' },
        { title: 'Hyperion', author: 'Dan Simmons', coverImg: '' },
      ],
    });
    renderFriends(`/friends/${SLUG}`);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Ada' }));
    expect(await screen.findByRole('heading', { name: 'Hyperion' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Shelf refreshed.')).toBeInTheDocument();
    });
  });
});
