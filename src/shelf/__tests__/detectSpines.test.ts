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

  it('keeps the full height of one inset book beside empty shelf', () => {
    const image = solidImage(240, 180, [214, 198, 168]);
    fillRect(image, 16, 16, 70, 148, [168, 42, 48]);
    fillRect(image, 40, 60, 8, 50, [245, 245, 240]);
    const regions = detectSpineRegions(image);
    expect(regions).toHaveLength(1);
    expect(regions[0].height).toBeGreaterThan(120);
  });

  it('maps a shorter leaning book back to its original span', () => {
    const image = solidImage(320, 220, [214, 198, 168]);
    const slope = 0.3;
    for (let y = 20; y < 200; y++) {
      const shift = Math.round(slope * (y - 110));
      fillRect(image, 40 + shift, y, 70, 1, [168, 42, 48]);
      if (y >= 100) fillRect(image, 130 + shift, y, 62, 1, [36, 72, 168]);
    }
    const shorter = detectSpineRegions(image).find((region) => region.y >= 90 && region.height < 140);
    expect(shorter).toBeTruthy();
    expect(shorter!.x).toBeGreaterThanOrEqual(120);
    expect(shorter!.x + shorter!.width).toBeGreaterThan(200);
    expect(shorter!.x + shorter!.width).toBeLessThan(230);
  });

  it('keeps a single horizontal book that is wider than an upright spine', () => {
    const image = solidImage(320, 160, [214, 198, 168]);
    fillRect(image, 30, 40, 240, 48, [120, 48, 150]);
    const regions = detectSpineRegions(image);
    expect(regions).toHaveLength(1);
    expect(regions[0].width).toBeGreaterThan(180);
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

  it('keeps narrow matching books separate even when a wider neighbor is present', () => {
    const image = solidImage(400, 160, [32, 32, 32]);
    fillRect(image, 20, 20, 40, 120, [210, 200, 170]);
    fillRect(image, 72, 20, 40, 120, [210, 200, 170]);
    fillRect(image, 130, 20, 90, 120, [40, 80, 140]);
    expect(detectSpineRegions(image).map((region) => [region.x, region.width])).toEqual([
      [20, 40], [72, 40], [130, 90],
    ]);
  });

  it('keeps a thin book between narrower neighbors when a wider book is on the shelf', () => {
    const image = solidImage(400, 160, [245, 245, 245]);
    fillRect(image, 20, 20, 50, 120, [170, 42, 42]);
    fillRect(image, 70, 20, 28, 120, [36, 72, 168]);
    fillRect(image, 98, 20, 50, 120, [170, 42, 42]);
    fillRect(image, 170, 20, 100, 120, [40, 120, 50]);
    expect(detectSpineRegions(image).map((region) => [region.x, region.width])).toEqual([
      [20, 50], [70, 28], [98, 50], [170, 100],
    ]);
  });

  it('keeps same-colored books separate in a tight crop with no shelf margin', () => {
    const image = solidImage(360, 160, [170, 42, 42]);
    fillRect(image, 0, 0, 50, 160, [170, 42, 42]);
    fillRect(image, 62, 0, 70, 160, [210, 200, 170]);
    fillRect(image, 146, 0, 70, 160, [210, 200, 170]);
    fillRect(image, 228, 0, 70, 160, [36, 72, 168]);
    fillRect(image, 310, 0, 50, 160, [36, 130, 72]);
    const regions = detectSpineRegions(image);
    expect(regions.some((region) => region.x <= 62 && region.width >= 140)).toBe(false);
    expect(regions.filter((region) => region.x >= 60 && region.x < 220).length).toBeGreaterThanOrEqual(2);
  });

  it('rejoins a lettering-split spine even when it is the widest book in view', () => {
    const image = solidImage(320, 120, [42, 28, 18]);
    fillRect(image, 80, 12, 70, 96, [196, 154, 72]);
    fillRect(image, 108, 28, 16, 64, [48, 32, 16]);
    const regions = detectSpineRegions(image);
    expect(regions).toHaveLength(1);
    expect(regions[0].width).toBeGreaterThan(55);
  });

  it('keeps matching copies separate after a live frame is scaled down', () => {
    const image = solidImage(1280, 720, [32, 32, 32]);
    fillRect(image, 40, 40, 180, 640, [210, 200, 170]);
    fillRect(image, 224, 40, 180, 640, [210, 200, 170]);
    fillRect(image, 408, 40, 180, 640, [40, 80, 140]);
    const scale = 480 / 1280;
    const width = Math.round(1280 * scale);
    const height = Math.round(720 * scale);
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      const sy = (y + 0.5) * image.height / height - 0.5;
      const y0 = Math.max(0, Math.floor(sy));
      const y1 = Math.min(image.height - 1, y0 + 1);
      const fy = sy - y0;
      for (let x = 0; x < width; x++) {
        const sx = (x + 0.5) * image.width / width - 0.5;
        const x0 = Math.max(0, Math.floor(sx));
        const x1 = Math.min(image.width - 1, x0 + 1);
        const fx = sx - x0;
        for (let c = 0; c < 3; c++) {
          const i00 = (y0 * image.width + x0) * 4 + c;
          const i10 = (y0 * image.width + x1) * 4 + c;
          const i01 = (y1 * image.width + x0) * 4 + c;
          const i11 = (y1 * image.width + x1) * 4 + c;
          data[(y * width + x) * 4 + c] = image.data[i00] * (1 - fx) * (1 - fy)
            + image.data[i10] * fx * (1 - fy)
            + image.data[i01] * (1 - fx) * fy
            + image.data[i11] * fx * fy;
        }
        data[(y * width + x) * 4 + 3] = 255;
      }
    }
    expect(detectSpineRegions({ width, height, data })).toHaveLength(3);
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
