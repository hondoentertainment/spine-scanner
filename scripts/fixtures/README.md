# OCR validation fixtures

`ocr-digit-atlas.png` is an original synthetic raster of digits 0–9 in DejaVu Sans (60 px), rendered as ten 39×76 px cells with a white background. It is a test input, not an image of a commercial book. The atlas is committed to allow deterministic generation using only the existing `pngjs` dependency, without requiring fonts or Pillow in CI.

`npm run generate-ocr-fixture` regenerates `e2e/fixtures/book-spine-isbn.png` from the atlas. Run `npm run generate-ocr-fixture -- --check` to verify that the committed fixture exactly matches the generator output.

`e2e/fixtures/ocr-live-catalog.png` is a separate synthetic label: Harbor Field Notes, by Avery North, ISBN 9780306406157. The title/author are fictional and the valid ISBN is used only as a test value, not as a claim about an actual edition. Font: DejaVu Sans 48 px; 1100×280 px; black on white; 12 px line spacing. It exercises unfiltered title/author/ISBN OCR and the live-recognition parser.

The opt-in integration tests use the actual Tesseract engine and require the exact ISBN, and the exact title/author/ISBN for the multi-line fixture. They do not validate camera detection, crop geometry, live tracking or recognition on a real bookshelf. Use the physical-device acceptance procedure for those.
