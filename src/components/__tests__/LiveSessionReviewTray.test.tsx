import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import LiveSessionReviewTray from '../LiveSessionReviewTray.tsx';
import type { LiveSpineTrack } from '../../shelf/liveSpineLook.ts';

const reviewTrack: LiveSpineTrack = {
  trackId: 'live-2',
  box: { x: 10, y: 8, width: 70, height: 84 },
  detectConfidence: 0.8,
  hits: 3,
  misses: 0,
  title: '',
  author: '',
  isbn: '',
  readConfidence: 0.2,
  recognitionKey: '',
  stableReads: 0,
  added: false,
  skippedDuplicate: false,
  skippedSession: false,
  addedBookId: '',
  previewUrl: '',
  lastOcrAt: 12,
};

describe('LiveSessionReviewTray', () => {
  it('stays collapsed with live counts, then lists added books and spines to review', () => {
    const onUndo = vi.fn();
    const onOpen = vi.fn();
    const onPickMatch = vi.fn();
    render(
      <LiveSessionReviewTray
        added={[{ id: 'book-1', title: 'Kindred', isbn: '9780807083697', trackId: 'live-1', recognitionKey: 'isbn:9780807083697' }]}
        review={[reviewTrack]}
        onUndo={onUndo}
        onOpen={onOpen}
        onPickMatch={onPickMatch}
      />,
    );

    expect(screen.getByTestId('live-session-review-toggle')).toHaveTextContent('1 added · 1 to review');
    expect(screen.queryByTestId('live-session-review-panel')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('live-session-review-toggle'));
    expect(screen.getByTestId('live-session-review-panel')).toBeInTheDocument();
    expect(screen.getByText('Kindred')).toBeInTheDocument();
    expect(screen.getByText('Spine 1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pick match' }));
    expect(onUndo).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onPickMatch).toHaveBeenCalledOnce();
  });
});
