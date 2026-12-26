import { enhanceLiveOcrPixels, liveOcrCropSize } from './liveOcrEnhancement.ts';
import type { SpineOrientation } from './liveSpineLook.ts';
import type { SpineRegion, RgbaImage } from './types.ts';

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => reject(new Error('Image load timed out after 10s')), 10000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Failed to load image'));
    };
    img.src = src;
  });
}

export function readImagePixels(img: HTMLImageElement): RgbaImage {
  const sourceWidth = img.naturalWidth || img.width;
  const sourceHeight = img.naturalHeight || img.height;
  if (sourceWidth < 8 || sourceHeight < 8) throw new Error('Image is too small to scan');
  // Avoid allocating an entire 48MP phone photo just to detect shelf geometry.
  const scale = Math.min(1, 1600 / Math.max(sourceWidth, sourceHeight), Math.sqrt(2_000_000 / (sourceWidth * sourceHeight)));
  const width = Math.max(8, Math.round(sourceWidth * scale));
  const height = Math.max(8, Math.round(sourceHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available for shelf detection');
  ctx.drawImage(img, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height);
  return { width, height, data: pixels.data };
}

/** Crop a spine in either reading direction; enhanced passes remain bounded. */
export function cropSpineToDataUrl(img: HTMLImageElement, region: SpineRegion, orientation?: SpineOrientation, enhance = false): string {
  const width = Math.max(1, Math.round(region.width));
  const height = Math.max(1, Math.round(region.height));
  const direction = orientation ?? (height > width * 1.15 ? 'clockwise' : 'upright');
  const rotate = direction !== 'upright';
  const draw = enhance ? liveOcrCropSize(width, height) : {
    width: Math.max(1, Math.round(width * Math.min(1, 1280 / Math.max(width, height)))),
    height: Math.max(1, Math.round(height * Math.min(1, 1280 / Math.max(width, height)))),
  };
  const canvas = document.createElement('canvas');
  canvas.width = rotate ? draw.height : draw.width;
  canvas.height = rotate ? draw.width : draw.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  try {
    if (rotate) {
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(direction === 'clockwise' ? Math.PI / 2 : -Math.PI / 2);
      ctx.drawImage(img, region.x, region.y, width, height, -draw.width / 2, -draw.height / 2, draw.width, draw.height);
    } else {
      ctx.drawImage(img, region.x, region.y, width, height, 0, 0, draw.width, draw.height);
    }
    if (enhance) {
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const enhanced = enhanceLiveOcrPixels({ width: canvas.width, height: canvas.height, data: pixels.data });
      if (enhanced) { pixels.data.set(enhanced); ctx.putImageData(pixels, 0, 0); }
      return canvas.toDataURL('image/png');
    }
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch { return ''; }
}
