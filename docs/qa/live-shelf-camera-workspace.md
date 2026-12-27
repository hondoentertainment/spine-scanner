# Live shelf scanning

## Mobile controls

Shelf mode expands the existing video element. The dock shows progress for the selected row or for all visible rows. Tap a row of outlined books to focus, tap the same row again to release it, or choose **All rows**. **Details** provides a keyboard-accessible selector and per-row counts, including partial and unreadable spines. Use **Tools** for labels, camera switching, zoom when available, alternate photo input and mode selection. **Photo** captures a still for separate review. **Review** opens the live collection. **Back to live scan** retains edits without importing books.

The video and outlines share the same contain transform. Letterbox space stays outside the touch targets. Landscape uses a side panel. Exit or Escape returns to the normal scanner. Pause suspends recognition while leaving the camera running.

## Recognition safeguards

- The app serves the English OCR model alongside its worker and WebAssembly. Other languages can still use external downloads. A first load needs the app assets.
- Estimate each column's typical color with a median so lettering does not split a book. Separate sustained seams, account for headroom above shorter books, and preserve clipped outer books. Allow one automatic retry for an exhausted edge book that moves fully into view.
- Keep numeric and short titles and extract text alongside a checksum-valid printed ISBN. Exclude malformed identifiers and price supplements. A text-only pass can fill missing fields without confirming an edition.
- Confirm a clear first title and author in the same orientation on a fresh frame. Keep weaker reads available for alternate orientations. A clipped read cannot count toward automatic addition. Shelf mode always requires review.
- Retain only the selected row's geometry and appearance across interruptions. Reacquire matching anchors at the same resolution. Ambiguous or missing anchors suspend row-focused reads. In-flight results across a focus change, pause, backgrounding, retry or replacement are discarded.
- Preserve user decisions and edits across pans. Conflicting ISBN evidence from any merged track revokes a provisional Keep. Leave unreadable detections editable and skipped.
- **Check catalog** checks up to 20 eligible unedited reads per batch and returns available results within 15 seconds. A work match can correct title and author. Edition details require the same canonical ISBN and compatible text. The operation keeps existing decisions and ignores edited or removed rows.

## Regression checks

The Chromium tests in `e2e/shelf-viewport.spec.ts` exercise 320×568, 375×667, 393×852 and 852×393 screens, tap-to-focus, pause/resume, action reachability and video continuity. A second test uses a five-book canvas stream and real OCR with the language CDN blocked. Check that all five titles and authors reach review and that returning preserves the queue.

Real device checks remain outstanding. Test iPhone Safari, installed PWA and Android with browser bars, safe areas and text zoom. Try glossy, dark, narrow, tilted and tightly packed books. Pan across multiple rows, briefly leave the app, retry unreadable spines, check conflicts against printed barcodes, and verify that a lost row cannot silently switch to another one. Synthetic cases do not measure overall accuracy. See `world-class-shelf-recognition.md` for measurement guidance.
