import { describe, expect, it } from 'vitest';
import {
  boxAroundTap,
  boxToPercent,
  createMissedSpineItem,
  isUsableBox,
  nextMissedSpineId,
  photoPointFromEvent,
} from '../overlayLayout.ts';
import type { ShelfReviewItem } from '../types.ts';

const photo = { width: 320, height: 100 };

describe('overlayLayout', () => {
  it('accepts a finite positive box and rejects missing geometry', () => {
    expect(isUsableBox({ x: 10, y: 8, width: 70, height: 84 }, photo)).toBe(true);
    expect(isUsableBox(undefined, photo)).toBe(false);
    expect(isUsableBox({ x: 10, y: 8, width: 0, height: 84 }, photo)).toBe(false);
  });

  it('maps a pixel box onto the photo as percentages', () => {
    expect(boxToPercent({ x: 32, y: 10, width: 64, height: 80 }, photo)).toEqual({
      left: 10,
      top: 10,
      width: 20,
      height: 80,
    });
  });

  it('converts a tap on the rendered photo back to source pixels', () => {
    expect(photoPointFromEvent(
      { clientX: 160, clientY: 50 },
      { left: 0, top: 0, width: 320, height: 100 },
      photo,
    )).toEqual({ x: 160, y: 50 });
  });

  it('sizes a missed-spine box from the nearest detection', () => {
    const box = boxAroundTap(200, 40, photo, [{ x: 10, y: 8, width: 70, height: 84 }]);
    expect(box.width).toBe(70);
    expect(box.height).toBe(84);
    expect(box.y).toBe(8);
    expect(box.x).toBe(165);
  });

  it('creates a numbered missed-spine row that stays editable', () => {
    const existing = [{ id: 'missed-1' }] as ShelfReviewItem[];
    expect(nextMissedSpineId(existing)).toBe('missed-2');
    const item = createMissedSpineItem([], { x: 20, y: 8, width: 40, height: 80 });
    expect(item).toMatchObject({
      id: 'missed-1',
      title: '',
      decision: 'accept',
      detectionMethod: 'manual',
      needsReview: true,
      box: { x: 20, y: 8, width: 40, height: 80 },
    });
  });
});
