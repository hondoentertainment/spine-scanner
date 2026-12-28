import { decodeSpineBarcode } from './decodeSpineBarcode.ts';
import { cropSpineToDataUrl, loadImageElement, readImagePixels } from './imageCanvas.ts';
import { scanShelfPhoto } from './scanShelf.ts';
import { lookupShelfByIsbn, lookupShelfByTitleAuthor, lookupShelfFromSpineText } from './shelfLookup.ts';
import { parseSpineText } from './parseSpineText.ts';
import type { SpineOrientation } from './liveSpineLook.ts';
import { fetchShelfVisionBooks } from './shelfVision.ts';
import type { RgbaImage, ShelfMetadataHit, ShelfPhotoCoverage, ShelfReviewItem, SpineRegion, VisionShelfBook } from './types.ts';

export interface BrowserShelfHooks {
  recognizeText: (cropUrl: string, regionId: string) => Promise<{ text: string; confidence?: number }>;
  decodeBarcode?: (cropUrl: string) => Promise<string | null>;
  lookupByIsbn?: (isbn: string) => Promise<ShelfMetadataHit | null>;
  lookupByQuery?: (title: string, author: string) => Promise<ShelfMetadataHit | null>;
  onProgress?: (message: string) => void;
  onCoverage?: (coverage: ShelfPhotoCoverage) => void;
  signal?: AbortSignal;
  loadImage?: (src: string) => Promise<HTMLImageElement>;
  readPixels?: (img: HTMLImageElement) => RgbaImage;
  crop?: (img: HTMLImageElement, region: SpineRegion) => string;
  cropVariant?: (img: HTMLImageElement, region: SpineRegion, orientation: SpineOrientation, enhance: boolean) => string;
  fetchVision?: (src: string) => Promise<VisionShelfBook[] | null>;
}

const canLookupByDefault = (): boolean => (
  typeof navigator === 'undefined' || navigator.onLine !== false
);

type TextRead = { text: string; confidence?: number; conflictingIsbns?: boolean };
function evidence(read: TextRead) {
  const parsed = parseSpineText(read.text);
  const confidence = Math.min(1, Math.max(0, (read.confidence ?? 0) / 100));
  const score = (parsed.confidence + confidence) / 2;
  return { parsed, score };
}

/** Fast first pass, then alternate orientation and one enhanced crop for
 * uncertain reads. A conflicting edition across passes is review-only. */
export async function recognizePhotoVariants(
  firstUrl: string, region: SpineRegion,
  read: (url: string, id: string) => Promise<TextRead>,
  variant: ((orientation: SpineOrientation, enhance: boolean) => string) | undefined,
  signal?: AbortSignal,
): Promise<TextRead> {
  const recognize = async (url: string, label: string): Promise<TextRead> => {
    if (!url || signal?.aborted) return { text: '', confidence: 0 };
    try { return await read(url, label); } catch { return { text: '', confidence: 0 }; }
  };
  let best = await recognize(firstUrl, region.id);
  if (!variant || signal?.aborted) return best;
  const firstOrientation = region.height > region.width * 1.15 ? 'clockwise' : 'upright';
  let bestOrientation: SpineOrientation = firstOrientation;
  let result = evidence(best);
  const ids = new Set(result.parsed.isbn ? [result.parsed.isbn] : []);
  let conflicting = result.parsed.conflictingIsbns === true;
  const strong = () => !conflicting && (Boolean(result.parsed.isbn) && result.score >= 0.75
    || result.parsed.title !== 'Unknown Title' && result.parsed.author !== 'Unknown Author' && result.score >= 0.83);
  const alternates: SpineOrientation[] = firstOrientation === 'clockwise' ? ['counterclockwise', 'upright'] : ['clockwise', 'counterclockwise'];
  for (let i = 0; i < 3 && !signal?.aborted && !strong(); i++) {
    const enhanced = i === 2;
    const orientation: SpineOrientation = enhanced ? bestOrientation : alternates[i];
    const candidate = await recognize(variant(orientation, enhanced), `${region.id}-${orientation}${enhanced ? '-enhanced' : ''}`);
    const next = evidence(candidate);
    if (next.parsed.isbn) ids.add(next.parsed.isbn);
    conflicting ||= next.parsed.conflictingIsbns === true || ids.size > 1;
    if (next.score > result.score) { best = candidate; result = next; bestOrientation = orientation; }
  }
  if (conflicting) return { ...best, conflictingIsbns: true };
  const [isbn] = ids;
  // Text and printed identifiers can be readable in different orientations.
  return isbn && !result.parsed.isbn ? { ...best, text: `${best.text}\nISBN ${isbn}` } : best;
}

/**
 * Browser entry: load pixels, optionally ask a configured vision endpoint,
 * then run the on-device detect → OCR/barcode → metadata → review pipeline.
 */
export async function runBrowserShelfScan(
  dataUrl: string,
  hooks: BrowserShelfHooks,
): Promise<ShelfReviewItem[]> {
  const loadImage = hooks.loadImage ?? loadImageElement;
  const readPixels = hooks.readPixels ?? readImagePixels;
  const crop = hooks.crop ?? cropSpineToDataUrl;
  const fetchVision = hooks.fetchVision ?? fetchShelfVisionBooks;
  const online = canLookupByDefault();
  const lookupByIsbn = hooks.lookupByIsbn ?? (online ? lookupShelfByIsbn : async () => null);
  const lookupByQuery = hooks.lookupByQuery ?? (
    online
      ? (title: string, author: string, raw?: string) => (
        raw ? lookupShelfFromSpineText(raw, title, author) : lookupShelfByTitleAuthor(title, author)
      )
      : async () => null
  );

  const img = await loadImage(dataUrl);
  const visionPromise = fetchVision(dataUrl).catch(() => null);
  const image = readPixels(img);
  const visionBooks = await visionPromise;
  const scaleX = (img.naturalWidth || img.width || image.width) / image.width;
  const scaleY = (img.naturalHeight || img.height || image.height) / image.height;
  const sourceRegion = (region: SpineRegion): SpineRegion => ({ ...region,
    x: region.x * scaleX, y: region.y * scaleY, width: region.width * scaleX, height: region.height * scaleY });
  const crops = new Map<string, string>();
  const cropOf = (region: SpineRegion): string => {
    const cached = crops.get(region.id);
    if (cached !== undefined) return cached;
    const url = crop(img, sourceRegion(region));
    crops.set(region.id, url);
    return url;
  };

  const items = await scanShelfPhoto(image, {
    visionBooks,
    signal: hooks.signal,
    onProgress: hooks.onProgress,
    onCoverage: hooks.onCoverage,
    lookupByIsbn,
    lookupByQuery,
    decodeBarcode: async (region) => {
      const url = cropOf(region);
      if (!url) return null;
      const decode = hooks.decodeBarcode ?? decodeSpineBarcode;
      return decode(url);
    },
    recognizeText: async (region) => {
      const url = cropOf(region);
      if (!url) return { text: '', confidence: 0 };
      const variant = hooks.cropVariant ?? (hooks.crop ? undefined : cropSpineToDataUrl);
      return recognizePhotoVariants(url, region, hooks.recognizeText, variant ? (orientation, enhance) => variant(img, sourceRegion(region), orientation, enhance) : undefined, hooks.signal);
    },
  });

  return items.map((item) => ({
    ...item,
    previewUrl: item.previewUrl || crops.get(item.id) || '',
    ...(item.box ? { box: { x: item.box.x * scaleX, y: item.box.y * scaleY, width: item.box.width * scaleX, height: item.box.height * scaleY } } : {}),
  }));
}
