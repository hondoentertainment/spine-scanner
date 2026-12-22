import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SeriesShelfPage from '../SeriesShelfPage';
import { useBookStore } from '../../store/useBookStore';
import type { BookEntry } from '../../types';

const navigate = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigate };
});

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: overrides.id ?? 'book-1',
  isbn: overrides.isbn ?? '9780141036144',
  title: 'Book',
  author: 'Author',
  pageCount: 200,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

function renderPage(path = '/series') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SeriesShelfPage />
    </MemoryRouter>,
  );
}

describe('SeriesShelfPage', () => {
  beforeEach(() => {
    navigate.mockReset();
    useBookStore.setState({ books: [], shelves: [] });
  });

  it('explains how to tag a series when none exist', () => {
    useBookStore.setState({ books: [makeBook({ title: 'Standalone' })] });
    renderPage();
    expect(screen.getByRole('heading', { name: 'Series shelf' })).toBeInTheDocument();
    expect(screen.getByLabelText('No series tagged yet')).toBeInTheDocument();
    expect(screen.getByText(/fill in Series/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Open library/ }));
    expect(navigate).toHaveBeenCalledWith('/library');
  });

  it('groups volumes, marks the next unread book, and opens details', () => {
    useBookStore.setState({
      books: [
        makeBook({ id: '2', isbn: '222', title: 'Messiah', seriesName: 'Dune', seriesIndex: 2, status: 'to-read' }),
        makeBook({ id: '1', isbn: '111', title: 'Dune', seriesName: 'Dune', seriesIndex: 1, status: 'read' }),
        makeBook({ id: 'n', isbn: '333', title: 'Prelude', seriesName: 'Dune', seriesIndex: 0.5, status: 'read' }),
      ],
    });
    renderPage('/series?name=Dune');
    expect(screen.getByRole('heading', { name: 'Dune' })).toBeInTheDocument();
    expect(screen.getByText('2 of 3 read')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Dune, 2 of 3 books read' })).toHaveAttribute('aria-valuenow', '67');
    expect(screen.getByText('Next up: Messiah')).toBeInTheDocument();
    const next = screen.getByRole('button', { name: /Messiah, book 2, next unread/ });
    fireEvent.click(next);
    expect(navigate).toHaveBeenCalledWith('/library?isbn=222');
    fireEvent.click(screen.getByRole('button', { name: /Prelude, book 0.5/ }));
    expect(navigate).toHaveBeenCalledWith('/library?isbn=333');
  });
});
