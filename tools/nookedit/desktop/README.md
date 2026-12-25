# NookEdit Desktop

Native document app built with Tauri 2, React, and TypeScript. Text and Markdown
get a CodeMirror editor (with a Markdown preview) that preserves their encoding,
line endings, and BOM; code and config files get syntax highlighting; HTML gets
a sandboxed preview; CSV and TSV get a read-only table view. PDFs get a pdf.js
viewer with page operations, AcroForm filling, redaction, password protection,
certificate signatures, compression, metadata editing, note, text-markup, ink,
and free-text annotations, and merge/split tools; images can be rotated and
flipped on export; DOCX, ODT, and XLSX get read-only previews; and every format
can be exported.

The on-disk format is specified in
[`docs/library-format.md`](../../../docs/library-format.md). The Rust
implementation in
[`crates/nooksuite-library`](../../../crates/nooksuite-library) is the native
side, shared with the native messaging host that NookBin uses. The JavaScript
implementation in `@nooksuite/core` is the format spec and the IndexedDB
fallback used by NookBin.

## What works

1. **Choose a library** — on first run, pick any folder or use
   `Documents\NookSuite`. The path is remembered in the app config directory.
2. **Import** — use the Import button or drop files anywhere in the window.
   Files are copied into `documents/<id>/` and added to `library.json`.
   Duplicate names get a ` (2)` suffix instead of overwriting.
3. **Manage** — search by name or type, filter to text, PDF, images, or office
   documents, and sort by recently updated, name, size, or type. Select rows
   (or **Select all** in the current view) to delete in bulk or merge PDFs.
   Rename or delete a single document from its row menu; rename also renames
   the file on disk. Every change is written through a temp-then-rename of
   `library.json`. **Merge PDFs** combines selected PDFs into a new library
   document in the chosen order, with an optional page range per file; the
   originals stay as they are. Search, filters, selection,
   scroll position, and keyboard focus survive opening a document and coming
   back.
4. **Open and edit** — click a document:
   - `.txt`, `.md`, and other text-like files open in CodeMirror. Markdown has a
     rendered preview. JSON, JavaScript/TypeScript, HTML, CSS, XML, Python, and
     Rust get syntax highlighting from a language package loaded only for that
     document. HTML also has a sandboxed preview: scripts, forms, popups, and
     same-origin access are disabled, and a CSP blocks network requests, so a
     document cannot load remote assets or run code. `Ctrl+S` saves; the
     record's size and `updatedAt` follow.
     The editor detects UTF-8, UTF-8 with BOM, UTF-16 LE/BE, and Windows-1252,
     keeps the file's LF/CRLF/CR endings and final newline, and writes them back
     on save. The status bar shows the encoding and ending; its selects convert
     on the next save, and **Reopen with this encoding** re-reads the bytes when
     detection guessed wrong. A character the target encoding cannot represent
     blocks the save with a message instead of silently replacing it.
   - CSV and TSV open in a read-only table with spreadsheet column labels,
     sticky headers, and row numbers. The delimiter is detected from the
     content and can be overridden (comma, tab, semicolon, or pipe). Quoted
     fields, escaped quotes, and embedded newlines are parsed. **Raw** switches
     to the normal editor; edits still save through the same encoding and
     line-ending pipeline. Tables render the first 1,000 rows and 60 columns;
     Raw shows the rest.
   - PDFs open in a canvas viewer in **Read** mode with page navigation, zoom,
     fit-width, and fit-page; switch the toolbar's Read/Edit control to **Edit**
     for page edits, forms, annotations, and text editing. The Pages view shows
     thumbnails and lets you rotate, reorder, duplicate, and delete pages, with
     Undo, Redo, and Revert. **Insert** adds blank pages, pages from another
     PDF by range, or PNG/JPEG images before or after the current page, at the
     start, or at the end; inserted pages can be moved, rotated, duplicated,
     deleted, and undone like source pages, then become regular pages on Save.
     **Extract** creates a new library document from checked pages in the
     current page order. The Form panel fills text, checkbox, radio, and
     dropdown widgets, and **Fill on page** overlays those controls directly on
     the current page with shared values and undo history. **Redact** marks
     areas on a source page by dragging; pending boxes draw in red, and saving
     or exporting removes the content under them, paints black boxes, and asks
     for confirmation because the removed content cannot be recovered.
     **Security** opens password protection and permission settings: keep,
     remove, or add AES-256/AES-128 (or explicitly opted-in RC4) protection with
     user and owner passwords. Password-protected PDFs ask for a password when
     opened, keep it in memory for the session, and carry it into the next
     reopen after saving. **Certificate** signs the saved PDF with a PEM
     certificate/key or PKCS#12 bundle, reason, location, and page, and lists
     existing signatures with signer details and whole-document coverage.
     **Compress** enables lossless stream recompression and object streams, and
     **Properties** edits Info and XMP metadata (title, author, subject,
     keywords, creator, producer, and UTC creation/modification dates). The
     Annotations panel lists notes, text markup, ink,
     text boxes, and signatures; the Note tool places a comment, the Highlight,
     Underline, Strikeout, and Squiggly tools mark a dragged area, the Draw tool
     records freehand strokes, the Text box tool places a resizable box whose
     text is typed in the panel or directly on the page and whose size can be
     set from 6 to 72 pt (12 pt by default), saved note text and annotation
     comments can be edited, annotations can be dragged to move them, text
     markup, text boxes, and signatures can be resized from their corner
     handles, and saved annotations can be deleted. Selecting an annotation or
     a text line shows one shared properties bar. The Edit text panel changes
     an existing line in place: click the line, type the replacement inline or
     in the properties bar, and the save covers the old text and redraws the new
     line at the same position and size. There is no reflow. **Find** or
     `Ctrl+F` searches every page in the current page order (including unsaved
     text edits) with highlighted matches and next/previous navigation. One
     undo/redo stack covers page, form, annotation, text, and redaction
     changes. Save rewrites the PDF; Export writes the edited copy without
     changing the library. **Split** creates new library documents from the
     current pages, either one per page or one range, and leaves the original
     untouched.
   - Images show inline with rotate-left, rotate-right, and horizontal/vertical
     flip controls. Transforms are a preview: Export writes a new file in the
     original format (or PNG when the canvas cannot encode it) and the library
     copy stays unchanged.
   - DOCX, ODT, and XLSX open in a read-only preview. DOCX is converted to HTML
     by Mammoth (embedded images become data URLs); ODT keeps headings,
     paragraphs, lists, tables, and raster images; XLSX renders a sheet table
     with tabs, shared strings, dates, and merged cells. All three are sanitized
     and drawn in the same empty-sandbox iframe as HTML, so a document cannot
     run scripts or load remote content. Spreadsheets stop at 500 rows, 40
     columns, and 50 sheets. Office editing is not supported; Export copies the
     original bytes.
   - Other formats show metadata and an export button.
5. **Export** — save a copy anywhere. Text and Markdown export the current
   editor contents with the same encoding and line endings as the document,
   even before saving; PDFs export pending page, form, annotation, text,
   redaction, metadata, security, compression, and certificate-signature edits;
   transformed images export the rotated or flipped result;
   untouched images, office documents, and unknown formats copy their bytes.
   `Ctrl+Shift+S` exports a copy from any document.
6. **Reopen** — the app opens the saved library on launch and shows what is on
   disk, including documents added by another NookSuite tool.
7. **Appearance** — the sun/moon button on the setup card, library header, and
   document header switches between the dark and light themes. The choice is
   saved in `settings.json` next to the library path and restored on launch.

## Keyboard

Press `?` anywhere outside a text field, or use the keyboard button in the
library header or the **More** menu in a document, to see the shortcut list.

- **Library** — `/` focuses search, `Ctrl+A` selects all visible documents,
  `Enter` opens the focused row, and `Esc` clears the search, filters, or
  selection in that order.
- **Documents** — `Ctrl+S` saves and `Ctrl+Shift+S` exports a copy. In the PDF
  viewer, `←`/`→` and `Page Up`/`Page Down` change pages, `Ctrl+F` opens Find,
  and in Edit mode `Ctrl+Z`, `Ctrl+Shift+Z`, and `Ctrl+Y` undo and redo
  (outside text fields).
- **Dialogs** — `Esc` closes a dialog or menu without applying it.

On macOS, use `Cmd` in place of `Ctrl`.

Unsaved edits are guarded when leaving the editor. Closing the window while
dirty asks first; the latest buffer is written to a draft before the prompt, so
a crash or a forced close can still be recovered. Drafts live in
`<app config>\drafts\<libraryId>\<documentId>.json`, outside the library. The
library screen lists drafts from a previous session; opening one offers
**Restore draft** or **Discard draft**. If the file changed on disk after the
draft was captured, the editor warns that saving will overwrite it.

Saving uses pdf.js rather than pdf-lib: an unchanged page plan writes an
incremental update, while a page edit rebuilds the page tree with
`extractPages()`, which preserves acroforms and outlines. Pending form values
are baked first, and pdf-lib restores field parent links, bakes extra page
rotations, applies compression, metadata, security, and certificate-signature
options, and writes pending notes, text markup, ink, text boxes, and text
edits afterwards. Encryption and certificate signing cannot be combined in one
save, and rewriting a signed PDF invalidates existing signatures after
confirmation. XFA forms and existing certificate-signature fields are not
edited as forms, though new certificate signatures are created from the
**Certificate** dialog. Saved
note text and annotation comments can be edited and any saved annotation
deleted before saving; annotations can be dragged to move, text markup and text
boxes can be resized from their corners, but note geometry cannot be resized and
annotations cannot be rotated. Text boxes are drawn with Helvetica at the size
chosen in the panel (6–72 pt, default 12 pt), so characters outside its WinAnsi
set appear as `?` in the page appearance while the stored comment keeps them.
Replies are not created.
Line text edits cover the original line with its sampled background, draw the
replacement at the same baseline with Helvetica, and keep a hidden Stamp marker
so reopening the PDF shows one editable line. Longer replacements shrink to the
line width down to 4 pt; rotated, mirrored, and vertical text stays read-only,
and there is no paragraph reflow. Duplicated pages show their widgets and saved
annotations on the first copy only.

## Design

The guiding idea is **quiet frame, loud document**: chrome recedes so the
document stays the focus, and the app never hides what it is about to do.

- **Quiet chrome.** One shared document shell across formats: back, title and
  dirty state, a primary action, an overflow menu, then format tools, content,
  and a status bar.
- **Visible trust.** Dirty/saved state, encoding and line endings, read-only
  previews, and export-copy behavior stay on screen; destructive or lossy
  actions ask first.
- **Calm by default.** Persistent problems appear as inline alerts with a
  dismiss control; short confirmations use a bottom-right toast. Rare actions
  live behind overflow instead of competing with Save.
- **Keyboard-first and fast.** Icon-only controls have labels, focus is always
  visible, motion respects `prefers-reduced-motion`, and heavy editors keep
  loading lazily.

Build UI from `src/ui/` primitives and the tokens in `src/styles.css` rather
than one-off colors or radii. Dark and light are both shipped; the light palette
is a token override selected by `data-theme="light"` on the document root, so
components do not branch on the theme.

Deferred work and known limits are tracked in
[`docs/deferred-work.md`](../../../docs/deferred-work.md).

## Prerequisites

- Node 20+ (installed in this workspace at `%LOCALAPPDATA%\nodejs`)
- Rust + Cargo (`rustup`)
- MSVC C++ Build Tools (Visual Studio Build Tools with the C++ workload)

Without Rust/MSVC, `npm run dev:web` still serves the frontend in a normal
browser, but the library needs the Tauri window.

## Commands

```bash
npm install                 # from the repo root
npm run dev:web             # browser-only frontend (Vite)
npm run tauri dev           # real Tauri window (needs Rust + MSVC)
npm run tauri build         # release build, embeds dist into the exe
npm run spike:fixture       # regenerate the PDF and office fixtures
npm run spike:headless      # benchmark, library, IPC, format, and office checks
```

`predev:web` and `prebuild` regenerate the PDF fixtures automatically.

The `dev:web` name is deliberate: the root `npm run dev` runs every workspace's
`dev` script in watch mode, and a long-running Vite server there would block it.
`npm run tauri dev` starts `dev:web` itself through `beforeDevCommand`.

## Headless check

`spike:headless` runs inside a real WebView2 window without clicking. The app
reads `NOOKEDIT_HEADLESS_REPORT` on launch and exits after writing the report.
The script also sets `NOOKEDIT_HEADLESS_LIBRARY_ROOT` and
`NOOKEDIT_HEADLESS_PDF_PATH`, so the run:

- renders the 100-page PDF benchmark,
- creates a library in a temp folder,
- imports a file, renames it, edits it, exports it, reopens the library, and
  confirms the record and text survived,
- reads text with encoding metadata and raw bytes over IPC, saves through the
  same command the UI uses, and forces a reopen with a specific encoding,
- imports a Windows-1252 CRLF file, edits it, saves, and confirms the bytes kept
  both the encoding and the line endings,
- writes, reads, lists, and removes a draft through the same commands the
  editor uses,
- checks the format registry (extension and media-type lookup, text fallback,
  unknown formats) and the HTML sandbox (CSP injection and fragment wrapping),
- parses quoted CSV and checks delimiter detection for comma, semicolon, and
  tab files, trailing newlines, and column labels,
- rotates and flips a generated image through the canvas helpers and checks the
  output format mapping,
- imports the PDF fixture and renders page one from the bytes IPC returned,
- rotates, duplicates, moves, and deletes pages, undoes one change, saves the
  rewritten PDF through the binary IPC path, and reads it back to confirm the
  page count, rotations, and record size,
- fills a real AcroForm (text, multiline text, checkbox, radio, dropdown),
  saves it, then rotates a page, edits a field, and adds a note in one save to
  confirm the values, rotation, and annotation all survive,
- adds a note plus highlight, underline, strikeout (with a comment), squiggly
  markup, an ink stroke (with a comment), and an 18 pt commented text box,
  resizes the squiggly, moves two of them, saves them, then rotates and moves
  the annotated page in one save to confirm the annotations and rotation follow
  the page,
- edits one saved note, one saved markup comment, one saved ink comment, and one
  saved text box (resizing it and changing it to 24 pt), moves the first three,
  resizes the highlight and text box, and deletes one saved underline in a
  rebuilt document to confirm the changes survive,
- edits an existing PDF text line, reloads the saved PDF to confirm the marker,
  redraw, and hidden original, edits that line again, and moves its page to
  confirm the text edit follows,
- redacts one text line from the PDF fixture and a filled form widget from the
  form fixture, then confirms pdf.js text extraction, decoded content streams,
  the field tree, and a whole-document object scan no longer contain the
  removed text, a black box is painted, and the other lines and widgets remain,
- records page, form, annotation, and text snapshots on the unified undo/redo
  stack, checks four-step undo/redo, same-tag coalescing, separate tags, redo
  branch clearing, and plan replacement, then searches the 100-page fixture
  (including an unsaved text edit and a moved page) for ordered matches,
  case-insensitive literal matching, the 500-hit cap, and blank queries,
- splits the PDF fixture into a single page and a two-page part, imports one part
  through the raw-bytes command, merges both parts, and counts the pages,
- edits PDF metadata and checks Info and XMP round-trips, protects a PDF with
  AES-256, checks wrong-password rejection, keeps/removes/changes protection,
  checks owner-only protection, compresses a synthetic uncompressed PDF,
  signs with PEM and PKCS#12 certificates and verifies the ByteRange and
  detached CMS signature, lists signatures through pdf.js, and confirms
  encryption plus signing is rejected,
- renders generated DOCX, ODT, and XLSX fixtures and checks the text, lists,
  tables, shared strings, dates, booleans, merged cells, and sheet tabs, then
  confirms an archive that expands past the budget is rejected,
- writes all results to JSON.

```bash
npm run tauri build         # once; the headless run uses the release exe
npm run spike:headless
npm run spike:headless -- --skip-library   # PDF benchmark only
npm run spike:headless -- --debug          # force the debug build
```

## Implementation notes

- `../../../crates/nooksuite-library/src/library.rs` — format v1: record
  validation, name normalization, ids, timestamps, atomic writes, and
  import/rename/remove plus text and binary reads, text/binary saves, exports,
  and ranged reads. Shared with the native messaging host.
- `../../../crates/nooksuite-library/src/text.rs` — encoding detection and
  line-ending analysis, plus the encoder that puts the original bytes back.
  UTF-8, UTF-8 with BOM, UTF-16 LE/BE, and Windows-1252; binary detection.
- `../../../crates/nooksuite-library/src/drafts.rs` — crash-recovery drafts in
  the app config directory, with atomic writes and conflict metadata.
- `../../../crates/nooksuite-library/src/settings.rs` — `settings.json` in the
  app config directory; holds the library path and theme, and the host reads the
  same file.
- `src-tauri/src/lib.rs` — Tauri commands (`open_library`, `import_documents`,
  `import_bytes`, `rename_document`, `remove_document`, `read_document_text`,
  `read_text_document`, `read_text_document_as`, `read_document_bytes`,
  `save_document`, `save_text_document`, `save_document_bytes`,
  `export_document`, `export_text_document`, `export_bytes`, `save_draft`,
  `read_draft`, `remove_draft`, `list_drafts`, `default_library_path`, settings,
  and the headless entry points).
- `src/lib/api.ts` — typed wrappers for those commands.
- `src/lib/documents.ts` — the format registry: extensions, media types,
  preview mode, editability, editor language, and export filters.
- `src/lib/text.ts` — encoding and line-ending labels for the status bar.
- `src/LibraryView.tsx` / `src/DocumentRow.tsx` / `src/SetupView.tsx` — the
  library UI, including the draft-recovery list.
- `src/DocumentShell.tsx` - the shared document header (back, title, dirty
  state, primary action) and inline error slot; `src/ui/` - token-driven
  primitives (buttons, toolbar, segmented control, menu, alert, toast, empty
  and loading states, status bar, shortcut dialog) plus the inline SVG icon
  set; `src/lib/keyboard.ts` - typing-target and open-dialog guards for global
  shortcuts.
- `src/DocumentView.tsx` — the open-document shell, save/export, autosaved
  drafts, recovery, and the close guard.
- `src/TextEditor.tsx` — CodeMirror 6, with per-language packages loaded on
  demand; `src/MarkdownPreview.tsx` — rendered Markdown;
  `src/HtmlPreview.tsx` and `src/lib/html.ts` — the sandboxed HTML preview and
  its CSP injection; `src/CsvTable.tsx` and `src/lib/csv.ts` — the read-only
  CSV/TSV table and its delimiter-aware parser.
- `src/PdfViewer.tsx` — pdf.js canvas viewer with Read/Edit mode, thumbnail page
  editor, form state, annotations, inline text editing, search, and the unified
  history wiring; `src/PdfFormPanel.tsx` — page-grouped form controls;
  `src/PdfAnnotationPanel.tsx` — annotation list and tools;
  `src/PdfPropertiesBar.tsx` — shared properties bar for a selected annotation
  or text line; `src/PdfSearchBar.tsx` — document search controls;
  `src/PdfTextPanel.tsx` — read-only review of pending text edits;
  `src/PdfRedactionPanel.tsx` — pending redaction list and warning;
  `src/PdfPasswordDialog.tsx` — encrypted-document unlock prompt;
  `src/PdfSecurityDialog.tsx` — protection, password, algorithm, and permission
  settings; `src/PdfMetadataDialog.tsx` — Info/XMP metadata fields;
  `src/PdfCertificateSignatureDialog.tsx` — PEM/PKCS#12 certificate signing and
  signature list;
  `src/PdfSplitDialog.tsx` — split mode and range picker;
  `src/PdfMergeDialog.tsx` — library PDF picker and ordering;
  `src/lib/pdf-pages.ts` — page-plan reducer and the pdf.js save/extract path;
  `src/lib/pdf-security.ts` — encryption settings, effective-mode resolution,
  and sanitized encrypted-document loading;
  `src/lib/pdf-metadata.ts` — metadata normalization, Info/XMP writing, and
  comparison; `src/lib/pdf-compression.ts` — lossless stream compression;
  `src/lib/pdf-cert-signatures.ts` — AcroForm signature fields, detached CMS
  signing, ByteRange patching, and signature verification;
  `src/lib/pdf-history.ts` — snapshot recording, coalescing, undo, and redo;
  `src/lib/pdf-search.ts` — planned-page text search and match rectangles;
  `src/lib/pdf-redaction.ts` — content-stream redaction, annotation/widget
  scrubbing, black boxes, and unreachable-object pruning;
  `src/lib/pdf-text.ts` — text-line grouping, marker parsing, fit, and color
  sampling;
  `src/lib/pdf-compose.ts` — merge/split byte builders (pdf-lib loaded on
  demand); `src/lib/pdf-forms.ts` — field discovery and value diffing;
  `src/ImagePreview.tsx` and `src/lib/image.ts` — image preview, rotate/flip,
  and export encoding.
- `src/OfficePreview.tsx` — read-only office shell with sheet tabs;
  `src/lib/office.ts` — DOCX/ODT conversion, the decompression budget, HTML
  sanitizing, and shared preview styling; `src/lib/spreadsheet.ts` — the XLSX
  zip/OOXML reader and capped sheet table.
- `src/pdf-benchmark.ts` — the P0 pdf.js benchmark, kept for the headless run.

`read_document_bytes` returns `tauri::ipc::Response`, so pdf.js receives an
`ArrayBuffer` rather than a JSON number array. `save_document_bytes`,
`import_bytes`, and `export_bytes` send raw bytes as the request body, with the
library root, document id, name, media type, or destination in percent-encoded
headers.

The editor, PDF viewer, Markdown renderer, and HTML preview are lazy-loaded, so
the library screen does not pay for them on launch. Editor language packages
load only for the document being opened.

Both implementations parse
`packages/core/tests/fixtures/library-v1.json` in their test suites. If a field
name or validation rule drifts, one side fails.

## Layout

```text
desktop/
├── src/                    # React app
│   └── lib/                # API wrappers, formatting, errors, PDF setup
├── scripts/                # PDF fixture generator, headless launcher, icon.svg
├── src-tauri/
│   ├── src/
│   │   └── lib.rs          # Tauri commands and headless checks
│   └── icons/              # generated from scripts/icon.svg
├── index.html
├── vite.config.ts
└── tsconfig.json
```

The format and settings code it links live one level up the repository, in
`crates/nooksuite-library/`. The host that serves NookBin is in
`tools/nookedit/host/`.

## Icons

`src-tauri/icons/` is generated from `scripts/icon.svg`:

```bash
npm run tauri -- icon scripts/icon.svg
```

The generator also writes `icons/android/` and `icons/ios/`; those were deleted
because this app is Windows-first. Keep the desktop PNGs, `icon.ico`, and
`icon.icns`.

## Packaging

Build the helper first; the installer bundles its setup program:

```bash
npm run build:setup --workspace @nooksuite/host-setup
npm run tauri build
```

`npm run tauri build` produces a per-user NSIS installer at
`src-tauri/target/release/bundle/nsis/NookEdit_<version>_x64-setup.exe`, plus the
bare `target/release/nookedit.exe`. Four settings in `tauri.conf.json` are
load-bearing:

- `bundle.targets` is `["nsis"]`. No MSI/WiX output is built: the suite ships an
  installer and the standalone helper setup.
- `bundle.windows.nsis.installMode` is `currentUser`, so setup writes `HKCU` and
  needs no elevation. That matches the native host, whose registration is also
  per-user.
- `bundle.publisher` and `bundle.copyright` feed the executable's version
  resource (`NookSuite`, `© 2026 Kabelo Rabalao`).
- `bundle.resources` ships `host-setup/target/release/nooksuite-host-setup.exe`
  as `$INSTDIR\nooksuite-host-setup.exe`, and `nsis/installer-hooks.nsh` runs it
  with `--silent` after install and `--uninstall --silent` before removal
  (skipped on updates). The same executable is the standalone download for
  people who only use NookBin, so it is shipped rather than rebuilt.

Builds are unsigned, so SmartScreen shows "Unknown publisher" until a
certificate is in place. `SHA256SUMS.txt` is the integrity check until then.


### Content security policy

`app.security.csp` is enforced in production builds: Tauri injects it into the
custom-protocol response and adds hashes for its own bootstrap scripts. The
policy is deliberately narrow:

| Directive | Why it is there |
| --- | --- |
| `script-src 'self' 'wasm-unsafe-eval'` | Vite emits module scripts from the app origin; pdf.js may compile a WebAssembly decoder, which needs `wasm-unsafe-eval` but not `unsafe-eval` |
| `style-src 'self' 'unsafe-inline'` | CodeMirror 6 injects `<style>` elements at runtime and has no nonce path |
| `img-src 'self' data: blob:` | Image previews use `URL.createObjectURL`; office previews inline images as `data:` |
| `connect-src 'self' ipc: http://ipc.localhost` | Tauri 2 IPC is a fetch to a custom origin, and it is not added automatically |
| `worker-src 'self'` | The pdf.js worker is a same-origin asset emitted by Vite |
| `frame-src 'self'` | Previews are `srcdoc` iframes with an empty `sandbox` attribute |
| `object-src`, `base-uri`, `form-action` | Nothing embeds plugins, rewrites the base URL, or submits forms |

The policy is enforced rather than decorative: setting it to `default-src 'none'`
makes image previews and the office fixture fail inside
`npm run spike:headless`. Re-run that check after changing the CSP, and after
adding any dependency that loads a new URL scheme.

