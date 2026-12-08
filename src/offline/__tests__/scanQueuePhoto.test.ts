import { describe, expect, it, vi } from 'vitest';
import { blobFromDataUrl, photoBlobForQueue, shrinkPhotoBlob } from '../scanQueuePhoto.ts';

const TINY = 'data:image/jpeg;base64,aGVsbG8=';

describe('scan queue photos', () => {
  it('decodes a small data URL into a blob', () => {
    const blob = blobFromDataUrl(TINY);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob?.type).toBe('image/jpeg');
    expect(blob?.size).toBe(5);
  });

  it('decodes a plain data URL and rejects a broken one', () => {
    const blob = blobFromDataUrl('data:text/plain,hello%20spine');
    expect(blob?.type).toBe('text/plain');
    expect(blob?.size).toBe('hello spine'.length);
    expect(blobFromDataUrl('not a data url')).toBeNull();
    expect(blobFromDataUrl('data:image/jpeg;base64,%%%')).toBeNull();
  });

  it('keeps a small photo and drops one that cannot shrink under the cap', async () => {
    await expect(photoBlobForQueue(TINY)).resolves.toBeInstanceOf(Blob);
    await expect(photoBlobForQueue(undefined)).resolves.toBeUndefined();

    vi.stubGlobal('Image', class {
      onerror: (() => void) | null = null;
      set src(_value: string) {
        this.onerror?.();
      }
    });
    await expect(photoBlobForQueue(TINY, 1)).resolves.toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('returns null when the canvas cannot be drawn', async () => {
    vi.stubGlobal('Image', class {
      onload: (() => void) | null = null;
      width = 4000;
      height = 10;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    });
    await expect(shrinkPhotoBlob(new Blob(['frame'], { type: 'image/jpeg' }))).resolves.toBeNull();
    vi.unstubAllGlobals();
  });
});
