import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import LiveSpineFixSheet from '../LiveSpineFixSheet.tsx';
import type { LiveSpineTrack } from '../../shelf/liveSpineLook.ts';
import type { ShelfMetadataHit } from '../../shelf/types.ts';

const track: LiveSpineTrack = {
  trackId: 'live-1',
  box: { x: 10, y: 8, width: 70, height: 84 },
  detectConfidence: 0.8,
  hits: 3,
  misses: 0,
  title: 'Kindred',
  author: 'Octavia Butler',
  isbn: '',
  readConfidence: 0.5,
  recognitionKey: '',
  stableReads: 1,
  added: false,
  skippedDuplicate: false,
  skippedSession: false,
  addedBookId: '',
  previewUrl: 'data:image/jpeg;base64,spine',
  lastOcrAt: 10,
};

const hits: ShelfMetadataHit[] = [
  { title: 'Kindred', author: 'Octavia E. Butler', pageCount: 264, thumbnail: '', isbn: '9780807083697', source: 'google_books' },
  { title: 'Parable of the Sower', author: 'Octavia E. Butler', pageCount: 299, thumbnail: '', isbn: '9780446675505', source: 'google_books' },
  { title: 'Fledgling', author: 'Octavia E. Butler', pageCount: 310, thumbnail: '', isbn: '9780446696166', source: 'open_library' },
  { title: 'Wild Seed', author: 'Octavia E. Butler', pageCount: 279, thumbnail: '', isbn: '9780446675987', source: 'open_library' },
  { title: 'Mind of My Mind', author: 'Octavia E. Butler', pageCount: 224, thumbnail: '', isbn: '9780446675963', source: 'open_library' },
  { title: 'Clay\'s Ark', author: 'Octavia E. Butler', pageCount: 210, thumbnail: '', isbn: '9780446676045', source: 'open_library' },
];

describe('LiveSpineFixSheet', () => {
  it('shows the top five candidates and adds the selected match', async () => {
    const searchMatches = vi.fn(async () => hits);
    const onConfirm = vi.fn();
    render(
      <LiveSpineFixSheet
        track={track}
        previewUrl={track.previewUrl}
        alreadyAdded={false}
        onClose={vi.fn()}
        onConfirm={onConfirm}
        searchMatches={searchMatches}
      />,
    );

    expect(screen.getByAltText('Cropped spine preview')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Parable of the Sower')).toBeInTheDocument());
    expect(screen.getByText('Mind of My Mind')).toBeInTheDocument();
    expect(screen.queryByText("Clay's Ark")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Select Parable of the Sower by Octavia E. Butler' }));
    fireEvent.click(screen.getByTestId('live-spine-fix-confirm'));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce());
    expect(onConfirm.mock.calls[0][0].title).toBe('Parable of the Sower');
    expect(searchMatches).toHaveBeenCalledWith('Kindred Octavia Butler', { title: 'Kindred', author: 'Octavia Butler' });
  });

  it('searches again when none of the first matches fit, and labels Replace for an added spine', async () => {
    const searchMatches = vi.fn(async (query: string) => (
      query.includes('Dawn')
        ? [{ title: 'Dawn', author: 'Octavia E. Butler', pageCount: 248, thumbnail: '', isbn: '9780446603775', source: 'google_books' as const }]
        : hits.slice(0, 2)
    ));
    const onConfirm = vi.fn();
    render(
      <LiveSpineFixSheet
        track={{ ...track, added: true, addedBookId: 'book-1' }}
        previewUrl=""
        alreadyAdded
        onClose={vi.fn()}
        onConfirm={onConfirm}
        searchMatches={searchMatches}
      />,
    );

    await waitFor(() => expect(screen.getByText('Kindred')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Search title or author'), { target: { value: 'Dawn Butler' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(screen.getByText('Dawn')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Replace' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('live-spine-fix-confirm'));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce());
    expect(onConfirm.mock.calls[0][0].title).toBe('Dawn');
  });
});
