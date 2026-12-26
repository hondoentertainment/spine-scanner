# Live OCR enhancement — weak or small spines

## What changes

Live Shelf and Auto still perform at most one OCR call per scheduled tick. The first three attempts (orientation search) use original crops. The next group of three uses a separately prepared, lossless OCR crop; later groups alternate raw and enhanced. When a reliable orientation is already known, the existing orientation preference stays in effect. Original camera JPEGs remain the review previews. A failed enhancement falls back to the original crop; no title-only read can auto-add. Pending Auto writes continue through both retry variants.

The enhanced crop scales narrow text toward a 96-pixel short edge (up to 3×), capped at a 1,280-pixel longest edge and 480,000 pixels. A robust luminance stretch ignores extreme outliers, caps contrast gain at 8× and inverts only likely light-on-dark lettering. Flat/clean crops avoid unnecessary pixel changes. This does not restore information lost to blur or fully clipped glare.

## Synthetic regression fixtures

Both original synthetic labels depict fictional title Harbor Field Notes, by Avery North, with ISBN 9780306406157 used solely as a test input, not an edition claim. Rasterized with DejaVu Sans and Pillow, with seeded luminance noise, a slight gradient and a few highlight pixels outside the lettering.

- `e2e/fixtures/ocr-dim-spine.png`: 900×230, 42px type. Exact title, author and ISBN are required after enhancement. Local unenhanced and enhanced Tesseract both recognized all three at confidence 95.
- `e2e/fixtures/ocr-tiny-dim-spine.png`: 344×88, 16px type. The local raw Tesseract pass returned empty text (confidence 0); the enhanced pass returned the exact ISBN (confidence 44) but imperfect title text. The regression requires the exact extracted checksum-valid ISBN, not title/author or raw failure; future OCR versions may improve raw results. This low-confidence result is not yet eligible for auto-add.

Run `RUN_OCR_INTEGRATION=1 npm test -- src/shelf/__tests__/liveOcrEnhancement.integration.test.ts`. These fixtures exercise pixel enhancement and actual Tesseract, not physical camera optics or detection recall.

## Physical acceptance

Use a guest/test library; do not use production book records for experiments.

1. On the same phone and the same 20-book shelf, compare the baseline and candidate for the same scan duration, at normal lighting and then dim lighting. Include thin, black/dark, metallic/reflective and high-contrast spines.
2. Record all review suggestions (including wrong/skipped ones), time to first confirmed read, duplicate suggestions and missed books. In the baseline and candidate, verify the review thumbnails remain natural color, not grayscale/inverted. Use the PR #211 benchmark when it is available.
3. For low-contrast spines, hold the camera still across at least six OCR attempts on an individual spine. Check that failed original reads can still recover. Move closer or change lighting for unreadable/glared text.
4. Verify Shelf mode never writes until confirmation, Auto never saves title-only guesses, and checksum-valid ISBNs still need fresh corroboration. Keep, edit or Skip a displayed book and scan it again; the existing user decision must remain intact.
5. Pan across the shelf, leave and re-enter the camera view, then repeat. Confirm no stale book identity, no duplicate write or UI lockup. Observe latency, dropped frames, device heat and battery qualitatively.
6. Record device/browser/build SHA, conditions and outcomes. Do not report a real-world recognition improvement until matched device tests have been completed.
