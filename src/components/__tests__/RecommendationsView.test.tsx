import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RecommendationsView from '../RecommendationsView';
import { ToastProvider } from '../Toast';
import { useBookStore } from '../../store/useBookStore';
import { useWantStore } from '../../store/useWantStore';
import { clearRecommendationCache, writeRecommendationCache } from '../../recommendations/cache';
import { libraryFingerprint } from '../../recommendations/rank';
import type { BookEntry } from '../../types';
import type { BookRecommendation } from '../../recommendations/types';

const navigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});

const shelfBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: overrides.id ?? 'dune',
  isbn: overrides.isbn ?? '9780441172719',
  title: overrides.title ?? 'Dune',
  author: overrides.author ?? 'Frank Herbert',
  pageCount: 400,
  amazonLink: '',
  coverImg: '',
  status: 'read',
  notes: '',
  dateAdded: '2026-01-01T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

const suggestion: BookRecommendation = {
  id: 'isbn:9780441013593',
  title: 'Dune Messiah',
  author: 'Frank Herbert',
  isbn: '9780441013593',
  isbns: ['9780441013593'],
  pageCount: 336,
  coverImg: '',
  reason: 'Because you own Dune and Hyperion',
  becauseTitles: ['Dune', 'Hyperion'],
  source: 'open_library',
};

function renderView() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <RecommendationsView />
      </ToastProvider>
    </MemoryRouter>,
  );
}

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: online });
}

describe('RecommendationsView', () => {
  beforeEach(() => {
    navigate.mockReset();
    localStorage.clear();
    setOnline(true);
    useBookStore.setState({ books: [], shelves: [] });
    useWantStore.setState({ items: [], ownerId: null, listsByAccount: {} });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('no network in test'))));
  });

  afterEach(() => {
    clearRecommendationCache();
    vi.unstubAllGlobals();
  });

  it('shows the shelf reason and adds the book to the want-to-read list in one tap', async () => {
    const books = [
      shelfBook(),
      shelfBook({ id: 'hyperion', title: 'Hyperion', author: 'Dan Simmons', isbn: '9780553283686' }),
    ];
    useBookStore.setState({ books, shelves: [] });
    writeRecommendationCache({
      fingerprint: libraryFingerprint(books),
      fetchedAt: Date.now(),
      recommendations: [suggestion],
    });

    renderView();

    expect(await screen.findByText('Because you own Dune and Hyperion')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Dune Messiah' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add to want list: Dune Messiah' }));

    const saved = useWantStore.getState().items.find((book) => book.title === 'Dune Messiah');
    expect(saved?.isbn).toBe('9780441013593');
    expect(saved?.source).toBe('recommendation');
    expect(useBookStore.getState().books.find((book) => book.title === 'Dune Messiah')).toBeUndefined();
    expect(screen.getAllByText(/Added Dune Messiah to your want-to-read list/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Add to want list: Dune Messiah' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(useWantStore.getState().items.find((book) => book.title === 'Dune Messiah')).toBeUndefined();
  });

  it('asks for books before suggesting anything', async () => {
    renderView();
    expect(await screen.findByRole('heading', { name: 'Nothing to suggest yet' })).toBeInTheDocument();
    expect(screen.getByTestId('recommendations-state')).toHaveAttribute('data-state', 'empty');
    expect(await screen.findByText(/Add a few books first/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Add books/ }));
    expect(navigate).toHaveBeenCalledWith('/scan');
  });

  it('shows an offline state with a retry when nothing is saved', async () => {
    setOnline(false);
    useBookStore.setState({ books: [shelfBook()], shelves: [] });
    renderView();
    expect(await screen.findByRole('heading', { name: "You're offline" })).toBeInTheDocument();
    expect(screen.getByTestId('recommendations-state')).toHaveAttribute('data-state', 'offline');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: "You're offline" })).toBeInTheDocument();
  });

  it('shows an error state when suggestions fail to load', async () => {
    useBookStore.setState({ books: [shelfBook()], shelves: [] });
    renderView();
    expect(await screen.findByRole('heading', { name: "Couldn't load suggestions" })).toBeInTheDocument();
    expect(screen.getByTestId('recommendations-state')).toHaveAttribute('data-state', 'error');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('shows a nothing-new state when the catalogs have no suggestions', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ docs: [], totalItems: 0 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )));
    useBookStore.setState({ books: [shelfBook()], shelves: [] });
    renderView();
    expect(await screen.findByRole('heading', { name: 'Nothing new yet' })).toBeInTheDocument();
    expect(screen.getByTestId('recommendations-state')).toHaveAttribute('data-state', 'nothing-new');
    fireEvent.click(screen.getByRole('button', { name: 'Add a book' }));
    expect(navigate).toHaveBeenCalledWith('/scan');
  });

  it('shows a saved notice when suggestions cannot be refreshed', async () => {
    const books = [shelfBook()];
    useBookStore.setState({ books, shelves: [] });
    writeRecommendationCache({
      fingerprint: 'older-shelf',
      fetchedAt: 1,
      recommendations: [{
        ...suggestion,
        reason: 'Because you own Dune',
        becauseTitles: ['Dune'],
      }],
    });

    renderView();
    expect(await screen.findByText('Because you own Dune')).toBeInTheDocument();
    expect(await screen.findByText(/Couldn't refresh suggestions/)).toBeInTheDocument();
  });

  it('names the page and moves between recommendations with the arrow keys', async () => {
    const books = [shelfBook(), shelfBook({ id: 'hyperion', title: 'Hyperion', author: 'Dan Simmons', isbn: '9780553283686' })];
    useBookStore.setState({ books, shelves: [{ id: 'sf', name: 'Sci-Fi', color: '#6366f1' }] });
    writeRecommendationCache({
      fingerprint: libraryFingerprint(books, [{ id: 'sf', name: 'Sci-Fi' }]),
      fetchedAt: Date.now(),
      recommendations: [
        suggestion,
        { ...suggestion, id: 'isbn:9780441007462', title: 'The Left Hand of Darkness', isbn: '9780441007462', isbns: ['9780441007462'] },
      ],
    });
    renderView();
    expect(await screen.findByRole('heading', { level: 1, name: 'Recommended for your shelves' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Recommended for your shelves' })).toBeInTheDocument();
    const actions = screen.getAllByRole('button', { name: /Add to want list:/ });
    actions[0].focus();
    fireEvent.keyDown(actions[0], { key: 'ArrowDown' });
    expect(actions[1]).toHaveFocus();
    fireEvent.keyDown(actions[1], { key: 'Home' });
    expect(actions[0]).toHaveFocus();
    expect(screen.getByTestId('recommendations-small-shelf')).toBeInTheDocument();
  });

  it('asks for books when the only copy is a wishlist placeholder', async () => {
    useBookStore.setState({
      books: [shelfBook({ isbn: 'wish-1', title: 'Dune Messiah' })],
      shelves: [],
    });
    renderView();
    expect(await screen.findByTestId('recommendations-state')).toHaveAttribute('data-state', 'empty');
  });

  it('shows shelf and author reasons from the library', async () => {
    const herbert = ['Dune', 'Children of Dune', 'God Emperor of Dune', 'Heretics of Dune'].map((title, index) => shelfBook({
      id: `h${index}`,
      title,
      isbn: `978044117271${index}`,
      shelfIds: ['sf'],
    }));
    useBookStore.setState({
      books: [
        ...herbert,
        shelfBook({ id: 'hyperion', title: 'Hyperion', author: 'Dan Simmons', isbn: '9780553283686', shelfIds: ['sf'] }),
      ],
      shelves: [{ id: 'sf', name: 'Sci-Fi', color: '#6366f1' }],
    });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const body = url.includes('isbn=')
        ? { docs: [{ subject: ['Science fiction'], key: '/works/OL1W' }] }
        : url.includes('author=Frank')
          ? { docs: [{ title: 'Dune Messiah', author_name: ['Frank Herbert'], isbn: ['9780441013593'], subject: ['Science fiction'], cover_i: 10, number_of_pages_median: 336 }] }
          : url.includes('subject=science')
            ? { docs: [{ title: 'The Left Hand of Darkness', author_name: ['Ursula K. Le Guin'], isbn: ['9780441007462'], subject: ['Science fiction'], cover_i: 11, number_of_pages_median: 304 }] }
            : { docs: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    renderView();
    expect(await screen.findByText('Because you have 4 books by Frank Herbert')).toBeInTheDocument();
    expect(await screen.findByText('More from your Sci-Fi shelf')).toBeInTheDocument();
    expect(screen.queryByTestId('recommendations-small-shelf')).not.toBeInTheDocument();
  });
});
