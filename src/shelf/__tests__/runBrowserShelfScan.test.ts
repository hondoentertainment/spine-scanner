import { describe, expect, it, vi } from 'vitest';
import { runBrowserShelfScan, recognizePhotoVariants } from '../runBrowserShelfScan.ts';
import type { RgbaImage } from '../types.ts';
import { shelfRowImage } from './imageFixture.ts';

describe('runBrowserShelfScan', () => {
  it('crops each detected spine, then returns review rows with those previews', async () => {
    const image = shelfRowImage();
    const crops: string[] = [];
    const items = await runBrowserShelfScan('data:image/jpeg;base64,shelf', {
      loadImage: async () => ({ width: image.width, height: image.height }) as HTMLImageElement,
      readPixels: () => image,
      crop: (_img, region) => {
        const url = `data:image/jpeg;base64,${region.id}`;
        crops.push(url);
        return url;
      },
      fetchVision: async () => null,
      decodeBarcode: async () => null,
      lookupByIsbn: async () => null,
      lookupByQuery: async () => null,
      recognizeText: async (cropUrl) => ({
        text: cropUrl.endsWith('spine-1-1')
          ? 'The Left Hand of Darkness\nby Ursula K. Le Guin\n9780441478125'
          : 'Plain spine',
        confidence: 80,
      }),
    });

    expect(crops.length).toBeGreaterThanOrEqual(3);
    expect(items[0]).toMatchObject({
      id: 'spine-1-1',
      title: 'The Left Hand of Darkness',
      isbn: '9780441478125',
      previewUrl: 'data:image/jpeg;base64,spine-1-1',
      decision: 'accept',
    });
    expect(items[1].previewUrl).toBe('data:image/jpeg;base64,spine-1-2');
  });

  it('does not look books up when the browser is offline and no lookup is injected', async () => {
    const image: RgbaImage = shelfRowImage();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const items = await runBrowserShelfScan('data:image/jpeg;base64,shelf', {
        loadImage: async () => ({ width: image.width, height: image.height }) as HTMLImageElement,
        readPixels: () => image,
        crop: () => 'data:image/jpeg;base64,crop',
        fetchVision: async () => null,
        decodeBarcode: async () => null,
        recognizeText: async () => ({ text: 'Dune\nFrank Herbert', confidence: 70 }),
      });
      expect(items[0].title).toBe('Dune');
      expect(items[0].metadataSource).toBe('manual');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
      fetchSpy.mockRestore();
    }
  });
  it('retries reverse-facing spines and stops once a strong identifier is found', async () => {
    const region = { id: 'spine-1-1', x: 0, y: 0, width: 20, height: 100, confidence: 0.9 };
    const read = vi.fn(async (url: string) => ({ text: url === 'counterclockwise' ? 'Kindred\nby Octavia Butler\n9780807083697' : '', confidence: url === 'counterclockwise' ? 99 : 0 }));
    const result = await recognizePhotoVariants('first', region, read, orientation => orientation);
    expect(result.text).toContain('9780807083697');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('marks contradictory print evidence across alternate orientations', async () => {
    const region = { id: 'spine-1-1', x: 0, y: 0, width: 20, height: 100, confidence: 0.9 };
    const result = await recognizePhotoVariants('first', region, async url => ({
      text: url === 'first' ? '9780306406157' : '9780807083697', confidence: url === 'first' ? 20 : 90,
    }), orientation => orientation);
    expect(result.conflictingIsbns).toBe(true);
  });

  it('combines a sole valid printed identifier with better title and author text from another orientation', async () => {
    const region = { id: 'spine-1-1', x: 0, y: 0, width: 20, height: 100, confidence: 0.9 };
    const result = await recognizePhotoVariants('first', region, async url => ({
      text: url === 'first' ? 'ISBN 9780306406157' : 'Title of Book\nby Avery North',
      confidence: url === 'first' ? 90 : 95,
    }), orientation => orientation);
    expect(result.text).toContain('Title of Book');
    expect(result.text).toContain('9780306406157');
    expect(result.conflictingIsbns).toBeUndefined();
  });

});
