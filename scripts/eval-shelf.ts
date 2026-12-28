#!/usr/bin/env tsx
/**
 * Offline shelf/row scanning eval.
 *
 *   npm run eval:shelf
 *
 * Runs detectSpineRegions → crop/OCR → parseSpineText → shelfLookup (catalog replay)
 * → catalog ranking → liveAutoAdd on every labeled corpus case.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { PNG } from 'pngjs';
import { createWorker, type Worker } from 'tesseract.js';
import { detectSpineRegions } from '../src/shelf/detectSpines.ts';
import { parseSpineText } from '../src/shelf/parseSpineText.ts';
import { lookupShelfFromSpineText } from '../src/shelf/shelfLookup.ts';
import { normalizeCatalogText, shelfTitleSimilarity } from '../src/shelf/catalogRanking.ts';
import { enhanceLiveOcrPixels, liveOcrCropSize } from '../src/shelf/liveOcrEnhancement.ts';
import {
  applyLiveRecognition,
  isReadyToAutoAdd,
  readLiveRecognition,
} from '../src/shelf/liveAutoAdd.ts';
import { detectLiveSpineRegions, updateLiveTracks, LIVE_ANALYSIS_MAX_WIDTH, type SpineOrientation } from '../src/shelf/liveSpineLook.ts';
import type { RgbaImage, ShelfMetadataHit, SpineRegion } from '../src/shelf/types.ts';
import type { LiveSpineTrack } from '../src/shelf/liveSpineLook.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CORPUS = join(ROOT, 'evals', 'shelf-corpus');
const IOU_MATCH = 0.5;

type BucketName = 'missed_spine' | 'split_spine' | 'merged_spines' | 'ocr_garble' | 'bad_parse' | 'wrong_catalog_match' | 'false_auto_add';

interface Box { x: number; y: number; width: number; height: number }
interface LabelSpine {
  id: string;
  box: Box;
  title: string;
  author: string;
  isbn?: string;
  spineText: string;
  legible: boolean;
  trap: string | null;
}
interface CaseLabel {
  id: string;
  bucket: 'clean' | 'stress' | 'adversarial';
  image: string;
  width: number;
  height: number;
  spines: LabelSpine[];
}
interface CatalogBook {
  title: string;
  author: string;
  isbn: string;
  google: unknown;
  openLibrary: unknown;
}
interface CatalogReplay {
  books: Record<string, CatalogBook>;
  queries: Record<string, string>;
}

interface Miss {
  caseId: string;
  bucket: BucketName;
  detail: string;
}

const PASS = {
  fpr: 0,
  detectF1: 0.85,
  detectF1Clean: 0.90,
  detectF1Stress: 0.75,
  conversionRecall: 0.80,
  catalogPrecision: 0.98,
  liveDetectP95Ms: 80,
  ocrMatchP95Ms: 900,
  shelf10Ms: 15000,
};

function loadPng(path: string): RgbaImage {
  const png = PNG.sync.read(readFileSync(path));
  return { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) };
}

function encodePng(image: RgbaImage): Buffer {
  const png = new PNG({ width: image.width, height: image.height, filterType: -1 });
  png.data = Buffer.from(image.data);
  return PNG.sync.write(png);
}

function downscale(image: RgbaImage, maxWidth: number): RgbaImage {
  if (image.width <= maxWidth) return image;
  const width = maxWidth;
  const height = Math.max(1, Math.round(image.height * (maxWidth / image.width)));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(image.height - 1, Math.floor((y * image.height) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(image.width - 1, Math.floor((x * image.width) / width));
      const si = (sy * image.width + sx) * 4;
      const di = (y * width + x) * 4;
      data[di] = image.data[si] ?? 0;
      data[di + 1] = image.data[si + 1] ?? 0;
      data[di + 2] = image.data[si + 2] ?? 0;
      data[di + 3] = 255;
    }
  }
  return { width, height, data };
}

function boxIoU(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const inter = ix * iy;
  if (inter <= 0) return 0;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

function titlesAgree(expected: string, actual: string): boolean {
  return shelfTitleSimilarity(expected, actual) >= 0.88
    || normalizeCatalogText(expected) === normalizeCatalogText(actual);
}

function sameBookIdentity(
  expected: { title: string; isbn?: string },
  actual: { title: string; isbn?: string },
): boolean {
  const expectedIsbn = (expected.isbn ?? '').replace(/[^0-9X]/gi, '');
  const actualIsbn = (actual.isbn ?? '').replace(/[^0-9X]/gi, '');
  if (expectedIsbn && actualIsbn) return expectedIsbn === actualIsbn;
  return normalizeCatalogText(expected.title) === normalizeCatalogText(actual.title);
}

function createReplayFetch(catalog: CatalogReplay): typeof fetch {
  const books = Object.values(catalog.books);
  const findBook = (raw: string): CatalogBook | null => {
    const query = normalizeCatalogText(raw);
    if (!query) return null;
    const direct = catalog.queries[raw.toLowerCase()] ?? catalog.queries[query];
    if (direct && catalog.books[direct]) return catalog.books[direct];
    const queryTokens = query.split(' ').filter(Boolean);
    const fuzzyContains = (title: string): boolean => {
      const titleTokens = normalizeCatalogText(title).split(' ').filter((token) => token.length >= 3 && !['the', 'and', 'of'].includes(token));
      if (titleTokens.length === 0) return ` ${query} `.includes(` ${normalizeCatalogText(title)} `);
      return titleTokens.every((token) => queryTokens.some((candidate) => (
        candidate === token
        || (token.length >= 4 && candidate.length >= 4 && shelfTitleSimilarity(candidate, token) >= 0.75)
      )));
    };
    const sequenceHits = books
      .filter((book) => ` ${query} `.includes(` ${normalizeCatalogText(book.title)} `) || fuzzyContains(book.title))
      .sort((a, b) => normalizeCatalogText(b.title).length - normalizeCatalogText(a.title).length);
    if (sequenceHits[0]) return sequenceHits[0];
    const authorHits = books.filter((book) => {
      const authorTokens = normalizeCatalogText(book.author).split(' ').filter((token) => token.length >= 3);
      return authorTokens.length > 0 && authorTokens.every((token) => queryTokens.includes(token));
    }).sort((a, b) => normalizeCatalogText(b.author).length - normalizeCatalogText(a.author).length);
    if (authorHits[0]) return authorHits.sort((a, b) => shelfTitleSimilarity(query, b.title) - shelfTitleSimilarity(query, a.title))[0];
    let best: CatalogBook | null = null;
    let bestScore = 0;
    for (const book of books) {
      const score = Math.max(
        shelfTitleSimilarity(query, book.title),
        shelfTitleSimilarity(query, `${book.title} ${book.author}`),
      );
      if (score > bestScore) {
        best = book;
        bestScore = score;
      }
    }
    return bestScore >= 0.62 ? best : null;
  };

  const authorSiblings = (book: CatalogBook): CatalogBook[] => books.filter((other) => (
    other.isbn !== book.isbn && normalizeCatalogText(other.author) === normalizeCatalogText(book.author)
  ));

  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'https://replay.local');
    const q = url.searchParams.get('q') ?? '';
    const title = url.searchParams.get('title') ?? '';
    const author = url.searchParams.get('author') ?? '';
    const intitle = /intitle:"([^"]+)"/i.exec(decodeURIComponent(q))?.[1] ?? '';
    const inauthor = /inauthor:"([^"]+)"/i.exec(decodeURIComponent(q))?.[1] ?? '';
    const book = findBook([intitle, inauthor, title, author, q].filter(Boolean).join(' '));
    const google = url.hostname.includes('googleapis') || url.pathname.includes('volumes');
    const matched = book ? [book, ...authorSiblings(book)] : [];
    const body = !matched.length
      ? (google ? { totalItems: 0, items: [] } : { numFound: 0, docs: [] })
      : google
        ? { totalItems: matched.length, items: matched.flatMap((entry) => (entry.google as { items?: unknown[] }).items ?? []) }
        : { numFound: matched.length, docs: matched.flatMap((entry) => (entry.openLibrary as { docs?: unknown[] }).docs ?? []) };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}

function readScore(text: string, confidence: number): number {
  const parsed = parseSpineText(text);
  const titled = parsed.title !== 'Unknown Title' ? 40 : 0;
  const authored = parsed.author !== 'Unknown Author' ? 25 : 0;
  return confidence * 2 + titled + authored + Math.min(30, (text.match(/[A-Za-z]/g) ?? []).length);
}

const copyPixel = (src: RgbaImage, sx: number, sy: number, dest: Uint8ClampedArray, di: number): void => {
  const si = (sy * src.width + sx) * 4;
  dest[di] = src.data[si] ?? 0;
  dest[di + 1] = src.data[si + 1] ?? 0;
  dest[di + 2] = src.data[si + 2] ?? 0;
  dest[di + 3] = 255;
};

function cropRegion(image: RgbaImage, box: SpineRegion): RgbaImage {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const width = Math.max(1, Math.min(image.width - x0, Math.round(box.width)));
  const height = Math.max(1, Math.min(image.height - y0, Math.round(box.height)));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) copyPixel(image, x0 + x, y0 + y, data, (y * width + x) * 4);
  }
  return { width, height, data };
}

function rotateCrop(image: RgbaImage, orientation: SpineOrientation): RgbaImage {
  if (orientation === 'upright') return image;
  const width = image.height;
  const height = image.width;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const dx = orientation === 'clockwise' ? image.height - 1 - y : y;
      const dy = orientation === 'clockwise' ? x : image.width - 1 - x;
      copyPixel(image, x, y, data, (dy * width + dx) * 4);
    }
  }
  return { width, height, data };
}

function scaleCrop(image: RgbaImage, width: number, height: number): RgbaImage {
  if (image.width === width && image.height === height) return image;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(image.height - 1, Math.floor((y * image.height) / height));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(image.width - 1, Math.floor((x * image.width) / width));
      copyPixel(image, sx, sy, data, (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function prepareMainCrop(image: RgbaImage, region: SpineRegion, orientation: SpineOrientation, enhance: boolean): RgbaImage {
  const rotated = rotateCrop(cropRegion(image, region), orientation);
  const size = enhance
    ? liveOcrCropSize(rotated.width, rotated.height)
    : {
      width: Math.max(1, Math.round(rotated.width * Math.min(1, 1280 / Math.max(rotated.width, rotated.height)))),
      height: Math.max(1, Math.round(rotated.height * Math.min(1, 1280 / Math.max(rotated.width, rotated.height)))),
    };
  const scaled = scaleCrop(rotated, size.width, size.height);
  if (!enhance) return scaled;
  const enhanced = enhanceLiveOcrPixels(scaled);
  return enhanced ? { width: scaled.width, height: scaled.height, data: enhanced } : scaled;
}

async function recognizeCrop(worker: Worker, image: RgbaImage, region: SpineRegion): Promise<{ text: string; confidence: number }> {
  const orientations: SpineOrientation[] = region.height > region.width * 1.15
    ? ['clockwise', 'counterclockwise', 'upright']
    : ['upright', 'clockwise', 'counterclockwise'];
  let best = { text: '', confidence: 0 };
  for (const enhance of [false, true]) {
    for (const orientation of orientations) {
      const prepared = prepareMainCrop(image, region, orientation, enhance);
      const result = await worker.recognize(encodePng(prepared));
      const text = result.data.text ?? '';
      const confidence = result.data.confidence ?? 0;
      if (readScore(text, confidence) > readScore(best.text, best.confidence)) {
        best = { text, confidence };
      }
      if (confidence >= 78 && parseSpineText(text).title !== 'Unknown Title') return best;
    }
  }
  return best;
}

function matchDetections(gt: LabelSpine[], detected: SpineRegion[]) {
  const pairs: Array<{ gi: number; di: number; iou: number }> = [];
  for (let gi = 0; gi < gt.length; gi++) {
    for (let di = 0; di < detected.length; di++) {
      const iou = boxIoU(gt[gi].box, detected[di]);
      if (iou >= 0.2) pairs.push({ gi, di, iou });
    }
  }
  pairs.sort((a, b) => b.iou - a.iou);
  const usedG = new Set<number>();
  const usedD = new Set<number>();
  const matches: Array<{ gi: number; di: number; iou: number }> = [];
  for (const pair of pairs) {
    if (pair.iou < IOU_MATCH) continue;
    if (usedG.has(pair.gi) || usedD.has(pair.di)) continue;
    usedG.add(pair.gi);
    usedD.add(pair.di);
    matches.push(pair);
  }
  return { matches, usedG, usedD };
}

function classifyDetectionMisses(gt: LabelSpine[], detected: SpineRegion[], usedG: Set<number>, usedD: Set<number>, caseId: string, misses: Miss[]) {
  for (let gi = 0; gi < gt.length; gi++) {
    if (usedG.has(gi)) continue;
    const overlaps = detected
      .map((region, di) => ({ di, iou: boxIoU(gt[gi].box, region) }))
      .filter((entry) => entry.iou >= 0.2);
    if (overlaps.length >= 2) {
      misses.push({ caseId, bucket: 'split_spine', detail: `${gt[gi].title} split across ${overlaps.length} boxes` });
    } else {
      const merged = detected.findIndex((region) => {
        const hits = gt.filter((spine) => boxIoU(spine.box, region) >= 0.2);
        return hits.length >= 2 && boxIoU(gt[gi].box, region) >= 0.2;
      });
      if (merged >= 0) misses.push({ caseId, bucket: 'merged_spines', detail: `${gt[gi].title} merged with a neighbor` });
      else misses.push({ caseId, bucket: 'missed_spine', detail: `${gt[gi].title} was not detected` });
    }
  }
  for (let di = 0; di < detected.length; di++) {
    if (usedD.has(di)) continue;
    const hits = gt.filter((spine) => boxIoU(spine.box, detected[di]) >= 0.2);
    if (hits.length >= 2) misses.push({ caseId, bucket: 'merged_spines', detail: `detection covered ${hits.map((h) => h.title).join(' + ')}` });
  }
}

async function main() {
  const manifest = JSON.parse(readFileSync(join(CORPUS, 'manifest.json'), 'utf8')) as {
    version: number;
    cases: Array<{ id: string; labels: string; image: string; bucket: string }>;
  };
  const catalog = JSON.parse(readFileSync(join(CORPUS, 'catalog', 'replay.json'), 'utf8')) as CatalogReplay;
  const replayFetch = createReplayFetch(catalog);

  const worker = await createWorker('eng');
  await worker.setParameters({ tessedit_pageseg_mode: '6' as never });
  await worker.recognize(encodePng({
    width: 32, height: 16, data: new Uint8ClampedArray(32 * 16 * 4).fill(255),
  }));

  const misses: Miss[] = [];
  const liveDetectTimes: number[] = [];
  const ocrMatchTimes: number[] = [];
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let cleanTp = 0;
  let cleanFp = 0;
  let cleanFn = 0;
  let stressTp = 0;
  let stressFp = 0;
  let stressFn = 0;
  let legible = 0;
  let converted = 0;
  let catalogReturned = 0;
  let catalogCorrect = 0;
  let autoAdds = 0;
  let wrongAutoAdds = 0;
  let shelf10Ms = 0;

  for (const entry of manifest.cases) {
    const labels = JSON.parse(readFileSync(join(CORPUS, entry.labels), 'utf8')) as CaseLabel;
    const image = loadPng(join(CORPUS, labels.image));
    const detected = detectSpineRegions(image);
    const { matches, usedG, usedD } = matchDetections(labels.spines, detected);
    tp += matches.length;
    fp += detected.length - matches.length;
    fn += labels.spines.length - matches.length;
    if (labels.bucket === 'clean') {
      cleanTp += matches.length;
      cleanFp += detected.length - matches.length;
      cleanFn += labels.spines.length - matches.length;
    }
    if (labels.bucket === 'stress') {
      stressTp += matches.length;
      stressFp += detected.length - matches.length;
      stressFn += labels.spines.length - matches.length;
    }
    classifyDetectionMisses(labels.spines, detected, usedG, usedD, labels.id, misses);

    const liveFrame = downscale(image, LIVE_ANALYSIS_MAX_WIDTH);
    const t0 = performance.now();
    detectLiveSpineRegions(liveFrame);
    liveDetectTimes.push(performance.now() - t0);

    const nextTrackNumber = { current: 0 };
    let tracks: LiveSpineTrack[] = [];
    for (let tick = 0; tick < 3; tick++) {
      tracks = updateLiveTracks(tracks, detectLiveSpineRegions(image), nextTrackNumber);
    }

    const caseStart = performance.now();
    for (const spine of labels.spines) {
      if (spine.legible) legible++;
    }
    for (const match of matches) {
      const gt = labels.spines[match.gi];
      const region = detected[match.di];
      const ocrStart = performance.now();
      const ocr = await recognizeCrop(worker, image, region);
      const parsed = parseSpineText(ocr.text);
      let hit: ShelfMetadataHit | null = null;
      if (parsed.title && parsed.title !== 'Unknown Title') {
        hit = await lookupShelfFromSpineText(ocr.text, parsed.title, parsed.author, replayFetch);
      }
      ocrMatchTimes.push(performance.now() - ocrStart);

      if (hit) {
        catalogReturned++;
        if (titlesAgree(gt.title, hit.title) && (!gt.isbn || !hit.isbn || gt.isbn === hit.isbn.replace(/[^0-9X]/gi, ''))) {
          catalogCorrect++;
        } else {
          misses.push({
            caseId: labels.id,
            bucket: 'wrong_catalog_match',
            detail: `${gt.title} → catalog ${hit.title}`,
          });
        }
      }

      if (gt.legible) {
        const ocrNorm = normalizeCatalogText(ocr.text);
        const titleTokens = normalizeCatalogText(gt.title).split(' ').filter((token) => token.length > 2);
        const ocrHasTitle = titleTokens.length === 0
          ? ocrNorm.includes(normalizeCatalogText(gt.title))
          : titleTokens.filter((token) => ocrNorm.includes(token)).length >= Math.ceil(titleTokens.length * 0.6);
        if (!ocrHasTitle) {
          misses.push({ caseId: labels.id, bucket: 'ocr_garble', detail: `${gt.title} OCR="${ocr.text.replace(/\s+/g, ' ').trim()}"` });
        } else if (!titlesAgree(gt.title, parsed.title) && !normalizeCatalogText(parsed.title).includes(normalizeCatalogText(gt.title))) {
          misses.push({ caseId: labels.id, bucket: 'bad_parse', detail: `${gt.title} parsed="${parsed.title}" / "${parsed.author}"` });
        }

        const convertedTitle = hit?.title || parsed.title;
        if (
          sameBookIdentity(gt, { title: convertedTitle, isbn: hit?.isbn || parsed.isbn || '' })
          || (hit && sameBookIdentity(gt, hit))
          || titlesAgree(gt.title, convertedTitle)
          || (hit && titlesAgree(gt.title, hit.title))
        ) converted++;
      }

      const recognition = readLiveRecognition(ocr.text, ocr.confidence);
      let track = tracks.find((item) => boxIoU(item.box, region) >= 0.3) ?? {
        trackId: region.id,
        box: region,
        detectConfidence: region.confidence,
        hits: 3,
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
      };
      track = applyLiveRecognition(track, recognition);
      track = applyLiveRecognition(track, recognition);
      if (isReadyToAutoAdd(track)) {
        autoAdds++;
        const added = hit ?? { title: track.title, isbn: track.isbn };
        if (!sameBookIdentity(gt, added)) {
          wrongAutoAdds++;
          misses.push({ caseId: labels.id, bucket: 'false_auto_add', detail: `auto-added ${added.title} for ${gt.title}` });
        }
      }
    }

    if (labels.id === 'clean-10-varied') shelf10Ms = performance.now() - caseStart;
  }

  await worker.terminate();

  const f1 = (pTp: number, pFp: number, pFn: number) => {
    const precision = pTp + pFp === 0 ? 1 : pTp / (pTp + pFp);
    const recall = pTp + pFn === 0 ? 1 : pTp / (pTp + pFn);
    return precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  };

  const metrics = {
    wrongBookAutoAddRate: autoAdds === 0 ? 0 : wrongAutoAdds / autoAdds,
    wrongAutoAdds,
    autoAdds,
    detectF1: f1(tp, fp, fn),
    detectF1Clean: f1(cleanTp, cleanFp, cleanFn),
    detectF1Stress: f1(stressTp, stressFp, stressFn),
    conversionRecall: legible === 0 ? 0 : converted / legible,
    catalogPrecision: catalogReturned === 0 ? 1 : catalogCorrect / catalogReturned,
    liveDetectP95Ms: percentile(liveDetectTimes, 95),
    ocrMatchP95Ms: percentile(ocrMatchTimes, 95),
    shelf10Ms,
    counts: { tp, fp, fn, legible, converted, catalogReturned, catalogCorrect },
  };

  const gates = {
    fpr: metrics.wrongAutoAdds === 0,
    detectF1: metrics.detectF1 >= PASS.detectF1,
    detectF1Clean: metrics.detectF1Clean >= PASS.detectF1Clean,
    detectF1Stress: metrics.detectF1Stress >= PASS.detectF1Stress,
    conversionRecall: metrics.conversionRecall >= PASS.conversionRecall,
    catalogPrecision: metrics.catalogPrecision >= PASS.catalogPrecision,
    liveDetectP95Ms: metrics.liveDetectP95Ms <= PASS.liveDetectP95Ms,
    ocrMatchP95Ms: metrics.ocrMatchP95Ms <= PASS.ocrMatchP95Ms,
    shelf10Ms: metrics.shelf10Ms <= PASS.shelf10Ms,
  };
  const passed = Object.values(gates).every(Boolean);

  const bucketCounts = misses.reduce<Record<string, number>>((acc, miss) => {
    acc[miss.bucket] = (acc[miss.bucket] ?? 0) + 1;
    return acc;
  }, {});

  const report = {
    corpusVersion: manifest.version,
    generatedAt: new Date().toISOString(),
    passed,
    metrics,
    gates,
    passBars: PASS,
    bucketCounts,
    misses,
  };

  mkdirSync(join(ROOT, 'evals'), { recursive: true });
  writeFileSync(join(ROOT, 'evals', 'last-report.json'), `${JSON.stringify(report, null, 2)}\n`);

  const md = [
    '# Shelf eval scorecard',
    '',
    `Corpus v${manifest.version} · ${passed ? 'PASS' : 'FAIL'}`,
    '',
    '| Metric | Value | Bar | Gate |',
    '|---|---:|---:|---|',
    `| Wrong-book auto-add rate | ${(metrics.wrongBookAutoAddRate * 100).toFixed(1)}% (${metrics.wrongAutoAdds}) | 0.0% | ${gates.fpr ? 'PASS' : 'FAIL'} |`,
    `| Spine detection F1 | ${metrics.detectF1.toFixed(3)} | ≥ 0.85 | ${gates.detectF1 ? 'PASS' : 'FAIL'} |`,
    `| Detection F1 clean | ${metrics.detectF1Clean.toFixed(3)} | ≥ 0.90 | ${gates.detectF1Clean ? 'PASS' : 'FAIL'} |`,
    `| Detection F1 stress | ${metrics.detectF1Stress.toFixed(3)} | ≥ 0.75 | ${gates.detectF1Stress ? 'PASS' : 'FAIL'} |`,
    `| Top-1 conversion recall | ${metrics.conversionRecall.toFixed(3)} | ≥ 0.80 | ${gates.conversionRecall ? 'PASS' : 'FAIL'} |`,
    `| Catalog match precision | ${metrics.catalogPrecision.toFixed(3)} | ≥ 0.98 | ${gates.catalogPrecision ? 'PASS' : 'FAIL'} |`,
    `| Live detect p95 | ${metrics.liveDetectP95Ms.toFixed(1)} ms | ≤ 80 ms | ${gates.liveDetectP95Ms ? 'PASS' : 'FAIL'} |`,
    `| OCR+match p95 | ${metrics.ocrMatchP95Ms.toFixed(1)} ms | ≤ 900 ms | ${gates.ocrMatchP95Ms ? 'PASS' : 'FAIL'} |`,
    `| 10-book shelf scan | ${metrics.shelf10Ms.toFixed(0)} ms | ≤ 15000 ms | ${gates.shelf10Ms ? 'PASS' : 'FAIL'} |`,
    '',
    '## Miss buckets',
    '',
    ...Object.entries(bucketCounts).map(([bucket, count]) => `- ${bucket}: ${count}`),
    '',
    '## Misses',
    '',
    ...misses.slice(0, 80).map((miss) => `- \`${miss.bucket}\` ${miss.caseId}: ${miss.detail}`),
    misses.length > 80 ? `- … ${misses.length - 80} more` : '',
    '',
  ].join('\n');
  writeFileSync(join(ROOT, 'evals', 'last-report.md'), md);

  console.log(md);
  if (!passed && process.env.SHELF_EVAL_REPORT_ONLY !== '1') process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
