import React, { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import LiveSpineOverlay from '../LiveSpineOverlay.tsx';
import { LIVE_UNREADABLE_ATTEMPTS } from '../../shelf/liveAutoAdd.ts';
import type { LiveSpineTrack } from '../../shelf/liveSpineLook.ts';

const track = (patch: Partial<LiveSpineTrack> = {}): LiveSpineTrack => ({
  trackId: 'live-1',
  box: { x: 10, y: 8, width: 70, height: 84 },
  detectConfidence: 0.8,
  hits: 3,
  misses: 0,
  title: 'Kindred',
  author: 'Octavia Butler',
  isbn: '9780807083697',
  readConfidence: 0.9,
  recognitionKey: 'isbn:9780807083697',
  stableReads: 2,
  added: false,
  skippedDuplicate: false,
  lastOcrAt: 0,
  ...patch,
});

type HarnessProps = Omit<React.ComponentProps<typeof LiveSpineOverlay>, 'panelRef' | 'sourceSize'> & {
  sourceSize?: { width: number; height: number };
};

function Harness({ sourceSize = { width: 320, height: 180 }, ...props }: HarnessProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={panelRef} data-testid="panel">
      <LiveSpineOverlay
        {...props}
        sourceSize={sourceSize}
        panelRef={panelRef}
      />
    </div>
  );
}

describe('LiveSpineOverlay', () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(320);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(180);
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('draws an outline and the recognized title on the live camera', () => {
    render(<Harness tracks={[track()]} />);
    expect(screen.getByTestId('live-spine-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('live-spine-live-1')).toBeInTheDocument();
    expect(screen.getByText('Kindred')).toBeInTheDocument();
  });

  it('keeps a low-confidence spine outlined without a title', () => {
    render(<Harness tracks={[track({ title: '', recognitionKey: '', stableReads: 0 })]} />);
    expect(screen.getByTestId('live-spine-live-1')).toBeInTheDocument();
    expect(screen.queryByText('Kindred')).not.toBeInTheDocument();
  });

  it('lets Auto mode open tap-to-fix without replacing shelf inspect', () => {
    const onFix = vi.fn();
    render(<Harness tracks={[track()]} onFix={onFix} />);
    fireEvent.click(screen.getByRole('button', { name: /Fix spine, Kindred/i }));
    expect(onFix).toHaveBeenCalledOnce();
  });

  it('matches numbers to the readout order and distinguishes active, latest and selected spines with labels hidden', () => {
    const last = track({ trackId: 'live-9', box: { x: 90, y: 8, width: 70, height: 84 } });
    const reading = track({ trackId: 'live-3', recognitionKey: '', title: '', isbn: '', stableReads: 0 });
    const selected = track({ trackId: 'live-2', title: 'Dune', box: { x: 180, y: 8, width: 70, height: 84 } });
    const onInspect = vi.fn();
    render(<Harness tracks={[last, selected, reading]} numbered={[reading, last, selected]}
      activeId={reading.trackId} selectedId={selected.trackId} latestId={last.trackId} showLabels={false} onInspect={onInspect} />);
    expect(screen.getByTestId('live-spine-live-3')).toHaveAttribute('data-highlight', 'reading');
    expect(screen.getByTestId('live-spine-live-3')).toHaveAttribute('data-number', '1');
    expect(screen.getByTestId('live-spine-live-9')).toHaveAttribute('data-highlight', 'latest');
    expect(screen.getByTestId('live-spine-live-9')).toHaveAttribute('data-number', '2');
    expect(screen.getByTestId('live-spine-live-2')).toHaveAttribute('data-highlight', 'selected');
    expect(screen.getByTestId('live-spine-live-2')).toHaveAttribute('data-number', '3');
    expect(screen.queryByText('Kindred')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Inspect spine 3, Dune' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Inspect spine 1, reading' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Inspect spine 2, Kindred' }));
    expect(onInspect).toHaveBeenCalledExactlyOnceWith(last);
  });

  it('offers only row focus before selection on a multi-row shelf, then allows inspection on the focused row', () => {
    const top = track({ rowIndex: 1, box: { x: 10, y: 6, width: 70, height: 72 } });
    const bottom = track({ trackId: 'live-2', rowIndex: 2, box: { x: 12, y: 96, width: 70, height: 72 } });
    const props = { tracks: [top, bottom], numbered: [top, bottom], sourceSize: { width: 180, height: 180 },
      onFocusRow: vi.fn(), onInspect: vi.fn() };
    const { rerender } = render(<Harness {...props} fit="contain" />);
    expect(screen.queryByRole('button', { name: /inspect spine/i })).not.toBeInTheDocument();
    // Only the 180px of source video centered in the 320px preview is actionable.
    expect(screen.getByRole('button', { name: 'Focus row 1' })).toHaveStyle({
      top: '6px', left: '80px', width: '70px', height: '72px',
    });
    const focus = screen.getByRole('button', { name: 'Focus row 2' });
    expect(focus).toHaveAttribute('aria-pressed', 'false');
    expect(focus).toHaveStyle({ top: '96px', left: '82px', width: '70px', height: '72px' });
    fireEvent.click(focus);
    expect(props.onFocusRow).toHaveBeenCalledExactlyOnceWith(2);
    rerender(<Harness {...props} fit="contain" focusedRow={2} />);
    expect(focus).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /Inspect spine 1/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Inspect spine 2, Kindred' }));
    expect(props.onInspect).toHaveBeenCalledExactlyOnceWith(bottom);
    fireEvent.click(focus);
    expect(props.onFocusRow).toHaveBeenLastCalledWith(null);
  });

  it('excludes missed and one-frame detections from interaction and avoids overlapping touch targets', () => {
    const first = track({ rowIndex: 1, box: { x: 8, y: 0, width: 70, height: 80 } });
    const second = track({ trackId: 'live-2', rowIndex: 2, box: { x: 8, y: 30, width: 70, height: 100 } });
    const missing = track({ trackId: 'gone', misses: 1, rowIndex: 3 });
    const tentative = track({ trackId: 'new', hits: 1, rowIndex: 4 });
    render(<Harness tracks={[first, second, missing, tentative]} numbered={[first, second]} onFocusRow={vi.fn()} />);
    expect(screen.queryByTestId('live-spine-gone')).not.toBeInTheDocument();
    expect(screen.getByTestId('live-spine-new')).not.toHaveAttribute('data-number');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Focus row 2' })).toHaveStyle({ top: '80px', height: '50px' });
  });

  it('exposes partial and unreadable status to touch and assistive technology without relying on color', () => {
    const unknown = { title: '', isbn: '', recognitionKey: '', stableReads: 0 };
    const partial = track({ ...unknown, clipped: true });
    const unreadable = track({ ...unknown, trackId: 'live-2', ocrAttempts: LIVE_UNREADABLE_ATTEMPTS });
    const tracks = [partial, unreadable];
    render(<Harness tracks={tracks} numbered={tracks} onInspect={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Inspect spine 1, partial' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Inspect spine 2, unreadable' })).toBeInTheDocument();
    expect(screen.getByText(/Partial/)).toBeInTheDocument();
    expect(screen.getByText('Unreadable')).toBeInTheDocument();
    expect(screen.getByText('1?')).toBeInTheDocument();
    expect(screen.getByText('2?')).toBeInTheDocument();
  });
});
