import type { ShelfReviewItem, SpineBox } from './types.ts';

export interface PhotoSize {
  width: number;
  height: number;
}

export interface PercentBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

const clamp = (value: number, min: number, max: number): number => (
  Math.max(min, Math.min(max, value))
);

export function isUsableBox(box: SpineBox | undefined, photo?: PhotoSize | null): box is SpineBox {
  if (!box) return false;
  if (![box.x, box.y, box.width, box.height].every((value) => Number.isFinite(value))) return false;
  if (box.width <= 0 || box.height <= 0) return false;
  if (!photo) return true;
  if (photo.width <= 0 || photo.height <= 0) return false;
  return box.x < photo.width && box.y < photo.height;
}

export function boxToPercent(box: SpineBox, photo: PhotoSize): PercentBox {
  const width = Math.max(1, photo.width);
  const height = Math.max(1, photo.height);
  return {
    left: clamp((box.x / width) * 100, 0, 100),
    top: clamp((box.y / height) * 100, 0, 100),
    width: clamp((box.width / width) * 100, 0.8, 100),
    height: clamp((box.height / height) * 100, 0.8, 100),
  };
}

export function photoPointFromEvent(
  event: { clientX: number; clientY: number },
  frame: { left: number; top: number; width: number; height: number },
  photo: PhotoSize,
): { x: number; y: number } | null {
  if (frame.width <= 0 || frame.height <= 0 || photo.width <= 0 || photo.height <= 0) return null;
  const x = ((event.clientX - frame.left) / frame.width) * photo.width;
  const y = ((event.clientY - frame.top) / frame.height) * photo.height;
  return {
    x: clamp(x, 0, photo.width),
    y: clamp(y, 0, photo.height),
  };
}

/** Place a spine-sized box around a tap, matching nearby detections when they exist. */
export function boxAroundTap(
  tapX: number,
  tapY: number,
  photo: PhotoSize,
  neighbors: SpineBox[] = [],
): SpineBox {
  const usable = neighbors.filter((box) => isUsableBox(box, photo));
  const nearest = usable.reduce<SpineBox | null>((best, box) => {
    if (!best) return box;
    const bestDist = Math.abs((best.x + best.width / 2) - tapX) + Math.abs((best.y + best.height / 2) - tapY);
    const nextDist = Math.abs((box.x + box.width / 2) - tapX) + Math.abs((box.y + box.height / 2) - tapY);
    return nextDist < bestDist ? box : best;
  }, null);

  const width = Math.max(18, Math.round(nearest?.width ?? photo.width * 0.09));
  const height = Math.max(28, Math.round(nearest?.height ?? photo.height * 0.82));
  const y = nearest
    ? nearest.y
    : clamp(Math.round(tapY - height / 2), 0, Math.max(0, photo.height - height));
  const x = clamp(Math.round(tapX - width / 2), 0, Math.max(0, photo.width - width));
  return {
    x,
    y: clamp(y, 0, Math.max(0, photo.height - height)),
    width: Math.min(width, photo.width),
    height: Math.min(height, photo.height),
  };
}

export function nextMissedSpineId(items: ShelfReviewItem[]): string {
  let n = 1;
  const ids = new Set(items.map((item) => item.id));
  while (ids.has(`missed-${n}`)) n += 1;
  return `missed-${n}`;
}

export function createMissedSpineItem(
  items: ShelfReviewItem[],
  box?: SpineBox,
): ShelfReviewItem {
  return {
    id: nextMissedSpineId(items),
    title: '',
    author: '',
    isbn: '',
    pageCount: 0,
    coverImg: '',
    previewUrl: '',
    confidence: 0.4,
    decision: 'accept',
    metadataSource: 'manual',
    detectionMethod: 'manual',
    needsReview: true,
    reviewReason: 'Added by hand. Confirm the title and author.',
    rawText: '',
    status: 'to-read',
    shelfIds: [],
    ...(box ? { box } : {}),
  };
}
