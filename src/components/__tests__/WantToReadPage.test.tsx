import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import WantToReadPage from '../WantToReadPage';
import { useBookStore } from '../../store/useBookStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useWantStore } from '../../store/useWantStore';

const lookupByIsbn = vi.hoisted(() => vi.fn());

vi.mock('../../hooks/useBookLookup', () => ({
  useBookLookup: () => ({ lookupByIsbn, loading: false, error: null }),
}));

describe('WantToReadPage', () => {
  beforeEach(() => {
    localStorage.clear();
    lookupByIsbn.mockReset();
    useBookStore.setState({ books: [], shelves: [] });
    useAuthStore.setState({ user: null });
    useWantStore.setState({ items: [], ownerId: null, listsByAccount: {} });
  });

  it('searches, saves a book the reader does not own, and moves it into the library', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const body = url.includes('openlibrary.org')
        ? { docs: [{ title: 'Dune Messiah', author_name: ['Frank Herbert'], isbn: ['9780441013593'], cover_i: 10 }] }
        : { items: [] };
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    render(
      <MemoryRouter>
        <WantToReadPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('Search by title'), { target: { value: 'Dune Messiah' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search books' }));
    expect(await screen.findByRole('button', { name: 'Add Dune Messiah' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add Dune Messiah' }));
    expect(useWantStore.getState().items.map((item) => item.title)).toEqual(['Dune Messiah']);
    expect(useBookStore.getState().books).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Move Dune Messiah into your library' }));
    expect(useWantStore.getState().items).toHaveLength(0);
    expect(useBookStore.getState().books[0]).toMatchObject({
      title: 'Dune Messiah',
      author: 'Frank Herbert',
      status: 'to-read',
      notes: '',
    });
    expect(screen.getByText('Moved Dune Messiah into your library.')).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('adds a valid ISBN from lookup', async () => {
    lookupByIsbn.mockResolvedValue({
      title: 'Neuromancer',
      authors: ['William Gibson'],
      pageCount: 271,
      thumbnail: 'https://covers.example/neuro.jpg',
      isbn: '9780441569595',
      source: 'google_books',
    });
    render(
      <MemoryRouter>
        <WantToReadPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('ISBN'), { target: { value: '9780441569595' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add ISBN' }));
    expect(await screen.findByText('Added Neuromancer to your want-to-read list.')).toBeInTheDocument();
    expect(useWantStore.getState().items[0].source).toBe('isbn');
    expect(useWantStore.getState().items[0].notes).toBeUndefined();
  });

  it('does not save an ISBN that is already in the library', async () => {
    lookupByIsbn.mockResolvedValue({
      title: 'Neuromancer',
      authors: ['William Gibson'],
      pageCount: 271,
      thumbnail: '',
      isbn: '9780441569595',
      source: 'google_books',
    });
    useBookStore.setState({
      books: [{
        id: 'owned',
        isbn: '9780441569595',
        title: 'Neuromancer',
        author: 'William Gibson',
        pageCount: 271,
        amazonLink: '',
        coverImg: '',
        status: 'read',
        notes: 'private note',
        dateAdded: '2026-01-01T00:00:00.000Z',
        shelfIds: [],
      }],
    });
    render(
      <MemoryRouter>
        <WantToReadPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('ISBN'), { target: { value: '9780441569595' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add ISBN' }));
    expect(await screen.findByText('Neuromancer is already in your library.')).toBeInTheDocument();
    expect(useWantStore.getState().items).toHaveLength(0);
  });

  it('rejects an ISBN that fails the checksum', () => {
    render(
      <MemoryRouter>
        <WantToReadPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('ISBN'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add ISBN' }));
    expect(screen.getByText('Enter a valid ISBN-10 or ISBN-13.')).toBeInTheDocument();
    expect(lookupByIsbn).not.toHaveBeenCalled();
  });
});
