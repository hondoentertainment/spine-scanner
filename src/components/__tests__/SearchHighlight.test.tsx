import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HighlightedText, SearchMatchLines } from '../SearchHighlight';
import type { BookEntry } from '../../types';

const book = (overrides: Partial<BookEntry> = {}): BookEntry => ({
  id: 'b1',
  isbn: '9780441172719',
  title: 'Dune',
  author: 'Frank Herbert',
  pageCount: 412,
  amazonLink: '',
  coverImg: '',
  status: 'read',
  notes: '',
  dateAdded: '2026-01-15T00:00:00.000Z',
  shelfIds: [],
  ...overrides,
});

describe('HighlightedText', () => {
  it('wraps the matched letters in a mark element', () => {
    render(<HighlightedText text="The spice must flow" query="SPICE" />);
    const mark = screen.getByText('spice');
    expect(mark.tagName).toBe('MARK');
    expect(mark).toHaveTextContent('spice');
  });

  it('leaves unmatched text unmarked', () => {
    const { container } = render(<HighlightedText text="Kindred" query="dune" />);
    expect(container.querySelector('mark')).toBeNull();
    expect(screen.getByText('Kindred')).toBeInTheDocument();
  });
});

describe('SearchMatchLines', () => {
  it('shows a notes snippet with the match highlighted', () => {
    render(
      <SearchMatchLines
        book={book({
          notes: 'I keep coming back to the plantation chapters because the time travel makes the history feel present.',
        })}
        query="plantation"
      />,
    );
    expect(screen.getByText('Notes')).toBeInTheDocument();
    expect(screen.getByText('plantation').tagName).toBe('MARK');
  });

  it('shows the series and the first matching highlight', () => {
    render(
      <SearchMatchLines
        book={book({
          seriesName: 'The Expanse',
          highlights: ['The spice must flow across the desert and out past the horizon.'],
        })}
        query="expanse"
      />,
    );
    expect(screen.getByText('Series')).toBeInTheDocument();
    expect(screen.getByText('Expanse').tagName).toBe('MARK');
    expect(screen.queryByText('Highlight')).not.toBeInTheDocument();
  });

  it('shows a highlight snippet when the quote matches', () => {
    render(
      <SearchMatchLines
        book={book({
          highlights: ['The spice must flow across the desert and out past the horizon of the known stars.'],
        })}
        query="spice"
      />,
    );
    expect(screen.getByText('Highlight')).toBeInTheDocument();
    expect(screen.getByText('spice').tagName).toBe('MARK');
  });
});
