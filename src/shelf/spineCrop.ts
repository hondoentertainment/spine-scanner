import type { RgbaImage, SpineBox } from './types.ts';

export interface PreparedSpineCrop {
  image: RgbaImage;
  rotated: 0 | 90 | 270;
}

const copyPixel = (
  src: RgbaImage,
  sx: number,
  sy: number,
  dest: Uint8ClampedArray,
  di: number,
): void => {
  const si = (sy * src.width + sx) * 4;
  dest[di] = src.data[si] ?? 0;
  dest[di + 1] = src.data[si + 1] ?? 0;
  dest[di + 2] = src.data[si + 2] ?? 0;
  dest[di + 3] = 255;
};

export function cropRgba(image: RgbaImage, box: SpineBox): RgbaImage {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const width = Math.max(1, Math.min(image.width - x0, Math.round(box.width)));
  const height = Math.max(1, Math.min(image.height - y0, Math.round(box.height)));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      copyPixel(image, x0 + x, y0 + y, data, (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

export function rotateRgba(image: RgbaImage, degrees: 90 | 270): RgbaImage {
  const width = image.height;
  const height = image.width;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const dx = degrees === 90 ? image.height - 1 - y : y;
      const dy = degrees === 90 ? x : image.width - 1 - x;
      copyPixel(image, x, y, data, (dy * width + dx) * 4);
    }
  }
  return { width, height, data };
}

export function binarizeSpineCrop(image: RgbaImage): RgbaImage {
  const lums: number[] = [];
  for (let i = 0; i < image.data.length; i += 4) {
    lums.push((image.data[i] ?? 0) * 0.299 + (image.data[i + 1] ?? 0) * 0.587 + (image.data[i + 2] ?? 0) * 0.114);
  }
  const sorted = lums.slice().sort((a, b) => a - b);
  const threshold = sorted[Math.floor(sorted.length * 0.55)] ?? 128;
  const data = new Uint8ClampedArray(image.data.length);
  let dark = 0;
  for (const lum of lums) if (lum < threshold) dark++;
  const invert = dark > lums.length * 0.55;
  for (let i = 0, p = 0; i < image.data.length; i += 4, p++) {
    const on = invert ? lums[p] >= threshold : lums[p] < threshold;
    const value = on ? 0 : 255;
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
    data[i + 3] = 255;
  }
  return { width: image.width, height: image.height, data };
}

export function padSpineCrop(image: RgbaImage, pad = 16): RgbaImage {
  const width = image.width + pad * 2;
  const height = image.height + pad * 2;
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      copyPixel(image, x, y, data, ((y + pad) * width + (x + pad)) * 4);
    }
  }
  return { width, height, data };
}

/** Stretch contrast so low-light and glare crops stay readable for OCR. */
export function enhanceSpineCrop(image: RgbaImage): RgbaImage {
  let min = 255;
  let max = 0;
  for (let i = 0; i < image.data.length; i += 4) {
    const lum = (image.data[i] ?? 0) * 0.299 + (image.data[i + 1] ?? 0) * 0.587 + (image.data[i + 2] ?? 0) * 0.114;
    if (lum < min) min = lum;
    if (lum > max) max = lum;
  }
  const span = Math.max(1, max - min);
  if (span > 210 && min < 20) return image;
  const data = new Uint8ClampedArray(image.data.length);
  for (let i = 0; i < image.data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const value = image.data[i + c] ?? 0;
      data[i + c] = Math.max(0, Math.min(255, Math.round(((value - min) * 255) / span)));
    }
    data[i + 3] = 255;
  }
  return { width: image.width, height: image.height, data };
}

export function upscaleRgba(image: RgbaImage, minSide = 96): RgbaImage {
  const side = Math.min(image.width, image.height);
  if (side >= minSide) return image;
  const scale = Math.ceil(minSide / Math.max(1, side));
  const width = image.width * scale;
  const height = image.height * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(image.height - 1, Math.floor(y / scale));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(image.width - 1, Math.floor(x / scale));
      copyPixel(image, sx, sy, data, (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

/**
 * Crop a detected spine and rotate tall text so OCR sees a horizontal line.
 * Both 90° and 270° orientations are prepared by the caller when needed.
 */
export function prepareSpineCrop(image: RgbaImage, box: SpineBox, rotate: 0 | 90 | 270 = 0): PreparedSpineCrop {
  const cropped = cropRgba(image, box);
  const oriented = rotate === 0 ? cropped : rotateRgba(cropped, rotate);
  return { image: upscaleRgba(enhanceSpineCrop(oriented), 160), rotated: rotate };
}

export function defaultSpineRotation(box: SpineBox): 0 | 90 {
  return box.height > box.width * 1.15 ? 90 : 0;
}
