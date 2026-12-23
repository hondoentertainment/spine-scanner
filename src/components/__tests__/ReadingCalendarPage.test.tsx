import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ReadingCalendarPage from '../ReadingCalendarPage';
import { useBookStore } from '../../store/useBookStore';
import { useReadingSessionStore } from '../../store/useReadingSessionStore';
import type { BookEntry } from '../../types';

const navigate = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});

function localNoonIso(year: number, monthIndex: number, day: number): string {
  return new Date(year, monthIndex, day, 12, 0, 0).toISOString();
}

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'book-1',
  isbn: '9780141036144',
  title: '1984',
  author: 'George Orwell',
  pageCount: 328,
  amazonLink: '',
  coverImg: '',
  status: 'read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  finishedAt: localNoonIso(2026, 11, 15),
  ...overrides,
});

function renderCalendar() {
  return render(
    <MemoryRouter>
      <ReadingCalendarPage />
    </MemoryRouter>,
  );
}

describe('ReadingCalendarPage', () => {
  beforeEach(() => {
    navigate.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 23, 12, 0, 0));
    localStorage.clear();
    useBookStore.setState({ books: [], shelves: [] });
    useReadingSessionStore.setState({ sessions: [], activeBookId: null, activeStartMs: null });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the current month, sessions, and finished books, then moves between months', () => {
    useBookStore.setState({
      books: [
        makeBook(),
        makeBook({
          id: 'book-2',
          isbn: '9780441013593',
          title: 'Dune',
          author: 'Frank Herbert',
          finishedAt: localNoonIso(2026, 10, 4),
        }),
      ],
      shelves: [],
    });
    useReadingSessionStore.setState({
      sessions: [
        { id: 's1', bookId: 'book-1', durationMin: 25, pagesRead: 18, date: '2026-12-15' },
        { id: 's2', bookId: 'book-1', durationMin: 40, pagesRead: 22, date: '2026-12-15' },
        { id: 's3', bookId: 'book-2', durationMin: 30, pagesRead: 10, date: '2026-11-04' },
      ],
      activeBookId: null,
      activeStartMs: null,
    });

    renderCalendar();

    expect(screen.getByRole('heading', { name: 'This month on the shelf' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /December 2026/ })).toBeInTheDocument();
    expect(screen.getByText(/2 sessions · 65 min · 40 pages · 1 book finished/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /December 15, 2026, 2 reading sessions, 1 finished book/ }));
    expect(screen.getByRole('heading', { name: /December 15/ })).toBeInTheDocument();
    expect(screen.getAllByText('1984').length).toBeGreaterThan(0);
    expect(screen.getByText('25 min · 18 pages')).toBeInTheDocument();
    expect(screen.getByText('40 min · 22 pages')).toBeInTheDocument();
    expect(screen.getByText('George Orwell')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(screen.getByRole('heading', { name: /November 2026/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Jump to today' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /November 4, 2026, 1 reading session, 1 finished book/ }));
    expect(screen.getAllByText('Dune').length).toBeGreaterThan(0);
    expect(screen.getByText('Frank Herbert')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Jump to today' }));
    expect(screen.getByRole('heading', { name: /December 2026/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(screen.getByRole('heading', { name: /January 2027/ })).toBeInTheDocument();
    expect(screen.getByText('No reading sessions or finished books on this day.')).toBeInTheDocument();
  });

  it('opens a finished book in the library and handles an empty day', () => {
    useBookStore.setState({ books: [makeBook()], shelves: [] });
    useReadingSessionStore.setState({
      sessions: [{ id: 's1', bookId: 'book-1', durationMin: 12, pagesRead: 0, date: '2026-12-15' }],
      activeBookId: null,
      activeStartMs: null,
    });
    renderCalendar();

    fireEvent.click(screen.getByRole('button', { name: /December 15, 2026, 1 reading session, 1 finished book/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Open 1984 session, 12 min' }));
    expect(navigate).toHaveBeenCalledWith(`/library?isbn=${encodeURIComponent('9780141036144')}`);
    fireEvent.click(screen.getByRole('button', { name: 'Open 1984' }));
    expect(navigate).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: /December 10, 2026, no reading/ }));
    expect(screen.getByText('No reading sessions or finished books on this day.')).toBeInTheDocument();
  });

  it('keeps a session whose book is no longer in the library', () => {
    useReadingSessionStore.setState({
      sessions: [{ id: 'orphan', bookId: 'missing', durationMin: 9, pagesRead: 3, date: '2026-12-18' }],
      activeBookId: null,
      activeStartMs: null,
    });
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: /December 18, 2026, 1 reading session/ }));
    expect(screen.getByRole('button', { name: 'Unknown book session, 9 min' })).toBeDisabled();
    expect(screen.getByText('Unknown book')).toBeInTheDocument();
  });

  it('moves into an adjacent month when a padded day is chosen', () => {
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: /November 29, 2026, no reading/ }));
    expect(screen.getByRole('heading', { name: /November 2026/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /November 29/ })).toBeInTheDocument();
  });
});
