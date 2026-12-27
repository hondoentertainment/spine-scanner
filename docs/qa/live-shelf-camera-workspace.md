# Camera-first live shelf workspace and recognition hardening

## Scope

The Shelf mode opens the same camera element in a CSS viewport-sized workspace, including iOS Safari/PWA fallback where the native fullscreen API is unavailable. The dock is compact by default: review, pause/resume, row coverage and capture are always available; Tools reveals mode selection and secondary photo actions. On short landscape screens the dock moves to the side. Exit expanded scanner or Escape returns to the existing scan page. No camera restart is required when widening or narrowing the workspace. Row details are collapsed initially, outlines use transparent interiors, and a label toggle can remove text from the feed. Buttons communicate state by text/shape as well as color.

The shelf video and source-coordinate overlay both use contain (no cropped-off books). This fixes the inline object-fit mismatch highlighted in PR #214. The viewport is sized for at least about two-thirds of the available vertical area in the compact portrait layout, subject to browser safe-area insets, and most of the horizontal area in short landscape. This is a layout goal and CSS allocation, not a measured physical-device result.

## Recognition and reframe safeguards

- Preserve numeric and short alphanumeric titles, single-letter and ideographic titles, including 1984, 1Q84 and V.
- Extract separate printed checksum-valid ISBNs without consuming a year, price supplement, or separately labelled equivalent ISBN. No generated/repaired ISBN from an unbroken invalid number. Preserve the sole ISBN across photo OCR orientations, and preserve literal live evidence without counting a text-only pass as edition corroboration.
- Keep edge books in a tight single-row frame; only exclude persistent border rails when multi-row evidence exists. Reset attempt budget and corroboration when an edge book moves fully into view.
- Focus a row by its visible track identities, not a floating row number. If anchors disappear or split evenly, stop row-focused reads until the reader selects another row or All visible rows.
- Explicitly pause/resume recognition without stopping the camera. In-flight results after pause, retry, focus changes, backgrounding, or track replacement cannot contribute corroboration. Resume with fresh geometry.
- Expose exhausted OCR/capture failures as unchecked editable items, once per track/retry. Contradictory ISBN evidence downgrades provisional review suggestions, but never overwrites an explicit user decision or edit.

## Validation

Automated tests cover numeric titles, formatted/supplemented/multiple ISBNs, photo evidence fusion, clipped edge spines, focus renumbering, lost focus, failed OCR retry recovery, pause/resume stale evidence, conflicting ISBN review, and containment mapping. The browser regression uses a synthetic canvas video stream and checks compact viewport share, overlay fit, control reachability, Tools/exit, and the same video element at 375×667, 393×852, and 852×393. Browser test must run on CI; the local execution environment has no functional Chromium binary.

Physical-device release validation remains required: iPhone Safari, installed PWA and Android; measure actual image visibility and no control overlap in both orientations; test browser bars/safe areas and accessibility zoom; scan a densely packed real shelf, pause to reframe, focus a lower row and pan until its original anchors leave view, retry failed/edge reads, test capture/photo fallback, and confirm no wrong-edition auto-writes. Follow world-class-shelf-recognition.md for the recognition metric targets.
