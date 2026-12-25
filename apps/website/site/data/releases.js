// Release history for the NookSuite tools.
//
// Entries with `publishedAt` and `url` appear on /releases and in the Atom
// feed. Entries still marked "preparing" show what the first tagged release
// will contain. When a release ships, fill in `publishedAt`, `url`, `assets`,
// and `checksum`, then set the tool's `releaseState` to "published" in
// tools.js.

export const releases = [
  {
    id: 'nookedit-0.6.0',
    tool: 'nookedit',
    version: '0.6.0',
    status: 'published',
    publishedAt: '2026-12-25T08:06:15Z',
    url: 'https://github.com/anti00noir/nooksuite/releases/tag/nookedit-v0.6.0',
    summary:
      'The security and metadata slice: open password-protected PDFs, add, change, or remove protection and permissions, sign with a certificate, recompress streams, and edit metadata.',
    items: [
      'Open protected PDFs with a password dialog that accepts the user or owner password and keeps the password only for the current session.',
      'Keep, remove, or change encryption with AES-256 by default, AES-128 for older viewers, and opted-in RC4. Permission checkboxes control printing, editing, copying, annotating, form filling, accessibility extraction, and page assembly.',
      'Sign with a PEM certificate and key or a PKCS#12 bundle as a detached PKCS#7 CMS signature, list existing signatures with signer details and validity, and confirm before rewriting a signed PDF.',
      'Recompress unfiltered and Flate streams at zlib level 9 with object streams, keeping the original bytes when a compression-only save would not shrink the file.',
      'Edit title, author, subject, keywords, creator, producer, and creation/modification dates in both the Info dictionary and catalog XMP.',
      'Splitting or extracting a protected PDF keeps its encryption and password. The installer still runs the bundled helper setup, and SHA-256 checksums are published with the unsigned build.',
    ],
    assets: [
      { name: 'NookEdit_0.6.0_x64-setup.exe', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.6.0/NookEdit_0.6.0_x64-setup.exe' },
      { name: 'nooksuite-host-setup.exe', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.6.0/nooksuite-host-setup.exe' },
      { name: 'SHA256SUMS.txt', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.6.0/SHA256SUMS.txt' },
    ],
    checksum: '251ef966548d9ae832032c6891c4da93571db5881e863d3949e1111f18234f5e',
  },
  {
    id: 'nookedit-0.5.0',
    tool: 'nookedit',
    version: '0.5.0',
    status: 'published',
    publishedAt: '2026-12-22T22:18:08Z',
    url: 'https://github.com/anti00noir/nooksuite/releases/tag/nookedit-v0.5.0',
    summary:
      'The true redaction slice: mark areas on a PDF page, remove the text, images, paths, and annotations under them, and paint black boxes in their place.',
    items: [
      'Edit mode gains a Redact tool: drag to mark areas on source pages, review, reveal, or remove them in the sidebar, and undo/redo with the rest of the PDF edits.',
      'Saving, exporting, splitting, or extracting with pending marks asks for confirmation because removed content cannot be recovered.',
      'Redaction rewrites page content streams to drop intersecting text runs, painted paths, images, inline images, and Form XObjects, scrubs intersecting annotations and form widgets, clears widget values and /XFA, and paints black boxes last.',
      'Unreachable content streams, XObjects, appearance streams, and widgets are pruned so their bytes are not serialized into the saved file.',
      'The installer still runs the bundled helper setup, and SHA-256 checksums are published with the unsigned build.',
    ],
    assets: [
      { name: 'NookEdit_0.5.0_x64-setup.exe', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.5.0/NookEdit_0.5.0_x64-setup.exe' },
      { name: 'nooksuite-host-setup.exe', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.5.0/nooksuite-host-setup.exe' },
      { name: 'SHA256SUMS.txt', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.5.0/SHA256SUMS.txt' },
    ],
    checksum: '508a9b41129ab70e867a830210176c6d71d55021843e2320dd80ba91e78f788a',
  },
  {
    id: 'nookedit-0.4.0',
    tool: 'nookedit',
    version: '0.4.0',
    status: 'published',
    publishedAt: '2026-12-20T20:07:55Z',
    url: 'https://github.com/anti00noir/nooksuite/releases/tag/nookedit-v0.4.0',
    summary:
      'The page-operations slice: insert blank, PDF, or image pages, extract selected pages, merge with file order and page ranges, and fill AcroForm widgets directly on the page.',
    items: [
      'Insert blank pages with a custom size and count, pages from another PDF by range, or PNG/JPEG images from Edit mode, before or after the current page, at the start, or at the end.',
      'Inserted pages preview on the canvas and in thumbnails and can be rotated, moved, duplicated, deleted, and undone before saving.',
      'Extract checked pages into a new library PDF with All, None, Odd, and Even shortcuts, keeping current order and pending edits.',
      'Merge PDFs in a chosen file order with an optional page range per file; empty fields include every page.',
      'Fill AcroForm text, checkbox, radio, and choice widgets directly on the page with Edit mode\'s Fill on page toggle, sharing values and undo history with the Form panel.',
      'The installer still runs the bundled helper setup, and SHA-256 checksums are published with the unsigned build.',
    ],
    assets: [
      { name: 'NookEdit_0.4.0_x64-setup.exe', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.4.0/NookEdit_0.4.0_x64-setup.exe' },
      { name: 'nooksuite-host-setup.exe', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.4.0/nooksuite-host-setup.exe' },
      { name: 'SHA256SUMS.txt', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.4.0/SHA256SUMS.txt' },
    ],
    checksum: '280cc015237434303b2400ad5a49d17bf2fc11dea10ec689570a75909a200f30',
  },
  {
    id: 'nookedit-0.3.0',
    tool: 'nookedit',
    version: '0.3.0',
    status: 'published',
    publishedAt: '2026-12-18T22:49:44Z',
    url: 'https://github.com/anti00noir/nooksuite/releases/tag/nookedit-v0.3.0',
    summary:
      'The interactive editing UX slice: explicit Read/Edit mode, a unified properties bar, inline typing, document search, and one undo/redo stack across PDF edits.',
    items: [
      'PDFs open in Read mode; Edit mode reveals annotation tools, inline inputs, properties, and page operations.',
      'One properties bar serves selected annotations and text lines, and selecting one kind clears the other.',
      'Text boxes and text lines can be typed in place on the page, synced with the properties bar.',
      'Find (Ctrl+F) searches planned pages and unsaved text edits case-insensitively, with highlighted matches up to 500 hits.',
      'One undo/redo stack covers page, form, annotation, and text changes, coalescing repeated edits and clearing on save, revert, or reopen.',
      'The installer still runs the bundled helper setup, and SHA-256 checksums are published with the unsigned build.',
    ],
    assets: [
      { name: 'NookEdit_0.3.0_x64-setup.exe', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.3.0/NookEdit_0.3.0_x64-setup.exe' },
      { name: 'nooksuite-host-setup.exe', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.3.0/nooksuite-host-setup.exe' },
      { name: 'SHA256SUMS.txt', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.3.0/SHA256SUMS.txt' },
    ],
    checksum: '06dd0713b2e7aeff4a6445a6966b4bb85514a575ae2ebd252f1449e63f9f29a7',
  },
  {
    id: 'nookedit-0.2.0',
    tool: 'nookedit',
    version: '0.2.0',
    status: 'published',
    publishedAt: '2026-12-18T21:36:46Z',
    url: 'https://github.com/anti00noir/nooksuite/releases/tag/nookedit-v0.2.0',
    summary:
      'The signatures slice: typed, drawn, and uploaded signatures that stay editable, plus annotation properties, undo/redo, and flatten-on-export.',
    items: [
      'Type a signature in bundled Caveat, draw it, or upload a PNG/JPEG image, with an ink color and optional date stamp.',
      'Signatures reopen as editable annotations and can be moved, resized, recolored, redated, edited, or deleted.',
      'Saved reusable signatures live in the app config folder, not the shared library.',
      'A selected-annotation properties bar and annotation undo/redo cover drafts and saved edits.',
      'Flatten annotations and forms only on explicit export; the library copy keeps its editable annotations.',
      'The installer still runs the bundled helper setup, and SHA-256 checksums are published with the unsigned build.',
    ],
    assets: [
      { name: 'NookEdit_0.2.0_x64-setup.exe', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.2.0/NookEdit_0.2.0_x64-setup.exe' },
      { name: 'nooksuite-host-setup.exe', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.2.0/nooksuite-host-setup.exe' },
      { name: 'SHA256SUMS.txt', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.2.0/SHA256SUMS.txt' },
    ],
    checksum: '72defc1d1baeef10f1290e92213bb6c959e8fbba0ae63c12130c8d2c1382ffbf',
  },
  {
    id: 'nookbin-0.2.1',
    tool: 'nookbin',
    version: '0.2.1',
    status: 'published',
    publishedAt: '2026-12-14T02:04:36Z',
    url: 'https://github.com/anti00noir/nooksuite/releases/tag/nookbin-v0.2.1',
    summary:
      'A copy fix for the size-limit warning; the release mechanism and extension ID are unchanged.',
    items: [
      'A file over 32 MB now reports "NookBin can only send files..." instead of calling the extension a proof of concept.',
      'No behaviour changes; the manifest version matches the tag and the pinned key is unchanged.',
      'The extension zip is built without sourcemaps and ships with SHA-256 checksums.',
    ],
    assets: [
      { name: 'NookBin_0.2.1.zip', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookbin-v0.2.1/NookBin_0.2.1.zip' },
      { name: 'SHA256SUMS.txt', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookbin-v0.2.1/SHA256SUMS.txt' },
    ],
    checksum: '8160ad580491f6c5eb48308b3af71507f2787d4cce257098b6cfa72e6921d38f',
  },
  {
    id: 'nookbin-0.2.0',
    tool: 'nookbin',
    version: '0.2.0',
    status: 'published',
    publishedAt: '2026-12-14T01:10:34Z',
    url: 'https://github.com/anti00noir/nooksuite/releases/tag/nookbin-v0.2.0',
    summary:
      'The first tagged build of the floating file panel, packaged for manual installation in Chrome.',
    items: [
      'Extension zip built from tools/nookbin/extension/dist, without sourcemaps.',
      'The release build fails if the pinned manifest key changes, so the extension ID stays stable.',
      'Install steps for Load unpacked, plus the optional helper for sharing NookEdit\u2019s library.',
      'SHA-256 checksums published with the release assets.',
    ],
    assets: [
      { name: 'NookBin_0.2.0.zip', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookbin-v0.2.0/NookBin_0.2.0.zip' },
      { name: 'SHA256SUMS.txt', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookbin-v0.2.0/SHA256SUMS.txt' },
    ],
    checksum: '479046c4c1c7ed1ca4eab7c23a6f75e638575eb9c70337245eb3e59a2b933c74',
  },
  {
    id: 'nookedit-0.1.0',
    tool: 'nookedit',
    version: '0.1.0',
    status: 'published',
    publishedAt: '2026-12-14T01:15:27Z',
    url: 'https://github.com/anti00noir/nooksuite/releases/tag/nookedit-v0.1.0',
    summary:
      'The first public alpha of the desktop document library, targeting Windows.',
    items: [
      'Per-user Windows installer from the Tauri bundle; no administrator rights.',
      'The installer runs the bundled helper setup, so NookBin shares the library without a second download.',
      'Uninstalling removes the helper and the registrations, and leaves the document library.',
      'Notes on the unsigned build and the WebView2 requirement, with limits linked to docs/deferred-work.md.',
      'SHA-256 checksums published with the release assets.',
    ],
    assets: [
      { name: 'NookEdit_0.1.0_x64-setup.exe', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.1.0/NookEdit_0.1.0_x64-setup.exe' },
      { name: 'nooksuite-host-setup.exe', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.1.0/nooksuite-host-setup.exe' },
      { name: 'SHA256SUMS.txt', href: 'https://github.com/anti00noir/nooksuite/releases/download/nookedit-v0.1.0/SHA256SUMS.txt' },
    ],
    checksum: '0360e08a591748cb25ac731533a0dd2ac36489bc36a91152105aaef11aa6d0c2',
  },
];
