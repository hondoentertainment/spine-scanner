import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ReadNextFromShelf from '../ReadNextFromShelf';
import { ToastProvider } from '../Toast';
import { useBookStore } from '../../store/useBookStore';
import { useReadingSessionStore } from '../../store/useReadingSessionStore';
import type { BookEntry } from '../../types';

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: overrides.id ?? 'book',
  isbn: overrides.isbn ?? '9780141036144',
  title: overrides.title ?? 'Untitled',
  author: overrides.author ?? 'Author',
  pageCount: overrides.pageCount ?? 320,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

function renderPicker(onOpenBook?: (book: BookEntry) => void) {
  return render(
    <ToastProvider>
      <ReadNextFromShelf onOpenBook={onOpenBook} />
    </ToastProvider>,
  );
}

describe('ReadNextFromShelf', () => {
  beforeEach(() => {
    useBookStore.setState({ books: [], shelves: [] });
    useReadingSessionStore.setState({ sessions: [], activeBookId: null, activeStartMs: null });
  });

  it('explains when every owned book is already started or finished', () => {
    useBookStore.setState({
      books: [makeBook({ status: 'read', title: 'Finished' })],
    });
    renderPicker();
    expect(screen.getByRole('heading', { name: 'Read next from your shelf' })).toBeInTheDocument();
    expect(screen.getByTestId('read-next-empty')).toHaveTextContent('No unread books on your shelf');
    expect(screen.queryByRole('button', { name: /Start reading/ })).not.toBeInTheDocument();
  });

  it('shows backlog insights, reasons, and starts a book in one tap', () => {
    useBookStore.setState({
      books: [
        makeBook({
          id: 'series-1',
          title: 'Leviathan Wakes',
          author: 'James S. A. Corey',
          seriesName: 'The Expanse',
          seriesIndex: 1,
          status: 'read',
          pageCount: 592,
        }),
        makeBook({
          id: 'series-2',
          title: 'Caliban\'s War',
          author: 'James S. A. Corey',
          seriesName: 'The Expanse',
          seriesIndex: 2,
          status: 'to-read',
          pageCount: 595,
          dateAdded: '2026-03-01T00:00:00.000Z',
        }),
        makeBook({
          id: 'quick',
          title: 'Short Novel',
          pageCount: 140,
          dateAdded: '2026-10-01T00:00:00.000Z',
        }),
        makeBook({
          id: 'old',
          title: 'Dust Jacket',
          pageCount: 410,
          dateAdded: '2024-01-01T00:00:00.000Z',
        }),
      ],
    });
    renderPicker();

    const insights = screen.getByLabelText('Unread backlog insights');
    expect(insights).toHaveTextContent('3');
    expect(insights).toHaveTextContent('Dust Jacket');
    expect(screen.getByText(/40 pages a day until there is enough reading history/)).toBeInTheDocument();
    expect(screen.getByText(/Next unread book in The Expanse/)).toBeInTheDocument();
    expect(screen.getByText(/Shortest quick win/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Start reading: Short Novel' }));
    expect(useBookStore.getState().books.find((book) => book.id === 'quick')?.status).toBe('reading');
    expect(screen.getAllByText('Started reading Short Novel.').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Start reading: Short Novel' })).not.toBeInTheDocument();
  });

  it('opens a pick when the title is activated', () => {
    const opened: string[] = [];
    useBookStore.setState({
      books: [makeBook({ id: 'quick', title: 'Short Novel', pageCount: 140 })],
    });
    renderPicker((book) => opened.push(book.id));
    fireEvent.click(screen.getByRole('button', { name: 'Short Novel' }));
    expect(opened).toEqual(['quick']);
  });

  it('uses reading-session pace in the backlog estimate', () => {
    useBookStore.setState({
      books: [makeBook({ id: 'unread', title: 'Queue Book', pageCount: 200 })],
    });
    useReadingSessionStore.setState({
      sessions: [{ id: 's1', bookId: 'other', durationMin: 60, pagesRead: 50, date: '2026-12-20' }],
    });
    renderPicker();
    expect(screen.getByText(/50 pages a day from your reading sessions/)).toBeInTheDocument();
  });

  it('uses finished-book pace when there are no reading sessions', () => {
    useBookStore.setState({
      books: [
        makeBook({
          id: 'done',
          title: 'Finished',
          status: 'read',
          pageCount: 200,
          startedAt: '2026-12-01T00:00:00.000Z',
          finishedAt: '2026-12-05T00:00:00.000Z',
        }),
        makeBook({ id: 'unread', title: 'Queue Book', pageCount: 200 }),
      ],
    });
    renderPicker();
    expect(screen.getByText(/50 pages a day from books you have finished/)).toBeInTheDocument();
  });

  it('notes unread books that have no page count', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'known', title: 'Known', pageCount: 180 }),
        makeBook({ id: 'missing', title: 'Unknown length', pageCount: 0 }),
      ],
    });
    renderPicker();
    expect(screen.getByText(/1 unread book has no page count/)).toBeInTheDocument();
    expect(screen.getByText('Page count unknown')).toBeInTheDocument();
  });

  it('filters to quick reads and shows an empty filter state for series', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'quick', title: 'Short Novel', pageCount: 120 }),
        makeBook({ id: 'long', title: 'Doorstop', pageCount: 800 }),
      ],
    });
    renderPicker();

    fireEvent.click(screen.getByRole('button', { name: 'Quick read' }));
    expect(screen.getByRole('button', { name: 'Start reading: Short Novel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start reading: Doorstop' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Shuffle' }));
    expect(screen.getByRole('button', { name: 'Start reading: Short Novel' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next in series' }));
    expect(screen.getByTestId('read-next-filter-empty')).toHaveTextContent('No unread sequels');
  });

  it('shuffles unread picks and can return to the mixed list', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: 'a', title: 'Alpha', pageCount: 180, dateAdded: '2026-01-01T00:00:00.000Z' }),
        makeBook({ id: 'b', title: 'Bravo', pageCount: 280, dateAdded: '2026-02-01T00:00:00.000Z' }),
        makeBook({ id: 'c', title: 'Charlie', pageCount: 300, dateAdded: '2026-03-01T00:00:00.000Z' }),
        makeBook({ id: 'd', title: 'Delta', pageCount: 340, dateAdded: '2026-04-01T00:00:00.000Z' }),
      ],
    });
    renderPicker();
    const before = screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent);
    fireEvent.click(screen.getByRole('button', { name: 'Shuffle' }));
    const after = screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent);
    expect(after).toHaveLength(before.length);
    fireEvent.click(screen.getByRole('button', { name: 'Surprise me' }));
    expect(screen.getByRole('button', { name: 'Surprise me' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Surprise me' }));
    expect(screen.getByRole('button', { name: 'Surprise me' })).toHaveAttribute('aria-pressed', 'false');
  });
});

it('narrows recommendations by estimated completion time and omits loaned copies', () => {
  useBookStore.setState({ books: [
    makeBook({ id: 'short', title: 'Short available', pageCount: 100 }),
    makeBook({ id: 'long', title: 'Long available', pageCount: 500 }),
    makeBook({ id: 'lent', title: 'Loaned short', pageCount: 50, loan: { borrowerName: 'Reader', lentAt: '2026-12-01' } }),
  ], shelves: [] });
  useReadingSessionStore.setState({ sessions: [] });
  renderPicker();
  expect(screen.queryByRole('button', { name: 'Start reading: Loaned short' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Start reading: Long available' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Time to finish'), { target: { value: '3' } });
  expect(screen.getByRole('button', { name: 'Start reading: Short available' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Start reading: Long available' })).not.toBeInTheDocument();
});
