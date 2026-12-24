import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ScanShelfTag from '../ScanShelfTag';
import { useBookStore } from '../../store/useBookStore';
import { resetScanShelfTagStore, useScanShelfTagStore } from '../../store/useScanShelfTagStore';
import type { BookEntry } from '../../types';

const makeBook = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'b1',
  isbn: '9780141036144',
  title: 'Dune',
  author: 'Herbert',
  pageCount: 400,
  amazonLink: '',
  coverImg: '',
  status: 'to-read',
  notes: '',
  dateAdded: '2026-01-01T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

describe('ScanShelfTag', () => {
  beforeEach(() => {
    resetScanShelfTagStore();
    useBookStore.setState({
      books: [
        makeBook({ locationRoom: 'Study', locationCase: 'Oak', locationShelf: '2' }),
        makeBook({ id: 'b2', isbn: '9780441569595', title: 'Neuromancer', locationRoom: 'Hall', locationCase: 'Pine', locationShelf: '1' }),
      ],
      shelves: [],
    });
  });

  it('reuses an existing shelf location from a quick-pick', () => {
    render(<ScanShelfTag />);
    fireEvent.click(screen.getByRole('button', { name: 'Tag shelf' }));
    fireEvent.click(screen.getByRole('button', { name: 'Study · Oak · Shelf 2' }));

    expect(useScanShelfTagStore.getState().location).toEqual({
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '2',
    });
    expect(screen.getByRole('button', { name: 'Study · Oak · Shelf 2' })).toBeInTheDocument();
  });

  it('creates a new shelf tag from the room, bookcase, and shelf fields', () => {
    render(<ScanShelfTag />);
    fireEvent.click(screen.getByRole('button', { name: 'Tag shelf' }));
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: 'Attic' } });
    fireEvent.change(screen.getByLabelText('Bookcase'), { target: { value: 'Cedar' } });
    fireEvent.change(screen.getByLabelText('Shelf'), { target: { value: 'Top' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this shelf' }));

    expect(useScanShelfTagStore.getState().location.locationRoom).toBe('Attic');
    expect(screen.getByRole('button', { name: 'Attic · Cedar · Shelf Top' })).toBeInTheDocument();
  });

  it('applies the current tag to the just-scanned batch in one tap', () => {
    useScanShelfTagStore.getState().setLocation({
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '2',
    });
    useScanShelfTagStore.getState().rememberBatch(['b1', 'b2'], 'replace');
    render(<ScanShelfTag />);

    fireEvent.click(screen.getByRole('button', { name: 'Apply to 2 just-scanned books' }));

    expect(useBookStore.getState().books.every((book) => (
      book.locationRoom === 'Study' && book.locationCase === 'Oak' && book.locationShelf === '2'
    ))).toBe(true);
  });

  it('ignores a canceled shelf edit when applying the batch tag', () => {
    useScanShelfTagStore.getState().setLocation({
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '2',
    });
    useScanShelfTagStore.getState().rememberBatch(['b1', 'b2'], 'replace');
    render(<ScanShelfTag />);

    fireEvent.click(screen.getByRole('button', { name: 'Study · Oak · Shelf 2' }));
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: 'Attic' } });
    fireEvent.change(screen.getByLabelText('Bookcase'), { target: { value: 'Cedar' } });
    fireEvent.change(screen.getByLabelText('Shelf'), { target: { value: 'Top' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply to 2 just-scanned books' }));

    expect(useScanShelfTagStore.getState().location).toEqual({
      locationRoom: 'Study',
      locationCase: 'Oak',
      locationShelf: '2',
    });
    expect(useBookStore.getState().books.every((book) => (
      book.locationRoom === 'Study' && book.locationCase === 'Oak' && book.locationShelf === '2'
    ))).toBe(true);
  });
});
