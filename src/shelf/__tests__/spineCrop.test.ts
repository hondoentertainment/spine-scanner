import { describe, expect, it } from 'vitest';
import { cropRgba, defaultSpineRotation, prepareSpineCrop, rotateRgba } from '../spineCrop.ts';
import { fillRect, solidImage } from './imageFixture.ts';

describe('spine crop prep', () => {
  it('rotates a tall crop so vertical text becomes horizontal', () => {
    const image = solidImage(20, 40, [10, 10, 10]);
    fillRect(image, 8, 2, 4, 10, [240, 240, 240]);
    const rotated = rotateRgba(cropRgba(image, { x: 0, y: 0, width: 20, height: 40 }), 90);
    expect(rotated.width).toBe(40);
    expect(rotated.height).toBe(20);
    expect(defaultSpineRotation({ x: 0, y: 0, width: 20, height: 40 })).toBe(90);
  });

  it('upsamples a tiny crop for OCR', () => {
    const image = solidImage(12, 30, [20, 20, 80]);
    const prepared = prepareSpineCrop(image, { x: 0, y: 0, width: 12, height: 30 }, 90);
    expect(Math.min(prepared.image.width, prepared.image.height)).toBeGreaterThanOrEqual(12);
    expect(prepared.image.width).toBeGreaterThan(30);
  });
});
