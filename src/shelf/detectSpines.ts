import type { RgbaImage, SpineRegion } from './types.ts';

/**
 * On-device shelf segmentation.
 *
 * Contrast-stretches the photo, finds shelf rows, then splits each row on
 * background gaps and robust median column color. Spine lettering is ignored
 * so a title does not shatter one book into several boxes. Same-color
 * neighbors are split on thin separator valleys. Horizontal stacks are
 * emitted as wide, short books.
 */

const ANALYSIS_MAX_WIDTH = 480;
const BACKGROUND_DISTANCE = 26;
const COLOR_SPLIT_DISTANCE = 32;
const SAME_COLOR_DISTANCE = 20;

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface Band {
  y: number;
  height: number;
}

interface UnscaledSpine {
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
}

const colorDistance = (a: RGB, b: RGB): number => {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
};

const pixelColor = (image: RgbaImage, x: number, y: number): RGB => {
  const i = (y * image.width + x) * 4;
  return { r: image.data[i] ?? 0, g: image.data[i + 1] ?? 0, b: image.data[i + 2] ?? 0 };
};

const luminance = (color: RGB): number => color.r * 0.299 + color.g * 0.587 + color.b * 0.114;

const mixColors = (a: RGB, aWeight: number, b: RGB, bWeight: number): RGB => {
  const total = aWeight + bWeight || 1;
  return {
    r: (a.r * aWeight + b.r * bWeight) / total,
    g: (a.g * aWeight + b.g * bWeight) / total,
    b: (a.b * aWeight + b.b * bWeight) / total,
  };
};

const median = (values: number[]): number => {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

const downscale = (image: RgbaImage, maxWidth: number): RgbaImage => {
  if (image.width <= maxWidth || image.width < 2 || image.height < 2) return image;
  const width = maxWidth;
  const height = Math.max(1, Math.round(image.height * (maxWidth / image.width)));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(image.height - 1, Math.floor((y * image.height) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(image.width - 1, Math.floor((x * image.width) / width));
      const si = (sy * image.width + sx) * 4;
      const di = (y * width + x) * 4;
      data[di] = image.data[si] ?? 0;
      data[di + 1] = image.data[si + 1] ?? 0;
      data[di + 2] = image.data[si + 2] ?? 0;
      data[di + 3] = 255;
    }
  }
  return { width, height, data };
};

const contrastStretch = (image: RgbaImage): RgbaImage => {
  let min = 255;
  let max = 0;
  for (let i = 0; i < image.data.length; i += 16) {
    const lum = (image.data[i] ?? 0) * 0.299 + (image.data[i + 1] ?? 0) * 0.587 + (image.data[i + 2] ?? 0) * 0.114;
    if (lum < min) min = lum;
    if (lum > max) max = lum;
  }
  if (max - min > 180) return image;
  const span = Math.max(1, max - min);
  const data = new Uint8ClampedArray(image.data.length);
  for (let i = 0; i < image.data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      data[i + c] = Math.max(0, Math.min(255, Math.round((((image.data[i + c] ?? 0) - min) * 255) / span)));
    }
    data[i + 3] = 255;
  }
  return { width: image.width, height: image.height, data };
};

const estimateBackground = (image: RgbaImage): RGB => {
  const samples: RGB[] = [];
  const edge = Math.max(1, Math.round(image.width * 0.03));
  for (let y = 0; y < image.height; y += Math.max(1, Math.floor(image.height / 24))) {
    for (let x = 0; x < edge; x++) samples.push(pixelColor(image, x, y));
    for (let x = image.width - edge; x < image.width; x++) samples.push(pixelColor(image, x, y));
  }
  return {
    r: median(samples.map((c) => c.r)),
    g: median(samples.map((c) => c.g)),
    b: median(samples.map((c) => c.b)),
  };
};

const columnMedian = (image: RgbaImage, x: number, y0: number, y1: number): RGB => {
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const step = Math.max(1, Math.floor((y1 - y0) / 28));
  for (let y = y0; y < y1; y += step) {
    const color = pixelColor(image, x, y);
    rs.push(color.r);
    gs.push(color.g);
    bs.push(color.b);
  }
  return { r: median(rs), g: median(gs), b: median(bs) };
};

const rowContentCount = (image: RgbaImage, y: number, background: RGB): number => {
  let count = 0;
  for (let x = 0; x < image.width; x++) {
    if (colorDistance(pixelColor(image, x, y), background) > BACKGROUND_DISTANCE) count++;
  }
  return count;
};

const closeShortHoles = (active: boolean[], maxHole: number): boolean[] => {
  const next = active.slice();
  let i = 0;
  while (i < next.length) {
    if (next[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < next.length && !next[j]) j++;
    if (i > 0 && j < next.length && j - i <= maxHole) {
      for (let k = i; k < j; k++) next[k] = true;
    }
    i = j;
  }
  return next;
};

const findShelfBands = (image: RgbaImage, background: RGB): Band[] => {
  const minContent = Math.max(6, Math.round(image.width * 0.06));
  const active = closeShortHoles(
    Array.from({ length: image.height }, (_, y) => rowContentCount(image, y, background) >= minContent),
    3,
  );
  const minBand = Math.max(10, Math.round(image.height * 0.08));
  const bands: Band[] = [];
  let y = 0;
  while (y < active.length) {
    if (!active[y]) {
      y++;
      continue;
    }
    let end = y;
    while (end < active.length && active[end]) end++;
    if (end - y >= minBand) bands.push({ y, height: end - y });
    y = end;
  }
  return bands;
};

const estimateTilt = (image: RgbaImage, band: Band, background: RGB): number => {
  const samples: Array<{ y: number; x: number }> = [];
  for (let y = band.y + 2; y < band.y + band.height - 2; y += Math.max(1, Math.floor(band.height / 16))) {
    for (let x = 0; x < image.width; x++) {
      if (colorDistance(pixelColor(image, x, y), background) > BACKGROUND_DISTANCE) {
        samples.push({ y, x });
        break;
      }
    }
  }
  if (samples.length < 4) return 0;
  const n = samples.length;
  const meanY = samples.reduce((sum, sample) => sum + sample.y, 0) / n;
  const meanX = samples.reduce((sum, sample) => sum + sample.x, 0) / n;
  let num = 0;
  let den = 0;
  for (const sample of samples) {
    num += (sample.y - meanY) * (sample.x - meanX);
    den += (sample.y - meanY) ** 2;
  }
  if (den < 1) return 0;
  const slope = num / den;
  const degrees = Math.atan(slope) * (180 / Math.PI);
  return Math.abs(degrees) < 3 || Math.abs(degrees) > 16 ? 0 : degrees;
};

const deskewBand = (image: RgbaImage, band: Band, tilt: number): { image: RgbaImage; band: Band } => {
  if (!tilt) return { image, band };
  const slope = Math.tan((tilt * Math.PI) / 180);
  const data = new Uint8ClampedArray(image.data);
  const mid = band.y + band.height / 2;
  for (let y = band.y; y < band.y + band.height; y++) {
    const shift = Math.round((y - mid) * slope);
    const row = new Uint8ClampedArray(image.width * 4);
    for (let x = 0; x < image.width; x++) {
      const sx = Math.max(0, Math.min(image.width - 1, x + shift));
      const si = (y * image.width + sx) * 4;
      const di = x * 4;
      row[di] = image.data[si] ?? 0;
      row[di + 1] = image.data[si + 1] ?? 0;
      row[di + 2] = image.data[si + 2] ?? 0;
      row[di + 3] = 255;
    }
    data.set(row, y * image.width * 4);
  }
  return { image: { width: image.width, height: image.height, data }, band };
};

const isBackgroundColumn = (color: RGB, background: RGB): boolean => (
  colorDistance(color, background) < BACKGROUND_DISTANCE
);

const separatorScore = (colors: RGB[], x: number, background: RGB): number => {
  const prev = colors[Math.max(0, x - 1)];
  const next = colors[Math.min(colors.length - 1, x + 1)];
  const here = colors[x];
  const bg = colorDistance(here, background);
  const neighbor = (colorDistance(prev, background) + colorDistance(next, background)) / 2;
  const valley = neighbor - bg;
  const lumHere = luminance(here);
  const lumNeighbor = (luminance(prev) + luminance(next)) / 2;
  return valley + Math.max(0, lumNeighbor - lumHere) * 0.35;
};

const splitWideSameColor = (
  colors: RGB[],
  start: number,
  end: number,
  background: RGB,
  minSpine: number,
): Array<{ start: number; end: number }> => {
  const width = end - start;
  if (width < minSpine * 1.7) return [{ start, end }];
  const cuts = [start];
  for (let x = start + minSpine; x < end - minSpine; x++) {
    if (separatorScore(colors, x, background) > 16) {
      const prev = cuts[cuts.length - 1];
      if (x - prev >= minSpine) cuts.push(x);
    }
  }
  cuts.push(end);
  if (cuts.length <= 2) return [{ start, end }];
  const parts: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    if (cuts[i + 1] - cuts[i] >= minSpine) parts.push({ start: cuts[i], end: cuts[i + 1] });
  }
  return parts.length > 0 ? parts : [{ start, end }];
};

const findHorizontalBooks = (image: RgbaImage, band: Band, background: RGB): UnscaledSpine[] => {
  const books: UnscaledSpine[] = [];
  const minH = Math.max(8, Math.round(image.height * 0.06));
  let y = band.y;
  while (y < band.y + band.height) {
    while (y < band.y + band.height && rowContentCount(image, y, background) < image.width * 0.2) y++;
    if (y >= band.y + band.height) break;
    let end = y;
    while (end < band.y + band.height && rowContentCount(image, end, background) >= image.width * 0.2) end++;
    if (end - y >= minH) {
      let x0 = image.width;
      let x1 = 0;
      for (let x = 0; x < image.width; x++) {
        const color = columnMedian(image, x, y, end);
        if (!isBackgroundColumn(color, background)) {
          if (x < x0) x0 = x;
          if (x + 1 > x1) x1 = x + 1;
        }
      }
      if (x1 - x0 >= image.width * 0.28) {
        books.push({
          x: x0,
          y,
          width: x1 - x0,
          height: end - y,
          confidence: 0.8,
        });
      }
    }
    y = Math.max(end, y + 1);
  }
  return books;
};

const countBandRuns = (image: RgbaImage, band: Band, background: RGB): number => {
  let runs = 0;
  let inRun = false;
  for (let x = 0; x < image.width; x++) {
    const content = !isBackgroundColumn(columnMedian(image, x, band.y, band.y + band.height), background);
    if (content && !inRun) {
      runs++;
      inRun = true;
    } else if (!content) {
      inRun = false;
    }
  }
  return runs;
};

const looksLikeHorizontalStack = (image: RgbaImage, band: Band, background: RGB): boolean => {
  if (band.height >= image.height * 0.38) return false;
  if (countBandRuns(image, band, background) !== 1) return false;
  let wideRows = 0;
  for (let y = band.y; y < band.y + band.height; y++) {
    if (rowContentCount(image, y, background) > image.width * 0.35) wideRows++;
  }
  return wideRows > band.height * 0.6;
};

const findSpinesInBand = (image: RgbaImage, band: Band, background: RGB): UnscaledSpine[] => {
  if (looksLikeHorizontalStack(image, band, background)) {
    const horizontal = findHorizontalBooks(image, band, background);
    if (horizontal.length >= 1) return horizontal;
  }

  const colors: RGB[] = [];
  for (let x = 0; x < image.width; x++) colors.push(columnMedian(image, x, band.y, band.y + band.height));

  const minSpine = Math.max(6, Math.round(image.width * 0.018));
  const maxSpine = Math.round(image.width * 0.72);
  const spines: UnscaledSpine[] = [];
  let x = 0;
  while (x < colors.length) {
    while (x < colors.length && isBackgroundColumn(colors[x], background)) x++;
    if (x >= colors.length) break;
    let end = x;
    let mean = colors[x];
    let count = 1;
    while (end < colors.length && !isBackgroundColumn(colors[end], background)) {
      if (end > x && colorDistance(colors[end], mean) > COLOR_SPLIT_DISTANCE) break;
      count += 1;
      mean = mixColors(mean, count - 1, colors[end], 1);
      end++;
    }
    const parts = colorDistance(mean, colors[x]) < SAME_COLOR_DISTANCE
      ? splitWideSameColor(colors, x, end, background, minSpine)
      : [{ start: x, end }];
    for (const part of parts) {
      const width = part.end - part.start;
      if (width < minSpine || width > maxSpine) continue;
      const slice = colors.slice(part.start, part.end);
      const avg = slice.reduce((acc, color) => mixColors(acc, 1, color, 1), slice[0]);
      if (isBackgroundColumn(avg, background)) continue;
      const greenish = avg.g > avg.r + 25 && avg.g > avg.b + 15;
      if (greenish && (band.height < image.height * 0.28 || width < minSpine * 1.6)) continue;
      if (width < minSpine * 1.15 && band.height < width * 2.2) continue;
      const contrast = colorDistance(avg, background);
      spines.push({
        x: part.start,
        y: band.y,
        width,
        height: band.height,
        confidence: Math.max(0.5, Math.min(0.94, 0.52 + contrast / 280)),
      });
    }
    x = Math.max(end, x + 1);
  }
  return spines;
};

const mergeAdjacentSpines = (
  spines: UnscaledSpine[],
  image: RgbaImage,
  background: RGB,
): UnscaledSpine[] => {
  if (spines.length < 2) return spines;
  const sorted = spines.slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const merged: UnscaledSpine[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const next = sorted[i];
    const sameRow = Math.abs(prev.y - next.y) <= 4 && Math.abs(prev.height - next.height) <= 8;
    const gap = next.x - (prev.x + prev.width);
    if (!sameRow || gap > 4) {
      merged.push({ ...next });
      continue;
    }
    const gapX = Math.min(image.width - 1, Math.max(0, prev.x + prev.width));
    const gapColor = columnMedian(image, gapX, prev.y, prev.y + prev.height);
    const prevColor = columnMedian(image, Math.min(image.width - 1, prev.x + Math.floor(prev.width / 2)), prev.y, prev.y + prev.height);
    const nextColor = columnMedian(image, Math.min(image.width - 1, next.x + Math.floor(next.width / 2)), next.y, next.y + next.height);
    const touching = gap <= 5 && !isBackgroundColumn(gapColor, background);
    const similar = colorDistance(prevColor, nextColor) < SAME_COLOR_DISTANCE + 8;
    if (touching && similar) {
      prev.width = next.x + next.width - prev.x;
      prev.confidence = Math.max(prev.confidence, next.confidence);
    } else {
      merged.push({ ...next });
    }
  }
  return merged;
};

const scaleRegion = (
  spine: UnscaledSpine,
  original: RgbaImage,
  analyzed: RgbaImage,
  id: string,
): SpineRegion => {
  const scaleX = original.width / analyzed.width;
  const scaleY = original.height / analyzed.height;
  const x = Math.max(0, Math.min(original.width - 1, Math.round(spine.x * scaleX)));
  const y = Math.max(0, Math.min(original.height - 1, Math.round(spine.y * scaleY)));
  const width = Math.max(1, Math.min(original.width - x, Math.round(spine.width * scaleX)));
  const height = Math.max(1, Math.min(original.height - y, Math.round(spine.height * scaleY)));
  return { id, x, y, width, height, confidence: spine.confidence };
};

export function detectSpineRegions(image: RgbaImage): SpineRegion[] {
  if (image.width < 8 || image.height < 8 || image.data.length < image.width * image.height * 4) return [];
  const stretched = contrastStretch(image);
  const analyzed = downscale(stretched, ANALYSIS_MAX_WIDTH);
  const background = estimateBackground(analyzed);
  const regions: SpineRegion[] = [];
  findShelfBands(analyzed, background).forEach((band, bandIndex) => {
    const tilt = estimateTilt(analyzed, band, background);
    const deskewed = deskewBand(analyzed, band, tilt);
    const slope = tilt ? Math.tan((tilt * Math.PI) / 180) : 0;
    const mid = band.y + band.height / 2;
    mergeAdjacentSpines(findSpinesInBand(deskewed.image, deskewed.band, background), deskewed.image, background).forEach((spine, index) => {
      const mapped = tilt
        ? {
          ...spine,
          x: Math.max(0, spine.x - Math.round((spine.y + spine.height / 2 - mid) * slope) - Math.round(Math.abs(slope) * spine.height / 2)),
          width: spine.width + Math.round(Math.abs(slope) * spine.height),
        }
        : spine;
      regions.push(scaleRegion(mapped, image, analyzed, `spine-${bandIndex + 1}-${index + 1}`));
    });
  });
  return regions;
}

/** Alias used by the shelf eval harness and live look. */
export function detectSpines(image: RgbaImage): SpineRegion[] {
  return detectSpineRegions(image);
}
