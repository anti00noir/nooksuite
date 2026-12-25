## Architecture

NookBin lives in `tools/nookbin/extension`; shared, target-agnostic logic it
imports lives in `packages/core` (`@nooksuite/core`). Paths below are relative
to those roots.

### Components

| File | Responsibility |
| --- | --- |
| `tools/nookbin/extension/src/manifest.json` | Declares the service worker, content scripts, permissions, keyboard shortcut, web-accessible panel files, and host access. |
| `background.js` | Handles toolbar clicks and the **Alt+Shift+N** shortcut, toggles the in-page panel, injects the content script into older tabs, opens a standalone fallback window on restricted pages, and owns the single native messaging connection. |
| `content.js` | Owns the floating panel host, handles dragging/docking/closing, keeps the panel above fullscreen content, and delivers files to the page. |
| `popup/popup.html` | Panel UI: header, library heading, search and filters, stored-file list, empty state, drop guide, and storage footer. |
| `popup/popup.css` | Responsive panel layout and charcoal theme styles. |
| `popup.js` | Handles drag/drop and file selection, filters and sorts the file list, sends the selected file to the active tab, and talks to the panel host. |
| `native-host.js` | Panel-side client for the background's native messaging bridge, including failure classification. |
| `packages/core/src/panel-position.js` | Pure geometry helpers for sizing the panel, docking it to the right, and keeping it inside the viewport. |
| `packages/core/src/record-storage.js` | Record storage interface with shared input validation. |
| `packages/core/src/backends/idb-record-storage.js` | IndexedDB implementation, used when the native host is unavailable. |
| `packages/core/src/native/native-client.js` | Correlates requests and responses over one native messaging port. |
| `packages/core/src/native/native-library.js` | Record-store adapter for the native host, with chunked reads and base64 transfer. |
| `crates/nooksuite-library/` | Shared Rust implementation of format v1, used by NookEdit and the native host. |
| `tools/nookedit/host/` | Native messaging host: stdio framing, request dispatch, and the browser installer. |
| `fonts/` | Bundled IBM Plex Mono Web Fonts (SIL Open Font License). |

### Bundling

`build.mjs` runs esbuild with three entry points (`background.js`,
`content.js`, `popup.js`) and copies static assets (manifest, popup pages,
fonts) into `dist/` with sourcemaps. The bundled scripts are self-contained
IIFEs targeting Chrome 114, so the manifest references flat files and the
content script can `import` from `@nooksuite/core` even though manifest content
scripts cannot be ES modules. Chrome must load the extension from `dist/`.

### Floating panel

NookBin no longer uses Chrome's native action popup. Clicking the toolbar icon (or pressing the shortcut) sends a `togglePanel` message to the content script in the active tab. The content script creates a `<nookbin-panel>` element, attaches a shadow root, and loads `popup/popup.html` in an iframe.

The host is a manual HTML popover, so it is rendered in the browser's top layer. This keeps it above ordinary page content and lets it be re-shown above fullscreen content. When the page enters fullscreen, the Fullscreen API hides popovers that are not part of the fullscreen element; `content.js` listens for `fullscreenchange`, hides and re-shows the popover, and the panel stays visible on top.

The panel defaults to the right side of the viewport and is clamped so it cannot be dragged completely off-screen. Its last position is stored in `chrome.storage.local` under `nookbinPanelPosition`. The panel header has:

- A drag strip that moves the panel freely.
- A dock button that snaps it back to the right side.
- A close button that removes it from the page.

The panel's iframe is web-accessible so it can be loaded from a content script. It remains an extension page, so it has full access to `chrome.tabs`, `chrome.scripting`, and the extension's IndexedDB.

### Storage model

Documents are **records**, not names. A record carries a stable id, a
normalized display name, a media type, a size, timestamps, and the path of its
bytes. The format is shared by NookEdit and NookBin and is specified in
[`docs/library-format.md`](library-format.md).

Storage is split into an interface and a backend in `@nooksuite/core` so the
native library and the extension can share callers:

- `record-storage.js` exposes `createRecordStorage(backend)`, which owns the
  rules every target shares: name normalization, unique names, id creation,
  timestamps, and validation.
- `backends/idb-record-storage.js` implements the backend with IndexedDB.
  Records and bytes live in separate object stores, so listing a library never
  reads file contents.
- `native/native-library.js` implements the same surface over the native
  messaging protocol. The Rust host applies the shared rules, so the adapter
  only moves bytes.

The panel asks for the native library first. When the host is installed it
reads and writes the on-disk library; otherwise it falls back to the
extension's own IndexedDB. The footer names the active source ("NookSuite
library" or "Local only").

Fallback documents live in the extension's own IndexedDB:

- Database: `my-files`
- Database version: `2`
- `records` — keyPath `id`
- `blobs` — keyed by id
- `meta` — migration bookkeeping

Version 1 of the database keyed files by name in a single `files` store.
Version 2 migrates those entries into records on first open; the migration is
described in [`docs/library-format.md`](library-format.md#migrating-from-version-1).

This is extension-origin storage. Content scripts run in the page's origin and therefore cannot read it directly; the panel is responsible for reading files and passing them to the page. Because it is a fallback, switching to the native library does not migrate these records automatically.

### Shared library with NookEdit

NookBin and NookEdit read and write one on-disk library
(`Documents\NookSuite` by default, user-configurable). Phase 0 tested whether
the extension could own that folder directly with the File System Access API.
It cannot, so the library is owned by native code instead: the desktop app
writes it, and the native messaging host gives NookBin the same access.

Evidence is in [`docs/spikes/p0/README.md`](spikes/p0/README.md) and the
harness in `spikes/p0/fsa-extension`:

- Picking a directory works in a top-level extension page and in the toolbar
  popup, and the handle persists in IndexedDB.
- Permission is scoped to the **document**, not the origin: a reload drops it
  from `granted` back to `prompt`, and a browser restart does not restore it.
- In the panel's iframe the picker throws (`NotAllowedError`), and
  `requestPermission()` throws `SecurityError: Not allowed to request
  permissions in a third-party context`. The panel therefore cannot read file
  contents or write, even with a handle that was granted elsewhere.

Consequences:

- The floating panel never performs file I/O. It asks the background service
  worker, which talks to a **native messaging host** shipped with NookEdit.
- The host process owns the library: it creates `.nooksuite/`, allocates
  document IDs, performs atomic temp-then-rename writes, and streams bytes.
- No permission prompts, no extra tab, and no dependency on the page context.
- A File System Access "folder mode" is out of scope. Where the host is not
  installed, the panel falls back to IndexedDB.

The on-disk layout the host is responsible for:

```text
<library>/
├── .nooksuite/
│   └── library.json        # schemaVersion, records
└── documents/
    └── <id>/
        └── <original file>
```

#### Native implementation (Phase 2)

NookEdit implements that layout in `crates/nooksuite-library/src/library.rs`:

- `Library::open_or_create` creates `.nooksuite/` and `documents/` and loads or
  writes `library.json`.
- `import_path` copies a file into `documents/<id>/`, normalizes its name, and
  saves the index; `import_bytes` does the same for bytes that arrive over the
  wire.
- `rename` moves the file and updates the record; `remove` deletes the folder
  and the record.
- `read_text` / `read_bytes` read a record; `read_range` streams a slice for the
  host; `save_text` and `save_bytes` replace a file atomically and update its
  size and `updatedAt`; `export` writes a copy to a chosen destination.
- `read_text_document` / `save_text_document` add the editor's fidelity layer:
  they detect UTF-8, UTF-8 with BOM, UTF-16 LE/BE, and Windows-1252, normalize
  line endings for the buffer, and re-encode with the original BOM and dominant
  ending. `read_text_document_as` forces an encoding, and
  `export_text_document` uses the same encoder. `src/text.rs` owns detection,
  line-ending analysis, and binary rejection; `library.rs` only adds the record
  lookup and name-aware errors.
- `drafts` stores unsaved editor buffers in
  `<config>/drafts/<libraryId>/<documentId>.json` with the encoding, line
  ending, and the record's `updatedAt`/size at capture time. It is deliberately
  outside the library, so a crash cannot leave partial files beside a record.
- `atomic_write` writes through `library.json.tmp` and renames over the index.
- Ids, name normalization, media-type inference, and timestamp validation
  mirror `packages/core/src/library/`.

The crate is shared by the desktop app and the native host, so there is one
implementation of the format. Tauri commands (`open_library`, `import_documents`,
`import_bytes`, `rename_document`, `remove_document`, `read_document_text`,
`read_text_document`, `read_text_document_as`, `read_document_bytes`,
`save_document`, `save_text_document`, `save_document_bytes`, `export_document`,
`export_text_document`, `export_bytes`, `save_draft`, `read_draft`,
`remove_draft`, `list_drafts`) wrap those operations. The remembered
library path lives in
`settings.json` in the app config directory, so the app reopens the last library
on launch. The same file stores the `dark` or `light` theme preference; the
webview applies it as `data-theme` on the document root, where `src/styles.css`
selects the matching token block.

`read_document_bytes` returns `tauri::ipc::Response`, so large files reach the
webview as an `ArrayBuffer` instead of a JSON array of numbers.
`save_document_bytes`, `import_bytes`, and `export_bytes` take the opposite
route: the request body is the raw file and the library root, document id, name,
media type, or destination travels in percent-encoded headers. This keeps PDF
saves and merged or split output out of JSON.

#### Opening, editing, and page operations (Phases 3 and 5)

The renderer picks a format from a registry keyed by extension and media type
(`src/lib/documents.ts`). Each entry carries a label, preview mode, editability,
editor language, and export filters, so adding a format is a table row rather
than another branch in the viewer.

- Text-like files open in CodeMirror 6. Markdown also has a rendered preview
  (`react-markdown` with GFM), and HTML has a sandboxed iframe preview. The
  iframe uses an empty `sandbox` attribute (no scripts, forms, popups, or
  same-origin access) and an injected CSP that blocks network requests, so a
  document cannot run code or load remote assets. Language packages for JSON,
  JavaScript/TypeScript, HTML, CSS, XML, Python, and Rust are imported on
  demand, so the editor chunk does not carry every grammar. Saving sends the
  buffer and its encoding and line ending to `save_text_document`; the Rust side
  writes the file atomically and updates the index. `Ctrl+S` and the Save button
  share that path. The footer shows the detected encoding and ending, its
  selects convert on save, and **Reopen with this encoding** re-reads the bytes
  through `read_text_document_as` when detection guessed wrong. Mixed endings
  and a missing final newline are reported; a lossy decode blocks the normal
  save but offers **Save as UTF-8**. A target encoding that cannot represent a
  character returns an error rather than writing replacement bytes.
- CSV and TSV open in a read-only table by default. `src/lib/csv.ts` parses
  quoted fields, doubled quotes, embedded newlines, and comma/tab/semicolon/pipe
  delimiters, and detects the delimiter by scoring column-count consistency
  across a sample. The toolbar can override it. The table shows spreadsheet
  column labels, sticky headers and row numbers, and caps rendering at 1,000
  rows and 60 columns; **Raw** switches to the normal editor, which keeps the
  same encoding and line-ending save path. Edits are not written from the table,
  so the original formatting is never rewritten by a view.
- PDFs are read as bytes and rendered by pdf.js to a canvas, with page
  navigation, zoom, fit-width, and fit-page. The Pages view shows a lazy
  thumbnail grid where pages can be rotated, reordered, duplicated, deleted,
  and undone. A form panel lists AcroForm text, checkbox, radio, and choice
  widgets grouped by page; widget values go through pdf.js
  `annotationStorage`, and only fields that differ from the saved baseline are
  written. An annotation panel lists notes, text-markup, ink, and free-text
  annotations grouped by page. The viewer renders the page to a bare canvas, so
  it draws annotations itself in an HTML/SVG overlay: a Note tool places a
  comment at a PDF-space point, Highlight, Underline, Strikeout, and Squiggly
  tools turn a drag into a `QuadPoints` quad, the Draw tool records freehand
  strokes as `InkList` paths, and the Text box tool creates a `FreeText` rect
  whose text is typed in the panel and drawn as an HTML box at the chosen point
  size. The signature tool opens a dialog for a saved signature or a new typed
  (bundled Caveat, subset with `@cantoo/fontkit`), drawn, or PNG/JPEG-uploaded
  one, with a color and optional date stamp; placing it on the page creates a
  visible `Stamp` annotation whose appearance stream holds the image XObject or
  Caveat text, plus a hidden `Stamp` marker whose `/Contents` JSON stores the
  source, color, and date. On reopen the two are paired by their stable `NM`
  ids, geometry, and marker payload. Saved reusable signatures live in the app
  config directory under `signatures/` through the Rust `signatures` module and
  the `list_saved_signatures`, `save_signature`, and `delete_signature`
  commands; they never enter the shared library. The page canvas skips
  appearance streams for the annotation kinds the overlay owns while still
  painting form widgets, so saved signatures are not painted twice.
  Drafts are keyed by page-plan entry, so they follow their page through
  reordering and duplication. Saved note text and annotation comments can be
  edited, any saved annotation deleted, drafts or saved annotations dragged to
  move on their page, and saved text markup, text boxes, or signatures resized
  from their corners; signature color and date can also be changed, and text
  box size can be changed from the unified properties bar. Because pdf.js
  annotation ids are not stable, the save pass finds the
  matching PDF dictionary by subtype and geometry, using the original contents
  and title first and geometry alone as a fallback, then rewrites `Rect`,
  `QuadPoints`, `InkList`, and the `FreeText` or signature appearance for moves
  and resizes; signatures are matched by their `NM` ids and their hidden marker
  is rewritten or removed with them. The viewer opens in an explicit Read mode
  that suppresses annotation hit targets, resize handles, inline inputs, tool
  panels, and page-grid actions; Edit mode reveals them. Selecting an
  annotation or a text line shows one shared properties bar, and selecting one
  kind clears the other. A selected text box gets an inline textarea (Enter
  commits, Shift+Enter inserts a newline, Escape cancels). Page-plan changes,
  form values, annotation parameters, text edits, and pending redaction marks
  all record a
  `PdfEditorSnapshot` into one pure-function history (`lib/pdf-history.ts`):
  consecutive same-tag changes coalesce within 1200 ms, up to 100 steps are
  kept, and saving, reverting, or reopening clears the stack. Undo/redo is
  available from the Edit toolbar and via `Ctrl+Z`/`Ctrl+Shift+Z`/`Ctrl+Y`
  outside typing targets. Restoring a snapshot replaces the page plan through
  the reducer's `replace` action without recording another history step.
  Document search (`lib/pdf-search.ts`) runs in either mode from the toolbar or
  `Ctrl+F`: it searches every planned page in order plus unsaved text edits,
  case-insensitively as a literal substring, caps results at 500, navigates
  between hits, and draws approximate highlight rectangles over the current
  page.
  Text editing works one line at a time: pdf.js `getTextContent()` supplies each
  line's baseline and size, and the viewer groups nearby horizontal runs into a
  line. A selected line becomes an inline replacement input that stays in sync
  with the properties bar; Enter or blur applies and Escape cancels, while an
  unchanged draft keeps the selection without recording history. Saving draws
  a rectangle filled with the line's background over the
  original text, draws the replacement at the same baseline with Helvetica
  (shrinking it to the original width when needed), and appends a hidden Stamp
  annotation whose `/Contents` JSON records the geometry and original text. On
  reopen, that marker hides the covered source line and rebuilds one editable
  replacement, so re-editing does not stack a visible copy. There is no
  paragraph or page reflow.
  Saving uses pdf.js: an unchanged
  page plan goes through `saveDocument()`, which writes an incremental update
  and keeps every catalog entry intact. A changed plan first bakes pending form
  values, rebuilds the page tree with `extractPages()`, then uses pdf-lib to
  restore the `Parent` links between fields and widgets, interleave inserted
  blank, external-PDF, or image pages in plan order, bake extra rotations, and
  write pending notes, text markup, ink, text boxes, and text edits. A plan
  made entirely of inserted pages starts from a blank pdf-lib document.
  Inserted entries carry `source: -1` and a `PageInsert`; they preview on the
  canvas and in thumbnails but are preview-only until Save, when the plan
  resets so they become regular source pages. After Save, text editing,
  annotations, search, and inline forms apply to them normally.
  `extractPages()`
  keeps acroforms and outlines that `copyPages` dropped, but it drops field
  parents and cannot rotate. Export writes the same bytes to the chosen
  destination without changing the library, unless **Flatten annotations and
  forms on export** is enabled: that asks the viewer for bytes with
  `flatten = true`, paints annotation appearances into page content with
  pdf-lib XObjects (with fallbacks for annotations lacking an appearance),
  flattens AcroForm fields, and removes annotation dictionaries and hidden
  markers from the exported copy only. The saved library document and the
  normal save path remain unflattened.
  Redaction (`lib/pdf-redaction.ts`) is separate from flattening and removes
  content permanently. Edit mode's **Redact** tool drags PDF-space rectangles
  on source pages; marks are keyed by page-plan entry so they follow page
  edits, and they join the unified history. Saving, exporting, splitting, or
  extracting with pending marks asks for confirmation, and `DocumentView`'s
  export flow checks the viewer handle before choosing a destination.
  `applyRedactions()` runs after flattening in
  `buildEditedPdfBytes()`/`finalizeExtractedBytes()`: it tokenizes each marked
  page's content stream and drops intersecting text-showing operators, painted
  paths, images, inline images, and Form XObjects while tracking the CTM,
  text matrices, font state, and graphics-state stack. It keeps intersecting
  clipping paths as clips, removes intersecting annotations (with popups and
  back-references), clears widget values and appearances, prunes childless
  field nodes and `/XFA`, deletes the cached page thumbnail, and appends a
  content stream painting black boxes last. Unreachable indirect objects are
  then pruned by a catalog/trailer traversal so old content streams, XObjects,
  and appearance streams are not serialized into the saved file. Whole text
  runs, painted paths, and Form XObjects are removed when they intersect a
  mark, so redaction can drop content extending beyond the box.
  **Split**, **Extract**, and **Merge PDFs** create new library documents by
  copying pages with pdf-lib and importing the result through `import_bytes`.
  Split writes one document per page or one range; Extract takes the checked
  pages in current page order; Merge on the library screen concatenates
  selected PDFs in the chosen order, with an optional 1-based page range list
  per file (`parsePageRangeList()`, empty meaning every page, written order and
  repeats preserved). All three leave the originals untouched; because they use
  pdf-lib page copies, document-level outlines and AcroForm definitions do not
  carry into the new files. Split and extract accept the resolved encryption
  and source password so a protected document's parts stay protected.
  Password protection, certificate signatures, compression, and metadata are
  defined in `lib/pdf-security.ts`, `lib/pdf-cert-signatures.ts`,
  `lib/pdf-compression.ts`, and `lib/pdf-metadata.ts` and passed to
  `buildEditedPdfBytes()` through an optional trailing `PdfBuildOptions`
  object (`metadata`, `security`, `sourcePassword`, `sourceEncrypted`,
  `compression`, `certificateSignatures`), leaving positional callers
  unchanged. Encrypted sources load through `loadSanitizedPdfDocument()`: raw
  parse to remember `Info`, `ID`, and the encryption object number, password
  parse, remove pdf.js xref/encryption artifacts, restore `Info`/`ID`, and drop
  `/Encrypt` before edits. The viewer keeps the password in memory for the
  session only; pdf.js `onPassword` tries the saved or empty password once,
  then shows `PdfPasswordDialog` and reports cancellation as an error. Effective
  security resolves `unchanged`, `protect`, and `remove` modes, re-encrypting
  an unchanged encrypted source with AES-256 using the session password,
  refusing weak RC4 without explicit opt-in, and rejecting encryption combined
  with certificate signing in one save.
  Metadata writes explicit UTF-16 Info strings and `D:YYYYMMDDHHmmSSZ` dates
  plus a Flate catalog XMP packet, removing blank fields so cleared values do
  not linger. Compression recompresses unfiltered and `/FlateDecode` streams
  with zlib level 9 when smaller, skips `/XRef` and `/ObjStm`, and returns the
  original bytes when a compression-only rewrite would grow the file.
  Certificate signatures create an AcroForm `/Sig` field and widget with a
  visible Flate Helvetica appearance, add it to the page `/Annots` and AcroForm
  `/Fields` with `/SigFlags 3`, use `/Adobe.PPKLite` and detached
  `/adbe.pkcs7.detached`, save a placeholder `/ByteRange` and zero `/Contents`
  slot, patch the ByteRange after serialization, and write a SHA-256 CMS
  signature built with `node-forge` from a PEM certificate/key (with optional
  passphrase) or PKCS#12 bundle. Existing signatures are read through pdf.js
  `getSignatures()`/`getSignatureData()`, and rewriting a signed PDF asks for
  confirmation because saves are not incremental.
  Inline form filling places native inputs, textareas, checkboxes, radios, and
  selects over the current page at each widget's PDF-space rectangle from
  `readFormFields()`; values and the unified undo stack are shared with the
  Form panel, and the canvas skips those widget appearances while the overlay
  is active. pdf-lib is loaded on demand, so it is not part of the viewer's
  initial chunk.
- Images render to a canvas from an object URL. Rotate-left, rotate-right, and
  horizontal/vertical flips are preview-only; **Export** writes a new file in the
  original format (PNG, JPEG, or WebP) and leaves the library copy unchanged.
  Formats the canvas cannot encode (GIF, SVG, AVIF, BMP) export as PNG. Transforms
  are disabled above 40 megapixels to protect the webview's memory.
- DOCX, ODT, and XLSX get read-only previews; office editing is deliberately not
  supported. DOCX is converted to HTML by Mammoth, which follows the document's
  style map and inlines embedded images as data URLs. ODT is read from
  `content.xml` by a namespace-aware walker that keeps headings, paragraphs,
  lists, tables, and raster images. XLSX is read with fflate and a small OOXML
  parser that resolves workbook relationships, shared strings, date number
  formats, and merged cells, then renders a capped sheet table with one tab per
  sheet. Every result is sanitized (scripts, frames, forms, SVG, event handlers,
  and non-data URLs are removed) and rendered in the same empty-sandbox iframe
  as HTML. Archives are refused above 25 MB on disk or 64 MB decompressed, and
  spreadsheets stop at 500 rows, 40 columns, and 50 sheets. The parsers are
  imported on demand, so the boot chunk stays unchanged.
- Everything else shows metadata and can still be exported.

Export writes the current editor contents for text and Markdown (so unsaved
edits are included) with the document's encoding and line endings, the edited
PDF when page, form, annotation, text, or redaction edits are pending, a
transformed image
as a new file, and copies bytes for untouched images, office documents, and
unknown formats. Leaving the editor with unsaved changes asks first.

While a text document is dirty, the editor autosaves a recovery draft (debounced)
to `<app config>/drafts/<libraryId>/<documentId>.json`, outside the library.
Saving removes it. The library screen lists drafts left by a previous session,
and opening the document offers **Restore draft** or **Discard draft**. A draft
stores the record's `updatedAt` and size at capture time, so a file that changed
on disk is flagged as a conflict and the save warning says it will overwrite.
The window close request is intercepted: the latest buffer is flushed to a draft
first, then a native prompt asks whether to close.

PDF form filling covers AcroForm text, checkbox, radio, and choice widgets on
the pages included in the plan. Annotations cover sticky notes, text markup
(highlight, underline, strikeout, and squiggly), ink, free-text boxes, and
visual signatures (typed in Caveat, drawn, or uploaded PNG/JPEG, with an
optional date stamp and app-config saved reusables); existing annotations are
read back and shown, saved note text and annotation comments can be edited,
any saved annotation deleted, annotations dragged to move, and text markup,
text boxes, or signatures resized from their corners. Signature color and date
can be changed, and note geometry cannot be resized, ink is move-only, and
annotations cannot be rotated. The unified properties bar covers annotations
and text-line editing, and one undo/redo stack covers page, form, annotation,
text, and redaction changes with coalesced repeated edits; flattening
annotations
and form fields is offered only on explicit export and never changes the
library copy. Inline form filling covers AcroForm widgets on source pages in
Edit mode; inserted pages become fillable once saved. Redaction marks apply
only to source-page content; inserted pages cannot be marked until saved.
Saving or exporting removes whole intersecting text runs, painted paths,
images, and Form XObjects, so content that only partly overlaps a mark can be
over-redacted. Redaction is page-level: it clears intersecting annotations and
widget field values (dropping `/XFA`), but document metadata and attachments
are not changed.
Text editing changes one existing horizontal line at a time, preserving its
position and size; there is no paragraph or page reflow. It handles left-to-right
lines only, leaves rotated, mirrored, and vertical text read-only, and draws
replacements with Helvetica, so characters outside its WinAnsi set become `?`.
A longer replacement shrinks toward the original line width, down to a 4 pt
floor, and an empty replacement leaves a blank cover. Because the save covers
the old text and appends a redraw plus a hidden marker, re-saving an edited line
adds another layer and grows the file. Free-text appearances use Helvetica at
the point size chosen in the panel (6–72 pt, default 12 pt), so characters
outside its WinAnsi set are drawn as `?` while the stored comment keeps them.
Document search reads pdf.js text lines on the planned source pages (inserted
pages have no text layer until saved), not raw PDF
streams or OCR, so scanned image-only pages have no matches. It is a
case-insensitive literal substring search capped at 500 hits, and match
rectangles are estimated in proportion to the text-line box.
Replies and other annotation types are not created. XFA forms and editing
existing cryptographic signature fields as form widgets are not supported;
certificate signatures are created through the **Certificate** dialog, cannot
be combined with password protection in the same save, use a fixed lower-left
placement, and are invalidated by any later rewrite. There is no timestamp
authority, revocation check, or trusted-root UI. Password protection defaults
to AES-256 (AES-128 and explicitly opted-in RC4 are available), and metadata
dates are UTC-only. When a page is duplicated,
its widgets and its already-saved annotations are presented on the first copy
only, even though the rewritten PDF contains both copies. Page edits rebuild
the document through pdf.js, so catalog features that `extractPages()` does not
copy can still be lost. Inserted pages, extracted documents, and merged
documents use pdf-lib page copies, which do not carry document-level outlines
or AcroForm definitions; inserted pages also cannot be edited in place or
filled until the file is saved.

The editor, PDF viewer, Markdown renderer, and HTML preview are lazy-loaded; the
library screen boots without them. Editor language packages load per document.

#### Native messaging (Phase 4)

The host in `tools/nookedit/host` is a thin stdio layer over the shared crate:

- Chrome starts it when the extension calls
  `chrome.runtime.connectNative('dev.nooksuite.host')`. The registration is
  written by `scripts/install.mjs`.
- Requests and responses are a 4-byte little-endian length followed by one
  UTF-8 JSON object. The ops are `ping`, `list`, `import`, `read`, `rename`, and
  `remove`.
- Reads are chunked: the host returns at most 512 KB of raw bytes per message,
  because Chrome caps host-to-browser messages at 1 MB. Imports are one message
  and the extension caps them at 32 MB.
- The background service worker owns the single port, so every panel shares one
  host process and one writer. The panel sends request payloads over
  `chrome.runtime.sendMessage`.
- The host resolves the library root from `NOOKSUITE_LIBRARY_ROOT`, then the
  `libraryPath` in `settings.json`, then `Documents\NookSuite`. It never writes
  settings; NookEdit owns the picker.
- Diagnostics go to stderr; stdout carries only protocol frames.

The host is registered for Chrome and Edge under the current user. Because an
unpacked extension's id is derived from its folder path, the installer reads
the id from the browser's `Preferences` files and lists it in
`allowed_origins`. Re-run the installer if the extension moves.

A shared fixture, `packages/core/tests/fixtures/library-v1.json`, is parsed by
both the JavaScript and Rust test suites. A field-name or validation change
that breaks compatibility fails one of them.

### File transfer

Chrome extension messages do not carry a `File` or `Blob` directly, so the panel converts the selected file to a base64 string:

```js
{
  action: 'dropFile',
  fileName: string,
  fileType: string,
  data: string // base64-encoded file bytes
}
```

The panel sends this to frame `0` of the active tab:

```js
chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
```

The content script responds with:

```js
{ ok: true, target: 'file input' | 'upload area' | 'document body' }
```

or:

```js
{ ok: false, error: string }
```

If no content script is listening, the panel injects the bundled `content.js`
with `chrome.scripting.executeScript()` and retries once. This covers tabs that
were already open when the extension was installed or reloaded.

The transfer is currently capped at **32 MB** because the base64 payload is sent through extension messaging.

When the panel is running in the standalone fallback window, the active tab is the extension page itself. In that case, the panel targets the active tab of the last focused normal browser window instead.

### Page-side injection

`content.js` follows two paths:

1. **File input found**
   - Rebuilds the `File`.
   - Assigns it through a `DataTransfer` to `input.files`.
   - Dispatches `input` and `change` events.

2. **No file input found**
   - Looks for an element whose class or ID contains `upload`.
   - Falls back to `document.body`.
   - Dispatches `dragenter`, `dragover`, and `drop` events with the file in the `DataTransfer`.

The content script includes a load guard so injecting it again does not register duplicate message listeners.

### Restricted pages

Chrome does not allow content scripts on pages such as `chrome://` URLs, the Chrome Web Store, and the PDF viewer. When injection fails, the background service worker opens `popup/popup.html?standalone=1` in a small `popup` window. That window is movable by the operating system and can be focused again from the toolbar icon. It uses the same stored files and UI, but hides the in-page drag/dock/close controls.

### Permissions

| Permission | Why it is needed |
| --- | --- |
| `nativeMessaging` | Talk to the NookSuite host that owns the on-disk library. |
| `scripting` | Re-inject the content script into tabs that do not have it and detect restricted pages. |
| `storage` | Remember the floating panel position and the fallback window ID. |
| `unlimitedStorage` | Allow the IndexedDB fallback to hold document-sized files. |
| `<all_urls>` | Run the content script and inject into the active page. |

The extension requires Chrome 114 or newer because the floating panel relies on the HTML popover API.

### Loading the extension

1. Run `npm run build` from the repo root (or `npm run dev` for watch mode).
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the `tools/nookbin/extension/dist/` folder.
5. Optionally install the native host:
   `npm run host:install --workspace @nooksuite/host`. The installer finds the
   loaded extension id, copies the host into `%LOCALAPPDATA%\NookSuite\host`,
   and registers it with Chrome and Edge. Pass `-- --id=<id>` if detection
   fails.
6. After changing the code, reload the extension from the extensions page.
7. Already-open tabs can usually recover automatically through the injection fallback, but refreshing the page is the cleanest option.

### Current limitations

A few behaviours are intentionally simple for now:

- Only the **first file input in the top frame** is targeted.
- Iframes, shadow DOM, and custom canvas-based upload widgets are not specifically handled.
- The upload-area fallback is a heuristic and may not work on every site.
- Synthetic events may be ignored by pages that require trusted user input.
- Files over 32 MB cannot currently be injected, and the disk library refuses
  imports over 32 MB.
- Chrome blocks extensions on pages such as `chrome://`, the Chrome Web Store, and the PDF viewer. Those pages use the standalone fallback window instead.
- The in-page panel closes when the page navigates; reopen it from the toolbar or shortcut.
- The disk library is used only when the host is installed; otherwise the panel
  stays on IndexedDB and the footer says "Local only". Records in the two
  stores are not migrated into each other.
- Uninstalling the extension deletes its IndexedDB fallback. Documents in the
  on-disk library are untouched.
- `file://` pages require **Allow access to file URLs** in the extension details page.

The core storage, messaging, and injection flow is working; the areas above are the main candidates for future work.
