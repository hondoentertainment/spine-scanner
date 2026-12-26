// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { PNG } from 'pngjs';
import { enhanceLiveOcrPixels } from '../liveOcrEnhancement.ts';
import { readLiveRecognition, recognitionKey } from '../liveAutoAdd.ts';
import { extractIsbnCandidates } from '../../utils/ocr.ts';

const itIf = process.env.RUN_OCR_INTEGRATION === '1' ? it : it.skip;

describe('dim spine recovery with real Tesseract', () => {
  itIf('recovers the exact title, author and checksum-valid ISBN after enhancement', async () => {
    const fixture = fileURLToPath(new URL('../../../e2e/fixtures/ocr-dim-spine.png', import.meta.url));
    const png = PNG.sync.read(readFileSync(fixture));
    const enhanced = enhanceLiveOcrPixels({ width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) });
    expect(enhanced).not.toBeNull();
    png.data.set(enhanced!);
    const { createWorker, PSM } = await import('tesseract.js');
    const worker = await createWorker('eng');
    try {
      await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
      const { data } = await worker.recognize(PNG.sync.write(png));
      const read = readLiveRecognition(data.text, data.confidence);
      expect(read.title).toBe('Harbor Field Notes');
      expect(read.author).toBe('Avery North');
      expect(read.isbn).toBe('9780306406157');
      expect(recognitionKey(read)).toBe('isbn:9780306406157');
    } finally {
      await worker.terminate();
    }
  }, 45000);
  itIf('recovers an exact ISBN from a tiny noisy dark label even when other text is incomplete', async () => {
    const fixture = fileURLToPath(new URL('../../../e2e/fixtures/ocr-tiny-dim-spine.png', import.meta.url));
    const png = PNG.sync.read(readFileSync(fixture));
    const enhanced = enhanceLiveOcrPixels({ width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) });
    expect(enhanced).not.toBeNull();
    png.data.set(enhanced!);
    const { createWorker, PSM } = await import('tesseract.js');
    const worker = await createWorker('eng');
    try {
      await worker.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
      const { data } = await worker.recognize(PNG.sync.write(png));
      expect(extractIsbnCandidates(data.text), data.text).toContain('9780306406157');
      expect(readLiveRecognition(data.text, data.confidence).isbn).toBe('9780306406157');
      // This fixture intentionally does not assert the title and author: the
      // tiny, noisy lettering can still be incomplete and must remain reviewable.
    } finally {
      await worker.terminate();
    }
  }, 45000);

});
