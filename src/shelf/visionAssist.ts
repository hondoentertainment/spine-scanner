import { isValidIsbn, normalizeToIsbn13 } from '../utils/isbnValidation.ts';
import { lookupShelfByIsbn, lookupShelfByTitleAuthor } from './shelfLookup.ts';
import { normalizeDetectedIsbn } from './scanShelf.ts';
import type { LiveSpineTrack } from './liveSpineLook.ts';
import type { ShelfMetadataHit, ShelfReviewItem, VisionShelfBook } from './types.ts';

export const VISION_ASSIST_STORAGE_KEY = 'spine-scanner.visionAssist';

export function readVisionAssistEnabled(storage: Pick<Storage, 'getItem'> | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(VISION_ASSIST_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeVisionAssistEnabled(
  enabled: boolean,
  storage: Pick<Storage, 'setItem'> | null = defaultStorage(),
): void {
  try {
    storage?.setItem(VISION_ASSIST_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    /* Private mode can block storage; the in-memory toggle still works. */
  }
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const UNKNOWN_TITLE = 'unknown title';
const UNKNOWN_AUTHOR = 'unknown author';

export function shelfReviewLooksDifficult(items: ShelfReviewItem[]): boolean {
  if (items.length === 0) return true;
  const weak = items.filter((item) => (
    item.needsReview
    || item.confidence < 0.6
    || !item.title.trim()
    || item.title.trim().toLowerCase() === UNKNOWN_TITLE
    || !item.isbn
  ));
  if (items.length >= 6 && weak.length >= 2) return true;
  return weak.length >= Math.max(1, Math.ceil(items.length / 2));
}

export function liveLookLooksDifficult(tracks: LiveSpineTrack[]): boolean {
  const visible = tracks.filter((track) => track.misses === 0);
  if (visible.length === 0) return false;
  const isWeak = (track: LiveSpineTrack): boolean => {
    const title = track.title.trim().toLowerCase();
    return !title || title === UNKNOWN_TITLE || track.readConfidence < 0.55;
  };
  const attempted = visible.filter((track) => track.lastOcrAt > 0);
  const weak = visible.filter(isWeak);
  if (visible.length >= 5 && weak.length >= Math.ceil(visible.length / 2)) return true;
  return attempted.length >= 2 && attempted.every(isWeak);
}

/** Keep client uploads under the `/api/shelf-vision` decoded-byte and character caps. */
export const SHELF_VISION_MAX_IMAGE_CHARS = 1_800_000;
export const SHELF_VISION_MAX_DECODED_BYTES = 1_250_000;

export function estimateDataUrlBytes(imageDataUrl: string): number {
  const comma = imageDataUrl.indexOf(',');
  const payload = comma >= 0 ? imageDataUrl.slice(comma + 1) : imageDataUrl;
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

export function shelfVisionImageFitsLimit(imageDataUrl: string): boolean {
  return imageDataUrl.length <= SHELF_VISION_MAX_IMAGE_CHARS
    && estimateDataUrlBytes(imageDataUrl) <= SHELF_VISION_MAX_DECODED_BYTES;
}

export async function prepareShelfVisionImage(imageDataUrl: string): Promise<string> {
  const supported = /^data:image\/(jpeg|jpg|webp);base64,/i.test(imageDataUrl);
  if (supported && shelfVisionImageFitsLimit(imageDataUrl)) return imageDataUrl;
  if (typeof document === 'undefined') return imageDataUrl;
  const image = await loadHtmlImage(imageDataUrl);
  let width = image.naturalWidth || image.width || 1;
  let height = image.naturalHeight || image.height || 1;
  const maxSide = 1600;
  if (Math.max(width, height) > maxSide) {
    const scale = maxSide / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return imageDataUrl;
  let quality = 0.86;
  let prepared = imageDataUrl;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(image, 0, 0, width, height);
    prepared = canvas.toDataURL('image/jpeg', quality);
    if (shelfVisionImageFitsLimit(prepared)) return prepared;
    quality = Math.max(0.5, quality - 0.1);
    width = Math.max(1, Math.round(width * 0.85));
    height = Math.max(1, Math.round(height * 0.85));
  }
  return prepared;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not read that photo.'));
    image.src = src;
  });
}

const normalizeTitle = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, ' ');

const titlesEqual = (left: string, right: string): boolean => {
  const a = normalizeTitle(left);
  const b = normalizeTitle(right);
  if (!a || !b || a === UNKNOWN_TITLE || b === UNKNOWN_TITLE) return false;
  return a === b;
};

const isbnKey = (value: string | undefined): string => {
  const isbn = normalizeDetectedIsbn(value ?? '');
  return isbn ? normalizeToIsbn13(isbn) : '';
};

const nextVisionId = (items: ShelfReviewItem[]): string => {
  const used = new Set(items.map((item) => item.id));
  let index = 1;
  while (used.has(`vision-${index}`)) index += 1;
  return `vision-${index}`;
};

export async function verifyVisionBooks(
  books: VisionShelfBook[],
  lookup: {
    byIsbn?: (isbn: string) => Promise<ShelfMetadataHit | null>;
    byQuery?: (title: string, author: string) => Promise<ShelfMetadataHit | null>;
  } = {},
): Promise<Array<VisionShelfBook & { hit: ShelfMetadataHit | null }>> {
  const byIsbn = lookup.byIsbn ?? lookupShelfByIsbn;
  const byQuery = lookup.byQuery ?? ((title: string, author: string) => lookupShelfByTitleAuthor(title, author));
  const verified: Array<VisionShelfBook & { hit: ShelfMetadataHit | null }> = [];
  for (const book of books) {
    const isbn = normalizeDetectedIsbn(book.isbn);
    let hit: ShelfMetadataHit | null = null;
    if (isbn) {
      try {
        hit = await byIsbn(isbn);
      } catch {
        hit = null;
      }
    }
    if (!hit && book.title.trim() && book.title.trim().toLowerCase() !== UNKNOWN_TITLE) {
      try {
        hit = await byQuery(book.title, book.author.trim().toLowerCase() === UNKNOWN_AUTHOR ? '' : book.author);
      } catch {
        hit = null;
      }
    }
    verified.push({ ...book, hit });
  }
  return verified;
}

const applyHit = (item: ShelfReviewItem, hit: ShelfMetadataHit): ShelfReviewItem => {
  const isbn = normalizeDetectedIsbn(hit.isbn) ?? item.isbn;
  return {
    ...item,
    title: hit.title || item.title,
    author: hit.author || item.author,
    isbn: isbn && isValidIsbn(isbn.replace(/[^0-9Xx]/g, '')) ? normalizeToIsbn13(isbn) : item.isbn,
    pageCount: hit.pageCount || item.pageCount,
    coverImg: hit.thumbnail || item.coverImg,
    metadataSource: hit.source,
    confidence: Math.max(item.confidence, 0.86),
    detectionMethod: item.detectionMethod === 'ocr' || item.detectionMethod === 'barcode'
      ? item.detectionMethod
      : 'vision',
    needsReview: false,
    reviewReason: '',
    decision: 'accept',
  };
};

export function mergeVerifiedVisionIntoReview(
  items: ShelfReviewItem[],
  verified: Array<VisionShelfBook & { hit: ShelfMetadataHit | null }>,
): ShelfReviewItem[] {
  const next = items.map((item) => ({ ...item }));
  const used = new Set<number>();

  verified.forEach((book, bookIndex) => {
    const matchIndex = next.findIndex((item, index) => {
      if (used.has(index)) return false;
      const itemIsbn = isbnKey(item.isbn);
      const bookIsbn = isbnKey(book.hit?.isbn || book.isbn);
      if (itemIsbn && bookIsbn) return itemIsbn === bookIsbn;
      if (titlesEqual(item.title, book.hit?.title || book.title)) return true;
      const unknown = !item.title.trim() || item.title.trim().toLowerCase() === UNKNOWN_TITLE;
      return unknown && index === bookIndex;
    });

    if (matchIndex >= 0) {
      used.add(matchIndex);
      const current = next[matchIndex];
      if (book.hit) {
        next[matchIndex] = applyHit(current, book.hit);
        return;
      }
      next[matchIndex] = {
        ...current,
        title: current.title && current.title !== 'Unknown Title' ? current.title : (book.title || current.title),
        author: current.author && current.author !== 'Unknown Author' ? current.author : (book.author || current.author),
        isbn: current.isbn || normalizeDetectedIsbn(book.isbn) || '',
        detectionMethod: current.isbn ? current.detectionMethod : 'vision',
        needsReview: true,
        reviewReason: 'Vision Assist proposed this read. Confirm it against the catalog before adding.',
        confidence: Math.max(current.confidence, book.confidence ?? 0.62),
        ...(book.box && !current.box ? { box: book.box } : {}),
      };
      return;
    }

    if (!book.hit && !book.title.trim() && !book.isbn.trim()) return;
    const id = nextVisionId(next);
    if (book.hit) {
      next.push(applyHit({
        id,
        title: book.hit.title,
        author: book.hit.author,
        isbn: book.hit.isbn,
        pageCount: book.hit.pageCount,
        coverImg: book.hit.thumbnail,
        previewUrl: '',
        confidence: 0.86,
        decision: 'accept',
        metadataSource: book.hit.source,
        detectionMethod: 'vision',
        needsReview: false,
        reviewReason: '',
        rawText: book.title,
        ...(book.box ? { box: book.box } : {}),
      }, book.hit));
      return;
    }
    next.push({
      id,
      title: book.title || 'Unknown Title',
      author: book.author || 'Unknown Author',
      isbn: normalizeDetectedIsbn(book.isbn) || '',
      pageCount: 0,
      coverImg: '',
      previewUrl: '',
      confidence: book.confidence ?? 0.55,
      decision: 'reject',
      metadataSource: 'manual',
      detectionMethod: 'vision',
      needsReview: true,
      reviewReason: 'Vision Assist read this spine, but the catalog could not confirm it. Edit or skip before adding.',
      rawText: book.title,
      ...(book.box ? { box: book.box } : {}),
    });
  });

  return next;
}
