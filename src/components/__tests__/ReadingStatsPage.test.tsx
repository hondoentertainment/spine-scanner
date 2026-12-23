import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ReadingStatsPage from '../ReadingStatsPage';
import { useBookStore } from '../../store/useBookStore';
import { useReadingSessionStore } from '../../store/useReadingSessionStore';
import type { BookEntry } from '../../types';

const navigate = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: overrides.id ?? 'book-1',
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
  finishedAt: '2026-01-20',
  ...overrides,
});

function renderPage() {
  return render(
    <MemoryRouter>
      <ReadingStatsPage />
    </MemoryRouter>,
  );
}

describe('ReadingStatsPage', () => {
  beforeEach(() => {
    navigate.mockReset();
    useBookStore.setState({ books: [], shelves: [] });
    useReadingSessionStore.setState({ sessions: [] });
  });

  it('shows an empty state when the library has no books', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Reading stats' })).toBeInTheDocument();
    expect(screen.getByLabelText('No reading stats yet')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Start scanning/ }));
    expect(navigate).toHaveBeenCalledWith('/scan');
    fireEvent.click(screen.getByRole('button', { name: /Open calendar/ }));
    expect(navigate).toHaveBeenCalledWith('/calendar');
  });

  it('explains missing dates when books have no finish or session history', () => {
    useBookStore.setState({
      books: [makeBook({ status: 'to-read', finishedAt: null, pageCount: 180 })],
      shelves: [],
    });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Open calendar/ }));
    expect(navigate).toHaveBeenCalledWith('/calendar');
    expect(screen.getByText(/No dated reading or finish days/)).toBeInTheDocument();
    expect(screen.getByText(/No finished books with dates in this range/)).toBeInTheDocument();
    expect(screen.getByText(/whole library/)).toBeInTheDocument();
  });

  it('renders the heatmap, monthly chart, spread, and rankings for dated finishes', () => {
    const year = new Date().getFullYear();
    useBookStore.setState({
      books: [
        makeBook({
          id: 'a',
          title: 'Short one',
          author: 'Ursula K. Le Guin',
          pageCount: 160,
          finishedAt: `${year}-02-03`,
          shelfIds: ['sf'],
        }),
        makeBook({
          id: 'b',
          isbn: '9780441013593',
          title: 'Long one',
          author: 'Frank Herbert',
          pageCount: 412,
          finishedAt: `${year}-02-18`,
          shelfIds: ['sf'],
        }),
      ],
      shelves: [{ id: 'sf', name: 'Science fiction', color: '#6366f1' }],
    });
    renderPage();
    expect(screen.getByRole('img', { name: new RegExp(`Reading activity heatmap for ${year}`) })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Books finished each month' })).toBeInTheDocument();
    expect(screen.getByText('Ursula K. Le Guin')).toBeInTheDocument();
    expect(screen.getByText('Science fiction')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pages' }));
    expect(screen.getByRole('img', { name: 'Pages finished each month' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Last 12 months' }));
    expect(screen.getByRole('button', { name: 'Last 12 months' })).toHaveAttribute('aria-pressed', 'true');
  });
});
