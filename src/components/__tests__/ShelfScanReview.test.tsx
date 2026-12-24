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
