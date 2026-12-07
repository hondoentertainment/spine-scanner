import { StrictMode } from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { startIsbnBarcodeScan } from '../../barcode/startIsbnBarcodeScan.ts';
import IsbnBarcodeFallback from '../IsbnBarcodeFallback.tsx';
import type { ShelfMetadataHit } from '../../shelf/types.ts';

vi.mock('../../barcode/startIsbnBarcodeScan.ts', () => ({
  startIsbnBarcodeScan: vi.fn(async () => ({ engine: 'native', stop: vi.fn() })),
}));

const hit: ShelfMetadataHit = {
  title: 'Kindred',
  author: 'Octavia E. Butler',
  isbn: '9780807083697',
  pageCount: 264,
  thumbnail: '',
  source: 'open_library',
};

describe('IsbnBarcodeFallback', () => {
  const play = HTMLVideoElement.prototype.play;

  beforeEach(() => {
    HTMLVideoElement.prototype.play = vi.fn().mockResolvedValue(undefined);
  });

  afterEach(() => {
    HTMLVideoElement.prototype.play = play;
    vi.unstubAllGlobals();
  });

  it('says to type the ISBN when the camera is missing', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      mediaDevices: { getUserMedia: vi.fn().mockRejectedValue(new DOMException('none', 'NotFoundError')) },
    });
    render(
      <IsbnBarcodeFallback
        bookTitle="Mystery Spine"
        lookupIsbn={vi.fn()}
        onReplace={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByText('No camera is available. Type the ISBN.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Type the ISBN for Mystery Spine' })).toBeVisible();
  });

  it('closes from the button and from Escape', () => {
    const onClose = vi.fn();
    render(
      <IsbnBarcodeFallback
        bookTitle="Mystery Spine"
        lookupIsbn={vi.fn()}
        onReplace={onClose}
        onClose={onClose}
        readBarcode={async () => null}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('does not open the camera when a scanned ISBN is supplied', async () => {
    const getUserMedia = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia } });
    const onReplace = vi.fn();
    render(
      <IsbnBarcodeFallback
        bookTitle="Mystery Spine"
        lookupIsbn={async () => hit}
        onReplace={onReplace}
        onClose={vi.fn()}
        readBarcode={async () => '9780807083697'}
      />,
    );

    await waitFor(() => expect(onReplace).toHaveBeenCalledWith(hit));
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('looks up an ISBN the camera reads and releases the stream on close', async () => {
    const stop = vi.fn();
    vi.mocked(startIsbnBarcodeScan).mockImplementation(async (_video, onIsbn) => {
      onIsbn('9780807083697');
      return { engine: 'native', stop };
    });
    const trackStop = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: trackStop }] });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const onReplace = vi.fn();
    const view = render(
      <IsbnBarcodeFallback
        bookTitle="Mystery Spine"
        lookupIsbn={async () => hit}
        onReplace={onReplace}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByText('Point at the ISBN barcode on the back cover.')).toBeInTheDocument();
    await waitFor(() => expect(onReplace).toHaveBeenCalledWith(hit));
    view.unmount();
    expect(stop).toHaveBeenCalled();
    expect(trackStop).toHaveBeenCalled();
  });

  it('stops a camera that starts after the panel has closed', async () => {
    let resolveMedia: (stream: MediaStream) => void = () => {};
    const trackStop = vi.fn();
    const getUserMedia = vi.fn(() => new Promise<MediaStream>((resolve) => {
      resolveMedia = resolve;
    }));
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const view = render(
      <IsbnBarcodeFallback
        bookTitle="Mystery Spine"
        lookupIsbn={vi.fn()}
        onReplace={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    view.unmount();
    resolveMedia({ getTracks: () => [{ stop: trackStop }] } as unknown as MediaStream);
    await waitFor(() => expect(trackStop).toHaveBeenCalled());
  });

  it('still replaces the match after StrictMode replays the effect', async () => {
    const onReplace = vi.fn();
    render(
      <StrictMode>
        <IsbnBarcodeFallback
          bookTitle="Mystery Spine"
          lookupIsbn={async () => hit}
          onReplace={onReplace}
          onClose={vi.fn()}
          readBarcode={async () => '9780807083697'}
        />
      </StrictMode>,
    );

    await waitFor(() => expect(onReplace).toHaveBeenCalledWith(hit));
    expect(screen.queryByRole('button', { name: 'Looking…' })).not.toBeInTheDocument();
  });

  it('does not replace the match when the panel closes during lookup', async () => {
    let resolveLookup: (hit: ShelfMetadataHit | null) => void = () => {};
    const onReplace = vi.fn();
    const view = render(
      <IsbnBarcodeFallback
        bookTitle="Mystery Spine"
        lookupIsbn={() => new Promise((resolve) => { resolveLookup = resolve; })}
        onReplace={onReplace}
        onClose={vi.fn()}
        readBarcode={async () => '9780807083697'}
      />,
    );
    await waitFor(() => expect(screen.getByRole('button', { name: 'Looking…' })).toBeInTheDocument());
    view.unmount();
    resolveLookup(hit);
    await Promise.resolve();
    expect(onReplace).not.toHaveBeenCalled();
  });

  it('tells the reader to type the ISBN when decoding fails', async () => {
    render(
      <IsbnBarcodeFallback
        bookTitle="Mystery Spine"
        lookupIsbn={vi.fn()}
        onReplace={vi.fn()}
        onClose={vi.fn()}
        readBarcode={async () => {
          throw new Error('decoder failed');
        }}
      />,
    );
    expect(await screen.findByText('The barcode reader stopped. Type the ISBN.')).toBeInTheDocument();
  });
});