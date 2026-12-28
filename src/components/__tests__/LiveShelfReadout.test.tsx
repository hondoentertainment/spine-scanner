import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LiveSpineTrack } from '../../shelf/liveSpineLook.ts';
import { LIVE_UNREADABLE_ATTEMPTS } from '../../shelf/liveAutoAdd.ts';
import LiveShelfReadout from '../LiveShelfReadout.tsx';

const pending: LiveSpineTrack = {
  trackId: 'live-7', box: { x: 0, y: 0, width: 64, height: 120 }, detectConfidence: 0.84,
  hits: 3, misses: 0, stableReads: 0, lastOcrAt: 0, added: false, skippedDuplicate: false,
  title: 'Unknown Title', author: 'Unknown Author', isbn: '', recognitionKey: '', readConfidence: 0,
};
const latest = {
  trackId: 'live-32', title: 'Kindred', author: 'Octavia Butler', isbn: '9780807083697',
  previewUrl: 'data:image/jpeg;base64,kindred', confidence: 0.93, stableReads: 2,
};
const kindred: LiveSpineTrack = {
  ...pending, ...latest, recognitionKey: 'isbn:9780807083697', readConfidence: latest.confidence,
};
const selection = { id: pending.trackId, crop: 'data:image/jpeg;base64,selected' };
const base = {
  spines: [pending, kindred], paused: false, hint: 'Hold steady', selection: null, onClear: vi.fn(),
};

describe('LiveShelfReadout', () => {
  it('keeps the last title, crop and visible number together while the next book is being read', () => {
    const { rerender } = render(<LiveShelfReadout {...base} activeId={pending.trackId} latest={latest} />);
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveAttribute('aria-atomic', 'true');
    expect(status).toHaveTextContent('Last read · Spine 2');
    expect(status).toHaveTextContent('Kindred');
    expect(status).toHaveTextContent('Octavia Butler');
    expect(screen.getByRole('img', { name: 'Camera crop of spine 2' })).toHaveAttribute('src', latest.previewUrl);
    rerender(<LiveShelfReadout {...base} spines={[kindred, pending]} activeId={pending.trackId} latest={latest} />);
    expect(status).toHaveTextContent('Last read · Spine 1');
    expect(screen.getByRole('img', { name: 'Camera crop of spine 1' })).toHaveAttribute('src', latest.previewUrl);
  });

  it('pins the inspected spine over the latest result and supports closing the inspection', () => {
    const onClear = vi.fn();
    const { rerender } = render(<LiveShelfReadout {...base} latest={latest} selection={selection} onClear={onClear} />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Selected · Spine 1');
    expect(status).toHaveTextContent('Waiting for a read');
    expect(status).not.toHaveTextContent('Kindred');
    expect(screen.getByRole('img', { name: 'Camera crop of spine 1' })).toHaveAttribute('src', selection.crop);
    rerender(<LiveShelfReadout {...base} latest={latest} selection={selection} activeId={pending.trackId} onClear={onClear} />);
    expect(status).toHaveTextContent('Reading…');
    fireEvent.click(screen.getByRole('button', { name: 'Close spine inspection' }));
    expect(onClear).toHaveBeenCalledOnce();
    rerender(<LiveShelfReadout {...base} latest={latest} activeId={pending.trackId} />);
    expect(status).toHaveTextContent('Last read · Spine 2');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers Pick match for the inspected spine', () => {
    const onPickMatch = vi.fn();
    render(<LiveShelfReadout {...base} latest={latest} selection={selection} onPickMatch={onPickMatch} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pick match' }));
    expect(onPickMatch).toHaveBeenCalledOnce();
  });

  it('ignores out-of-frame crops and falls back to current OCR activity or guidance', () => {
    const { rerender } = render(<LiveShelfReadout {...base} latest={latest} spines={[pending]} activeId={pending.trackId} />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Reading · Spine 1');
    expect(status).not.toHaveTextContent('Kindred');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    rerender(<LiveShelfReadout {...base} spines={[]} activeId={pending.trackId} latest={latest} selection={selection} />);
    expect(status).toHaveTextContent('Live shelf');
    expect(status).toHaveTextContent(base.hint);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each([
    [{ ocrAttempts: LIVE_UNREADABLE_ATTEMPTS }, 'Unreadable', 'Move closer and retry'],
    [{ clipped: true }, 'Partial spine', 'Fit the whole book in view'],
  ] as const)('gives a recovery instruction for %o without showing OCR placeholders', (patch, label, instruction) => {
    render(<LiveShelfReadout {...base} spines={[{ ...pending, ...patch }]} selection={selection} paused />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Paused · Spine 1');
    expect(status).toHaveTextContent(label);
    expect(status).toHaveTextContent(instruction);
    expect(status).not.toHaveTextContent(/unknown/i);
  });

  it('uses a valid printed identifier when no title or author has been read', () => {
    const isbnOnly = { ...kindred, title: 'Unknown Title', author: 'Unknown Author' };
    render(<LiveShelfReadout {...base} spines={[isbnOnly]} latest={{ ...latest, title: isbnOnly.title, author: isbnOnly.author }} />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(latest.isbn);
    expect(status).not.toHaveTextContent(/unknown/i);
  });
});
