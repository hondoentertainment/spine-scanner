import { describe, expect, it } from 'vitest';
import { enhanceLiveOcrPixels, LIVE_OCR_MAX_EDGE, LIVE_OCR_MAX_PIXELS, liveOcrCropSize } from '../liveOcrEnhancement.ts';
import { fillRect, solidImage } from './imageFixture.ts';

const at = (data: Uint8ClampedArray, width: number, x: number, y: number) => data[(y * width + x) * 4];

describe('live OCR enhancement', () => {
  it('upscales narrow crops while bounding both edge and memory costs', () => {
    expect(liveOcrCropSize(30, 300)).toEqual({ width: 90, height: 900 });
    expect(liveOcrCropSize(80, 240)).toEqual({ width: 96, height: 288 });
    for (const [w, h] of [[3000, 4000], [180, 3000], [1, 3000], [800, 800]]) {
      const size = liveOcrCropSize(w, h);
      expect(size.width * size.height).toBeLessThanOrEqual(LIVE_OCR_MAX_PIXELS);
      expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(LIVE_OCR_MAX_EDGE);
      expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(1);
    }
  });

  it('stretches and inverts dim light lettering, ignoring isolated highlights', () => {
    const image = solidImage(100, 100, [30, 30, 30]);
    fillRect(image, 10, 10, 15, 80, [60, 60, 60]);
    fillRect(image, 10, 10, 2, 80, [45, 45, 45]);
    fillRect(image, 99, 99, 1, 1, [255, 255, 255]);
    const original = image.data.slice();
    const enhanced = enhanceLiveOcrPixels(image)!;
    expect(enhanced).not.toBeNull();
    expect(at(enhanced, 100, 0, 0)).toBe(255);
    expect(at(enhanced, 100, 20, 20)).toBeLessThan(30);
    expect(at(enhanced, 100, 10, 20)).toBeGreaterThan(100);
    expect(at(enhanced, 100, 10, 20)).toBeLessThan(180);
    expect(enhanced[3]).toBe(255);
    expect(image.data).toEqual(original);
  });

  it('preserves dark lettering polarity on a dim lighter background', () => {
    const image = solidImage(50, 50, [80, 80, 80]);
    fillRect(image, 8, 5, 8, 40, [40, 40, 40]);
    const enhanced = enhanceLiveOcrPixels(image)!;
    expect(at(enhanced, 50, 0, 0)).toBeGreaterThan(200);
    expect(at(enhanced, 50, 10, 20)).toBe(0);
  });

  it('does not amplify flat noise or replace clean high-contrast lettering', () => {
    const flat = solidImage(50, 50, [30, 30, 30]);
    fillRect(flat, 10, 10, 10, 20, [38, 38, 38]);
    expect(enhanceLiveOcrPixels(flat)).toBeNull();
    const clean = solidImage(50, 50, [245, 245, 245]);
    fillRect(clean, 10, 10, 10, 20, [10, 10, 10]);
    expect(enhanceLiveOcrPixels(clean)).toBeNull();
    expect(enhanceLiveOcrPixels({ width: 1, height: 1, data: new Uint8ClampedArray(3) })).toBeNull();
  });
});
