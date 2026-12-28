# Spine Scanner — Intelligence pilot

This is an incremental development wave, not a claim of production rollout.
The existing library, scanner, physical map, and lending APIs remain the source of truth.

| Priority | Implemented in this wave | Remaining gate |
| --- | --- | --- |
| 1. Shelf accuracy | Human-ground-truthed field benchmark in Data → Intelligence: precision, recall, verified throughput, optional same-books manual comparison, JSON export | Measure real shelves and devices; no fabricated success rates |
| 2. Physical map | Assign room, bookcase, and shelf in one scan-review action; accepted ISBN and photo-only copies appear in the existing physical map | Verify with real shelf photos and sync |
| 3. Duplicates/editions | Exact ISBNs remain deterministic; matching title/author at another ISBN produces an advisory and never silently merges a copy | Test translated, revised, and multi-copy editions with collectors |
| 4. Recommendations | Time-to-finish window based on reader pace; unavailable loaned copies and unknown-page books excluded from constrained suggestions | Validate relevance against reader choices |
| 5. Sync trust | Abort on incomplete pull; retain safely pulled union and unresolved conflicts after partial writes; targeted scan upserts, web account parking and in-flight edit reconciliation | Verify real devices, retry paths and explicit cross-device deletion/tombstones |
| 6. Household | Private borrower-grouped active lending ledger with confirmed return and exact-copy navigation | Shared-account/role-based collaborative households require separate permissions and migration review |
| 7. Hondo Life Intelligence | Versioned aggregate reading snapshot for Intellectual pillar, manually downloadable; no titles, notes, ISBNs, names, or account IDs | Authenticated Hondo ingestion with explicit account mapping and schema validation; do not expose service credentials in the browser |
| 8. Commercialization | Downloadable collection audit pilot capability, plus launch gates below | No active billing, paywall, or public pricing |

## Field validation

Recruit 10 consenting library owners; each catalogs one shelf with previously uncataloged target books.
Record target count, initial detections, initially correct matches, verified saved copies, and end-to-end elapsed seconds (capture through review/save). Repeat comparable targets manually if the owner chooses. Download measured logs from Data → Intelligence; aggregate without images or identifying details. Accuracy is measured against the human ground truth, not inferred from the scanner's confidence.

Decision targets (hypotheses, not actual results): at least 90% verified completion and a median 1.5× improvement over manual cataloging, with no duplicate-suppression or data-loss regressions. Use low light, glossy jackets, multilingual spines, duplicate editions and missing ISBNs. Confirm keyboard and real-device accessibility.

## Commercial experiment

Keep capture, personal library ownership, backups, basic lending, and privacy controls free. Pilot inventory quality reports and import-cleanup services with explicit consent. Candidate premium tiers (unvalidated): advanced household workflows, bulk audit/reporting, and collector-grade catalog reconciliation. Establish willingness to pay through interviews and a nonbinding paid-service offer before pricing; payment processing, entitlements, tax and refund support, privacy/security review, and support operations are release gates. Do not charge or enroll anyone from the pilot UI.

## Hondo contract

The JSON schema hondo.life-intelligence.reading.v1 is an aggregate on-device snapshot, timestamped and scoped to the local calendar year. It is intentionally a manual download. Ingestion must authenticate the intended private Hondo account, validate types/version, upsert by source+year, reject unsupported versions, and avoid transmitting per-book or borrower data. Until that endpoint exists, a downloaded file is not a live integration.

## Sync resilience follow-up

A device snapshot is not an authoritative replacement. Scanner additions upsert only the added IDs; online scan undo deletes only the selected copy scoped to the signed-in account. A successful pull followed by a failed write retains the combined library and pending state. Unresolved conflict copies survive a retry. The web client parks the previous account's library and ignores stale account responses, and reconciles edits performed during a sync. General cross-device deletion/tombstones and physical device tests are still release gates; no production data was used for regression tests.
