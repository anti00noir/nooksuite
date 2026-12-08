# Deferred work

Last updated: 2026-12-05

The NookEdit UI/UX rollout (foundation, shared shell, library workspace, and
keyboard/navigation polish) is complete. This file records the work that was
intentionally deferred or remains a known limitation.

## NookEdit

### UI and platform

- **Light theme toggle.** The tokens are structured so a light theme can be
  added later, but dark is still the only shipped theme and there is no switch
  yet.
- **Office editing.** DOCX, ODT, and XLSX stay read-only previews. Export copies
  the original bytes; editing and round-tripping are deferred.

### PDF

- **Text editing is line-level.** Existing horizontal text lines can be changed
  in place without reflow: the old line is covered and the replacement is drawn
  at the same baseline. Rotated, mirrored, and vertical text stays read-only,
  replacements use Helvetica and shrink to the original width down to 4 pt, and
  re-saving an edited line adds another cover/redraw layer. Paragraph and page
  reflow are not offered.
- **Forms.** XFA forms and signature fields are not supported.
- **New annotations.** Sticky notes, text markup (highlight, underline,
  strikeout, and squiggly), ink, and free-text boxes are created, and all can
  carry a comment. Replies and other annotation types are not created.
- **Free-text appearance.** Text boxes are drawn with Helvetica at a fixed
  12 pt size, and characters outside its WinAnsi set appear as `?` in the page
  appearance; the stored comment keeps the original characters.
- **Saved annotations.** Existing notes, text markup, ink, and text boxes are
  read and displayed, note text and annotation comments can be edited,
  annotations can be dragged to move, text markup and text boxes can be resized
  from their corners, and saved annotations can be deleted. Note geometry cannot
  be resized, ink is move-only, and annotation rotation cannot be changed.
- **Duplicated pages.** Widgets and already-saved annotations appear on the
  first copy only, even though both copies are in the rewritten PDF.
- **Page-tree rebuilds.** Page edits rebuild through pdf.js `extractPages()`.
  Catalog features it does not copy can be lost, and flattening is not offered.

### Format preview limits

- **CSV/TSV.** The table renders the first 1,000 rows and 60 columns; **Raw**
  shows the rest.
- **XLSX.** Previews stop at 500 rows, 40 columns, and 50 sheets.
- **Office archives.** Previews are capped at 25 MB compressed and 64 MB
  decompressed; larger or suspicious archives are rejected.
- **Images.** Transforms are disabled above 40 megapixels to protect memory;
  the original can still be exported. Formats the canvas cannot encode are
  exported as PNG.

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
