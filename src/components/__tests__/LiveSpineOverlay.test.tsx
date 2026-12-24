import React, { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import LiveSpineOverlay from '../LiveSpineOverlay.tsx';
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
  skippedSession: false,
  addedBookId: '',
  previewUrl: '',
  lastOcrAt: 0,
  ...patch,
});

function Harness({
  tracks,
  onSelectTrack,
}: {
  tracks: LiveSpineTrack[];
  onSelectTrack?: (track: LiveSpineTrack) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={panelRef} data-testid="panel">
      <LiveSpineOverlay
        tracks={tracks}
        sourceSize={{ width: 320, height: 180 }}
        panelRef={panelRef}
        onSelectTrack={onSelectTrack}
      />
    </div>
  );
}

describe('LiveSpineOverlay', () => {
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 320 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 180 });
  });

  afterEach(() => {
    // jsdom defaults these back to 0 on the next test file if we leave the getters.
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 0 });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 0 });
  });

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

  it('lets the reader tap an outlined spine, including one already added', () => {
    const onSelectTrack = vi.fn();
    render(<Harness tracks={[track({ added: true })]} onSelectTrack={onSelectTrack} />);
    fireEvent.click(screen.getByRole('button', { name: /Fix added spine 1, Kindred/i }));
    expect(onSelectTrack).toHaveBeenCalledOnce();
    expect(onSelectTrack.mock.calls[0][0].trackId).toBe('live-1');
  });
});
