import type { RgbaImage, SpineRegion } from './types.ts';

/**
 * On-device shelf segmentation.
 *
 * Downscales the photo, splits horizontal bands where a row of books is
 * separated by empty shelf, then splits each band into spines wherever the
 * column color changes. Flat regions that match the photo's left and right
 * border are treated as background, not books.
 *
 * This is a free/offline fallback. Similar-colored spines and white books
 * without visible text are a known limit; an optional vision endpoint can
 * fill those in when configured.
 */

const ANALYSIS_MAX_WIDTH = 768;
const ANALYSIS_MAX_HEIGHT = 1024;
const ROW_EDGE_DISTANCE = 24;
const MIN_ROW_EDGES = 2;
const COLOR_SPLIT_DISTANCE = 28;
const SAME_COLOR_DISTANCE = 18;
const BACKGROUND_DISTANCE = 22;
const TEXT_STDDEV = 14;

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface ColorRun {
  start: number;
  end: number;
  color: RGB;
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

const downscale = (image: RgbaImage, maxWidth: number): RgbaImage => {
  if (image.width < 2 || image.height < 2) return image;
  const scale = Math.min(1, maxWidth / image.width, ANALYSIS_MAX_HEIGHT / image.height);
  if (scale === 1) return image;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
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

const rowEdgeCount = (image: RgbaImage, y: number, ignored: ReadonlySet<number>): number => {
  let count = 0;
  for (let x = 0; x < image.width - 1; x++) {
    if (!ignored.has(x) && colorDistance(pixelColor(image, x, y), pixelColor(image, x + 1, y)) > ROW_EDGE_DISTANCE) {
      count++;
    }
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

/** Outer uprights can create two vertical edges even in every empty shelf gap. */
function persistentOuterEdges(image: RgbaImage): Set<number> {
  const edges = new Set<number>();
  const margin = Math.max(2, Math.round(image.width * 0.12));
  const stride = Math.max(1, Math.floor(image.height / 100));
  for (let x = 0; x < image.width - 1; x++) {
    if (x >= margin && x < image.width - margin) continue;
    let count = 0, total = 0;
    for (let y = 0; y < image.height; y += stride) {
      total++;
      if (colorDistance(pixelColor(image, x, y), pixelColor(image, x + 1, y)) > ROW_EDGE_DISTANCE) count++;
    }
    if (total && count / total >= 0.9) edges.add(x);
  }
  return edges;
}

const bandsFromEdges = (image: RgbaImage, ignored: ReadonlySet<number>): Band[] => {
  const active = closeShortHoles(
    Array.from({ length: image.height }, (_, y) => rowEdgeCount(image, y, ignored) >= MIN_ROW_EDGES),
    2,
  );
  // A tall multi-shelf photo can have many legitimate shallow rows.
  const minBand = Math.max(10, Math.min(28, Math.round(image.height * 0.035)));
  const bands: Band[] = [];
  let y = 0;
  while (y < active.length) {
    if (!active[y]) { y++; continue; }
    let end = y;
    while (end < active.length && active[end]) end++;
    if (end - y >= minBand) bands.push({ y, height: end - y });
    y = end;
  }
  return bands;
};

const findShelfBands = (image: RgbaImage, ignored: ReadonlySet<number>): Band[] => {
  const leftRail = [...ignored].some((x) => x < image.width * 0.12);
  const rightRail = [...ignored].some((x) => x >= image.width * 0.88);
  // A book inset from one border is not a shelf upright. Ignore rails only
  // when both sides of the frame have a persistent outer edge.
  const rails = leftRail && rightRail ? ignored : new Set<number>();
  const bands = bandsFromEdges(image, rails);
  // Do not discard a valid tight crop just because its edge books occupy most of the height.
  return bands.length ? bands : bandsFromEdges(image, new Set());
};

/** Average colors turn vertical title strokes into false book boundaries.
 * Use the median of sampled pixels so isolated ink does not split the spine.
 * Exclude headroom only when a uniform gap supports a shorter book. */
const columnColors = (image: RgbaImage, band: Band, gap: RGB | null): RGB[] => {
  const colors: RGB[] = [];
  const step = Math.max(1, Math.ceil(band.height / 31));
  for (let x = 0; x < image.width; x++) {
    const samples: RGB[] = [];
    for (let y = band.y; y < band.y + band.height; y += step) {
      samples.push(pixelColor(image, x, y));
    }
    let start = 0;
    if (gap) {
      while (start < samples.length && colorDistance(samples[start], gap) < BACKGROUND_DISTANCE) start++;
      if (samples.length - start < samples.length * 0.35) start = 0;
    }
    colors.push(medianEdgeColor(start ? samples.slice(start) : samples));
  }
  return colors;
};

const splitColorRuns = (colors: RGB[]): ColorRun[] => {
  if (colors.length === 0) return [];
  const runs: ColorRun[] = [];
  let start = 0;
  let mean = colors[0];
  let count = 1;
  for (let x = 1; x < colors.length; x++) {
    if (colorDistance(colors[x], mean) > COLOR_SPLIT_DISTANCE) {
      runs.push({ start, end: x, color: mean });
      start = x;
      mean = colors[x];
      count = 1;
      continue;
    }
    count += 1;
    mean = mixColors(mean, count - 1, colors[x], 1);
  }
  runs.push({ start, end: colors.length, color: mean });
  return mergeSimilarRuns(runs);
};

const mergeSimilarRuns = (runs: ColorRun[]): ColorRun[] => {
  if (runs.length === 0) return [];
  const merged: ColorRun[] = [{ ...runs[0] }];
  for (let i = 1; i < runs.length; i++) {
    const prev = merged[merged.length - 1];
    const run = runs[i];
    if (colorDistance(prev.color, run.color) < SAME_COLOR_DISTANCE) {
      const prevWidth = prev.end - prev.start;
      const runWidth = run.end - run.start;
      prev.color = mixColors(prev.color, prevWidth, run.color, runWidth);
      prev.end = run.end;
    } else {
      merged.push({ ...run });
    }
  }
  return merged;
};

const medianEdgeColor = (colors: RGB[]): RGB => {
  const median = (channel: keyof RGB) => colors.map((color) => color[channel]).sort((a, b) => a - b)[Math.floor(colors.length / 2)];
  return { r: median('r'), g: median('g'), b: median('b') };
};

const borderBackground = (colors: RGB[]): RGB | null => {
  const edge = Math.max(1, Math.round(colors.length * 0.02));
  // A thin spine just inside the border should not contaminate the background estimate.
  const left = medianEdgeColor(colors.slice(0, edge));
  const right = medianEdgeColor(colors.slice(-edge));
  if (colorDistance(left, right) > BACKGROUND_DISTANCE) return null;
  return mixColors(left, 1, right, 1);
};

/** A uniform gap above/below the books is better background evidence than
 * same-colored books or wooden uprights at both image borders. */
function gapBackground(image: RgbaImage, band: Band): RGB | null {
  const sample = (y: number): RGB | null => {
    if (y < 0 || y >= image.height) return null;
    const colors: RGB[] = [];
    for (let x = Math.floor(image.width * 0.15); x < image.width * 0.85; x += Math.max(1, Math.floor(image.width / 40))) {
      colors.push(pixelColor(image, x, y));
    }
    if (!colors.length) return null;
    const middle = medianEdgeColor(colors);
    return colors.filter((color) => colorDistance(color, middle) < BACKGROUND_DISTANCE).length / colors.length >= 0.88 ? middle : null;
  };
  const upper = sample(band.y - 1);
  const lower = sample(band.y + band.height);
  return upper && lower && colorDistance(upper, lower) < BACKGROUND_DISTANCE ? mixColors(upper, 1, lower, 1) : null;
}

/** Trim blank headroom from shorter books when we have defensible background evidence. */
function trimToBookHeight(image: RgbaImage, band: Band, run: ColorRun, background: RGB | null): Band {
  if (!background || colorDistance(run.color, background) < 32) return band;
  const margin = Math.floor((run.end - run.start) * 0.2);
  const x0 = run.start + margin;
  const x1 = Math.max(x0 + 1, run.end - margin);
  const rowIsBook = (y: number): boolean => {
    let contrast = 0, n = 0;
    for (let x = x0; x < x1; x += Math.max(1, Math.floor((x1 - x0) / 9))) {
      n++;
      if (colorDistance(pixelColor(image, x, y), background) >= 24) contrast++;
    }
    return contrast / n >= 0.55;
  };
  let top = band.y, bottom = band.y + band.height;
  while (top < bottom && !rowIsBook(top)) top++;
  while (bottom > top && !rowIsBook(bottom - 1)) bottom--;
  return bottom - top >= Math.max(8, band.height * 0.35) ? { y: top, height: bottom - top } : band;
}

/** Wide groups can contain a stack of books rather than a single upright
 * spine. Split only if multiple strong horizontal seams create plausible slices.
 * A shelf plank or isolated title artwork stays a single uncertain detection. */
function horizontalSlices(image: RgbaImage, band: Band, run: ColorRun): Band[] {
  const width = run.end - run.start;
  if (width < band.height * 1.1 || band.height < 20 || run.start < 2 || run.end > image.width - 2) return [];
  const minHeight = Math.max(6, Math.round(band.height * 0.06));
  const slices: Band[] = [];
  let start = band.y;
  const step = Math.max(1, Math.floor(width / 30));
  for (let y = band.y + minHeight; y <= band.y + band.height - minHeight; y++) {
    if (y - start < minHeight) continue;
    let hits = 0, total = 0;
    for (let x = run.start + 2; x < run.end - 2; x += step) {
      total++;
      if (colorDistance(pixelColor(image, x, y - 1), pixelColor(image, x, y)) >= COLOR_SPLIT_DISTANCE) hits++;
    }
    if (total && hits / total >= 0.78) {
      slices.push({ y: start, height: y - start });
      start = y;
    }
  }
  slices.push({ y: start, height: band.y + band.height - start });
  return slices.length > 1 && slices.every((slice) => width / slice.height >= 1.5) ? slices : [];
}

const segmentStddev = (image: RgbaImage, x0: number, x1: number, y: number): number => {
  const values: number[] = [];
  const safeY = Math.max(0, Math.min(image.height - 1, y));
  for (let x = x0; x < x1; x++) {
    values.push(luminance(pixelColor(image, x, safeY)));
  }
  if (values.length === 0) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
};

/** A long vertical contrast seam can separate similarly colored spines.
 * Require support along most of the book height so isolated lettering is not a boundary. */
function splitAtVerticalSeams(image: RgbaImage, band: Band, runs: ColorRun[], minWidth: number): ColorRun[] {
  const result: ColorRun[] = [];
  const top = band.y + Math.floor(band.height * 0.12);
  const bottom = band.y + Math.floor(band.height * 0.88);
  const step = Math.max(1, Math.floor((bottom - top) / 28));
  for (const run of runs) {
    let start = run.start;
    for (let x = run.start + minWidth; x <= run.end - minWidth; x++) {
      if (x - start < minWidth) continue;
      let support = 0;
      let samples = 0;
      for (let y = top; y < bottom; y += step) {
        samples++;
        if (colorDistance(pixelColor(image, x - 1, y), pixelColor(image, x, y)) >= 20) support++;
      }
      if (samples && support / samples >= 0.76) {
        result.push({ ...run, start, end: x });
        start = x;
        x += Math.max(0, minWidth - 2);
      }
    }
    result.push({ ...run, start });
  }
  return result;
}

const columnAlignment = (image: RgbaImage, band: Band): number => {
  let score = 0;
  const step = Math.max(1, Math.floor(band.height / 24));
  for (let x = 1; x < image.width - 1; x++) {
    let same = 0;
    let samples = 0;
    const top = pixelColor(image, x, band.y + Math.floor(band.height * 0.2));
    for (let y = band.y; y < band.y + band.height; y += step) {
      samples++;
      if (colorDistance(pixelColor(image, x, y), top) < SAME_COLOR_DISTANCE) same++;
    }
    score += samples ? same / samples : 0;
  }
  return score;
};

const estimateBandSlope = (image: RgbaImage, band: Band): number => {
  if (band.height < 24) return 0;
  const upright = columnAlignment(image, band);
  let bestSlope = 0;
  let bestScore = upright;
  for (let slope = -0.36; slope <= 0.36; slope += 0.03) {
    if (Math.abs(slope) < 0.05) continue;
    const score = columnAlignment(deskewBand(image, band, slope), band);
    if (score > bestScore + image.width * 0.01) {
      bestScore = score;
      bestSlope = slope;
    }
  }
  return bestSlope;
};

const deskewBand = (image: RgbaImage, band: Band, slope: number): RgbaImage => {
  const data = new Uint8ClampedArray(image.data);
  const mid = band.y + band.height / 2;
  for (let y = band.y; y < band.y + band.height; y++) {
    const shift = Math.round(slope * (y - mid));
    for (let x = 0; x < image.width; x++) {
      const srcX = Math.max(0, Math.min(image.width - 1, x + shift));
      const di = (y * image.width + x) * 4;
      const si = (y * image.width + srcX) * 4;
      data[di] = image.data[si] ?? 0;
      data[di + 1] = image.data[si + 1] ?? 0;
      data[di + 2] = image.data[si + 2] ?? 0;
      data[di + 3] = image.data[si + 3] ?? 255;
    }
  }
  return { width: image.width, height: image.height, data };
};

const findSpinesInBand = (image: RgbaImage, band: Band, rails: ReadonlySet<number>, allowDeskew = true): UnscaledSpine[] => {
  const slope = allowDeskew ? estimateBandSlope(image, band) : 0;
  if (slope !== 0) {
    const deskewed = deskewBand(image, band, slope);
    const mid = band.y + band.height / 2;
    // A single-row caller leaves rails empty so a clipped edge book stays a book.
    const nextRails = rails.size === 0 ? rails : persistentOuterEdges(deskewed);
    return findSpinesInBand(deskewed, band, nextRails, false).map((spine) => {
      const topShift = Math.round(slope * (spine.y - mid));
      const bottomShift = Math.round(slope * (spine.y + spine.height - mid));
      // Deskew reads original pixels at x + shift, so restore by adding that shift.
      const left = spine.x + Math.min(topShift, bottomShift);
      const right = spine.x + spine.width + Math.max(topShift, bottomShift);
      const x = Math.max(0, left);
      return { ...spine, x, width: Math.max(1, Math.min(image.width, right) - x) };
    });
  }
  const gap = gapBackground(image, band);
  const colors = columnColors(image, band, gap);
  // A fixed 2.8% image-width minimum discarded thin books in wide shelves.
  const minSpine = Math.max(5, Math.round(image.width * 0.009));
  const runs = splitAtVerticalSeams(image, band, splitColorRuns(colors), minSpine);
  const maxSpine = Math.round(image.width * 0.62);
  const background = gap ?? borderBackground(colors);
  const spines: UnscaledSpine[] = [];

  for (const run of runs) {
    const width = run.end - run.start;
    if (width < minSpine) continue;
    // Exclude structural uprights at the frame edges; never treat them as books.
    if ((run.start === 0 && rails.has(run.end - 1)) || (run.end === image.width && rails.has(run.start - 1))) continue;
    const textured = [0.2, 0.35, 0.5, 0.65, 0.8].some((fraction) =>
      segmentStddev(image, run.start, run.end, band.y + Math.floor(band.height * fraction)) >= TEXT_STDDEV);
    if (background && colorDistance(run.color, background) < BACKGROUND_DISTANCE && !textured) continue;
    const contrast = background ? colorDistance(run.color, background) : 48;
    const tightBand = trimToBookHeight(image, band, run, background);
    const horizontal = horizontalSlices(image, tightBand, run);
    const flatBook = width / Math.max(1, tightBand.height) >= 1.6
      && run.start >= 2 && run.end <= image.width - 2;
    // A single horizontal volume is wider than an upright spine. Keep it
    // when the band itself is that book, not only when seams split a stack.
    if (width > maxSpine && !horizontal.length && !flatBook) continue;
    for (const slice of horizontal.length ? horizontal : [tightBand]) {
      spines.push({
        x: run.start, y: slice.y, width, height: slice.height,
        confidence: Math.max(0.5, Math.min(horizontal.length ? 0.8 : 0.92, 0.5 + contrast / 320)),
      });
    }
  }
  return mergeSandwichedLettering(
    mergeGappedLettering(spines, colors, maxSpine, image),
    colors,
    maxSpine,
    image,
  );
};

const spineColor = (spine: UnscaledSpine, colors: RGB[]): RGB | null => {
  const start = Math.max(0, spine.x);
  const end = Math.min(colors.length, spine.x + spine.width);
  if (end <= start) return null;
  let r = 0;
  let g = 0;
  let b = 0;
  for (let x = start; x < end; x++) {
    r += colors[x]?.r ?? 0;
    g += colors[x]?.g ?? 0;
    b += colors[x]?.b ?? 0;
  }
  const n = end - start;
  return { r: r / n, g: g / n, b: b / n };
};

const similarSpineColor = (a: UnscaledSpine, b: UnscaledSpine, colors: RGB[]): boolean => {
  const left = spineColor(a, colors);
  const right = spineColor(b, colors);
  return Boolean(left && right && colorDistance(left, right) < SAME_COLOR_DISTANCE + 10);
};

const sameSlice = (a: UnscaledSpine, b: UnscaledSpine): boolean => (
  a.y === b.y && a.height === b.height
);

/** Title ink that does not cover the whole spine leaves cloth above and below.
 * A shelf gap, a thin neighboring book, or a scaled separator does not. */
const bandLooksLikeLettering = (
  image: RgbaImage,
  spine: UnscaledSpine,
  x: number,
  width: number,
  left: RGB | null,
  right: RGB | null,
): boolean => {
  if (!left || !right || width <= 0) return false;
  let cloth = 0;
  let samples = 0;
  const step = Math.max(1, Math.floor(spine.height / 24));
  const x0 = Math.max(0, x);
  const x1 = Math.min(image.width, x + width);
  for (let y = spine.y; y < spine.y + spine.height; y += step) {
    for (let gx = x0; gx < x1; gx++) {
      const pixel = pixelColor(image, gx, y);
      samples++;
      if (colorDistance(pixel, left) < SAME_COLOR_DISTANCE + 10 || colorDistance(pixel, right) < SAME_COLOR_DISTANCE + 10) {
        cloth++;
      }
    }
  }
  return samples > 0 && cloth / samples >= 0.18;
};

/** Rejoin same-colored halves when title ink left a contrasting gap between them.
 * Touching neighbors stay separate so a persistent seam is not undone. */
const mergeGappedLettering = (
  spines: UnscaledSpine[],
  colors: RGB[],
  maxSpine: number,
  image: RgbaImage,
): UnscaledSpine[] => {
  if (spines.length < 2) return spines;
  const sorted = spines.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const merged: UnscaledSpine[] = [];
  for (const spine of sorted) {
    const prev = merged[merged.length - 1];
    if (!prev) {
      merged.push({ ...spine });
      continue;
    }
    const gap = spine.x - (prev.x + prev.width);
    const combined = spine.x + spine.width - prev.x;
    const close = gap > 0 && gap <= Math.max(8, Math.round(Math.min(prev.width, spine.width) * 0.7));
    const gapSpine = { x: prev.x + prev.width, y: prev.y, width: gap, height: prev.height, confidence: prev.confidence };
    const gapContrasts = gap > 0 && !similarSpineColor(gapSpine, prev, colors) && !similarSpineColor(gapSpine, spine, colors);
    const letteringGap = bandLooksLikeLettering(
      image,
      prev,
      prev.x + prev.width,
      gap,
      spineColor(prev, colors),
      spineColor(spine, colors),
    );
    if (
      sameSlice(prev, spine)
      && similarSpineColor(prev, spine, colors)
      && close
      && gapContrasts
      && combined <= maxSpine
      && letteringGap
    ) {
      prev.width = combined;
      prev.confidence = Math.max(prev.confidence, spine.confidence);
    } else {
      merged.push({ ...spine });
    }
  }
  return merged;
};

/** Rejoin cloth / title-stripe / cloth when the stripe is the lettering on one spine. */
const mergeSandwichedLettering = (
  spines: UnscaledSpine[],
  colors: RGB[],
  maxSpine: number,
  image: RgbaImage,
): UnscaledSpine[] => {
  if (spines.length < 3) return spines;
  const merged: UnscaledSpine[] = [];
  for (let i = 0; i < spines.length; i++) {
    const left = spines[i];
    const stripe = spines[i + 1];
    const right = spines[i + 2];
    if (left && stripe && right) {
      const touching = sameSlice(left, stripe) && sameSlice(stripe, right)
        && stripe.x - (left.x + left.width) <= 2
        && right.x - (stripe.x + stripe.width) <= 2;
      const combined = right.x + right.width - left.x;
      const stripeNarrow = stripe.width <= Math.min(left.width, right.width) * 0.65;
      const stripeContrasts = !similarSpineColor(stripe, left, colors)
        && !similarSpineColor(stripe, right, colors);
      const letteringStripe = bandLooksLikeLettering(
        image,
        stripe,
        stripe.x,
        stripe.width,
        spineColor(left, colors),
        spineColor(right, colors),
      );
      if (
        touching
        && stripeNarrow
        && stripeContrasts
        && combined <= maxSpine
        && similarSpineColor(left, right, colors)
        && letteringStripe
      ) {
        merged.push({
          ...left,
          width: combined,
          confidence: Math.max(left.confidence, stripe.confidence, right.confidence),
        });
        i += 2;
        continue;
      }
    }
    merged.push({ ...left });
  }
  return merged;
};

const scaleRegion = (
  spine: UnscaledSpine,
  original: RgbaImage,
  analyzed: RgbaImage,
  id: string,
  rowIndex: number,
): SpineRegion => {
  const scaleX = original.width / analyzed.width;
  const scaleY = original.height / analyzed.height;
  const x = Math.max(0, Math.min(original.width - 1, Math.round(spine.x * scaleX)));
  const y = Math.max(0, Math.min(original.height - 1, Math.round(spine.y * scaleY)));
  const width = Math.max(1, Math.min(original.width - x, Math.round(spine.width * scaleX)));
  const height = Math.max(1, Math.min(original.height - y, Math.round(spine.height * scaleY)));
  return { id, x, y, width, height, confidence: spine.confidence, rowIndex,
    clipped: x === 0 || y === 0 || x + width >= original.width || y + height >= original.height };
};

export function detectSpineRegions(image: RgbaImage): SpineRegion[] {
  if (image.width < 8 || image.height < 8 || image.data.length < image.width * image.height * 4) return [];
  const analyzed = downscale(image, ANALYSIS_MAX_WIDTH);
  const regions: SpineRegion[] = [];
  const rails = persistentOuterEdges(analyzed);
  const bands = findShelfBands(analyzed, rails);
  // Persistent outer edges alone cannot distinguish shelves from a clipped
  // book in a tight one-row camera view. Only use rail exclusion when
  // distinct rows and inter-row gaps establish structural continuity.
  const structuralRails = bands.length > 1 ? rails : new Set<number>();
  bands.forEach((band, bandIndex) => {
    findSpinesInBand(analyzed, band, structuralRails).forEach((spine, index) => {
      regions.push(scaleRegion(spine, image, analyzed, `spine-${bandIndex + 1}-${index + 1}`, bandIndex + 1));
    });
  });
  return regions;
}
