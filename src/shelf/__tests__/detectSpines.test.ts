import { describe, expect, it } from 'vitest';
import { detectSpineRegions } from '../detectSpines.ts';
import { fillRect, shelfRowImage, solidImage } from './imageFixture.ts';

describe('detectSpineRegions', () => {
  it('finds each colored spine on one shelf', () => {
    const regions = detectSpineRegions(shelfRowImage());
    expect(regions.map((region) => region.x)).toEqual([10, 86, 162]);
    expect(regions.every((region) => region.width >= 60 && region.height > 40)).toBe(true);
    expect(regions.map((region) => region.id)).toEqual(['spine-1-1', 'spine-1-2', 'spine-1-3']);
  });

  it('keeps a title and byline inside each spine, including reversed contrast and short books', () => {
    const image = solidImage(480, 380, [32, 32, 32]);
    const bounds = [];
    for (let i = 0; i < 5; i++) {
      const x = 14 + i * 92;
      const y = i === 3 ? 210 : 20;
      const height = 360 - y;
      const pale = [246, 240, 210] as const;
      const dark = [17, 42, 94] as const;
      fillRect(image, x, y, 74, height, i % 2 ? [...dark] : [...pale]);
      for (let offset = 0; offset < height * .42; offset += 12) {
        const top = y + Math.floor(height * .25) + offset;
        fillRect(image, x + 14, top, 21, 7, i % 2 ? [...pale] : [...dark]);
        fillRect(image, x + 46, top, 14, 5, i % 2 ? [...pale] : [...dark]);
      }
      bounds.push([x, y, 74, height]);
    }
    expect(detectSpineRegions(image).map(({ x, y, width, height }) => [x, y, width, height])).toEqual(bounds);
  });

  it('splits two shelf rows into separate spines', () => {
    const image = solidImage(320, 180, [245, 245, 245]);
    fillRect(image, 10, 12, 70, 58, [170, 42, 42]);
    fillRect(image, 86, 12, 70, 58, [36, 72, 168]);
    fillRect(image, 162, 12, 70, 58, [36, 130, 72]);
    fillRect(image, 12, 108, 90, 56, [120, 48, 150]);
    fillRect(image, 112, 108, 90, 56, [200, 140, 40]);

    const regions = detectSpineRegions(image);
    expect(regions).toHaveLength(5);
    expect(regions.filter((region) => region.y < 90)).toHaveLength(3);
    expect(regions.filter((region) => region.y > 90)).toHaveLength(2);
  });

  it('retains thin spines across a wide shelf', () => {
    const image = solidImage(640, 180, [245, 245, 245]);
    for (let i = 0; i < 30; i++) {
      fillRect(image, 12 + i * 18, 20, 14, 130, i % 2 ? [36, 72, 168] : [170, 42, 42]);
    }
    expect(detectSpineRegions(image).map((region) => region.x)).toEqual(
      Array.from({ length: 30 }, (_, i) => 12 + i * 18),
    );
  });

  it('separates similar neighboring colors when there is a persistent seam', () => {
    const image = solidImage(240, 180, [245, 245, 245]);
    fillRect(image, 30, 20, 35, 140, [60, 80, 100]);
    fillRect(image, 65, 20, 35, 140, [77, 92, 106]);
    expect(detectSpineRegions(image).map((region) => [region.x, region.width])).toEqual([[30, 35], [65, 35]]);
  });

  it('separates many short rows even when wooden uprights run the full image height', () => {
    const image = solidImage(320, 730, [245, 245, 245]);
    fillRect(image, 0, 0, 8, 730, [90, 55, 30]);
    fillRect(image, 312, 0, 8, 730, [90, 55, 30]);
    for (let row = 0; row < 9; row++) {
      fillRect(image, 25, 10 + row * 80, 32, 44, [170, 42, 42]);
      fillRect(image, 62, 10 + row * 80, 28, 44, [36, 72, 168]);
      fillRect(image, 96, 10 + row * 80, 40, 44, [36, 130, 72]);
    }
    const regions = detectSpineRegions(image);
    expect(regions).toHaveLength(27);
    expect(new Set(regions.map((region) => region.rowIndex)).size).toBe(9);
    expect(regions.every((region) => region.x >= 25 && region.x < 150)).toBe(true);
  });

  it('trims blank headroom above shorter books without trimming the taller neighbor', () => {
    const image = solidImage(320, 180, [245, 245, 245]);
    fillRect(image, 20, 15, 50, 145, [55, 70, 120]);
    fillRect(image, 75, 75, 36, 85, [180, 40, 40]);
    fillRect(image, 116, 30, 44, 130, [30, 100, 50]);
    const regions = detectSpineRegions(image);
    expect(regions).toHaveLength(3);
    expect(regions.map(({ y, height }) => [y, height])).toEqual([[15, 145], [75, 85], [30, 130]]);
  });

  it('splits a horizontal stack inside a row with upright books', () => {
    const image = solidImage(320, 180, [245, 245, 245]);
    fillRect(image, 14, 20, 30, 140, [55, 70, 120]);
    fillRect(image, 55, 20, 180, 45, [180, 40, 40]);
    fillRect(image, 55, 65, 180, 50, [40, 130, 80]);
    fillRect(image, 55, 115, 180, 45, [75, 45, 195]);
    const stack = detectSpineRegions(image).filter((region) => region.x === 55);
    expect(stack.map(({ y, height }) => [y, height])).toEqual([[20, 45], [65, 50], [115, 45]]);
    expect(stack.every((region) => region.rowIndex === 1)).toBe(true);
  });

  it('marks clipped spines at camera edges for explicit review', () => {
    const image = solidImage(240, 160, [245, 245, 245]);
    fillRect(image, 0, 10, 25, 130, [180, 40, 40]);
    fillRect(image, 30, 10, 35, 130, [30, 80, 180]);
    const result = detectSpineRegions(image);
    expect(result.find((region) => region.x === 0)?.clipped).toBe(true);
    expect(result.find((region) => region.x === 30)?.clipped).toBe(false);
  });

  it('returns no spines for a blank photo', () => {
    expect(detectSpineRegions(solidImage(200, 80, [250, 250, 250]))).toEqual([]);
  });

  it('keeps a single book standing on a contrasting background', () => {
    const image = solidImage(240, 100, [245, 245, 245]);
    fillRect(image, 70, 10, 90, 80, [28, 90, 150]);
    const regions = detectSpineRegions(image);
    expect(regions).toHaveLength(1);
    expect(regions[0].x).toBeGreaterThan(50);
    expect(regions[0].width).toBeGreaterThan(70);
  });

  it('keeps three touching books separate when the middle book is full width', () => {
    const image = solidImage(320, 120, [245, 245, 245]);
    fillRect(image, 40, 12, 50, 96, [170, 42, 42]);
    fillRect(image, 90, 12, 50, 96, [36, 72, 168]);
    fillRect(image, 140, 12, 50, 96, [170, 42, 42]);
    expect(detectSpineRegions(image)).toHaveLength(3);
  });

  it('rejoins a spine that title lettering split into two same-colored halves', () => {
    const image = solidImage(320, 120, [42, 28, 18]);
    fillRect(image, 40, 12, 70, 96, [196, 154, 72]);
    fillRect(image, 68, 28, 16, 64, [48, 32, 16]);
    fillRect(image, 130, 12, 70, 96, [140, 32, 48]);
    const regions = detectSpineRegions(image);
    expect(regions).toHaveLength(2);
    expect(regions[0].width).toBeGreaterThan(55);
    expect(regions[1].x).toBeGreaterThan(regions[0].x + regions[0].width - 4);
  });

  it('keeps pale neighboring books separate across a shelf gap', () => {
    const image = solidImage(800, 640, [32, 32, 32]);
    const colors = [
      [255, 255, 234],
      [238, 238, 238],
      [255, 208, 192],
      [188, 224, 238],
      [176, 255, 221],
    ] as const;
    for (let i = 0; i < colors.length; i++) {
      fillRect(image, 28 + i * 152, 40, 126, 560, [...colors[i]]);
    }
    expect(detectSpineRegions(image).map((region) => [region.x, region.width])).toEqual([
      [28, 126], [180, 126], [332, 126], [484, 126], [636, 126],
    ]);
  });

  it('keeps matching series copies separate when shelf shows between them', () => {
    const image = solidImage(320, 140, [32, 32, 32]);
    fillRect(image, 30, 16, 70, 110, [210, 200, 170]);
    fillRect(image, 112, 16, 70, 110, [210, 200, 170]);
    fillRect(image, 194, 16, 70, 110, [40, 80, 140]);
    expect(detectSpineRegions(image).map((region) => [region.x, region.width])).toEqual([
      [30, 70], [112, 70], [194, 70],
    ]);
  });

  it('keeps a thin middle book instead of treating it as title lettering', () => {
    const image = solidImage(320, 120, [245, 245, 245]);
    fillRect(image, 40, 12, 50, 96, [170, 42, 42]);
    fillRect(image, 92, 12, 28, 96, [36, 72, 168]);
    fillRect(image, 122, 12, 50, 96, [170, 42, 42]);
    expect(detectSpineRegions(image).map((region) => [region.x, region.width])).toEqual([
      [40, 50], [92, 28], [122, 50],
    ]);
  });

  it('still finds spines after the analysis image is downscaled', () => {
    const image = solidImage(960, 220, [245, 245, 245]);
    fillRect(image, 30, 20, 210, 180, [170, 42, 42]);
    fillRect(image, 258, 20, 210, 180, [36, 72, 168]);
    fillRect(image, 486, 20, 210, 180, [36, 130, 72]);
    const regions = detectSpineRegions(image);
    expect(regions).toHaveLength(3);
    expect(regions[0].x).toBeLessThan(regions[1].x);
    expect(regions[1].x).toBeLessThan(regions[2].x);
  });
  it('preserves full-height edge books in a tightly framed single row', () => {
    const image = solidImage(320, 180, [245, 245, 245]);
    fillRect(image, 0, 0, 20, 180, [180, 40, 40]);
    fillRect(image, 24, 0, 28, 180, [30, 80, 180]);
    fillRect(image, 56, 6, 35, 160, [30, 130, 80]);
    const regions = detectSpineRegions(image);
    expect(regions.find(region => region.x === 0)).toMatchObject({ clipped: true, width: 20 });
  });

});
