# Multi-row shelf recognition: release and device acceptance

This branch consolidates the fixture benchmark, enhanced OCR and catalog ranking work from draft PRs 211–213, the four December 26 live review fixes, and multi-row detection, coverage and exact-edition verification.

## Recognition and edge-case behavior

- Detect shelf bands independently; exclude persistent outer structural rails; trim empty height; split horizontal stacks on persistent seams. Keep clipped regions visible but prevent automatic writes from them. Row numbers are relative to the current camera view, not permanent shelf IDs.
- Match live tracks using overlap and visual appearance, abstain on ambiguous associations, reacquire cautiously after misses, and discard late OCR after pans/resizes/focus changes. Avoid repeated OCR monopolizing a frame.
- Read both spine orientations and an upright variant, enhance low contrast/very small text, and use the original-resolution crop rather than an upscaled preview. The photo path fairly budgets 48 OCR regions across rows, shows up to 160 detected regions, and explicitly labels deferred/omitted regions. Live review queues at most 100 rows.
- Per-visible-row counts distinguish pending, readable, exhausted, edge-clipped and completed tracks. Focus a row or retry difficult visible reads. An exhausted unreadable region is recoverable in review.
- Rank Google Books and Open Library work matches by title similarity and author evidence, abstain on ambiguous work matches, and batch-match up to 20 live title/author reviews at a time (two concurrent queries). Never infer an ISBN or edition-specific cover/page count from a work-level match. Manual changes, skips and removals are not overwritten.
- A literal printed ISBN must pass the checksum and book-prefix checks. Equivalent ISBN-10/13 identifiers are canonicalized, conflicting observed identifiers abstain, and strict catalog lookup selects only an exact identifier (Google) or matching keyed entry without conflicting identifiers (Open Library). The Auto save path requires repeated stable ISBN evidence and no clipping; unidentified editions retain a review flag and cannot receive an unverified catalog cover.
- Vision suggestions have no reliable geometry; keep them unlocated, unchecked and without an edition. Never align them to boxes by list position.

## Physical-device release gate (not measured by the synthetic suite)

Use the preview on iPhone Safari, installed iOS PWA and Android Chrome, with Auto initially off. Do not import the test suggestions into a real library unless you want those books.

1. Count and record real ground truth: at least 100 books, at least 8 rows, including horizontal stacks, narrow/thick books, staggered heights, dark/light/glossy/embossed, worn, faded, mixed orientation and non-Latin spines. Record title/author and known *physical-edition* ISBN separately.
2. Start with one well-lit row; slowly pan left-to-right and hold. Confirm visible coverage and focus row controls. Move between rows, then pan in the opposite direction; compare accumulated unique suggestions vs actual books.
3. Repeat in dim light, glare, angled perspective, partial framing, motion blur, occlusion and identical adjacent editions. Retry difficult reads; check that unknowns do not borrow a neighboring title or edition.
4. Test multi-row capture and upload: review source-coordinate boxes, out-of-order vision suggestions and large shelves (deferred/omitted counts); scan deferred rows closer.
5. Test deliberate edits, skip and delete, barcode lookup, rejected duplicate, same-title different edition, and renamed/reacquired track. Confirm edits are never replaced. Test airplane mode, slow catalog response, background/resume, cancel, orientation change, camera switch, and offline queue steady-state.
6. Enable Auto only against a test library. Check one correct repeated ISBN write, duplicates, conflicting identifiers, clipped reads, and offline reconnection. Require zero wrong-edition automatic writes in the acceptance sample.

### Proposed targets, not achieved claims

Measure physical-book detection recall ≥95% in clear well-lit view; title/author exact precision ≥95% on readable spines; title/author recall ≥90% across the defined sample; 100% measured exact-edition precision on auto-added records; duplicate suggestion rate ≤2%; median first useful recognition ≤3s, p95 ≤10s. Report poor-light, angle, stacks, language and narrow-spine cases separately; report sample size and denominators. Time frame-to-first-review and time-to-row completion; test 10-minute sessions for responsiveness and heat. Use the existing benchmark script with locally kept ground truth (see live-shelf-benchmark.md). These are targets, not results.

Known limitations: heuristic visual row segmentation cannot guarantee that unseparated, occluded, severely angled or visually identical spines are detected or tracked during aggressive pans. Live row coverage describes only detected regions, not absolute shelf completeness. OCR language coverage is dependent on the configured recognition model. No physical device or real shelf inventory was available for this change.
