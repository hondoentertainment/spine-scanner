import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import VisualBookshelf from '../VisualBookshelf';
import { BOOKSHELF_GROUP_STORAGE_KEY } from '../../utils/bookshelf';
import type { BookEntry, Shelf } from '../../types';

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'b1',
  isbn: '9780141036144',
  title: '1984',
  author: 'George Orwell',
  pageCount: 328,
  amazonLink: '',
  coverImg: '',
  status: 'reading',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

const shelves: Shelf[] = [{ id: 'shelf-1', name: 'Fiction', color: '#6366f1' }];

describe('VisualBookshelf', () => {
  beforeEach(() => {
    localStorage.removeItem(BOOKSHELF_GROUP_STORAGE_KEY);
  });

  it('shows an empty-shelf state when no books match', () => {
    render(
      <VisualBookshelf books={[]} shelves={shelves} onActivateBookId={() => undefined} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('These shelves are empty.');
  });

  it('groups spines by location and opens a book from a spine', () => {
    const onActivateBookId = vi.fn();
    render(
      <VisualBookshelf
        books={[
          makeBook({ id: 'study', title: 'Dune', author: 'Frank Herbert', locationRoom: 'Study', locationShelf: '2' }),
          makeBook({ id: 'loose', title: '1984', author: 'George Orwell' }),
        ]}
        shelves={shelves}
        onActivateBookId={onActivateBookId}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Study · Shelf 2' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Unassigned' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open Dune by Frank Herbert, Reading' }));
    expect(onActivateBookId).toHaveBeenCalledWith('study');
  });

  it('regroups by series and remembers the grouping choice', () => {
    const { unmount } = render(
      <VisualBookshelf
        books={[
          makeBook({ id: 'one', title: 'Leviathan Wakes', seriesName: 'The Expanse', seriesIndex: 1 }),
          makeBook({ id: 'solo', title: '1984' }),
        ]}
        shelves={shelves}
        onActivateBookId={() => undefined}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Series' }));
    expect(screen.getByRole('heading', { name: 'The Expanse' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'No series' })).toBeInTheDocument();
    expect(localStorage.getItem(BOOKSHELF_GROUP_STORAGE_KEY)).toBe('series');

    unmount();
    render(
      <VisualBookshelf
        books={[makeBook({ id: 'one', title: 'Leviathan Wakes', seriesName: 'The Expanse' })]}
        shelves={shelves}
        onActivateBookId={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: 'Series' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'The Expanse' })).toBeInTheDocument();
  });

  it('shows every matching book on one run of shelves when grouped as all', () => {
    render(
      <VisualBookshelf
        books={[
          makeBook({ id: 'a', title: 'Dune', locationRoom: 'Study' }),
          makeBook({ id: 'b', title: '1984', seriesName: 'Dune Chronicles' }),
        ]}
        shelves={shelves}
        onActivateBookId={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByRole('heading', { name: 'All books' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Study' })).not.toBeInTheDocument();
  });

  it('labels spines for selection mode and marks the selected copy', () => {
    const onActivateBookId = vi.fn();
    render(
      <VisualBookshelf
        books={[makeBook({ id: 'sel', title: '1984' })]}
        shelves={shelves}
        selectionMode
        selectedIds={['sel']}
        onActivateBookId={onActivateBookId}
      />,
    );
    const spine = screen.getByRole('button', { name: 'Deselect 1984' });
    expect(spine).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(spine);
    expect(onActivateBookId).toHaveBeenCalledWith('sel');
  });

  it('splits a long shelf onto extra rows', () => {
    const books = Array.from({ length: 37 }, (_, index) => makeBook({
      id: `row-${index}`,
      title: `Book ${index}`,
    }));
    render(
      <VisualBookshelf books={books} shelves={shelves} onActivateBookId={() => undefined} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('Row 1 of 2')).toBeInTheDocument();
    expect(screen.getByText('Row 2 of 2')).toBeInTheDocument();
  });

  it('highlights and marks the located spine', () => {
    render(
      <VisualBookshelf
        books={[makeBook({ id: 'study', title: 'Dune', author: 'Frank Herbert', locationRoom: 'Study', locationShelf: '2' })]}
        shelves={shelves}
        highlightBookId="study"
        forceGroupBy="location"
        onActivateBookId={() => undefined}
      />,
    );
    const spine = document.querySelector('[data-book-id="study"]');
    expect(spine).toHaveAttribute('data-highlighted', 'true');
    expect(spine).toHaveAttribute('aria-current', 'true');
  });

  it('lets a keyboard user focus a spine', () => {
    render(
      <VisualBookshelf
        books={[makeBook()]}
        shelves={shelves}
        onActivateBookId={() => undefined}
      />,
    );
    const spine = screen.getByRole('button', { name: 'Open 1984 by George Orwell, Reading' });
    spine.focus();
    expect(spine).toHaveFocus();
  });
});
