# Intelligent shelf catalog recognition

## Behavior and boundaries

The existing live Shelf/Auto camera, tracking, ISBN corroboration, review ownership and Skip/Keep policies are unchanged. No per-frame catalog requests are added; the Auto write boundary also rejects missing or invalid ISBNs before any lookup or save, even if called outside the scheduler. Photo-based title-only lookup can enrich a confidently matched *work*. Live and photo reviews provide ranked alternatives on explicit catalog search; uncertain title-only rows expose a one-tap Find catalog match action. Nothing is saved until the reader confirms.

- Google Books and Open Library are queried in parallel, with at most five candidates from each, eight-second independent deadlines, and bounded title/author strings. Broad text search is used so small OCR spelling errors can return relevant candidates; local verification controls ranking.
- Unicode-aware normalization handles punctuation, casing and Latin accents; bounded edit distance handles dropped/transposed letters. Short titles, different number/volume identifiers, and conflicting subtitles are treated conservatively.
- Title/author weights (75/25), a small cross-catalog work-agreement bonus, and conservative thresholds rank candidates. Full title evidence must be at least 0.88 and verified author evidence at least 0.92 for automatic work enrichment. Competing plausible works within 0.07 cause abstention. These are **heuristic scores, not calibrated probabilities**.
- Missing, surname-only or initial-only author evidence cannot produce an automatic work match. Full names with compatible optional middle initials can match; contradictory authors cannot. The evidence protects against a different book sharing a short title. Exact work agreement across two providers is not the same as agreement about editions.
- Google volume identifiers and Open Library work ISBN lists are checksum/prefix validated and canonicalized. A title-only automatic result never assigns an edition ISBN, cover or page count. An ambiguous Open Library work with multiple valid editions has no suggested ISBN; a reader can scan a barcode or explicitly choose a catalog edition. Different valid editions remain separately selectable; equivalent ISBN-10/13 review rows are collapsed when work identity agrees.
- Existing offline/OCR/manual fallbacks, review decisions, user edits and verified ISBN lookup remain intact. No new dependencies; no library migration.

## Regression and physical acceptance

1. Run the catalog ranking, lookup, shelf review and shelf scan flow tests. Mocked providers deliberately return a wrong first result, a correct later result, conflicting author names, OCR typos, similar titles, missing author, conflicting subtitles, ISBN-10/13 equivalents, multiple editions, invalid ISBNs, offline responses and a timeout.
2. Open the candidate on an iPhone in a test/guest library. Scan a shelf with 20 known books, including two books by the same author with similar titles and alternate editions. Do not accept unverified matches without reading their title/author and edition.
3. For a title-only result, tap **Find catalog match**. Verify stronger candidates appear ahead of weaker ones; author and catalog work-agreement labels are shown when available. Verify the row is not modified before selecting a result, an ambiguous catalog work shows no ISBN, and the natural camera crop remains available.
4. Select a work without an edition. Verify ISBN remains blank, barcode lookup remains available, and a confirmed import without a scanned or selected ISBN is a photo-only entry. Select a known correct catalog edition in another row and verify its ISBN; scan the barcode of a third.
5. Manually edit and explicitly Skip an uncertain row, resume scanning, and verify neither decision is overwritten. Verify title-only reads never auto-add; validated ISBN auto-add still needs fresh corroboration.
6. Repeat with network unavailable and one provider timing out; existing OCR text and manual review must remain usable. Record exact work matches, wrong suggestions, misses and false edition matches on the same shelf before and after the build. PR #211 supplies a scoring CLI when available.

The synthetic/mocked tests measure ranking logic and review behavior, not actual catalog availability or phone-camera accuracy. The 5-result provider cap and conservative author verification may miss correct but lower-ranked catalog records; explicit search and barcode/manual corrections remain available.
