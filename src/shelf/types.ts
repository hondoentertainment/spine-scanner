import type { BookEntry, MetadataSource } from '../types.ts';

/** A vertical book region inside a shelf photo, in source-image pixels. */
export interface SpineRegion {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 0–1 estimate that this band is a distinct spine. */
  confidence: number;
}

/** Pixel box on the captured shelf photo. Same geometry as a detected spine. */
export interface SpineBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type ShelfDetectionMethod = 'barcode' | 'ocr' | 'text-search' | 'vision' | 'manual';

export type ShelfReviewDecision = 'accept' | 'reject';

/** One proposed book. Nothing is written to the library until the user accepts it. */
export interface ShelfReviewItem {
  id: string;
  title: string;
  author: string;
  isbn: string;
  pageCount: number;
  coverImg: string;
  /** Crop of the detected spine, used when metadata has no cover. */
  previewUrl: string;
  /** 0–1. */
  confidence: number;
  decision: ShelfReviewDecision;
  metadataSource: MetadataSource;
  detectionMethod: ShelfDetectionMethod;
  needsReview: boolean;
  reviewReason: string;
  rawText: string;
  /** Source-image pixel box, when the detector or the reader placed one. */
  box?: SpineBox;
  /** Reading status applied on import. Defaults to to-read. */
  status?: BookEntry['status'];
  /** Named shelves applied on import. */
  shelfIds?: string[];
}

export interface ShelfMetadataHit {
  title: string;
  author: string;
  pageCount: number;
  thumbnail: string;
  isbn: string;
  source: MetadataSource;
}

/** Pixel box on the captured shelf photo, when the vision reader placed one. */
export interface VisionShelfBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Book proposed by an optional external vision endpoint. */
export interface VisionShelfBook {
  title: string;
  author: string;
  isbn: string;
  /** 0–1, when the vision reader supplied one. */
  confidence?: number;
  box?: VisionShelfBox;
}
