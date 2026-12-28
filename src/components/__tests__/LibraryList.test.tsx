import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import LibraryList from '../LibraryList';
import { ToastProvider } from '../Toast';
import { registerLibraryCloudRefresh } from '../../hooks/libraryCloudRefresh';
import { useAuthStore } from '../../store/useAuthStore';
import { useBookStore } from '../../store/useBookStore';
import { useProfileStore } from '../../store/useProfileStore';
import { useWantStore } from '../../store/useWantStore';
import { DEFAULT_PREFERENCES } from '../../types';
import type { BookEntry, Shelf } from '../../types';

vi.mock('@tanstack/react-virtual', () => ({
  useWindowVirtualizer: ({ count }: { count: number }) => ({
    options: { scrollMargin: 0 },
    getTotalSize: () => count * 76,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, i) => ({
        index: i,
        start: i * 76,
        size: 76,
        key: i,
      })),
  }),
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 76,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, i) => ({
        index: i,
        start: i * 76,
        size: 76,
        key: i,
      })),
  }),
}));

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: crypto.randomUUID(),
  isbn: '9780141036144',
  title: '1984',
  author: 'George Orwell',
  pageCount: 328,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

const makeShelf = (overrides: Partial<Shelf> = {}): Shelf => ({
  id: 'shelf-1',
  name: 'Fiction',
  color: '#6366f1',
  ...overrides,
});

function ScannerDestination() {
  return <span>{useLocation().search}</span>;
}

function renderLibraryList(ui: React.ReactElement) {
  return render(
    <MemoryRouter initialEntries={['/library']}>
      <ToastProvider>
        <Routes>
          <Route path="/library" element={ui} />
          <Route path="/scan" element={<ScannerDestination />} />
          <Route path="/want" element={<div>Wishlist page</div>} />
          <Route path="/data" element={<div data-testid="data-route">Data management</div>} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('LibraryList', () => {
  beforeEach(() => {
    localStorage.removeItem('spine-recent-library-searches');
    localStorage.removeItem('spine-scanner-bookshelf-group');
    useBookStore.setState({ books: [], shelves: [] });
    useProfileStore.setState({ preferences: { ...DEFAULT_PREFERENCES } });
  });

  it.each([0, 1])('opens live shelf scanning directly with %i books', (count) => {
    useBookStore.setState({ books: count ? [makeBook()] : [] });
    renderLibraryList(<LibraryList />);
    fireEvent.click(screen.getByRole('button', { name: 'Live shelf' }));
    expect(screen.getByText('?mode=shelf')).toBeInTheDocument();
  });

  it('links Wishlist to books outside the library', () => {
    renderLibraryList(<LibraryList />);
    fireEvent.click(screen.getByLabelText('Library tools'));
    fireEvent.click(screen.getByRole('button', { name: 'Wishlist' }));
    expect(screen.getByText('Wishlist page')).toBeInTheDocument();
  });

  it('moves keyboard focus and activation together across library tabs', () => {
    useBookStore.setState({ books: [makeBook()] });
    renderLibraryList(<LibraryList />);
    fireEvent.keyDown(screen.getByRole('tab', { name: 'For you' }), { key: 'ArrowLeft' });
    const all = screen.getByRole('tab', { name: 'All books' });
    expect(all).toHaveFocus();
    expect(all).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(all, { key: 'Home' });
    expect(screen.getByRole('tab', { name: 'For you' })).toHaveFocus();
  });

  it('dismisses library tools with Escape and restores focus', () => {
    renderLibraryList(<LibraryList />);
    const summary = screen.getByLabelText('Library tools');
    fireEvent.click(summary);
    expect(summary.parentElement).toHaveAttribute('open');
    fireEvent.keyDown(screen.getByLabelText('Reading stats'), { key: 'Escape' });
    expect(summary.parentElement).not.toHaveAttribute('open');
    expect(summary).toHaveFocus();
  });

  it('shows only lent books when opened from the lent-out link', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'home', title: 'On shelf' }),
        makeBook({
          id: 'out',
          title: 'With Ada',
          loan: { borrowerName: 'Ada', lentAt: '2026-10-01T00:00:00.000Z', dueAt: null },
        }),
      ],
      shelves: [],
    });
    render(
      <MemoryRouter initialEntries={['/library?lent=1']}>
        <ToastProvider>
          <LibraryList />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText('With Ada')).toBeInTheDocument();
    expect(screen.queryByText('On shelf')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove filter: Lent out' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'All books' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText(/Newest titles first/)).not.toBeInTheDocument();
    expect(screen.getByText(/that is with someone else/)).toBeInTheDocument();
  });

  it('filters to lent-out books and shows an overdue badge', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'home', title: 'On shelf' }),
        makeBook({
          id: 'out',
          title: 'With Ada',
          loan: { borrowerName: 'Ada', lentAt: '2026-10-01T00:00:00.000Z', dueAt: '2020-01-01' },
        }),
      ],
    });
    renderLibraryList(<LibraryList />);
    expect(screen.getAllByText('On shelf').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Lent out' }));
    expect(screen.getByText('With Ada')).toBeInTheDocument();
    expect(screen.queryByText('On shelf')).not.toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
  });

  it('shows cloth placeholder covers for books without cover art', () => {
    useBookStore.setState({
      books: [makeBook({ id: 'no-cover', title: 'Kindred', author: 'Octavia E. Butler', coverImg: '' })],
    });
    renderLibraryList(<LibraryList />);
    const placeholders = document.querySelectorAll('img[data-cloth-cover="true"]');
    expect(placeholders.length).toBeGreaterThan(0);
    expect(decodeURIComponent(placeholders[0]?.getAttribute('src') ?? '')).toContain('Kindred');
  });

  it('shows a compact library summary and explains needs review', () => {
    useBookStore.setState({
      books: [makeBook({ needsReview: true, title: 'Check me' })],
    });
    renderLibraryList(<LibraryList />);

    expect(screen.getByRole('heading', { name: 'Library' })).toBeInTheDocument();
    expect(screen.getByText('Needs review means a title, author, or ISBN still needs a quick check.')).toBeInTheDocument();
  });

  it('calls onStartScanning from the empty state', () => {
    const onStartScanning = vi.fn();
    renderLibraryList(<LibraryList onStartScanning={onStartScanning} />);

    fireEvent.click(screen.getByRole('button', { name: /Add your first book/i }));
    expect(onStartScanning).toHaveBeenCalledOnce();
    expect(screen.queryByText(/Needs review means/)).not.toBeInTheDocument();
  });

  it('shows recently added books in descending date order', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'b1', title: 'Oldest', dateAdded: '2026-01-01T00:00:00.000Z' }),
        makeBook({ id: 'b2', title: 'Newest', dateAdded: '2026-03-01T00:00:00.000Z' }),
        makeBook({ id: 'b3', title: 'Middle', dateAdded: '2026-02-01T00:00:00.000Z' }),
      ],
    });

    renderLibraryList(<LibraryList />);

    const recentButtons = within(screen.getByLabelText('Recently added')).getAllByRole('button').filter((button) =>
      button.textContent?.includes('Newest') || button.textContent?.includes('Middle') || button.textContent?.includes('Oldest')
    );

    expect(recentButtons[0]).toHaveTextContent('Newest');
    expect(recentButtons[1]).toHaveTextContent('Middle');
    expect(recentButtons[2]).toHaveTextContent('Oldest');
  });

  it('filters books by title and can clear filters in one action', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'b1', title: '1984' }),
        makeBook({ id: 'b2', isbn: '0743273567', title: 'The Great Gatsby', author: 'Fitzgerald' }),
      ],
    });

    renderLibraryList(<LibraryList />);

    fireEvent.change(screen.getByLabelText('Search library'), { target: { value: 'Gatsby' } });
    expect(screen.getAllByText((_, element) => element?.textContent === 'The Great Gatsby').length).toBeGreaterThan(0);
    expect(screen.queryByText('1984')).not.toBeInTheDocument();
    expect(screen.getByText('Search: Gatsby')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Clear filters/i }));
    expect(screen.getByLabelText('Search library')).toHaveValue('');
    expect(screen.getAllByText('1984').length).toBeGreaterThan(0);
    expect(screen.getAllByText('The Great Gatsby').length).toBeGreaterThan(0);
  });

  it('clears a minimum rating filter with Clear filters', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'b1', title: '1984', rating: 5 }),
        makeBook({ id: 'b2', isbn: '0743273567', title: 'The Great Gatsby', author: 'Fitzgerald', rating: 2 }),
      ],
    });
    renderLibraryList(<LibraryList />);
    fireEvent.click(screen.getByRole('tab', { name: 'All books' }));

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    fireEvent.change(screen.getByLabelText('Filter by rating'), { target: { value: '4' } });
    expect(screen.getByText('Rated 4+')).toBeInTheDocument();
    expect(screen.queryByText('The Great Gatsby')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Clear filters/i }));
    expect(screen.queryByText('Rated 4+')).not.toBeInTheDocument();
    expect(screen.getAllByText('The Great Gatsby').length).toBeGreaterThan(0);
    expect(screen.getAllByText('1984').length).toBeGreaterThan(0);
  });

  it('remembers a search and applies it again from the recent list', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'b1', title: '1984' }),
        makeBook({ id: 'b2', isbn: '0743273567', title: 'The Great Gatsby', author: 'Fitzgerald' }),
      ],
    });
    renderLibraryList(<LibraryList />);

    const search = screen.getByLabelText('Search library');
    fireEvent.change(search, { target: { value: 'Gatsby' } });
    fireEvent.blur(search);
    expect(screen.getByRole('list', { name: 'Recent searches' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Clear filters/i }));
    expect(search).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Gatsby' }));
    expect(search).toHaveValue('Gatsby');
    expect(screen.queryByText('1984')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear recent' }));
    expect(screen.queryByRole('list', { name: 'Recent searches' })).not.toBeInTheDocument();
  });

  it('does not show recent searches until a press below the search box finishes', async () => {
    useBookStore.setState({ books: [makeBook()] });
    const onStartScanning = vi.fn();
    renderLibraryList(<LibraryList onStartScanning={onStartScanning} />);

    const search = screen.getByLabelText('Search library');
    fireEvent.change(search, { target: { value: 'Dune Messiah' } });
    const scan = screen.getByRole('button', { name: 'Scan it' });
    fireEvent.pointerDown(scan);
    fireEvent.blur(search);
    expect(screen.queryByRole('list', { name: 'Recent searches' })).not.toBeInTheDocument();

    fireEvent.pointerUp(scan);
    fireEvent.click(scan);
    expect(onStartScanning).toHaveBeenCalledOnce();
    expect(screen.queryByRole('list', { name: 'Recent searches' })).not.toBeInTheDocument();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByRole('list', { name: 'Recent searches' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dune Messiah' })).toBeInTheDocument();
  });

  it('highlights a notes match and shows why that book matched', () => {
    useBookStore.setState({
      books: [
        makeBook({
          id: 'notes',
          title: 'Kindred',
          author: 'Octavia Butler',
          isbn: '9780807083697',
          notes: 'I keep coming back to the plantation chapters because the time travel makes the history feel present and unfinished for me.',
        }),
        makeBook({ id: 'other', title: 'Dune', isbn: '9780441172719' }),
      ],
    });
    renderLibraryList(<LibraryList />);

    fireEvent.change(screen.getByLabelText('Search library'), { target: { value: 'plantation' } });

    expect(screen.queryByText('Dune')).not.toBeInTheDocument();
    expect(screen.getByText('Kindred')).toBeInTheDocument();
    expect(screen.getByText('Notes')).toBeInTheDocument();
    expect(screen.getByText('plantation').tagName).toBe('MARK');
  });

  it('highlights a series name and a highlight in the list', () => {
    useProfileStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, libraryViewMode: 'list' },
    });
    useBookStore.setState({
      books: [
        makeBook({
          id: 'series',
          title: 'Leviathan Wakes',
          isbn: '9780316129084',
          seriesName: 'The Expanse',
          highlights: ['The chase runs the length of the docks and out into the dark.'],
        }),
      ],
    });
    renderLibraryList(<LibraryList />);

    fireEvent.change(screen.getByLabelText('Search library'), { target: { value: 'expanse' } });
    expect(screen.getByText('Series')).toBeInTheDocument();
    expect(screen.getByText('Expanse').tagName).toBe('MARK');

    fireEvent.change(screen.getByLabelText('Search library'), { target: { value: 'docks' } });
    expect(screen.getByText('Highlight')).toBeInTheDocument();
    expect(screen.getByText('docks').tagName).toBe('MARK');
  });

  it('offers scan and want-to-read when the search matches nothing', () => {
    useWantStore.setState({ items: [], ownerId: null, listsByAccount: {} });
    useBookStore.setState({ books: [makeBook()] });
    render(
      <MemoryRouter initialEntries={['/library']}>
        <ToastProvider>
          <Routes>
            <Route path="/library" element={<LibraryList />} />
            <Route path="/scan" element={<div>Scanner page</div>} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('Search library'), { target: { value: 'Dune Messiah' } });
    expect(screen.getByRole('heading', { name: 'No books match those filters' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scan it' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add to want to read' }));
    expect(useWantStore.getState().items.map((item) => item.title)).toEqual(['Dune Messiah']);
    expect(useWantStore.getState().items[0].author).toBe('Unknown');
    expect(useWantStore.getState().items[0].source).toBe('search');
    expect(screen.getByText('Added Dune Messiah to your want-to-read list')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(useWantStore.getState().items).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Scan it' }));
    expect(screen.getByText('Scanner page')).toBeInTheDocument();
  });

  it('uses the library scan handler and refuses a title already on the shelf', () => {
    useWantStore.setState({ items: [], ownerId: null, listsByAccount: {} });
    useProfileStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, libraryStatusFilter: 'read' },
    });
    useBookStore.setState({ books: [makeBook({ title: '1984', status: 'to-read' })] });
    const onStartScanning = vi.fn();
    renderLibraryList(<LibraryList onStartScanning={onStartScanning} />);

    fireEvent.change(screen.getByLabelText('Search library'), { target: { value: '1984' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to want to read' }));
    expect(screen.getByText('1984 is already in your library.')).toBeInTheDocument();
    expect(useWantStore.getState().items).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Scan it' }));
    expect(onStartScanning).toHaveBeenCalledOnce();
  });

  it('shows a reset state when filters remove all books', () => {
    useBookStore.setState({ books: [makeBook()] });
    renderLibraryList(<LibraryList />);

    fireEvent.change(screen.getByLabelText('Search library'), { target: { value: 'zzz nonexistent' } });

    expect(screen.getByText('No books match those filters')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Reset filters/i }));
    expect(screen.getAllByText('1984').length).toBeGreaterThan(0);
  });

  it('filters by status and shows the active status chip', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'b1', title: '1984', status: 'read' }),
        makeBook({ id: 'b2', isbn: '0743273567', title: 'Gatsby', status: 'to-read' }),
      ],
    });

    renderLibraryList(<LibraryList />);

    fireEvent.click(screen.getByRole('button', { name: 'Read' }));
    expect(screen.getByText('Status: read')).toBeInTheDocument();
    expect(screen.getAllByText('1984').length).toBeGreaterThan(0);
    expect(screen.queryByText('Gatsby')).not.toBeInTheDocument();
  });

  it('filters the library by physical room, case, and shelf', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'study', title: 'Dune', locationRoom: 'Study', locationCase: 'Oak', locationShelf: '2' }),
        makeBook({ id: 'hall', isbn: '0743273567', title: 'Neuromancer', locationRoom: 'Hall', locationCase: 'Pine', locationShelf: '1' }),
      ],
    });

    renderLibraryList(<LibraryList />);

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    fireEvent.change(screen.getByLabelText('Filter by room'), { target: { value: 'Study' } });
    expect(screen.getByText('Room: Study')).toBeInTheDocument();
    expect(screen.getAllByText('Dune').length).toBeGreaterThan(0);
    expect(screen.queryByText('Neuromancer')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by shelf label'), { target: { value: '2' } });
    expect(screen.getByText('Shelf: 2')).toBeInTheDocument();
    expect(screen.getAllByText('Dune').length).toBeGreaterThan(0);
  });

  it('shows shelf filter buttons when shelves exist', () => {
    useBookStore.setState({
      shelves: [makeShelf({ id: 's1', name: 'Fiction' })],
      books: [makeBook({ shelfIds: ['s1'] })],
    });

    renderLibraryList(<LibraryList />);

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    expect(screen.getByText('All Shelves')).toBeInTheDocument();
    expect(screen.getAllByText(/Fiction/).length).toBeGreaterThanOrEqual(1);
  });

  it('shows one compact stats strip and switches library sections', () => {
    useBookStore.setState({
      books: [
        makeBook({ status: 'read', pageCount: 300, title: 'Finished book', locationRoom: 'Study', locationCase: 'Oak', locationShelf: '2' }),
      ],
    });
    renderLibraryList(<LibraryList />);

    expect(screen.getByText('Books')).toBeInTheDocument();
    expect(screen.getByText('Finished')).toBeInTheDocument();
    expect(screen.queryByLabelText('Search library')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Shelves' }));
    expect(screen.getByText('Physical shelf map')).toBeInTheDocument();
    expect(screen.getByText('Finished book')).toBeInTheDocument();
    expect(screen.queryByLabelText('Search library')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'All books' }));
    expect(screen.getByLabelText('Search library')).toBeInTheDocument();
  });

  it('opens the matching copy when initialOpenId is set, even if ISBNs repeat', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'copy-a', isbn: '9780141036144', title: '1984 first copy', status: 'read' }),
        makeBook({ id: 'copy-b', isbn: '9780141036144', title: '1984 second copy', status: 'to-read' }),
      ],
    });
    const onOpenComplete = vi.fn();
    renderLibraryList(
      <LibraryList initialOpenId="copy-b" onOpenComplete={onOpenComplete} />,
    );
    expect(screen.getByRole('dialog', { name: /Details for 1984 second copy/ })).toBeInTheDocument();
    expect(onOpenComplete).toHaveBeenCalled();
  });

  it('opens book detail when initialOpenIsbn matches a book', () => {
    const book = makeBook({ isbn: '9780141036144', title: '1984' });
    useBookStore.setState({ books: [book] });
    const onOpenComplete = vi.fn();

    renderLibraryList(
      <LibraryList initialOpenIsbn="9780141036144" onOpenComplete={onOpenComplete} />,
    );

    expect(screen.getByText(/ISBN: 9780141036144/)).toBeInTheDocument();
    expect(onOpenComplete).toHaveBeenCalled();
  });

  it('filters owned books to read and links suggestions from the tools menu', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'a', title: 'Owned read', status: 'read' }),
        makeBook({ id: 'b', title: 'Wanted', status: 'to-read', isbn: '9780544003415' }),
      ],
    });
    render(
      <MemoryRouter initialEntries={['/library']}>
        <ToastProvider>
          <Routes>
            <Route path="/library" element={<LibraryList />} />
            <Route path="/recommendations" element={<div>Suggestions page</div>} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByLabelText('Library tools'));
    fireEvent.click(screen.getByRole('button', { name: 'To read in my library' }));
    expect(screen.getByText('Status: Want to read')).toBeInTheDocument();
    expect(screen.getByText('Wanted')).toBeInTheDocument();
    expect(screen.queryByText('Owned read')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Library tools'));
    fireEvent.click(screen.getByRole('button', { name: 'Recommended for your shelves' }));
    expect(screen.getByText('Suggestions page')).toBeInTheDocument();
  });

  it('opens All books when a series link arrives', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'a', title: 'Fifth Season', seriesName: 'The Broken Earth' }),
        makeBook({ id: 'b', title: 'Piranesi', isbn: '9781635575637', seriesName: '' }),
      ],
    });
    render(
      <MemoryRouter initialEntries={['/library?series=The%20Broken%20Earth']}>
        <ToastProvider>
          <LibraryList initialSeriesFilter="The Broken Earth" />
        </ToastProvider>
      </MemoryRouter>,
    );
    expect(screen.getByRole('tab', { name: 'All books' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Remove filter: Series: The Broken Earth' })).toBeInTheDocument();
    expect(screen.getByText(/in The Broken Earth/)).toBeInTheDocument();
    expect(screen.queryByText('Piranesi')).not.toBeInTheDocument();
  });

  it('opens a book from the shelf map without leaving the map', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'study', title: 'Dune', locationRoom: 'Study', locationCase: 'Oak', locationShelf: '2' }),
      ],
    });
    renderLibraryList(<LibraryList />);
    fireEvent.click(screen.getByRole('tab', { name: 'Shelves' }));
    fireEvent.click(screen.getByRole('button', { name: /Dune/ }));
    expect(screen.getByRole('dialog', { name: /Details for Dune/ })).toBeInTheDocument();
  });

  it('keeps the shelf map open until the reader asks to browse that place', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'study', title: 'Dune', locationRoom: 'Study', locationCase: 'Oak', locationShelf: '2' }),
      ],
    });
    renderLibraryList(<LibraryList />);
    fireEvent.click(screen.getByRole('tab', { name: 'Shelves' }));
    fireEvent.click(screen.getByRole('treeitem', { name: /^Room Study/ }));
    expect(screen.getByText('Physical shelf map')).toBeInTheDocument();
    expect(screen.queryByLabelText('Search library')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show these books in All books' }));
    expect(screen.getByLabelText('Search library')).toBeInTheDocument();
    expect(screen.getByText('Room: Study')).toBeInTheDocument();
  });

  it('labels the grid, cover, and list layout controls', () => {
    useBookStore.setState({ books: [makeBook()] });
    renderLibraryList(<LibraryList />);

    expect(screen.getByRole('button', { name: 'Show grid view' })).toHaveTextContent('Grid');
    expect(screen.getByRole('button', { name: 'Show cover columns view' })).toHaveTextContent('Covers');
    expect(screen.getByRole('button', { name: 'Show list view' })).toHaveTextContent('List');
    expect(screen.getByRole('button', { name: 'Show bookshelf view' })).toHaveTextContent('Bookshelf');
    expect(screen.getByRole('button', { name: 'Show grid view' })).toHaveAttribute('title', 'Grid');
  });

  it('switches to the bookshelf view and opens a book from a spine', () => {
    useBookStore.setState({
      books: [makeBook({ id: 'dune', title: 'Dune', author: 'Frank Herbert', status: 'reading' })],
    });
    renderLibraryList(<LibraryList />);

    fireEvent.click(screen.getByRole('button', { name: 'Show bookshelf view' }));
    expect(useProfileStore.getState().preferences.libraryViewMode).toBe('bookshelf');
    const stored = JSON.parse(localStorage.getItem('spine-scanner-preferences') ?? '{}') as {
      state?: { preferences?: { libraryViewMode?: string } };
    };
    expect(stored.state?.preferences?.libraryViewMode).toBe('bookshelf');
    expect(screen.getByTestId('visual-bookshelf')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open Dune by Frank Herbert, Reading' }));
    expect(screen.getByRole('dialog', { name: /Details for Dune/ })).toBeInTheDocument();
  });

  it('groups the bookshelf by location and series while keeping search results', () => {
    useBookStore.setState({
      books: [
        makeBook({
          id: 'study',
          title: 'Dune',
          author: 'Frank Herbert',
          locationRoom: 'Study',
          locationShelf: '2',
          seriesName: 'Dune Chronicles',
          seriesIndex: 1,
        }),
        makeBook({
          id: 'kitchen',
          title: 'Kindred',
          author: 'Octavia Butler',
          locationRoom: 'Kitchen',
        }),
      ],
    });
    renderLibraryList(<LibraryList />);
    fireEvent.click(screen.getByRole('button', { name: 'Show bookshelf view' }));

    expect(screen.getByRole('heading', { name: 'Study · Shelf 2' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Kitchen' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Series' }));
    expect(screen.getByRole('heading', { name: 'Dune Chronicles' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'No series' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search library'), { target: { value: 'Kindred' } });
    expect(screen.queryByRole('heading', { name: 'Dune Chronicles' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'No series' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open Kindred/ })).toBeInTheDocument();
  });

  it('shows the empty filter state from the bookshelf view', () => {
    useBookStore.setState({ books: [makeBook({ title: 'Dune' })] });
    renderLibraryList(<LibraryList />);
    fireEvent.click(screen.getByRole('button', { name: 'Show bookshelf view' }));
    fireEvent.change(screen.getByLabelText('Search library'), { target: { value: 'no-such-title' } });
    expect(screen.getByText('No books match those filters')).toBeInTheDocument();
    expect(screen.queryByTestId('visual-bookshelf')).not.toBeInTheDocument();
  });

  it('downloads a Spine Scanner CSV and a Goodreads CSV beside import', async () => {
    useBookStore.setState({
      books: [makeBook({ title: 'Dune', locationRoom: 'Study', shelfIds: ['shelf-1'] })],
      shelves: [makeShelf({ name: 'Fiction' })],
    });
    const blobs: Blob[] = [];
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
      if (blob instanceof Blob) blobs.push(blob);
      return 'blob:mock';
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    renderLibraryList(<LibraryList />);

    fireEvent.click(screen.getByRole('button', { name: 'Download Spine Scanner CSV' }));
    expect(await screen.findByText('Spine Scanner CSV downloaded')).toBeInTheDocument();
    const bytes = new Uint8Array(await blobs[0].arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const spine = new TextDecoder().decode(bytes);
    expect(spine).toContain('Dune');
    expect(spine).toContain('Study');
    expect(spine).toContain('Fiction');

    fireEvent.click(screen.getByRole('button', { name: 'Download Goodreads CSV' }));
    expect(await screen.findByText('Goodreads CSV downloaded')).toBeInTheDocument();
    expect(await blobs[1].text()).toContain('Exclusive Shelf');

    create.mockRestore();
    revoke.mockRestore();
    click.mockRestore();
  });

  it('pulls to sync the cloud when signed in, and reloads the device list when signed out', async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === '(pointer: coarse)',
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;

    const syncCloud = vi.fn(async () => ({ ok: true as const }));
    const rehydrate = vi.spyOn(useBookStore.persist, 'rehydrate').mockResolvedValue(undefined);
    registerLibraryCloudRefresh(syncCloud);
    useAuthStore.setState({ user: { id: 'user-1' } as never });
    useBookStore.setState({ books: [makeBook({ title: 'Kindred' })], shelves: [] });

    const pull = async () => {
      const start = new Event('touchstart', { bubbles: true, cancelable: true });
      const move = new Event('touchmove', { bubbles: true, cancelable: true });
      const end = new Event('touchend', { bubbles: true, cancelable: true });
      for (const [event, y, type] of [[start, 30, 'start'], [move, 140, 'move'], [end, 140, 'end']] as const) {
        Object.defineProperty(event, 'touches', {
          value: type === 'end' ? [] : [{ clientX: 40, clientY: y, identifier: 0 }],
        });
      }
      await act(async () => {
        window.dispatchEvent(start);
        window.dispatchEvent(move);
        window.dispatchEvent(end);
      });
    };

    try {
      const view = renderLibraryList(<LibraryList />);
      await pull();
      expect(syncCloud).toHaveBeenCalledOnce();
      expect(rehydrate).not.toHaveBeenCalled();
      expect(await screen.findAllByText('Library synced')).not.toHaveLength(0);

      syncCloud.mockClear();
      useAuthStore.setState({ user: null });
      view.rerender(
        <MemoryRouter initialEntries={['/library']}>
          <ToastProvider>
            <Routes>
              <Route path="/library" element={<LibraryList />} />
            </Routes>
          </ToastProvider>
        </MemoryRouter>,
      );
      await pull();
      expect(syncCloud).not.toHaveBeenCalled();
      expect(rehydrate).toHaveBeenCalledOnce();
      expect(await screen.findAllByText('Library reloaded')).not.toHaveLength(0);
    } finally {
      registerLibraryCloudRefresh(null);
      useAuthStore.setState({ user: null });
      rehydrate.mockRestore();
      window.matchMedia = originalMatchMedia;
    }
  });

  it('navigates to data management when import & export is clicked', () => {
    useBookStore.setState({ books: [makeBook()] });
    renderLibraryList(<LibraryList />);

    fireEvent.click(screen.getByLabelText('Library tools'));
    expect(screen.getAllByRole('button', { name: 'Import & export' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Import from Goodreads or StoryGraph' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Import & export' }));
    expect(screen.getByTestId('data-route')).toBeInTheDocument();
  });

  it('locates a searched book on the shelf map and highlights its spine', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'study', title: 'Dune', author: 'Frank Herbert', locationRoom: 'Study', locationCase: 'Oak', locationShelf: '2' }),
        makeBook({ id: 'hall', isbn: '0743273567', title: 'Neuromancer', locationRoom: 'Hall', locationCase: 'Pine', locationShelf: '1' }),
      ],
    });
    render(
      <MemoryRouter initialEntries={['/library']}>
        <ToastProvider>
          <LibraryList />
        </ToastProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'All books' }));
    fireEvent.change(screen.getByLabelText('Search library'), { target: { value: 'Dune' } });
    fireEvent.click(screen.getByRole('button', { name: 'Locate on shelf: Dune' }));

    expect(useProfileStore.getState().preferences.libraryStatusFilter).toBe(DEFAULT_PREFERENCES.libraryStatusFilter);
    expect(useProfileStore.getState().preferences.libraryViewMode).toBe(DEFAULT_PREFERENCES.libraryViewMode);
    expect(screen.getByRole('tab', { name: 'Shelves' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Physical shelf map')).toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: 'Shelf 2 in Oak, Study, 1 book, selected' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open Dune by Frank Herbert' })).toHaveAttribute('data-highlighted', 'true');
    expect(document.querySelector('[data-book-id="study"]')).toHaveAttribute('data-highlighted', 'true');
    expect(screen.getByRole('heading', { name: 'Study · Oak · Shelf 2' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Hall · Pine · Shelf 1' })).not.toBeInTheDocument();
  });

  it('opens the shelf locator from a locate link and pulses the matching spine', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'study', title: 'Dune', author: 'Frank Herbert', locationRoom: 'Study', locationCase: 'Oak', locationShelf: '2' }),
      ],
    });
    render(
      <MemoryRouter initialEntries={['/library?locate=study']}>
        <ToastProvider>
          <LibraryList />
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole('tab', { name: 'Shelves' })).toHaveAttribute('aria-selected', 'true');
    expect(document.querySelector('[data-book-id="study"]')).toHaveAttribute('data-highlighted', 'true');
    expect(screen.getByRole('button', { name: 'Open Dune by Frank Herbert' })).toHaveAttribute('aria-current', 'true');
  });

  it('keeps the list locate control outside the row open button', () => {
    useProfileStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, libraryViewMode: 'list' },
    });
    useBookStore.setState({
      books: [
        makeBook({ id: 'study', title: 'Dune', author: 'Frank Herbert', locationRoom: 'Study', locationCase: 'Oak', locationShelf: '2' }),
      ],
    });
    renderLibraryList(<LibraryList />);
    fireEvent.click(screen.getByRole('tab', { name: 'All books' }));
    const locate = screen.getByRole('button', { name: 'Locate on shelf: Dune' });
    expect(locate.closest('button')).toBe(locate);
    fireEvent.click(locate);
    expect(screen.getByRole('tab', { name: 'Shelves' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});