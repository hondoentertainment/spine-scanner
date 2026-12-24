import { describe, expect, it, vi } from 'vitest';
import {
  liveLookLooksDifficult,
  mergeVerifiedVisionIntoReview,
  readVisionAssistEnabled,
  shelfReviewLooksDifficult,
  verifyVisionBooks,
  writeVisionAssistEnabled,
  VISION_ASSIST_STORAGE_KEY,
} from '../visionAssist.ts';
import type { LiveSpineTrack } from '../liveSpineLook.ts';
import type { ShelfReviewItem } from '../types.ts';

const item = (patch: Partial<ShelfReviewItem> = {}): ShelfReviewItem => ({
  id: 'spine-1',
  title: 'Unknown Title',
  author: 'Unknown Author',
  isbn: '',
  pageCount: 0,
  coverImg: '',
  previewUrl: '',
  confidence: 0.4,
  decision: 'reject',
  metadataSource: 'manual',
  detectionMethod: 'ocr',
  needsReview: true,
  reviewReason: 'No ISBN detected.',
  rawText: '',
  ...patch,
});

const track = (patch: Partial<LiveSpineTrack> = {}): LiveSpineTrack => ({
  trackId: 't1',
  box: { x: 0, y: 0, width: 20, height: 80 },
  detectConfidence: 0.8,
  hits: 3,
  misses: 0,
  title: '',
  author: '',
  isbn: '',
  readConfidence: 0.2,
  recognitionKey: '',
  stableReads: 0,
  added: false,
  skippedDuplicate: false,
  lastOcrAt: 1,
  ...patch,
});

describe('vision assist client helpers', () => {
  it('keeps the opt-in toggle off unless storage says true', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
    };
    expect(readVisionAssistEnabled(storage)).toBe(false);
    writeVisionAssistEnabled(true, storage);
    expect(store.get(VISION_ASSIST_STORAGE_KEY)).toBe('true');
    expect(readVisionAssistEnabled(storage)).toBe(true);
  });

  it('flags dense or unread shelf results as difficult', () => {
    expect(shelfReviewLooksDifficult([])).toBe(true);
    expect(shelfReviewLooksDifficult([
      item({ title: 'Kindred', author: 'Octavia Butler', isbn: '9780807083697', confidence: 0.92, needsReview: false, decision: 'accept' }),
    ])).toBe(false);
    expect(shelfReviewLooksDifficult([item(), item({ id: 'spine-2' })])).toBe(true);
  });

  it('flags live look when OCR cannot settle the visible spines', () => {
    expect(liveLookLooksDifficult([])).toBe(false);
    expect(liveLookLooksDifficult([
      track({ title: 'Kindred', readConfidence: 0.9, lastOcrAt: 10 }),
      track({ trackId: 't2', title: 'Dune', readConfidence: 0.88, lastOcrAt: 11 }),
    ])).toBe(false);
    expect(liveLookLooksDifficult([
      track(),
      track({ trackId: 't2' }),
    ])).toBe(true);
  });

  it('verifies vision reads against the catalog before merging them into review', async () => {
    const verified = await verifyVisionBooks(
      [{ title: 'Kindred', author: 'Octavia Butler', isbn: '9780807083697' }],
      {
        byIsbn: async () => ({
          title: 'Kindred',
          author: 'Octavia E. Butler',
          isbn: '9780807083697',
          pageCount: 264,
          thumbnail: 'https://covers.example/kindred.jpg',
          source: 'open_library',
        }),
        byQuery: vi.fn(),
      },
    );
    expect(verified[0].hit?.title).toBe('Kindred');
    const merged = mergeVerifiedVisionIntoReview([item()], verified);
    expect(merged[0]).toMatchObject({
      title: 'Kindred',
      isbn: '9780807083697',
      metadataSource: 'open_library',
      needsReview: false,
      decision: 'accept',
    });
  });

  it('keeps unconfirmed vision reads in review instead of accepting them', async () => {
    const verified = await verifyVisionBooks(
      [{ title: 'Mystery Spine', author: '', isbn: '' }],
      { byIsbn: async () => null, byQuery: async () => null },
    );
    const merged = mergeVerifiedVisionIntoReview([], verified);
    expect(merged[0]).toMatchObject({
      title: 'Mystery Spine',
      decision: 'reject',
      needsReview: true,
      detectionMethod: 'vision',
    });
  });
});
