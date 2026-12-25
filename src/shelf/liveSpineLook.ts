import { detectSpineRegions } from './detectSpines.ts';
import type { RgbaImage, SpineRegion } from './types.ts';

/** Keep live analysis small so a phone preview stays responsive. */
export const LIVE_ANALYSIS_MAX_WIDTH = 320;
export const LIVE_DETECT_INTERVAL_MS = 280;
export const LIVE_OCR_INTERVAL_MS = 900;
export const LIVE_TRACK_IOU = 0.28;
export const LIVE_TRACK_MAX_MISSES = 4;
export const LIVE_TRACK_SMOOTH = 0.42;

export interface LiveBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LiveSpineTrack {
  trackId: string;
  box: LiveBox;
  detectConfidence: number;
  hits: number;
  misses: number;
  title: string;
  author: string;
  isbn: string;
  readConfidence: number;
  recognitionKey: string;
  stableReads: number;
  added: boolean;
  skippedDuplicate: boolean;
  /** Timestamp of the last live OCR attempt. 0 means this spine has not been read yet. */
  lastOcrAt: number;
}

export interface CoverMappedBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

const clamp = (value: number, min: number, max: number): number => (
  Math.max(min, Math.min(max, value))
);

export function boxIoU(a: LiveBox, b: LiveBox): number {
  const ax2 = a.x + a.width;
  const ay2 = a.y + a.height;
  const bx2 = b.x + b.width;
  const by2 = b.y + b.height;
  const ix = Math.max(0, Math.min(ax2, bx2) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(ay2, by2) - Math.max(a.y, b.y));
  const inter = ix * iy;
  if (inter <= 0) return 0;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

export function smoothBox(previous: LiveBox, next: LiveBox, amount = LIVE_TRACK_SMOOTH): LiveBox {
  const t = clamp(amount, 0, 1);
  return {
    x: previous.x + (next.x - previous.x) * t,
    y: previous.y + (next.y - previous.y) * t,
    width: previous.width + (next.width - previous.width) * t,
    height: previous.height + (next.height - previous.height) * t,
  };
}

/**
 * Map a source-video box onto a preview that uses object-fit: cover.
 * The overlay sits on the camera panel, so cropped edges stay aligned.
 */
export function mapCoverBox(
  box: LiveBox,
  source: { width: number; height: number },
  display: { width: number; height: number },
): CoverMappedBox {
  const sourceW = Math.max(1, source.width);
  const sourceH = Math.max(1, source.height);
  const displayW = Math.max(1, display.width);
  const displayH = Math.max(1, display.height);
  const scale = Math.max(displayW / sourceW, displayH / sourceH);
  const drawnW = sourceW * scale;
  const drawnH = sourceH * scale;
  const offsetX = (displayW - drawnW) / 2;
  const offsetY = (displayH - drawnH) / 2;
  return {
    left: offsetX + box.x * scale,
    top: offsetY + box.y * scale,
    width: Math.max(1, box.width * scale),
    height: Math.max(1, box.height * scale),
  };
}

export function scaleRegionsToSource(
  regions: SpineRegion[],
  analyzed: { width: number; height: number },
  source: { width: number; height: number },
): SpineRegion[] {
  const sx = source.width / Math.max(1, analyzed.width);
  const sy = source.height / Math.max(1, analyzed.height);
  return regions.map((region) => ({
    ...region,
    x: region.x * sx,
    y: region.y * sy,
    width: Math.max(1, region.width * sx),
    height: Math.max(1, region.height * sy),
  }));
}

export function detectLiveSpineRegions(image: RgbaImage): SpineRegion[] {
  return detectSpineRegions(image);
}

const emptyTrack = (trackId: string, region: SpineRegion): LiveSpineTrack => ({
  trackId,
  box: { x: region.x, y: region.y, width: region.width, height: region.height },
  detectConfidence: region.confidence,
  hits: 1,
  misses: 0,
  title: '',
  author: '',
  isbn: '',
  readConfidence: 0,
  recognitionKey: '',
  stableReads: 0,
  added: false,
  skippedDuplicate: false,
  lastOcrAt: 0,
});

/**
 * Match this frame's spines to tracks from the last frame so outlines follow
 * the camera instead of jumping to a new box every detection.
 */
export function updateLiveTracks(
  previous: LiveSpineTrack[],
  detections: SpineRegion[],
  nextTrackNumber: { current: number },
): LiveSpineTrack[] {
  const unused = new Set(previous.map((_, index) => index));
  const matched: LiveSpineTrack[] = [];

  for (const detection of detections) {
    let bestIndex = -1;
    let bestIou = LIVE_TRACK_IOU;
    for (const index of unused) {
      const iou = boxIoU(previous[index].box, detection);
      if (iou > bestIou) {
        bestIou = iou;
        bestIndex = index;
      }
    }
    if (bestIndex >= 0) {
      unused.delete(bestIndex);
      const prior = previous[bestIndex];
      matched.push({
        ...prior,
        box: smoothBox(prior.box, detection),
        detectConfidence: detection.confidence,
        hits: prior.hits + 1,
        misses: 0,
      });
    } else {
      nextTrackNumber.current += 1;
      matched.push(emptyTrack(`live-${nextTrackNumber.current}`, detection));
    }
  }

  for (const index of unused) {
    const prior = previous[index];
    const misses = prior.misses + 1;
    if (misses <= LIVE_TRACK_MAX_MISSES) {
      matched.push({ ...prior, misses });
    }
  }

  return matched;
}

export function readVideoAnalysisFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  maxWidth = LIVE_ANALYSIS_MAX_WIDTH,
): { image: RgbaImage; sourceWidth: number; sourceHeight: number } | null {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  if (video.readyState < 2 || sourceWidth < 8 || sourceHeight < 8) return null;
  const scale = sourceWidth > maxWidth ? maxWidth / sourceWidth : 1;
  const width = Math.max(8, Math.round(sourceWidth * scale));
  const height = Math.max(8, Math.round(sourceHeight * scale));
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || typeof ctx.drawImage !== 'function' || typeof ctx.getImageData !== 'function') {
    return null;
  }
  try {
    ctx.drawImage(video, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height);
    return {
      image: { width, height, data: pixels.data },
      sourceWidth,
      sourceHeight,
    };
  } catch {
    return null;
  }
}

const insetRegion = (video: HTMLVideoElement, region: LiveBox): LiveBox => {
  const insetX = Math.max(1, Math.round(region.width * 0.06));
  const insetY = Math.max(1, Math.round(region.height * 0.03));
  const x = Math.max(0, Math.round(region.x) + insetX);
  const y = Math.max(0, Math.round(region.y) + insetY);
  const maxW = Math.max(1, (video.videoWidth || region.x + region.width) - x);
  const maxH = Math.max(1, (video.videoHeight || region.y + region.height) - y);
  return {
    x,
    y,
    width: Math.max(1, Math.min(maxW, Math.round(region.width) - insetX * 2)),
    height: Math.max(1, Math.min(maxH, Math.round(region.height) - insetY * 2)),
  };
};

/** Crop a live spine and rotate tall crops so vertical text reads horizontally. */
export function cropVideoSpineToDataUrl(
  video: HTMLVideoElement,
  region: LiveBox,
  rotateDeg: 90 | 270 = 90,
): string {
  const cropped = insetRegion(video, region);
  const width = Math.max(1, Math.round(cropped.width));
  const height = Math.max(1, Math.round(cropped.height));
  const tall = height > width * 1.15;
  const canvas = document.createElement('canvas');
  const scale = Math.max(1, Math.min(3, 280 / Math.max(width, 1)));
  const outW = Math.max(1, Math.round((tall ? height : width) * scale));
  const outH = Math.max(1, Math.round((tall ? width : height) * scale));
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.drawImage !== 'function' || typeof canvas.toDataURL !== 'function') {
    return '';
  }
  try {
    ctx.filter = 'contrast(1.28) saturate(0.85)';
    if (tall) {
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((rotateDeg * Math.PI) / 180);
      ctx.drawImage(
        video,
        cropped.x,
        cropped.y,
        width,
        height,
        (-width * scale) / 2,
        (-height * scale) / 2,
        width * scale,
        height * scale,
      );
    } else {
      ctx.drawImage(video, cropped.x, cropped.y, width, height, 0, 0, canvas.width, canvas.height);
    }
    return canvas.toDataURL('image/jpeg', 0.86);
  } catch {
    return '';
  }
}
