# NookEdit PDF slices

Last updated: 2026-12-20

NookEdit's PDF work ships one slice at a time, one branch per slice, so each
change can be reviewed, tested, and released without mixing unrelated PDF
rewrites. A slice lands on `master` through a pull request, bumps NookEdit's
minor version while it is in the `0.x` range, and is published with its own
`nookedit-vX.Y.Z` tag when it is ready.

## Branch workflow

- Start each slice from an up-to-date `master` on its own `feat/pdf-*` branch;
  do not stack slices or mix them in one pull request.
- Keep the slice's design notes, decisions, test coverage, and status in this
  file, and record the user-visible change in `CHANGELOG.md`. Update
  `docs/architecture.md` and `docs/deferred-work.md` when behavior or limits
  change.
- Run the workspace tests, Rust tests, version check, desktop build, and the
  debug headless check before opening the pull request.
- Merge with a squash merge after CI is green, delete the branch, then cut the
  release tag from `master` only when publishing. The next slice starts from
  the merged `master`, not from the previous slice branch.

## Slice plan

| # | Slice | Branch | Version | Status |
| --- | --- | --- | --- | --- |
| 1 | Signatures and annotation properties | `feat/pdf-signatures` | 0.2.0 | Released 2026-12-18 |
| 2 | Interactive editing UX | `feat/pdf-editing-ux` | 0.3.0 | Released 2026-12-19 |
| 3 | Page operations and inline form filling | `feat/pdf-page-ops` | 0.4.0 | Released 2026-12-20 |
| 4 | True redaction | `feat/pdf-redaction` | 0.5.0 | Planned |
| 5 | Encryption, certificate signatures, compression, metadata | `feat/pdf-security-metadata` | 0.6.0 | Later |

### Slice 1 — Signatures (NookEdit 0.2.0)

Released 2026-12-18 as
[`nookedit-v0.2.0`](https://github.com/anti00noir/nooksuite/releases/tag/nookedit-v0.2.0).

What ships:

- **Create signatures three ways.** Type a name using the bundled Caveat font
  (SIL Open Font License 1.1, subset-embedded with `@pdf-lib/fontkit`), draw
  with a pointer or pen, or upload a PNG/JPEG image. Pick an ink color and an
  optional date stamp.
- **Keep them editable.** A placed signature is a visible `Stamp` annotation
  with an appearance stream (`image` XObject for drawn/uploaded, Caveat text for
  typed). A hidden `Stamp` marker beside it stores the source, color, and date
  as JSON, with matching stable `NM` ids. On reopen NookEdit pairs the two and
  shows the signature as an editable annotation. Moving, resizing, recoloring,
  changing the date, editing the typed name, or deleting updates or removes
  both dictionaries.
- **Saved reusable signatures.** Signatures saved for reuse live under the app
  config directory in `signatures/` (not in the shared library), managed by the
  Rust `signatures` module and the `list_saved_signatures`, `save_signature`,
  and `delete_signature` commands. Every document can use them; they never
  appear as library records.
- **Properties bar and annotation undo/redo.** Selecting an annotation shows a
  properties bar (kind, contents, text-box size, signature colors and date,
  delete). Annotation edits have their own undo/redo history with coalesced
  drags, resizes, typing, and color changes, cleared on save or revert.
- **Flatten only on explicit export.** **More -> Flatten annotations and forms
  on export** builds a copy with annotation appearances painted into page
  content, AcroForm fields flattened, and all annotation dictionaries and
  hidden markers removed. The library copy is never flattened by saving and
  keeps its editable annotations.

Decisions:

- Visual signatures are ordinary PDF `Stamp` annotations plus a hidden source
  marker, not digital/certificate signatures. Certificate signing remains
  deferred until a signing setup exists.
- The typed-signature font is bundled rather than relying on a system font, so
  appearance streams are reproducible on machines without handwriting fonts.
- Saved signatures use the app config directory, like recovery drafts, so they
  are not copied into or synced with a library folder.
- Flattening is an export option, never a save side effect. Flattened exports
  are final copies; users who need to edit later should keep or publish from
  the library copy.
- A slice is developed on its own branch and merged by squash after CI; the
  release tag is cut from `master` when publishing.

Tests for this slice:

- Rust unit tests cover the saved-signature store (validation, save/list/
  delete, rejecting traversal ids and malformed payloads).
- The Tauri/WebView2 headless run saves, lists, and deletes a saved signature
  over IPC; writes typed and image signatures; verifies the visible stamps and
  hidden markers on reopen; moves, recolors, dates, resizes, and deletes them;
  verifies the hidden marker is cleaned up; and verifies a flattened export
  removes annotations while keeping typed text extractable and the library copy
  editable.

### Slice 2 — Interactive editing UX (NookEdit 0.3.0)

Released 2026-12-19 as
[`nookedit-v0.3.0`](https://github.com/anti00noir/nooksuite/releases/tag/nookedit-v0.3.0).

Implemented on `feat/pdf-editing-ux`. The viewer now separates reading from
editing and gives text, annotations, forms, and page changes one selection
model and one history stack.

What ships:

- **Explicit Read and Edit modes.** PDFs open in Read mode, where annotation
  hit targets, resize handles, inline inputs, tool panels, page action buttons,
  and editing controls are hidden or disabled. The toolbar's Read/Edit control
  switches to Edit mode, which reveals Undo, Redo, Revert, Form, Annotate,
  Sign, Edit text, and the page-grid rotate/move/duplicate/delete actions.
- **Unified selection and properties bar.** Selecting any annotation or
  editable text line shows one properties bar (`PdfPropertiesBar`). Annotation
  selection shows contents, size, color, signature date, or delete controls as
  appropriate; text-line selection shows the replacement text, the original
  text when edited, Apply, Cancel, and Clear. Selecting one kind of object
  clears the other.
- **Inline on-canvas typing.** A selected text box gets an in-place textarea
  (Enter commits, Shift+Enter inserts a newline, Escape cancels). With **Edit
  text** open, clicking a horizontal line replaces it with an inline input
  seeded from the current text; Enter or blur applies, Escape cancels, and the
  same draft stays in sync with the properties bar. Focus moving from the
  canvas input to the properties bar no longer dismisses the line or records
  an unchanged edit.
- **Document search.** **Find** on the PDF toolbar or `Ctrl+F` opens a search
  bar. Queries search every page in the current plan order (including
  reordered or duplicated pages) and unsaved text edits, case-insensitively,
  as literal substrings. Matches are capped at 500, highlighted on the current
  page with the active hit emphasized, and navigated with Next/Previous
  buttons, Enter/Shift+Enter, or Escape to close. Search works in Read mode.
- **One undo/redo stack.** Page-plan changes, form values, annotation drafts
  and saved-annotation edits, and in-place text edits all record a
  `PdfEditorSnapshot` into one `PdfHistory` (`lib/pdf-history.ts`). Consecutive
  same-tag changes (typing in one annotation or text field, dragging, or
  resizing) coalesce within 1200 ms; history keeps up to 100 steps. Undo,
  Redo, and Revert are in the Edit toolbar, with `Ctrl+Z`, `Ctrl+Shift+Z`, and
  `Ctrl+Y` (Cmd on macOS) outside typing targets. Saving, reverting, or
  reopening the document clears history.

Decisions:

- Read mode is the default so opening a PDF cannot accidentally move, delete,
  or type into anything; switching to Read discards an in-progress selection
  and hides all edit surfaces.
- History is stored as pure snapshot records rather than per-editor undo
  stacks, so an undo always reverses the last change regardless of whether it
  came from the page grid, a form field, an annotation, or a text line.
  Restoring a snapshot replaces the page plan directly without consuming a
  reducer history entry.
- Search reads the pdf.js text layer for the planned pages rather than raw PDF
  streams, so page order and unsaved text edits are reflected. Match
  rectangles are proportioned across the line box because the text extractor
  does not retain per-glyph positions.
- Inline inputs commit on blur/Enter and keep the selection when the text is
  unchanged; the old `PdfAnnotationBar` was removed in favor of the unified
  properties bar, and `PdfTextPanel` now only reviews pending changes.

Tests for this slice:

- The Tauri/WebView2 headless run exercises `lib/pdf-history.ts` and
  `lib/pdf-search.ts` against the 100-page fixture: recording page, form,
  annotation, and text snapshots on one stack; four-step undo and redo;
  same-tag coalescing versus a separate tag; dropping the redo branch after a
  new change; replacing the page plan from a snapshot; searching the plan in
  order; case-insensitive literal matching; the 500-hit cap and blank queries;
  hiding an original line while finding its unsaved text edit; and following
  an edit when its page moves. It reports `pdfEditing` and fails the run if
  any check is false.
- The existing headless checks for page operations, forms, annotations,
  signatures, text edits, compose, and the desktop build and workspace tests
  cover the save/export paths the unified history restores.

### Slice 3 — Page operations and inline form filling (NookEdit 0.4.0)

Released 2026-12-20 as
[`nookedit-v0.4.0`](https://github.com/anti00noir/nooksuite/releases/tag/nookedit-v0.4.0).

Implemented on `feat/pdf-page-ops`. PDFs can gain blank, external, and image
pages, export selected pages, merge with page ranges, and fill AcroForm widgets
directly on the page.

What ships:

- **Insert pages.** In Edit mode, **Insert** adds blank pages (custom size and
  count), selected pages from another PDF with `1-3, 6` page ranges, or
  PNG/JPEG images fitted to pages. Pages are inserted before or after the
  current page, at the start, or at the end. Inserted pages preview on the
  canvas and in lazy thumbnails, and can be rotated, moved, duplicated,
  deleted, and undone like source pages before saving.
- **Extract pages.** **Extract** selects pages from the current plan with
  checkboxes plus All/None/Odd/Even shortcuts and creates a new library PDF
  (`<name> - extracted.pdf`) in the current page order, including pending
  page, annotation, and text edits.
- **Ordered, ranged merging.** The library **Merge PDFs** dialog reorders
  selected files and accepts a page range per file; an empty field includes
  every page. Invalid ranges report the file name.
- **Inline form filling.** Edit mode's **Fill on page** toggle overlays native
  text inputs, textareas, checkboxes, radio buttons, and selects on the current
  page at each AcroForm widget's rectangle. The overlay shares values and the
  unified undo/redo stack with the side Form panel.

Decisions:

- Inserted plan entries use `source: -1` and carry a `PageInsert` (`blank`,
  `pdf`, or `image`). They join the page plan's rotate/move/duplicate/delete/
  undo actions. External PDF documents are loaded once per shared byte array
  for previews; images are fitted into their page boxes with aspect ratio
  preserved.
- Saving extracts source pages first with pdf.js `extractPages()` (keeping
  AcroForm and outlines), then interleaves inserted pages with pdf-lib
  `insertPage`. Plans made only of inserted pages start from a blank pdf-lib
  document. Extra rotations still apply by plan index. On Save, the viewer
  resets its plan so inserted pages become regular source pages.
- An inserted page is preview-only until saved: text editing, search,
  annotations, inline forms, and hit targets apply to source pages. After Save
  its content is part of the rewritten PDF and is edited like any other page.
- `parsePageRangeList()` parses 1-based comma-separated pages and inclusive
  ranges into zero-based page indices; an empty input selects every page,
  written order and repeats are preserved, and non-positive or malformed
  tokens are rejected. Out-of-range endpoints clamp to the document.
  `mergePdfParts()` uses per-source indices and `extractPdfPages()` copies the
  selected plan pages with pdf-lib `copyPages()` into a new document.
- `readFormFields()` now records each widget's PDF-space rectangle and radio
  button widget, so `PdfFormOverlay` can convert widget boxes to viewport
  coordinates with `rectToViewport()`. While inline filling is active, pdf.js
  skips those widget appearances on the canvas so they are not drawn twice.
- Insert, extract, and merge share pdf-lib's page-copy limit: page content,
  rotations, and page annotations are copied, but document-level catalog data
  such as outlines and AcroForm definitions is not carried into the new copies.

Tests for this slice:

- The Tauri/WebView2 headless run inserts a blank page, a page from another
  PDF, and a generated PNG page into a plan, rotates source and inserted pages,
  saves through the binary IPC path, reopens the bytes with pdf.js, and checks
  order, page boxes, rotations, extracted text, and painted image pixels. It
  also checks insert undo and an all-insert plan from a blank pdf-lib document,
  reporting `pdfInserts`.
- Compose checks parse valid and invalid page-range lists, extract pages in a
  custom order, and merge ordered per-source ranges, alongside the existing
  split/merge/import check, reporting `pdfCompose`.
- Form checks confirm every fixture widget has an in-page rectangle, radio
  groups list both widgets, and the viewer's PDF-to-viewport conversion lands
  on the name field. They also rotate the form page, insert a blank page, and
  add a note in one save, verifying the form widgets/values, rotation, inserted
  page, and annotation survive, reporting `pdfForms`.
- Type check, production build, workspace tests, and version checks cover the
  new dialogs, libraries, and styles. Existing page, form, annotation,
  signature, text-edit, search, history, and compose headless checks remain
  green.

### Slice 4 — True redaction (planned)

Content-removing redaction (not just black boxes), validated by text
extraction, with an irreversible-action warning. This is deliberately separate
from flattening: a flattened annotation is still recoverable from page content,
while redaction removes it.

### Slice 5 — Later (planned)

Encryption/password handling, certificate signatures, compression, and metadata
editing.
