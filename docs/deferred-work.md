# Deferred work

Last updated: 2026-12-25

The NookEdit UI/UX rollout (foundation, shared shell, library workspace, and
keyboard/navigation polish) is complete. This file records the work that was
intentionally deferred or remains a known limitation.

## NookEdit

### UI and platform

- **Office editing.** DOCX, ODT, and XLSX stay read-only previews. Export copies
  the original bytes; editing and round-tripping are deferred.

### PDF

- **Text editing is line-level.** Existing horizontal text lines can be changed
  in place without reflow: the old line is covered and the replacement is drawn
  at the same baseline. Rotated, mirrored, and vertical text stays read-only,
  replacements use Helvetica and shrink to the original width down to 4 pt, and
  re-saving an edited line adds another cover/redraw layer. Paragraph and page
  reflow are not offered.
- **Forms.** XFA forms are not supported. Existing cryptographic signature
  fields are not edited as AcroForm widgets; new certificate signatures are
  created through the **Certificate** dialog.
- **New annotations.** Sticky notes, text markup (highlight, underline,
  strikeout, and squiggly), ink, free-text boxes, and visual signatures are
  created. Signatures can be typed in bundled Caveat, drawn, or uploaded as
  PNG/JPEG, with a color and optional date stamp; saved reusable signatures live
  in the app config directory, not the library. Replies and other annotation
  types are not created.
- **Encryption and passwords.** Protected PDFs open with a user or owner
  password that is kept in memory for the session only and is not persisted.
  New protection defaults to AES-256 and supports AES-128 and explicitly
  opted-in RC4-128/RC4-40. Encryption and certificate signing cannot be
  combined in one save. Splitting or extracting a protected document keeps its
  active protection and password.
- **Certificate signatures.** Signing supports a PEM certificate/key or
  PKCS#12 bundle, an optional key passphrase, reason, location, and page, with
  a fixed lower-left visible signature box. Saves and exports rewrite the
  document rather than appending incremental updates, so existing signatures
  are invalidated after confirmation. There is no timestamp authority,
  revocation lookup, or trusted-root validation UI, and one pending certificate
  signature is kept per save.
- **Compression.** Compression recompresses unfiltered and Flate streams at zlib
  level 9 and writes object streams. Other filters are left as-is, and combined
  edits with compression may still grow the file; a compression-only save that
  would grow keeps the original bytes.
- **Metadata.** Title, author, subject, keywords, creator, producer, and
  creation/modification dates are editable and written to Info and the catalog
  XMP packet. Dates are UTC-only and custom XMP namespaces are not editable.
  Blank fields are removed on save.
- **Free-text appearance.** Text boxes use Helvetica and a chosen point size
  (6–72 pt, default 12 pt). Characters outside its WinAnsi set appear as `?` in
  the page appearance; the stored comment keeps the original characters.
- **Saved annotations.** Existing notes, text markup, ink, text boxes, and
  signatures are read and displayed, note and text-box contents and annotation
  comments can be edited, annotations can be dragged to move, text markup, text
  boxes, and signatures can be resized from their corners, signature colors and
  dates can be changed, and saved annotations can be deleted. Note geometry
  cannot be resized, ink is move-only, and annotation rotation cannot be
  changed.
- **Redaction.** Marks apply only to source pages; inserted pages cannot be
  marked until saved. Saving or exporting removes whole intersecting text runs,
  painted paths, images, inline images, and Form XObjects (forms are dropped
  whole rather than rewritten), so content partly overlapping a mark can be
  over-redacted; clipping paths are kept as clips without painting. Intersecting
  annotations are deleted and widget field values, appearances, and `/XFA` are
  cleared, but document metadata and attachments are not modified. After saving,
  applied redactions cannot be recovered; pending marks can still be removed or
  undone before saving.
- **Flatten on export.** The PDF **More** menu can flatten annotations and form
  fields into the exported copy only; the library copy stays editable. A
  flattened copy is final, hidden edit/source markers and widgets are removed,
  and its appearance is no longer reversible in NookEdit.
- **Document search.** Search covers the pdf.js text layer of the planned
  pages (including unsaved text edits) case-insensitively as literal
  substrings. It does not OCR scanned image-only PDFs, does not support regular
  expressions or whole-word matching, caps results at 500 matches per query,
  and highlights matches by proportioning the match across its text line.
- **Undo/redo.** The unified history is in memory, holds at most 100 steps,
  coalesces consecutive same-tag typing, drags, and resizes within 1200 ms,
  and is cleared by saving, reverting, or reopening the PDF.
- **Duplicated pages.** Widgets and already-saved annotations appear on the
  first copy only, even though both copies are in the rewritten PDF.
- **Page-tree rebuilds.** Page edits rebuild through pdf.js `extractPages()`.
  Catalog features it does not copy can be lost.
- **Inserted pages.** Blank, external-PDF, and image pages are preview-only
  until Save: text editing, search, annotations, and inline form controls do
  not apply to them beforehand, though they can be moved, rotated, duplicated,
  deleted, and undone. External-PDF pages and images are copied with pdf-lib,
  so document-level outlines and AcroForm definitions do not carry over.
- **Extract and merge.** Extracted and merged PDFs keep page content,
  rotations, and page annotations copied with pdf-lib, but not document-level
  outlines or AcroForm definitions. Merge requires at least two files.
- **Inline form filling.** Only AcroForm widgets on source pages in Edit mode
  are covered; XFA and signature fields remain unsupported.

### Format preview limits

- **CSV/TSV.** The table renders the first 1,000 rows and 60 columns; **Raw**
  shows the rest.
- **XLSX.** Previews stop at 500 rows, 40 columns, and 50 sheets.
- **Office archives.** Previews are capped at 25 MB compressed and 64 MB
  decompressed; larger or suspicious archives are rejected.
- **Images.** Transforms are disabled above 40 megapixels to protect memory;
  the original can still be exported. Formats the canvas cannot encode are
  exported as PNG.

### Distribution

- **Signing.** The installer and the helper setup are unsigned, so SmartScreen
  shows an unknown publisher. The first attempt will be the SignPath Foundation
  program; until then `SHA256SUMS.txt` is the integrity check.
- **Auto-update.** None. A new version is a manual download and install; the
  installer replaces the app and re-runs the bundled helper setup.
- **Browser coverage.** The helper registers Chrome and Edge. Chromium builds
  that read Chrome's registry path work unchanged; a browser with its own path
  needs its own key.
- **Live folder mode.** NookBin reaches the library through the native host, not
  the File System Access API, so no directory handle is persisted. The
  host-owned folder stays the single source of truth.

### By design, not deferred

- HTML and office previews run in an empty sandbox with a CSP that blocks
  scripts and network requests. This is the security model, not a gap.
- Image transforms are preview-only; the library copy stays unchanged until
  **Export**.

## Suite-level (NookBin)

NookBin's current limitations are documented in
[architecture.md](architecture.md#current-limitations). The main deferred items
are:

- only the first file input in the top frame is targeted; iframes, shadow DOM,
  and canvas upload widgets are not specifically handled;
- the upload-area fallback is heuristic, and synthetic events may be ignored by
  pages that require trusted input;
- injection and disk-library imports are capped at 32 MB;
- Chrome-restricted pages use the standalone popup window;
- the in-page panel closes when the page navigates;
- IndexedDB fallback records are not migrated to the disk library, or back;
- `file://` pages require the extension's file-URL permission.
