# Measure live bookshelf recognition on a phone

1. Use the same physical shelf, device, lighting and scan duration for baseline and candidate builds. Record device/browser, build commit, scan mode, and time.
2. Count physical books, including multiple copies of the same edition. Record known title/author and optionally the verified ISBN in the expected array of a local copy of `live-shelf-benchmark.example.json`.
3. Use a test/guest library. Scan in Shelf mode, then open Review live results. Record **all** suggestions before editing, including skipped, wrong, unidentified and repeated rows. Leave unknown values empty; do not correct them for this snapshot.
4. Run `npm run benchmark:live-shelf -- /path/to/results.json`. Record the JSON output next to the build SHA; repeat the same procedure after the change.

The scorer reports two independent one-to-one exact-match metrics, not fuzzy catalog accuracy:

- Title/author: case, Unicode normalization and whitespace normalized. Missing information, unknown placeholders, and incorrect names do not match.
- ISBN edition: only checksum-valid ISBNs are normalized to ISBN-13. Recall denominator is books with a known ground-truth ISBN; precision denominator is observed checksum-valid ISBNs (unmatched valid ISBNs are not necessarily wrong if ground truth has missing ISBNs). Missing and invalid observations are reported separately.
- "Duplicate suggestions" means observed copies exceeding known ground-truth multiplicity; repeated unknown identities are separately counted. A shelf with two true copies is not penalized for two suggestions.
- Zero denominators return null; never report 100% for an unmeasured result.

The sample file is synthetic, not a result from a physical shelf. This tool neither uses the camera nor adds records to your library. Keep household book inventory data in a local file outside the repository.

Run the separate device acceptance tests for corrected review rows, explicit Keep/Skip, Auto retry and duplicate-write prevention. Do not treat this benchmark as acceptance of those behaviors.
