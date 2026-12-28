import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import ShelfScanReview from '../ShelfScanReview.tsx';
import { collectLiveReviewRow, type LiveReviewCandidate } from '../../shelf/liveAutoAdd.ts';
import { shelfItemsToBooks } from '../../shelf/reviewImport.ts';
import type { ShelfMetadataHit, ShelfReviewItem } from '../../shelf/types.ts';
import { useBookStore } from '../../store/useBookStore.ts';
import { useState } from 'react';

beforeEach(() => {
  useBookStore.setState({ books: [], shelves: [] });
});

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
  it('shows the actual live spine alongside a catalog cover and expands it without committing a decision', () => {
    const scanned = { ...items[0], previewUrl: 'captured-strip', coverImg: 'catalog-cover', rawText: 'K1ndred\nOctavia Butler' };
    const onChange = vi.fn();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<ShelfScanReview live items={[scanned, items[1]]} onChange={onChange} onConfirm={onConfirm} onCancel={onCancel} />);
    const book = screen.getByRole('listitem', { name: 'Kindred' });
    expect(book).toHaveAccessibleDescription('Octavia Butler Kept');
    expect(screen.getByRole('listitem', { name: 'Unknown Title' })).toHaveAccessibleDescription('Unknown Author Skipped');
    expect(within(book).getByRole('heading', { name: 'Kindred' })).toBeVisible();
    expect(within(book).getByRole('img', { name: 'Scanned spine 1, Kindred' })).toHaveAttribute('src', 'captured-strip');
    const toggle = within(book).getByRole('button', { name: 'Enlarge scanned spine 1, Kindred' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const enlarged = within(book).getByRole('region', { name: 'Enlarged spine 1, Kindred' });
    expect(within(enlarged).getByRole('img')).toHaveAttribute('src', 'captured-strip');
    expect(within(book).getByText(/K1ndred/)).toBeVisible();
    expect(enlarged).toHaveFocus();
    fireEvent.keyDown(enlarged, { key: 'Escape' });
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(book).queryByText(/K1ndred/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Enlarge scanned/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Back to live scan' }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onChange).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('distinguishes a duplicate from a kept live detection and preserves one-tap access to organization', () => {
    const duplicate = { ...items[0], id: 'repeat', title: 'Kindred, second detection' };
    render(<ShelfScanReview live items={[items[0], duplicate]} onChange={vi.fn()} onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('listitem', { name: duplicate.title })).toHaveAccessibleDescription('Octavia Butler Duplicate');
    expect(screen.getByRole('button', { name: 'Add 1 new book' })).toBeEnabled();
    expect(screen.queryByLabelText('Set reading status')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Set shelf and reading status' }));
    expect(screen.getByLabelText('Set reading status')).toBeVisible();
  });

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
    expect(screen.queryByTestId('vision-assist')).not.toBeInTheDocument();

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

  it('ranks the real catalog review action, shows work-level evidence, and waits for explicit selection', async () => {
    const candidate: LiveReviewCandidate = { trackId: 'live-lookup', title: 'Harbr Field Notes', author: 'Avery North',
      isbn: '', confidence: 0.70, stableReads: 1, previewUrl: 'raw-crop', rawText: 'Harbr Field Notes' };
    const initial = collectLiveReviewRow([], candidate);
    const onConfirm = vi.fn();
    const fetchImpl = vi.fn(async (url: string) => ({
      ok: true,
      json: async () => url.includes('googleapis.com') ? { items: [
        { volumeInfo: { title: 'Harbor Field Notes', authors: ['Jordan North'] } },
        { volumeInfo: { title: 'Harbor Field Notes', authors: ['Avery North'],
          industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780306406157' }] } },
      ] } : { docs: [{ title: 'Harbor Field Notes', author_name: ['Avery North'], isbn: ['9780306406157', '9780807083697'] }] },
    }));
    vi.stubGlobal('fetch', fetchImpl);
    function StatefulReview() {
      const [review, setReview] = useState(initial);
      return <ShelfScanReview items={review} onChange={setReview} onConfirm={onConfirm} onCancel={vi.fn()} />;
    }
    try {
      render(<StatefulReview />);
      fireEvent.click(screen.getByRole('button', { name: 'Find catalog match for Harbr Field Notes' }));
      const results = await screen.findByRole('list', { name: 'Other matches for Harbr Field Notes' });
      const choices = within(results).getAllByRole('button');
      expect(choices[0]).toHaveAccessibleName('Use Harbor Field Notes by Avery North');
      expect(choices[0]).toHaveTextContent('Strong match');
      expect(choices[0]).toHaveTextContent('2 catalogs agree on work');
      expect(choices[0]).toHaveTextContent('ISBN 9780306406157');
      expect(choices[1]).toHaveTextContent('Edition not identified');
      expect(choices[2]).toHaveTextContent('Author unverified');
      expect(screen.getByLabelText('Title')).toHaveValue('Harbr Field Notes');
      expect(screen.getByRole('button', { name: 'Skip Harbr Field Notes' })).toHaveAttribute('aria-pressed', 'true');
      expect(onConfirm).not.toHaveBeenCalled();
      fireEvent.click(choices[1]);
      expect(screen.getByLabelText('Title')).toHaveValue('Harbor Field Notes');
      expect(screen.getByLabelText('ISBN')).toHaveValue('');
      expect(screen.getByText('Title and author updated. Edition not confirmed.')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('shelf-import-btn'));
      const rows = onConfirm.mock.calls[0][0] as ShelfReviewItem[];
      expect(rows[0]).toMatchObject({ isbn: '', needsReview: true, previewUrl: 'raw-crop', liveReview: { userEdited: true } });
      expect(collectLiveReviewRow(rows, { ...candidate, confidence: 0.99 })).toEqual(rows);
    } finally {
      vi.unstubAllGlobals();
    }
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

describe('ShelfScanReview import preparation', () => {
  const shelves = [
    { id: 'fiction', name: 'Fiction', color: '#6366f1' },
    { id: 'living-room', name: 'Living room', color: '#6366f1' },
  ];

  it('protects a selected catalog match and batch assignments from resumed live OCR', async () => {
    const candidate: LiveReviewCandidate = { trackId: 'live-1', title: 'Kindred', author: 'Octavia Butler', isbn: '',
      confidence: 0.84, stableReads: 2, previewUrl: 'original-crop', rawText: 'Kindred' };
    const other = { ...candidate, trackId: 'live-2', title: 'Beloved', author: 'Toni Morrison' };
    const initial = collectLiveReviewRow(collectLiveReviewRow([], candidate), other);
    const confirm = vi.fn();
    const searchMatches = vi.fn().mockResolvedValue([replacement]);
    function StatefulReview() {
      const [review, setReview] = useState(initial);
      return <ShelfScanReview items={review} shelves={shelves} onChange={setReview}
        onConfirm={confirm} onCancel={vi.fn()} searchMatches={searchMatches} />;
    }
    render(<StatefulReview />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Kindred' }));
    fireEvent.click(screen.getByRole('button', { name: 'Find a different match' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use Parable of the Sower by Octavia E. Butler' }));
    fireEvent.change(screen.getByLabelText('Add to shelf'), { target: { value: 'fiction' } });
    fireEvent.change(screen.getByLabelText('Set reading status'), { target: { value: 'read' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply to 2 books' }));
    fireEvent.click(screen.getByTestId('shelf-import-btn'));
    const reviewed = confirm.mock.calls[0][0] as ShelfReviewItem[];
    const resumed = collectLiveReviewRow(collectLiveReviewRow(reviewed,
      { ...candidate, trackId: 'live-3', confidence: 0.98 }), { ...other, confidence: 0.98 });
    expect(resumed).toHaveLength(2);
    expect(resumed[0]).toMatchObject({ title: replacement.title, author: replacement.author, isbn: replacement.isbn,
      pageCount: replacement.pageCount, coverImg: replacement.thumbnail, metadataSource: replacement.source,
      needsReview: false, status: 'read', shelfIds: ['fiction'], decision: 'accept' });
    expect(resumed[1]).toMatchObject({ title: 'Beloved', status: 'read', shelfIds: ['fiction'], decision: 'accept' });
    expect(shelfItemsToBooks(resumed).books[0]).toMatchObject({ pageCount: replacement.pageCount,
      coverImg: replacement.thumbnail, status: 'read', shelfIds: ['fiction'] });
  });

  it('previews exact duplicates and organizes only the books that will be imported', () => {
    const existing = shelfItemsToBooks([items[0]]).books;
    useBookStore.setState({ books: existing });
    const initial: ShelfReviewItem[] = [
      items[0],
      { ...items[0], id: 'new', ...replacement, coverImg: '', metadataSource: replacement.source, shelfIds: ['fiction'] },
      { ...items[0], id: 'duplicate', title: replacement.title, isbn: replacement.isbn },
      { ...items[1], id: 'manual', decision: 'accept', title: 'Handwritten notebook' },
      { ...items[1], id: 'skip' },
    ];
    const confirm = vi.fn();
    function StatefulReview() {
      const [review, setReview] = useState(initial);
      return <ShelfScanReview items={review} shelves={shelves} onChange={setReview} onConfirm={confirm} onCancel={vi.fn()} />;
    }
    render(<StatefulReview />);

    expect(screen.getByText('2 to add · 2 duplicate ISBNs will be skipped')).toBeInTheDocument();
    expect(within(screen.getByTestId('shelf-review-spine-1-1')).getByText('ISBN already in library')).toBeInTheDocument();
    expect(within(screen.getByTestId('shelf-review-duplicate')).getByText('Same ISBN as an earlier kept spine')).toBeInTheDocument();

    const apply = screen.getByRole('button', { name: 'Apply to 2 books' });
    expect(apply).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Add to shelf'), { target: { value: 'living-room' } });
    fireEvent.change(screen.getByLabelText('Set reading status'), { target: { value: 'read' } });
    fireEvent.click(screen.getByText('Set physical shelf location'));
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: 'Living room' } });
    fireEvent.change(screen.getByLabelText('Bookcase'), { target: { value: 'Case A' } });
    fireEvent.change(screen.getByLabelText('Shelf number or name'), { target: { value: '2' } });
    fireEvent.click(apply);

    expect(screen.getByText('Organized 2 books to add.')).toBeInTheDocument();
    expect(within(screen.getByTestId('shelf-review-new')).getByText('Read · Fiction · Living room')).toBeInTheDocument();
    expect(within(screen.getByTestId('shelf-review-new')).getByText('Living room · Case A · Shelf 2')).toBeInTheDocument();
    expect(within(screen.getByTestId('shelf-review-manual')).getByText('Read · Living room')).toBeInTheDocument();
    expect(within(screen.getByTestId('shelf-review-manual')).getByText('Living room · Case A · Shelf 2')).toBeInTheDocument();
    expect(useBookStore.getState().books).toEqual(existing);
    // A subsequent shelf-only change must preserve each earlier room/case.
    fireEvent.change(screen.getByLabelText('Shelf number or name'), { target: { value: '3' } });
    fireEvent.click(apply);

    fireEvent.click(screen.getByRole('button', { name: 'Add 2 new books' }));
    const reviewed = confirm.mock.calls[0][0] as ShelfReviewItem[];
    expect(reviewed[0]).toEqual(initial[0]);
    expect(reviewed[2]).toEqual(initial[2]);
    expect(reviewed[4]).toEqual(initial[4]);
    const imported = shelfItemsToBooks(reviewed, existing);
    expect(imported.skippedDuplicates).toBe(2);
    expect(imported.books.every((book) => book.locationRoom === 'Living room' && book.locationCase === 'Case A' && book.locationShelf === '3')).toBe(true);
    expect(imported.books.map(({ status, shelfIds }) => ({ status, shelfIds }))).toEqual([
      { status: 'read', shelfIds: ['fiction', 'living-room'] },
      { status: 'read', shelfIds: ['living-room'] },
    ]);
  });

  it('updates importability after a duplicate is skipped, or its ISBN is corrected', () => {
    const initial = [items[0], { ...items[0], id: 'copy' }];
    function StatefulReview() {
      const [review, setReview] = useState(initial);
      return <ShelfScanReview items={review} onChange={setReview} onConfirm={vi.fn()} onCancel={vi.fn()} />;
    }
    render(<StatefulReview />);
    expect(screen.getByRole('button', { name: 'Add 1 new book' })).toBeEnabled();
    const first = within(screen.getByTestId('shelf-review-spine-1-1'));
    fireEvent.click(first.getByRole('button', { name: 'Skip Kindred' }));
    expect(screen.queryByText('Same ISBN as an earlier kept spine')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add all kept, 1 book' })).toBeEnabled();
    fireEvent.click(first.getByRole('button', { name: 'Keep Kindred' }));
    fireEvent.click(within(screen.getByTestId('shelf-review-copy')).getByRole('button', { name: 'Edit Kindred' }));
    fireEvent.change(screen.getByLabelText('ISBN'), { target: { value: replacement.isbn } });
    expect(screen.getByRole('button', { name: 'Add all kept, 2 books' })).toBeEnabled();
    expect(screen.queryByText('Same ISBN as an earlier kept spine')).not.toBeInTheDocument();
  });

  it('disables import when every kept ISBN is already in the library', () => {
    useBookStore.setState({ books: shelfItemsToBooks([items[0]]).books });
    render(<ShelfScanReview items={items} onChange={vi.fn()} onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText('0 to add · 1 duplicate ISBN will be skipped')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add 0 new books' })).toBeDisabled();
    expect(screen.queryByRole('group', { name: 'Organize books to add' })).not.toBeInTheDocument();
  });

  it('does not show late search results on another row or replace its newer search', async () => {
    let resolveFirst!: (hits: ShelfMetadataHit[]) => void;
    const firstSearch = new Promise<ShelfMetadataHit[]>((resolve) => { resolveFirst = resolve; });
    const searchMatches = vi.fn()
      .mockReturnValueOnce(firstSearch)
      .mockResolvedValueOnce([{ ...replacement, title: 'Newer result' }]);
    render(<ShelfScanReview items={items} onChange={vi.fn()} onConfirm={vi.fn()} onCancel={vi.fn()} searchMatches={searchMatches} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Kindred' }));
    fireEvent.click(screen.getByRole('button', { name: 'Find a different match' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Unknown Title' }));
    fireEvent.click(screen.getByRole('button', { name: 'Find a different match' }));
    expect(await screen.findByRole('button', { name: 'Use Newer result by Octavia E. Butler' })).toBeInTheDocument();
    await act(async () => { resolveFirst([replacement]); });
    expect(screen.queryByRole('button', { name: 'Use Parable of the Sower by Octavia E. Butler' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use Newer result by Octavia E. Butler' })).toBeInTheDocument();
  });

  it('invalidates a pending search when the title is manually edited', async () => {
    let resolve!: (hits: ShelfMetadataHit[]) => void;
    const searchMatches = vi.fn(() => new Promise<ShelfMetadataHit[]>((done) => { resolve = done; }));
    function StatefulReview() {
      const [review, setReview] = useState(items);
      return <ShelfScanReview items={review} onChange={setReview} onConfirm={vi.fn()} onCancel={vi.fn()} searchMatches={searchMatches} />;
    }
    render(<StatefulReview />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Kindred' }));
    fireEvent.click(screen.getByRole('button', { name: 'Find a different match' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Manually corrected' } });
    await act(async () => { resolve([replacement]); });
    expect(screen.getByLabelText('Title')).toHaveValue('Manually corrected');
    expect(screen.queryByRole('button', { name: 'Use Parable of the Sower by Octavia E. Butler' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Find a different match' })).toBeEnabled();
  });

  it('keeps batch edits to other rows when an earlier ISBN lookup finishes', async () => {
    let resolve!: (hit: ShelfMetadataHit) => void;
    const lookupIsbn = vi.fn(() => new Promise<ShelfMetadataHit>((done) => { resolve = done; }));
    const initial = [items[0], { ...items[1], decision: 'accept' as const }];
    const onConfirm = vi.fn();
    function StatefulReview() {
      const [review, setReview] = useState(initial);
      return <ShelfScanReview items={review} shelves={shelves} onChange={setReview} onConfirm={onConfirm} onCancel={vi.fn()} lookupIsbn={lookupIsbn} />;
    }
    render(<StatefulReview />);
    fireEvent.click(screen.getByRole('button', { name: 'Scan ISBN barcode for Unknown Title' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Type the ISBN for Unknown Title' }), { target: { value: replacement.isbn } });
    fireEvent.click(screen.getByRole('button', { name: 'Replace match' }));
    fireEvent.change(screen.getByLabelText('Add to shelf'), { target: { value: 'living-room' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply to 2 books' }));
    await act(async () => { resolve(replacement); });
    fireEvent.click(screen.getByRole('button', { name: 'Add all kept, 2 books' }));
    expect(onConfirm.mock.calls[0][0]).toMatchObject([
      { id: items[0].id, shelfIds: ['living-room'] },
      { id: items[1].id, title: replacement.title, shelfIds: ['living-room'] },
    ]);
  });
});

const PHOTO = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

const boxedItems: ShelfReviewItem[] = [
  {
    ...items[0],
    box: { x: 10, y: 8, width: 70, height: 84 },
  },
  {
    ...items[1],
    decision: 'accept',
    box: { x: 86, y: 8, width: 70, height: 84 },
  },
];

function loadShelfPhoto() {
  const image = screen.getByAltText('Captured bookshelf') as HTMLImageElement;
  Object.defineProperty(image, 'naturalWidth', { configurable: true, value: 320 });
  Object.defineProperty(image, 'naturalHeight', { configurable: true, value: 100 });
  fireEvent.load(image);
}

describe('ShelfScanReview photo overlay', () => {
  it('renders numbered boxes on the captured shelf photo', () => {
    render(
      <ShelfScanReview
        items={boxedItems}
        photoUrl={PHOTO}
        onChange={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByAltText('Captured bookshelf')).toBeInTheDocument();
    loadShelfPhoto();

    const first = screen.getByTestId('shelf-box-spine-1-1');
    const second = screen.getByTestId('shelf-box-spine-1-2');
    expect(first).toHaveAccessibleName('Spine 1: Kindred');
    expect(second).toHaveAccessibleName('Spine 2: Unknown Title');
    expect(first).toHaveStyle({ left: '3.125%', width: '21.875%' });
    expect(screen.getByRole('group', { name: 'Detected spines on the shelf photo' })).toBeInTheDocument();
  });

  it('falls back to the list when a scan has no box geometry', () => {
    render(
      <ShelfScanReview
        items={items}
        photoUrl={PHOTO}
        onChange={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    loadShelfPhoto();
    expect(screen.queryByTestId('shelf-box-spine-1-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('shelf-box-fallback')).toHaveTextContent(/Spine outlines are not available/);
    expect(screen.getByRole('heading', { name: 'Kindred' })).toBeInTheDocument();
  });

  it('opens the matching book when a numbered spine box is tapped, and highlights the box from the list', () => {
    render(
      <ShelfScanReview
        items={boxedItems}
        photoUrl={PHOTO}
        shelves={[{ id: 'shelf-fiction', name: 'Fiction', color: '#6366f1' }]}
        onChange={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    loadShelfPhoto();

    fireEvent.click(screen.getByRole('button', { name: 'Spine 1: Kindred' }));
    expect(screen.getByLabelText('Title')).toHaveValue('Kindred');
    expect(screen.getByTestId('shelf-box-spine-1-1')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('shelf-review-spine-1-1').className).toMatch(/cardSelected/);

    fireEvent.click(screen.getByRole('button', { name: 'Show spine 2, Unknown Title, on the photo' }));
    expect(screen.getByTestId('shelf-box-spine-1-2')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('shelf-box-spine-1-1')).toHaveAttribute('aria-pressed', 'false');
  });

  it('lets the reader edit shelf and status on the opened row', () => {
    const onChange = vi.fn();
    render(
      <ShelfScanReview
        items={boxedItems}
        photoUrl={PHOTO}
        shelves={[{ id: 'shelf-fiction', name: 'Fiction', color: '#6366f1' }]}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    loadShelfPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Spine 1: Kindred' }));
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'reading' } });
    expect((onChange.mock.calls.at(-1)?.[0] as ShelfReviewItem[])[0].status).toBe('reading');
    fireEvent.change(screen.getByLabelText('Shelf'), { target: { value: 'shelf-fiction' } });
    expect((onChange.mock.calls.at(-1)?.[0] as ShelfReviewItem[])[0].shelfIds).toEqual(['shelf-fiction']);
  });

  it('removes a false detection from the photo and the list', () => {
    const onChange = vi.fn();
    const view = render(
      <ShelfScanReview
        items={boxedItems}
        photoUrl={PHOTO}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    loadShelfPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Unknown Title' }));
    const next = onChange.mock.calls.at(-1)?.[0] as ShelfReviewItem[];
    expect(next.map((item) => item.id)).toEqual(['spine-1-1']);

    view.rerender(
      <ShelfScanReview
        items={next}
        photoUrl={PHOTO}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    loadShelfPhoto();
    expect(screen.queryByTestId('shelf-review-spine-1-2')).not.toBeInTheDocument();
    expect(screen.queryByTestId('shelf-box-spine-1-2')).not.toBeInTheDocument();
    expect(screen.getByText('Removed that detection.')).toBeInTheDocument();
  });

  it('adds a missed spine from the button and from a tap on the photo', () => {
    const onChange = vi.fn();
    const view = render(
      <ShelfScanReview
        items={boxedItems}
        photoUrl={PHOTO}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    loadShelfPhoto();

    fireEvent.click(screen.getByRole('button', { name: 'Add missed spine' }));
    const fromButton = onChange.mock.calls.at(-1)?.[0] as ShelfReviewItem[];
    expect(fromButton).toHaveLength(3);
    expect(fromButton[2]).toMatchObject({
      id: 'missed-1',
      detectionMethod: 'manual',
      decision: 'accept',
      needsReview: true,
    });
    expect(fromButton[2].box?.width).toBeGreaterThan(0);

    view.rerender(
      <ShelfScanReview
        items={fromButton}
        photoUrl={PHOTO}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    loadShelfPhoto();
    expect(screen.getByTestId('shelf-review-missed-1')).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveValue('');
    expect(screen.getByLabelText('Title')).toHaveFocus();
    expect(screen.getByTestId('shelf-box-missed-1')).toBeInTheDocument();

    const stage = screen.getByTestId('shelf-photo-stage');
    const photo = screen.getByAltText('Captured bookshelf');
    vi.spyOn(photo, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 320,
      height: 100,
      right: 320,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.click(stage, { clientX: 250, clientY: 40 });
    const fromTap = onChange.mock.calls.at(-1)?.[0] as ShelfReviewItem[];
    expect(fromTap).toHaveLength(4);
    expect(fromTap[3].id).toBe('missed-2');
    expect(fromTap[3].box?.width).toBeGreaterThan(0);
  });

  it('keeps the review open after the last detection is removed', () => {
    const onChange = vi.fn();
    const view = render(
      <ShelfScanReview
        items={[boxedItems[0]]}
        photoUrl={PHOTO}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    loadShelfPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Kindred' }));
    expect(onChange.mock.calls.at(-1)?.[0]).toEqual([]);

    view.rerender(
      <ShelfScanReview
        items={[]}
        photoUrl={PHOTO}
        onChange={onChange}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Check these books' })).toBeInTheDocument();
    expect(screen.getByText(/No books left from this photo/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add missed spine' })).toBeInTheDocument();
    expect(screen.getByTestId('shelf-import-btn')).toBeDisabled();
  });

  it('offers Boost with AI Vision on a difficult shelf review when Vision Assist is on', () => {
    const onBoostVision = vi.fn();
    render(
      <ShelfScanReview
        items={items}
        photoUrl={PHOTO}
        onChange={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        visionAssistEnabled
        onVisionAssistToggle={vi.fn()}
        showVisionBoost
        onBoostVision={onBoostVision}
        visionNotice="Vision Assist isn't configured on the server yet. On-device scanning still works."
      />,
    );
    expect(screen.getByText(/captured shelf frame is sent to the server/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /boost with ai vision/i }));
    expect(onBoostVision).toHaveBeenCalled();
    expect(screen.getByTestId('vision-assist-notice')).toHaveTextContent(/isn't configured/i);
  });
});
