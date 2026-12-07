import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ShelfScanReview from '../ShelfScanReview.tsx';
import { shelfItemsToBooks } from '../../shelf/reviewImport.ts';
import type { ShelfMetadataHit, ShelfReviewItem } from '../../shelf/types.ts';

const items: ShelfReviewItem[] = [
  {
    id: 'spine-1-1',
    title: 'Kindred',
    author: 'Octavia Butler',
    isbn: '9780807083697',
    pageCount: 264,
    coverImg: '',
    previewUrl: '',
    confidence: 0.91,
    decision: 'accept',
    metadataSource: 'open_library',
    detectionMethod: 'ocr',
    needsReview: false,
    reviewReason: '',
    rawText: 'Kindred',
  },
  {
    id: 'spine-1-2',
    title: 'Unknown Title',
    author: 'Unknown Author',
    isbn: '',
    pageCount: 0,
    coverImg: '',
    previewUrl: '',
    confidence: 0.4,
    decision: 'reject',
    metadataSource: 'manual',
    detectionMethod: 'ocr',
    needsReview: true,
    reviewReason: 'No ISBN detected. Confirm the title and author, or reject this spine.',
    rawText: '',
  },
];

const replacement: ShelfMetadataHit = {
  title: 'Parable of the Sower',
  author: 'Octavia E. Butler',
  isbn: '9780446675505',
  pageCount: 345,
  thumbnail: 'https://covers.example/sower.jpg',
  source: 'google_books',
};

describe('ShelfScanReview', () => {
  it('keeps, edits, and skips books, then adds only the kept rows', () => {
    const onChange = vi.fn();
    const onConfirm = vi.fn();
    const view = render(
      <ShelfScanReview items={items} onChange={onChange} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );

    expect(screen.getByRole('heading', { name: 'Check these books' })).toBeInTheDocument();
    expect(screen.getByText('Looks right')).toBeInTheDocument();
    expect(screen.getByText(/No ISBN detected/)).toBeInTheDocument();
    expect(screen.getByText('1 kept · 1 skipped')).toBeInTheDocument();
    const add = screen.getByTestId('shelf-import-btn');
    expect(add).toHaveTextContent('Add all kept');
    expect(add).toHaveAccessibleName('Add all kept, 1 book');
    expect(add).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Kindred' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Kindred: A Novel' } });
    const edited = onChange.mock.calls[0][0] as ShelfReviewItem[];
    expect(edited[0].title).toBe('Kindred: A Novel');

    view.rerender(
      <ShelfScanReview items={edited} onChange={onChange} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Skip Kindred: A Novel' }));
    const rejected = onChange.mock.calls[1][0] as ShelfReviewItem[];
    expect(rejected[0].decision).toBe('reject');

    view.rerender(
      <ShelfScanReview items={rejected} onChange={onChange} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );
    expect(screen.getByTestId('shelf-import-btn')).toBeDisabled();

    const restored = rejected.map((item, index) => (
      index === 0 ? { ...item, decision: 'accept' as const } : item
    ));
    view.rerender(
      <ShelfScanReview items={restored} onChange={onChange} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Keep Unknown Title' }));
    const bothKept = onChange.mock.calls[2][0] as ShelfReviewItem[];
    expect(bothKept[1].decision).toBe('accept');

    view.rerender(
      <ShelfScanReview items={restored} onChange={onChange} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );
    fireEvent.click(screen.getByTestId('shelf-import-btn'));
    expect(onConfirm).toHaveBeenCalledWith(restored);

    const { books } = shelfItemsToBooks(restored, [], {
      now: '2026-10-12T00:00:00.000Z',
      createId: () => 'imported-1',
    });
    expect(books).toHaveLength(1);
    expect(books[0]).toMatchObject({
      title: 'Kindred: A Novel',
      author: 'Octavia Butler',
      isbn: '9780807083697',
    });
  });

  it('replaces a wrong match from search results', async () => {
    const onChange = vi.fn();
    const searchMatches = vi.fn(async () => [replacement]);
    render(
      <ShelfScanReview
        items={items}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        searchMatches={searchMatches}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit Kindred' }));
    fireEvent.click(screen.getByRole('button', { name: 'Find a different match' }));
    const useMatch = await screen.findByRole('button', { name: 'Use Parable of the Sower by Octavia E. Butler' });
    fireEvent.click(useMatch);

    expect(searchMatches).toHaveBeenCalledWith('Kindred Octavia Butler');
    const next = onChange.mock.calls.at(-1)?.[0] as ShelfReviewItem[];
    expect(next[0]).toMatchObject({
      title: 'Parable of the Sower',
      author: 'Octavia E. Butler',
      isbn: '9780446675505',
      coverImg: 'https://covers.example/sower.jpg',
      decision: 'accept',
      confidence: 0.92,
      metadataSource: 'google_books',
    });
    expect(await screen.findByText('Match updated.')).toBeInTheDocument();
  });

  it('offers a barcode fallback for a low-confidence match and after edit', () => {
    render(
      <ShelfScanReview items={items} onChange={vi.fn()} onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );

    expect(screen.getByRole('button', { name: 'Scan ISBN barcode for Unknown Title' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Scan ISBN barcode for Kindred' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Kindred' }));
    expect(screen.getByRole('button', { name: 'Scan ISBN barcode for Kindred' })).toBeInTheDocument();
  });

  it('replaces a wrong match from a typed ISBN-13', async () => {
    const onChange = vi.fn();
    const lookupIsbn = vi.fn(async () => replacement);
    render(
      <ShelfScanReview
        items={items}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        lookupIsbn={lookupIsbn}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Scan ISBN barcode for Unknown Title' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Type the ISBN for Unknown Title' }), {
      target: { value: '978-0-446-67550-5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Replace match' }));

    await screen.findByText('Match updated.');
    expect(lookupIsbn).toHaveBeenCalledWith('9780446675505');
    const next = onChange.mock.calls.at(-1)?.[0] as ShelfReviewItem[];
    expect(next[1]).toMatchObject({
      title: 'Parable of the Sower',
      author: 'Octavia E. Butler',
      isbn: '9780446675505',
      coverImg: 'https://covers.example/sower.jpg',
      decision: 'accept',
      confidence: 0.92,
      metadataSource: 'google_books',
      detectionMethod: 'barcode',
      needsReview: false,
    });
  });

  it('replaces a match from a typed ISBN-10 after converting it to ISBN-13', async () => {
    const onChange = vi.fn();
    const lookupIsbn = vi.fn(async () => ({
      ...replacement,
      isbn: '0306406152',
    }));
    render(
      <ShelfScanReview
        items={items}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        lookupIsbn={lookupIsbn}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Scan ISBN barcode for Unknown Title' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Type the ISBN for Unknown Title' }), {
      target: { value: '0306406152' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Replace match' }));

    await screen.findByText('Match updated.');
    expect(lookupIsbn).toHaveBeenCalledWith('0306406152');
    const next = onChange.mock.calls.at(-1)?.[0] as ShelfReviewItem[];
    expect(next[1].isbn).toBe('9780306406157');
    expect(next[1].detectionMethod).toBe('barcode');
  });

  it('rejects a bad checksum and does not look the ISBN up', () => {
    const lookupIsbn = vi.fn();
    render(
      <ShelfScanReview
        items={items}
        onChange={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        lookupIsbn={lookupIsbn}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Scan ISBN barcode for Unknown Title' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Type the ISBN for Unknown Title' }), {
      target: { value: '9780306406158' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Replace match' }));

    expect(screen.getByRole('alert')).toHaveTextContent('That ISBN checksum is not valid.');
    expect(lookupIsbn).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Unknown Title' })).toBeInTheDocument();
  });

  it('keeps the current match when the ISBN lookup finds nothing', async () => {
    const onChange = vi.fn();
    const lookupIsbn = vi.fn(async () => null);
    render(
      <ShelfScanReview
        items={items}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        lookupIsbn={lookupIsbn}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Scan ISBN barcode for Unknown Title' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Type the ISBN for Unknown Title' }), {
      target: { value: '9780306406157' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Replace match' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('No book found for that ISBN.');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('rejects a short ISBN and a failed lookup without replacing the row', async () => {
    const onChange = vi.fn();
    const lookupIsbn = vi.fn(async () => {
      throw new Error('offline');
    });
    render(
      <ShelfScanReview
        items={items}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        lookupIsbn={lookupIsbn}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Scan ISBN barcode for Unknown Title' }));
    const input = screen.getByRole('textbox', { name: 'Type the ISBN for Unknown Title' });
    fireEvent.change(input, { target: { value: '12345' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a 10 or 13 digit ISBN.');
    expect(lookupIsbn).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '9780306406157' } });
    fireEvent.click(screen.getByRole('button', { name: 'Replace match' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not look up that ISBN.');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('replaces the match when the barcode reader returns an ISBN', async () => {
    const onChange = vi.fn();
    const lookupIsbn = vi.fn(async () => replacement);
    const readBarcode = vi.fn(async () => '9780446675505');
    render(
      <ShelfScanReview
        items={items}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        lookupIsbn={lookupIsbn}
        readBarcode={readBarcode}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Scan ISBN barcode for Unknown Title' }));

    await screen.findByText('Match updated.');
    expect(readBarcode).toHaveBeenCalledTimes(1);
    expect(lookupIsbn).toHaveBeenCalledWith('9780446675505');
    const next = onChange.mock.calls.at(-1)?.[0] as ShelfReviewItem[];
    expect(next[1].title).toBe('Parable of the Sower');
    expect(next[1].detectionMethod).toBe('barcode');
  });
});
