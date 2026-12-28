// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractIsbnCandidates } from '../ocr';
import { isValidIsbn } from '../isbnValidation';
import { readLiveRecognition, recognitionKey } from '../../shelf/liveAutoAdd';

const __dirname = dirname(fileURLToPath(import.meta.url));
const runIntegration = process.env.RUN_OCR_INTEGRATION === '1';
const itIf = runIntegration ? it : it.skip;
const fixture = (name: string) => {
  const path = join(__dirname, '..', '..', '..', 'e2e', 'fixtures', name);
  if (!existsSync(path)) throw new Error(`OCR fixture not found: ${path}`);
  return readFileSync(path);
};

describe('OCR image fixture (tesseract)', () => {
  itIf('recognizes the exact checksum-valid ISBN from the single-line fixture', async () => {
    const { createWorker, PSM } = await import('tesseract.js');
    const worker = await createWorker('eng');
    try {
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789X',
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
      });
      const expectedIsbn = '9780306406157';
      const { data: { text } } = await worker.recognize(fixture('book-spine-isbn.png'));
      const candidates = extractIsbnCandidates(text);
      expect(candidates, `OCR output: ${JSON.stringify(text)}`).toContain(expectedIsbn);
      expect(isValidIsbn(expectedIsbn)).toBe(true);
    } finally {
      await worker.terminate();
    }
  }, 45000);

  itIf('recognizes a complete live shelf label with title, author, and ISBN', async () => {
    const { createWorker, PSM } = await import('tesseract.js');
    const worker = await createWorker('eng');
    try {
      await worker.setParameters({
        tessedit_char_whitelist: '',
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      });
      const { data } = await worker.recognize(fixture('ocr-live-catalog.png'));
      const read = readLiveRecognition(data.text, data.confidence);
      expect(read.title).toBe('Harbor Field Notes');
      expect(read.author).toBe('Avery North');
      expect(read.isbn).toBe('9780306406157');
      expect(recognitionKey(read)).toBe('isbn:9780306406157');
      expect(isValidIsbn(read.isbn)).toBe(true);
    } finally {
      await worker.terminate();
    }
  }, 45000);
});
