import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import PublicSharePage from '../PublicSharePage';
import { fetchPublicShare } from '../../sharing/shareClient';
import { useBookStore } from '../../store/useBookStore';
import { useWantStore } from '../../store/useWantStore';

vi.mock('../../sharing/shareClient', () => ({
  fetchPublicShare: vi.fn(),
}));

const fetchShare = vi.mocked(fetchPublicShare);

function renderShare(slug = 'a'.repeat(32)) {
  return render(
    <MemoryRouter initialEntries={[`/s/${slug}`]}>
      <Routes>
        <Route path="/s/:slug" element={<PublicSharePage />} />
        <Route path="/home" element={<div>Home</div>} />
        <Route path="/want" element={<div>Want to Read list</div>} />
        <Route path="/friends/:slug" element={<div>Friends shelf</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('PublicSharePage', () => {
  beforeEach(() => {
    fetchShare.mockReset();
    localStorage.clear();
    useBookStore.setState({ books: [], shelves: [] });
    useWantStore.setState({ items: [], ownerId: null, listsByAccount: {} });
  });

  it('shows covers, titles, and authors, and invites the viewer to try the app', async () => {
    fetchShare.mockResolvedValue({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [{
        title: 'Dune',
        author: 'Frank Herbert',
        coverImg: 'https://covers.example/dune.jpg',
      }],
    });
    renderShare();
    expect(await screen.findByRole('heading', { name: 'Sci-Fi' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Dune' })).toBeInTheDocument();
    expect(screen.getByText('Frank Herbert')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Try Spine Scanner' })).toHaveAttribute('href', '/home');
    expect(screen.queryByText(/E2E_PRIVATE_NOTE/)).not.toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toContain('Sci-Fi');
      expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute('content')).toContain('Sci-Fi');
      expect(document.head.querySelector('meta[property="og:description"]')?.getAttribute('content')).toContain('Dune');
    });
  });

  it('shows a cover grid with a title fallback and can switch to the list', async () => {
    fetchShare.mockResolvedValue({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [
        { title: 'Dune', author: 'Frank Herbert', coverImg: 'https://covers.example/dune.jpg' },
        { title: 'Hyperion', author: 'Dan Simmons', coverImg: '' },
      ],
    });
    renderShare();
    expect(await screen.findByRole('list', { name: 'Shared books' })).toHaveAttribute('data-view', 'grid');
    expect(screen.getByRole('button', { name: 'Cover grid' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Hyperion', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText('Dan Simmons', { selector: 'em' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(screen.getByRole('list', { name: 'Shared books' })).toHaveAttribute('data-view', 'list');
  });

  it('saves a shared book to want to read once and then links to that list', async () => {
    fetchShare.mockResolvedValue({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [{
        title: 'Dune',
        author: 'Frank Herbert',
        coverImg: 'https://covers.example/dune.jpg',
      }],
    });
    renderShare();
    const save = await screen.findByRole('button', { name: 'Save to Want to Read' });
    fireEvent.click(save);
    expect(useWantStore.getState().items.map((item) => item.title)).toEqual(['Dune']);
    expect(screen.getByRole('button', { name: 'Saved ✓' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Saved ✓' }));
    expect(useWantStore.getState().items).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Open Want to Read' })).toHaveAttribute('href', '/want');
  });

  it('marks a book already on the want list as saved without adding it again', async () => {
    useWantStore.setState({
      items: [{
        id: 'wanted-dune',
        isbn: '',
        title: 'Dune',
        author: 'Frank Herbert',
        coverImg: '',
        pageCount: 0,
        seriesName: '',
        source: 'search',
        addedAt: '2026-01-01T00:00:00.000Z',
      }],
      ownerId: null,
      listsByAccount: {},
    });
    fetchShare.mockResolvedValue({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [{ title: 'Dune', author: 'Frank Herbert', coverImg: '' }],
    });
    renderShare();
    expect(await screen.findByRole('button', { name: 'Saved ✓' })).toBeDisabled();
    expect(useWantStore.getState().items).toHaveLength(1);
  });

  it('tells a logged-out viewer when the link was revoked', async () => {
    fetchShare.mockResolvedValue({ found: false });
    renderShare();
    expect(await screen.findByRole('heading', { name: 'This link is no longer available' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Shared books' })).not.toBeInTheDocument();
  });

  it('explains a failed load without showing a catalog', async () => {
    fetchShare.mockRejectedValue(new Error('offline'));
    renderShare();
    expect(await screen.findByRole('heading', { name: 'Could not load this link' })).toBeInTheDocument();
  });

  it('follows and unfollows the public shelf on this device', async () => {
    fetchShare.mockResolvedValue({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [{ title: 'Dune', author: 'Frank Herbert', coverImg: '' }],
    });
    renderShare();
    fireEvent.change(await screen.findByLabelText('Friend name'), { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Follow shelf' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Following Ada.');
    expect(screen.getByRole('link', { name: 'Open in Friends' })).toHaveAttribute('href', `/friends/${'a'.repeat(32)}`);
    fireEvent.click(screen.getByRole('button', { name: 'Unfollow shelf' }));
    expect(screen.getByRole('status')).toHaveTextContent('Unfollowed this shelf.');
    expect(screen.getByRole('button', { name: 'Follow shelf' })).toBeInTheDocument();
  });

  it('reuses the saved friend name when the share link is opened again', async () => {
    fetchShare.mockResolvedValue({
      found: true,
      kind: 'shelf',
      title: 'Sci-Fi',
      books: [{ title: 'Dune', author: 'Frank Herbert', coverImg: '' }],
    });
    const first = renderShare();
    fireEvent.change(await screen.findByLabelText('Friend name'), { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Follow shelf' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Following Ada.');
    first.unmount();
    renderShare();
    expect(await screen.findByLabelText('Friend name')).toHaveValue('Ada');
  });
});
