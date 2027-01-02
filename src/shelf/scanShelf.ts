import { normalizeToIsbn13 } from '../utils/isbnValidation.ts';
import { normalizeCatalogText, shelfAuthorSimilarity, validatedCatalogIsbn } from './catalogRanking.ts';
import { detectSpineRegions } from './detectSpines.ts';
import { parseSpineText } from './parseSpineText.ts';
import type {
  RgbaImage,
  ShelfDetectionMethod,
  ShelfMetadataHit, ShelfPhotoCoverage,
  ShelfReviewItem,
  SpineRegion,
  VisionShelfBook,
} from './types.ts';

/** Bound expensive OCR but never silently discard detections. */
export const MAX_PHOTO_OCR_REGIONS = 48;
export const MAX_PHOTO_REVIEW_REGIONS = 160;

/** Fairly allot the OCR budget across visible rows, not just the top row. */
export function planPhotoReads(regions: SpineRegion[], budget = MAX_PHOTO_OCR_REGIONS): Set<string> {
  const rows = new Map<number, SpineRegion[]>();
  for (const region of regions) {
    const row = region.rowIndex ?? 1;
    const group = rows.get(row) ?? [];
    group.push(region); rows.set(row, group);
  }
  const selected = new Set<string>();
  for (let position = 0; selected.size < budget; position++) {
    let added = false;
    for (const row of rows.values()) {
      const region = row[position];
      if (!region) continue;
      selected.add(region.id); added = true;
      if (selected.size >= budget) break;
    }
    if (!added) break;
  }
  return selected;
}

export interface ShelfScanDeps {
  recognizeText: (region: SpineRegion, index: number) => Promise<{ text: string; confidence?: number; conflictingIsbns?: boolean }>;
  decodeBarcode?: (region: SpineRegion, index: number) => Promise<string | null>;
  lookupByIsbn?: (isbn: string) => Promise<ShelfMetadataHit | null>;
  lookupByQuery?: (title: string, author: string, raw?: string) => Promise<ShelfMetadataHit | null>;
  visionBooks?: VisionShelfBook[] | null;
  onProgress?: (message: string) => void;
  onCoverage?: (coverage: ShelfPhotoCoverage) => void;
  signal?: AbortSignal;
}

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

export function normalizeDetectedIsbn(raw: string | null | undefined): string | null {
  return raw ? validatedCatalogIsbn(raw) || null : null;
}

const reviewReasonFor = (
  method: ShelfDetectionMethod,
  isbn: string,
  title: string,
  author: string,
): string => {
  if (!isbn && method === 'text-search') return 'Catalog title and author matched. Scan or choose the edition before assigning an ISBN.';
  if (!isbn) return 'No ISBN detected. Confirm the title and author, or reject this spine.';
  if (title === 'Unknown Title' || author === 'Unknown Author') {
    return 'A likely book was found, but the title or author still needs a look.';
  }
  if (method === 'text-search') return 'Matched by title search. Confirm this is the right edition.';
  if (method === 'vision') return 'Filled in by the optional vision service. Confirm before import.';
  return 'Low-confidence read. Confirm the details before import.';
};

const blankItem = (
  id: string,
  patch: Partial<ShelfReviewItem> & Pick<ShelfReviewItem, 'title' | 'author' | 'detectionMethod'>,
): ShelfReviewItem => {
  const isbn = patch.isbn ?? '';
  const title = patch.title || 'Unknown Title';
  const author = patch.author || 'Unknown Author';
  const recognizable = Boolean(isbn) || title !== 'Unknown Title';
  const needsReview = patch.needsReview ?? (
    !isbn || title === 'Unknown Title' || author === 'Unknown Author'
    || patch.detectionMethod === 'text-search'
    || patch.detectionMethod === 'vision'
    || (patch.confidence ?? 0) < 0.55
  );
  return {
    id,
    title,
    author,
    isbn,
    pageCount: patch.pageCount ?? 0,
    coverImg: patch.coverImg ?? '',
    previewUrl: patch.previewUrl ?? '',
    confidence: patch.confidence ?? 0.45,
    decision: patch.decision ?? (recognizable ? 'accept' : 'reject'),
    metadataSource: patch.metadataSource ?? 'manual',
    detectionMethod: patch.detectionMethod,
    needsReview,
    reviewReason: needsReview
      ? (patch.reviewReason || reviewReasonFor(patch.detectionMethod, isbn, title, author))
      : '',
    rawText: patch.rawText ?? '',
    ...(patch.box ? { box: patch.box } : {}),
    ...(patch.rowIndex ? { rowIndex: patch.rowIndex } : {}),
    ...(patch.status ? { status: patch.status } : {}),
    ...(patch.shelfIds ? { shelfIds: patch.shelfIds } : {}),
  };
};

const fromVisionBook = (book: VisionShelfBook, index: number): ShelfReviewItem => {
  return blankItem(`vision-${index + 1}`, {
    title: book.title.trim() || 'Unknown Title',
    author: book.author.trim() || 'Unknown Author',
    isbn: '',
    confidence: typeof book.confidence === 'number' ? book.confidence : 0.62,
    decision: 'reject',
    detectionMethod: 'vision',
    needsReview: true,
    reviewReason: 'Unlocated vision suggestion. Check it against the shelf; scan or choose the physical edition.',
  });
};

const applyHit = (
  hit: ShelfMetadataHit,
  fields: { title: string; author: string; isbn: string; pageCount: number; coverImg: string; metadataSource: ShelfReviewItem['metadataSource'] },
) => {
  if (hit.title) fields.title = hit.title;
  if (hit.author) fields.author = hit.author;
  if (hit.pageCount > 0) fields.pageCount = hit.pageCount;
  if (hit.thumbnail) fields.coverImg = hit.thumbnail;
  fields.metadataSource = hit.source;
  const isbn = normalizeDetectedIsbn(hit.isbn);
  if (isbn) fields.isbn = isbn;
};

/**
 * Detect spines, read each one, and build the review list.
 * Lookup and vision are optional; a failed lookup leaves the OCR text in place.
 */
export async function scanShelfPhoto(image: RgbaImage, deps: ShelfScanDeps): Promise<ShelfReviewItem[]> {
  const detected = detectSpineRegions(image);
  const reviewIds = planPhotoReads(detected, MAX_PHOTO_REVIEW_REGIONS);
  const regions = detected.filter((region) => reviewIds.has(region.id));
  const selected = planPhotoReads(regions);
  deps.onCoverage?.({ detected: detected.length, plannedReads: selected.size, deferred: regions.length - selected.size, omitted: detected.length - regions.length });
  const vision = (deps.visionBooks ?? []).filter((book) => book.title.trim() || book.author.trim()).slice(0, MAX_PHOTO_REVIEW_REGIONS);
  if (detected.length > regions.length) deps.onProgress?.(`Detected ${detected.length} regions; showing ${regions.length} across the visible rows. Scan smaller sections for the remaining spines.`);
  if (regions.length === 0) {
    return vision.map(fromVisionBook);
  }

  const items: ShelfReviewItem[] = [];
  let readCount = 0;
  for (let index = 0; index < regions.length; index++) {
    if (deps.signal?.aborted) break;
    const region = regions[index];
    const box = { x: region.x, y: region.y, width: region.width, height: region.height };
    if (!selected.has(region.id)) {
      items.push(blankItem(region.id, { title: 'Unknown Title', author: 'Unknown Author',
        detectionMethod: 'ocr', confidence: 0, decision: 'reject', box, rowIndex: region.rowIndex,
        reviewReason: 'Detected but not read in this batch. Edit this spine or scan this row closer.' }));
      continue;
    }
    deps.onProgress?.(`Reading book ${++readCount} of ${selected.size} (row ${region.rowIndex ?? 1})…`);

    let barcode: string | null = null;
    if (deps.decodeBarcode) {
      try {
        barcode = normalizeDetectedIsbn(await deps.decodeBarcode(region, index));
      } catch {
        barcode = null;
      }
    }

    let ocrText: string;
    let ocrConfidence: number | undefined;
    let conflictingVariants = false;
    try {
      const recognized = await deps.recognizeText(region, index);
      ocrText = recognized.text ?? '';
      ocrConfidence = recognized.confidence;
      conflictingVariants = recognized.conflictingIsbns === true;
    } catch {
      ocrText = '';
    }

    const parsed = parseSpineText(ocrText);
    const conflicting = conflictingVariants || parsed.conflictingIsbns
      || Boolean(barcode && parsed.isbn && barcode !== parsed.isbn);
    const fields = {
      title: parsed.title, author: parsed.author,
      isbn: conflicting ? '' : barcode ?? parsed.isbn ?? '',
      pageCount: 0, coverImg: '',
      metadataSource: 'manual' as ShelfReviewItem['metadataSource'],
    };
    let detectionMethod: ShelfDetectionMethod = barcode && !conflicting ? 'barcode' : 'ocr';

    let confidence = barcode ? Math.max(parsed.confidence, region.confidence, 0.9) : parsed.confidence;
    if (!barcode && typeof ocrConfidence === 'number') {
      confidence = clamp01((confidence + ocrConfidence / 100) / 2);
    }

    if (fields.isbn && deps.lookupByIsbn) {
      try {
        const hit = await deps.lookupByIsbn(fields.isbn);
        if (hit && normalizeDetectedIsbn(hit.isbn) === fields.isbn) {
          applyHit(hit, fields);
          confidence = Math.min(0.97, confidence + 0.06);
        }
      } catch {
        /* Keep the on-device read when metadata is unreachable. */
      }
    } else if (!conflicting && fields.title !== 'Unknown Title' && deps.lookupByQuery) {
      try {
        const hit = await deps.lookupByQuery(
          fields.title,
          fields.author === 'Unknown Author' ? '' : fields.author,
          ocrText,
        );
        if (hit) {
          // Title/author evidence identifies a work, not a particular physical
          // edition. Keep ISBN, page count and cover unset until explicit review.
          if (hit.title) fields.title = hit.title;
          if (hit.author) fields.author = hit.author;
          fields.metadataSource = hit.source;
          detectionMethod = 'text-search';
          confidence = Math.min(0.9, confidence + 0.05);
        }
      } catch {
        /* Offline title search is optional. */
      }
    }

    items.push(blankItem(region.id, {
      ...fields,
      confidence,
      detectionMethod,
      rawText: ocrText,
      box, rowIndex: region.rowIndex,
      ...(conflicting ? { decision: 'reject' as const, needsReview: true,
        reviewReason: 'Conflicting printed identifiers. Scan an individual barcode or verify this spine manually.' } : {}),
      ...(region.clipped && !conflicting ? { decision: 'reject' as const, needsReview: true,
        reviewReason: 'Spine touches the image boundary. Move closer or verify the complete book.' } : {}),
    }));
  }

  // Vision returns a list without reliable coordinates. Never zip it to
  // detected boxes: a single missed book would shift every subsequent title.
  for (const [index, book] of vision.entries()) {
    if (items.length >= MAX_PHOTO_REVIEW_REGIONS || deps.signal?.aborted) break;
    const visionIsbn = normalizeDetectedIsbn(book.isbn);
    const verified = items.some((item) => (visionIsbn && normalizeDetectedIsbn(item.isbn) === visionIsbn)
      || (normalizeCatalogText(item.title) === normalizeCatalogText(book.title)
        && (shelfAuthorSimilarity(item.author, book.author) ?? 0) >= 0.92));
    if (!verified) items.push(fromVisionBook(book, index));
  }

  const seen = new Set<string>();
  for (const item of items) {
    const isbn = normalizeDetectedIsbn(item.isbn);
    if (!isbn) continue;
    const key = normalizeToIsbn13(isbn);
    if (seen.has(key)) {
      item.decision = 'reject';
      item.needsReview = true;
      item.reviewReason = 'Same ISBN as another spine in this photo. Accept it only if you want a second copy.';
    } else {
      seen.add(key);
    }
  }

  return items;
}
