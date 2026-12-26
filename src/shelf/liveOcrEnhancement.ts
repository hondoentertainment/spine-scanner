import type { RgbaImage } from './types.ts';

export const LIVE_OCR_MIN_SHORT_EDGE = 96;
export const LIVE_OCR_MAX_EDGE = 1280;
export const LIVE_OCR_MAX_PIXELS = 480_000;
const MAX_UPSCALE = 3;

/** Improve narrow text sampling without allowing a camera-sized allocation. */
export function liveOcrCropSize(width: number, height: number): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const wantedScale = Math.max(1, Math.min(MAX_UPSCALE, LIVE_OCR_MIN_SHORT_EDGE / Math.min(w, h)));
  const scale = Math.min(wantedScale, LIVE_OCR_MAX_EDGE / Math.max(w, h),
    Math.sqrt(LIVE_OCR_MAX_PIXELS / (w * h)));
  return { width: Math.max(1, Math.floor(w * scale)), height: Math.max(1, Math.floor(h * scale)) };
}

const percentile = (histogram: Uint32Array, size: number, fraction: number): number => {
  const rank = Math.max(1, Math.ceil(size * fraction));
  let cumulative = 0;
  for (let i = 0; i < histogram.length; i++) {
    cumulative += histogram[i];
    if (cumulative >= rank) return i;
  }
  return 255;
};

/**
 * Robust luminance stretch for dim/low-contrast text. Ignore rare saturated
 * pixels (e.g. highlights), cap gain, and invert only when there is evidence
 * of light lettering on a dark majority background. No hard thresholding:
 * preserve anti-aliased glyph edges. Flat crops and already well-lit,
 * high-contrast crops remain untouched.
 */
export function enhanceLiveOcrPixels(image: RgbaImage): Uint8ClampedArray | null {
  const size = image.width * image.height;
  if (!Number.isSafeInteger(size) || size <= 0 || size > LIVE_OCR_MAX_PIXELS || image.data.length !== size * 4) return null;
  const histogram = new Uint32Array(256);
  const luminance = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const offset = i * 4;
    const gray = Math.round(image.data[offset] * 0.299 + image.data[offset + 1] * 0.587 + image.data[offset + 2] * 0.114);
    luminance[i] = gray;
    histogram[gray]++;
  }
  const dark = percentile(histogram, size, 0.005);
  const bright = percentile(histogram, size, 0.995);
  const median = percentile(histogram, size, 0.5);
  const range = bright - dark;
  if (range < 12) return null;
  const invert = median < 105 && bright - median >= 2 * Math.max(1, median - dark);
  if (range >= 185 && !invert) return null;
  const gain = Math.min(8, 255 / range);
  const result = new Uint8ClampedArray(image.data.length);
  for (let i = 0; i < size; i++) {
    const stretched = Math.min(255, Math.max(0, (luminance[i] - dark) * gain));
    const gray = invert ? 255 - stretched : stretched;
    const offset = i * 4;
    result[offset] = gray;
    result[offset + 1] = gray;
    result[offset + 2] = gray;
    result[offset + 3] = image.data[offset + 3];
  }
  return result;
}
