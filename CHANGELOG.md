# Changelog

Notable changes to the NookSuite tools. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and each tool follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

NookBin and NookEdit are released and tagged independently, as `nookbin-vX.Y.Z`
and `nookedit-vX.Y.Z`. While a tool is in the `0.x` range, a minor bump may
include breaking changes to the on-disk library format; those are called out
under **Changed**.

## NookBin

### 0.2.1 — 2026-12-14

A copy fix in one error message; no behaviour changed.

#### Fixed

- Sending a file over 32 MB no longer says "This proof of concept", which was
  left over from the prototype and read as if the extension were a demo.

### 0.2.0 — 2026-12-14

First public release, distributed as a zip on GitHub Releases. There is no
Chrome Web Store listing yet, so installation is manual and the extension does
not auto-update.

#### Added

- A floating panel, opened from the toolbar or with `Alt+Shift+N`, that can be
  dragged anywhere, docked to the right edge, and remembers its position.
- Sending a stored document into a page's file input without opening the file
  picker, with a simulated drag-and-drop fallback for pages that expose an
  upload area but no input.
- A local library with search, PDF/image filtering, sorting, and multi-file
  drops.
- A native messaging host client. When the host is installed, NookBin reads and
  writes the same on-disk library as NookEdit; the panel footer names the active
  source. The host is a single installer that needs no terminal, bundled with
  NookEdit or downloadable on its own.
- An extension-local IndexedDB library as a fallback when the host is absent.
- A standalone window for pages where content scripts cannot run, such as
  `chrome://` pages, the Web Store, and the PDF viewer.

#### Changed

- The manifest pins a public key, so the extension ID is now fixed across
  machines and folder locations. Installing `0.2.0` creates a new
  `chrome-extension://` origin; extension-local records stored under the
  previous path-derived ID are not carried over.
- Version format moved from `0.2` to `0.2.0`.

#### Known limits

- Only the first file input in the top frame is targeted. Upload widgets inside
  iframes, shadow DOM, or a canvas are handled only by the heuristic fallback.
- Synthetic events are ignored by pages that require trusted input.
- Injection and disk-library imports are capped at 32 MB.
- IndexedDB fallback records do not migrate to the disk library, or back.
- `file://` pages require the extension's file-URL permission.

## NookEdit

### 0.6.0 — 2026-12-25

The security and metadata slice. NookEdit can open password-protected PDFs,
add, change, or remove password protection, sign with a certificate, compress
streams, and edit document metadata.

#### Added

- **Open protected PDFs.** A password dialog accepts the user or owner password
  when the saved session password or an empty password does not open the file,
  explains when a password is wrong, and keeps the password only for the
  current session. Saving carries the chosen protection password into the next
  reopen.
- **Security dialog.** The PDF toolbar gains **Security** for keeping,
  removing, or changing protection. Protection uses AES-256 by default, offers
  AES-128 for older viewers, and requires an explicit weak-cryptography opt-in
  for RC4. User and owner passwords are required for new protection, and
  permission checkboxes control printing, changing, copying, annotating, form
  filling, accessibility extraction, and page assembly. Removing protection asks
  for confirmation.
- **Certificate signatures.** The PDF toolbar gains **Certificate** for signing
  with a PEM certificate and private key or a PKCS#12 bundle, an optional key
  passphrase, reason, location, and page. The signature is a detached PKCS#7
  CMS signature over a visible signature field and appearance. Existing
  signatures are listed with signer details, signing time, and whether they
  still cover the whole document; changing, saving, or exporting a signed PDF
  warns that existing signatures will be invalidated.
- **Lossless compression.** A **Compress** toggle recompresses unfiltered and
  Flate streams at the highest zlib level when that makes them smaller and
  writes object streams. A compression-only save that would grow the file keeps
  the original bytes.
- **Metadata editing.** The PDF toolbar gains **Properties** for editing title,
  author, subject, keywords, creator, producer, creation date, and modification
  date. Values are written to both the Info dictionary and catalog XMP, and
  cleared fields are removed.

#### Changed

- Splitting or extracting a protected PDF keeps the current encryption and
  password on each new document.
- PDFs with certificate signatures or active encryption are handled safely on
  save: encryption and signing cannot be combined in one save, and rewriting a
  signed document requires confirmation.
- Typed visual signatures use `@cantoo/fontkit` to match the updated pdf-lib
  fork.

#### Known limits

- Password protection and certificate signing cannot be combined in one save.
- Certificate signatures are not updated incrementally. Any save or export that
  rewrites the file invalidates existing signatures. There is no timestamp
  authority, revocation lookup, or trusted-root validation UI, and the visible
  signature box uses a fixed lower-left placement on the chosen page.
- Metadata dates are edited in UTC, and custom XMP namespaces are not editable.
- Compression only touches unfiltered and Flate streams. Other filters are left
  as-is, and combined edits with compression may still grow the file.

### 0.5.0 — 2026-12-23

The true redaction slice. Redaction removes the content under each marked area
from the PDF rather than covering it, then paints a black box in its place.

#### Added

- **Redact tool.** Edit mode's toolbar gains **Redact**. Drag on a source page
  to mark an area. Pending areas draw in red over the page, and the sidebar
  lists each one with its page, size, go-to-page, and remove controls plus
  **Clear all**. Marks follow their page through rotation, reordering, and
  duplication, and participate in undo/redo.
- **Content-removing redaction.** Saving or exporting with pending marks
  rewrites each marked page: text runs, painted paths, images, inline images,
  and Form XObjects that intersect a mark are removed from the content stream,
  intersecting annotations and form widgets are removed, widget field values
  and `/XFA` data are cleared, and a black box is painted last. Unreachable
  objects (old content streams, XObjects, appearance streams, and widgets) are
  pruned so their bytes are not written to the file.
- **Irreversible-action warning.** Saving, exporting, splitting, and extracting
  with pending redactions ask for confirmation first, naming the document and
  warning that the removed text, images, and annotations cannot be recovered.

#### Changed

- Pending redactions count as unsaved PDF changes and are cleared after a
  successful save or when the document is reverted or reopened.
- Saving runs redaction after flattening, so a flattened annotation or form is
  redacted too.

#### Known limits

- Redaction marks apply only to source pages; inserted pages cannot be marked
  until saved.
- Text runs, painted paths, images, and Form XObjects are removed whole when
  they intersect a mark, so content partly overlapping a mark can be
  over-redacted. Clipping paths are preserved as clips without painting.
- Redaction edits page content, annotations, and form field values; document
  metadata and attachments are not changed.

### 0.4.0 — 2026-12-20

The page operations and inline form-filling slice. PDFs can gain blank,
external, and image pages, export selected pages, merge with page ranges, and
fill AcroForm widgets directly on the page.

#### Added

- **Insert pages.** In Edit mode, **Insert** adds blank pages (custom size and
  count), selected pages from another PDF (for example `1-3, 6`), or PNG/JPEG
  images fitted to pages. Choose before or after the current page, the start,
  or the end. Inserted pages render in the canvas and page thumbnails, and can
  be rotated, moved, duplicated, deleted, and undone like source pages before
  saving.
- **Extract pages.** **Extract** selects pages with checkboxes plus All, None,
  Odd, and Even shortcuts and creates a new library PDF named
  `<name> - extracted.pdf` in the current page order, including pending page,
  annotation, and text edits.
- **Ordered, ranged merging.** **Merge PDFs** on the library screen can
  reorder the selected PDFs and accept a page range per file; an empty field
  includes every page, and repeated pages or ranges keep the order written.
- **Fill forms on the page.** Edit mode's **Fill on page** toggle places
  native text inputs, textareas, checkboxes, radio buttons, and selects over
  the current page at each AcroForm widget's rectangle. Values and unified
  undo/redo are shared with the side Form panel.
- **Shared page-range syntax.** Inserting PDF pages and merging accept
  1-based comma-separated pages and ranges such as `1-3, 5`.

#### Changed

- Inserted pages become regular pages after **Save**; the page plan resets to
  the rewritten document.
- Extract, merge, and external-page insertion copy pages with pdf-lib, so
  document-level outlines and AcroForm definitions are not carried into the
  new copies.

#### Known limits

- Inserted pages are preview-only until saved: text editing, search,
  annotations, and inline form controls do not apply to them before **Save**,
  though they can be moved, rotated, duplicated, deleted, and undone.
- Inline form filling covers AcroForm widgets on source pages in Edit mode
  with the select tool; XFA forms and signature fields remain unsupported.
- Extracted and merged documents keep page content, rotations, and page
  annotations, but not document-level AcroForm definitions or outlines from
  the source files.

### 0.3.0 — 2026-12-19

The interactive editing UX slice. PDFs open in an explicit Read mode, and
editing text, annotations, forms, and pages shares one selection model and
one undo/redo stack.

#### Added

- **Read and Edit modes** for the PDF viewer. Read mode hides editing tools,
  hit targets, handles, inline inputs, and page-grid actions; Edit mode reveals
  the editing toolbar and panels. PDFs open in Read mode.
- **One properties bar** for the selected annotation or text line, replacing
  the annotation-only bar. It exposes contents, size, color, signature date,
  delete, and text-line Apply/Cancel/Clear controls in one place.
- **Inline on-canvas typing.** Selected text boxes get an in-place textarea
  (Enter commits, Shift+Enter adds a newline, Escape cancels), and selected
  text lines get an inline replacement input that stays in sync with the
  properties bar.
- **Document search** with **Find** or `Ctrl+F`: case-insensitive literal
  substring matching over the current page plan and unsaved text edits, with
  on-page highlights, next/previous navigation, and a 500-match cap.
- **Unified undo/redo** across page operations, form values, annotation edits,
  and in-place text edits, with coalescing for repeated typing, drags, and
  resizes, up to 100 steps. `Ctrl+Z`, `Ctrl+Shift+Z`, and `Ctrl+Y` work in Edit
  mode outside text fields.

#### Changed

- Saving, reverting, or reopening a PDF clears the shared history; selecting
  an annotation or text line clears the other selection.
- Unchanged annotation or text edits no longer create history entries, so
  moving focus between an inline input and the properties bar does not add
  undo steps.

#### Known limits

- Search reads the PDF text layer for the planned pages; it does not OCR
  scanned image-only pages, supports literal substrings only, caps results at
  500 matches, and highlights match rectangles proportionally within a line.
- History is in memory and cleared by saving, reverting, or reopening, and
  keeps at most 100 steps.

### 0.2.0 — 2026-12-18

The signatures slice of the PDF rollout. Signatures and annotation edits stay
editable in the library, and flattening is an explicit export option.

#### Added

- PDF signatures: type a name in bundled Caveat (SIL OFL 1.1), draw with a
  pointer or pen, or upload a PNG/JPEG image. Choose an ink color and an
  optional date stamp.
- Reusable saved signatures, stored in the app config directory rather than the
  library, so every document can place them without adding files to the
  library.
- Signature annotations reopen as editable signatures: move, resize, recolor,
  add or change the date, edit the typed name, or delete them, and the hidden
  source marker follows along.
- An annotation properties bar for the selected annotation, and annotation
  undo/redo with coalesced drags, resizes, typing, and color changes.
- **Flatten annotations and forms on export** in the PDF **More** menu.
  It paints appearances into a copy; the library copy keeps editable
  annotations. Flattened copies have no annotation dictionaries, hidden
  markers, or interactive form widgets left.

#### Known limits

- Signature fields and cryptographic certificate signatures remain unsupported;
  signatures added here are visual Stamp annotations.
- Flattened exports are final: annotation source markers and form fields are
  removed, so editing the flattened copy cannot recover them.
- Saved signatures live only in this app's config folder, not in the shared
  library.

### 0.1.0 — 2026-12-14

First public alpha, targeting Windows. Builds are unsigned, so Windows may show
a SmartScreen warning.

#### Added

- The installer bundles the NookSuite Helper setup program and runs it, so
  NookBin shares this app's library without a separate download. Uninstalling
  removes the helper and leaves the library.

- A local library with import, drag-and-drop, search, type filters, sorting,
  bulk selection, rename, delete, and PDF merge.
- NookBin interoperability: the app reopens the last library and shows documents
  added by the extension.
- A text editor for source-like files and Markdown preview, with encoding
  detection for UTF-8, UTF-8 with BOM, UTF-16 LE/BE, and Windows-1252, preserved
  line endings, and a save that refuses to replace unsupported characters.
- PDF page operations: rotate, reorder, duplicate, and delete.
- AcroForm field filling.
- PDF annotations: notes, highlight, underline, strikeout, squiggly, ink, and
  resizable free-text boxes, all of which can carry comments, be moved, be
  edited, or be deleted after saving.
- In-place PDF line editing, stored as a hidden marker so a re-edited line stays
  one editable line rather than stacking visible copies.
- Read-only DOCX, ODT, and XLSX previews in a sandboxed frame with scripts and
  network requests blocked.
- Image rotation and flipping on export.
- Byte-for-byte export for files that were not modified.

#### Known limits

- PDF text editing is line-level; paragraph and page reflow are not offered,
  and rotated, mirrored, and vertical text stays read-only.
- XFA forms and signature fields are not supported.
- DOCX, ODT, and XLSX remain read-only; export copies the original bytes.
- Duplicated pages show their form widgets and saved annotations on the first
  copy only.
- Free-text boxes use Helvetica, so characters outside its WinAnsi set appear
  as `?` in the page appearance while the stored comment keeps them.

## NookSuite host

The native messaging host (`dev.nooksuite.host`) is versioned with NookEdit,
built from `tools/nookedit/host`, and documented in
`tools/nookedit/host/README.md`.

`nooksuite-host-setup.exe` installs it per user under `%LOCALAPPDATA%\NookSuite\host`,
registers Chrome and Edge under `HKCU`, verifies the result with a `ping`, and
can uninstall itself. It needs no administrator rights, no Node, and no Rust.
