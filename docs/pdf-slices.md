# NookEdit PDF slices

Last updated: 2026-12-18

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
| 2 | Interactive editing UX | `feat/pdf-editing-ux` | 0.3.0 | Planned |
| 3 | Page operations and inline form filling | `feat/pdf-page-ops` | 0.4.0 | Planned |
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

### Slice 2 — Interactive editing UX (planned)

Unify selection and the properties bar, inline on-canvas typing, an explicit
read/edit mode, document search, and one undo/redo stack across page, form,
annotation, and text edits. Slice 1 intentionally starts annotation-only
undo/redo and the selected-annotation bar; unifying them with page history is
part of this slice.

### Slice 3 — Page operations and inline form filling (planned)

Insert blank pages or pages from another PDF or images, extract selected pages,
and merge with chosen order/ranges; fill AcroForm fields directly on the page
rather than only from the side panel.

### Slice 4 — True redaction (planned)

Content-removing redaction (not just black boxes), validated by text
extraction, with an irreversible-action warning. This is deliberately separate
from flattening: a flattened annotation is still recoverable from page content,
while redaction removes it.

### Slice 5 — Later (planned)

Encryption/password handling, certificate signatures, compression, and metadata
editing.
