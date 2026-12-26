#!/usr/bin/env node
/**
 * Compose a deterministic, realistic ISBN line from a pre-rendered digit atlas.
 * No system font or image-generation dependency is required at test time.
 * Run: npm run generate-ocr-fixture
 */
import { PNG } from 'pngjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ISBN = '9780306406157';
const atlas = PNG.sync.read(readFileSync(join(__dirname, 'fixtures', 'ocr-digit-atlas.png')));
const cellWidth = atlas.width / 10;
if (!Number.isInteger(cellWidth) || cellWidth <= 0) {
  throw new Error('OCR digit atlas must contain ten equal-width glyph cells.');
}
const pad = 32;
const png = new PNG({ width: ISBN.length * cellWidth + 2 * pad, height: atlas.height + 2 * pad });
png.data.fill(255);

for (const [index, digit] of [...ISBN].entries()) {
  PNG.bitblt(atlas, png, Number(digit) * cellWidth, 0, cellWidth, atlas.height, pad + index * cellWidth, pad);
}

const outDir = join(__dirname, '..', 'e2e', 'fixtures');
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, 'book-spine-isbn.png');
const bytes = PNG.sync.write(png);
if (process.argv.includes('--check')) {
  if (!readFileSync(outPath).equals(bytes)) {
    throw new Error('Committed OCR fixture differs from the generator. Run npm run generate-ocr-fixture.');
  }
  console.log(`OCR fixture verified (${ISBN})`);
} else {
  writeFileSync(outPath, bytes);
  console.log(`Generated ${outPath} (${ISBN})`);
}
