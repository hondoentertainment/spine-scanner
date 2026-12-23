import { afterEach, describe, expect, it, vi } from 'vitest';
import { CoverPhotoError, compressCoverDataUrl, coverPhotoFromFile, isOwnCoverPhoto } from '../coverPhoto.ts';

describe('coverPhoto', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('recognizes a stored photograph as an own-copy cover', () => {
    expect(isOwnCoverPhoto('data:image/jpeg;base64,abc')).toBe(true);
    expect(isOwnCoverPhoto('https://covers.example/a.jpg')).toBe(false);
    expect(isOwnCoverPhoto('')).toBe(false);
  });

  it('rejects a file that is not an image', async () => {
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    await expect(coverPhotoFromFile(file)).rejects.toBeInstanceOf(CoverPhotoError);
  });

  it('compresses a photo into a JPEG data URL', async () => {
    class FakeImage {
      width = 1200;
      height = 1800;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);

    const drawImage = vi.fn();
    const fillRect = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage,
      fillRect,
      fillStyle: '',
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,cover');

    await expect(compressCoverDataUrl('data:image/png;base64,abc')).resolves.toBe('data:image/jpeg;base64,cover');
    expect(drawImage).toHaveBeenCalled();
  });
});
