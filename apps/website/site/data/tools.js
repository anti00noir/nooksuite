import { site } from './site.js';

// Roster of NookSuite tools.
//
// The single source of truth for the website. build.mjs renders the cards,
// spec sheets, install blocks, permission tables, release lists, and page
// metadata from these entries, so status and version changes stay in one file.
//
// `releaseState` controls the install block:
//   - "preparing": no tagged release yet; show build-from-source steps.
//   - "published": show download actions and assets.
// When a release ships, add its URL and assets to releases.js and switch this
// value.

export const tools = [
  {
    id: 'nookbin',
    name: 'NookBin',
    kind: 'Browser extension',
    tagline: 'Keep the documents you reuse one keystroke away.',
    summary:
      'A floating panel in your browser that stores the files you send often and drops them straight into a page\u2019s upload field \u2014 no file-picker round trip.',
    status: { label: 'Released', tone: 'available' },
    version: '0.2.1',
    releaseState: 'published',
    platforms: ['Chrome 114+', 'Shared library via NookEdit'],
    requirements: ['Chrome 114+'],
    links: {
      source: site.docs.nookbinSource,
      docs: `${site.repo}/tree/master/tools/nookbin`,
      readme: `${site.repo}/tree/master/tools/nookbin/extension`,
    },
    features: [
      {
        title: 'A panel that stays put',
        body: 'Open it from the toolbar or with Alt+Shift+N. Drag it anywhere, dock it back to the right, and it keeps its last position. It is rendered by the page, so it stays visible above fullscreen content.',
      },
      {
        title: 'Send without the file picker',
        body: 'The content script finds a file input and attaches the selected document with the events an upload widget expects. When no input is present, it falls back to simulating a drag-and-drop on an element that looks like an upload area.',
      },
      {
        title: 'One library with NookEdit',
        body: 'With the native host installed, NookBin reads and writes the same on-disk library as NookEdit. The footer names the active source. Without the host, records stay in the extension\u2019s own IndexedDB.',
      },
      {
        title: 'Built for keyboard use',
        body: 'Search, filter by PDF or images, sort by name or size, and send the highlighted file without leaving the panel. Multiple files can be dropped in at once.',
      },
    ],
    permissions: [
      {
        scope: 'nativeMessaging',
        why: 'Talk to the local host process that owns the shared library. It is a local pipe, not a network connection.',
      },
      {
        scope: 'scripting',
        why: 'Inject the panel and content script into the active tab when the extension is toggled.',
      },
      {
        scope: 'storage',
        why: 'Remember the panel position and keep fallback records when the native host is not installed.',
      },
      {
        scope: 'unlimitedStorage',
        why: 'Avoid quota pressure for fallback files kept in IndexedDB.',
      },
      {
        scope: 'Host permission: <all_urls>',
        why: 'Make the panel available on any page with an upload form. Restricted pages such as chrome://, the Web Store, and the PDF viewer cannot run content scripts, so NookBin opens a standalone window there instead.',
      },
    ],
    limits: [
      'There is no Chrome Web Store listing yet, so installs are manual and do not auto-update.',
      'Restricted pages cannot host the panel; they get the standalone window fallback.',
      'Fallback IndexedDB records do not migrate to the native library automatically.',
      'Sharing NookEdit\u2019s library needs the helper, which NookEdit installs and NookBin\'s download page offers separately.',
    ],
    downloads: [
      {
        label: 'Download NookBin 0.2.1 (.zip)',
        href: `${site.repo}/releases/download/nookbin-v0.2.1/NookBin_0.2.1.zip`,
      },
      {
        label: 'NookSuite Helper (.exe)',
        href: `${site.repo}/releases/download/nookedit-v0.6.0/nooksuite-host-setup.exe`,
      },
      {
        label: 'Release notes',
        href: `${site.repo}/releases/tag/nookbin-v0.2.1`,
      },
    ],
    install: {
      label: 'Build from source',
      note: 'Unzip it, open chrome://extensions, turn on Developer mode, and choose Load unpacked. Chrome keeps the pinned extension ID, so updates can be loaded over the same install. Sharing NookEdit\u2019s on-disk library needs the helper; without it, NookBin stores records in the extension.',
      steps: [
        'Clone the repository and install the workspace.',
        'Build the extension.',
        'Open chrome://extensions, enable Developer mode, and choose Load unpacked.',
        'Select tools/nookbin/extension/dist.',
      ],
      commands: [
        'npm install',
        'npm run build -w @nooksuite/nookbin-extension',
      ],
      buildNote:
        'The extension works without the native host; it falls back to extension-local IndexedDB. Install NookEdit, or run the helper setup, to share the on-disk library.',
    },
  },
  {
    id: 'nookedit',
    name: 'NookEdit',
    kind: 'Desktop editor',
    tagline: 'Light-touch edits right before a file leaves your hands.',
    summary:
      'A local-first document library for text, Markdown, PDF, images, and read-only office previews, with content-removing redaction, password protection and permissions, certificate signatures, lossless compression, metadata editing, page insert/extract, ranged merges, inline form filling, annotations, in-place line edits, search, and unified undo/redo.',
    status: { label: 'Alpha', tone: 'alpha' },
    version: '0.6.0',
    releaseState: 'published',
    platforms: ['Windows'],
    requirements: ['Windows 10/11', 'WebView2 (installed if missing)'],
    links: {
      source: site.docs.nookeditSource,
      docs: `${site.repo}/tree/master/tools/nookedit`,
      readme: site.docs.nookeditReadme,
    },
    features: [
      {
        title: 'A library, not a recent-files list',
        body: 'Import files or drop them anywhere in the window. Search, filter by type, sort, select in bulk, rename, delete, and merge PDFs. The app reopens the last library and shows what is on disk, including documents added by NookBin.',
      },
      {
        title: 'Text and Markdown that survive a round trip',
        body: 'CodeMirror handles text-like files and Markdown previews. The editor detects UTF-8, UTF-8 with BOM, UTF-16 LE/BE, and Windows-1252, keeps LF/CRLF/CR endings and the final newline, and blocks a save instead of replacing a character the target encoding cannot represent.',
      },
      {
        title: 'PDF work without a second app',
        body: 'Rotate, reorder, duplicate, delete, insert, and extract pages; insert blank, external-PDF, or image pages and merge files in a chosen order with page ranges; fill AcroForm fields from the panel or directly on the page; add notes, highlights, underline, strikeout, squiggly markup, ink, resizable free-text boxes, and typed, drawn, or uploaded signatures; then move, resize, edit, recolor, or delete saved annotations before saving. Redact marks areas on a page and removes intersecting text, painted paths, images, and Form XObjects from the saved PDF, scrubs intersecting annotations and widgets, and paints black boxes in their place. PDFs open in Read mode and switch to Edit for tools, inline typing, and one shared properties bar. Find (Ctrl+F) searches pages and unsaved text edits, one undo/redo stack covers page, form, annotation, text, and redaction changes, and flattening is an export option that leaves the library copy editable.',
      },
      {
        title: 'Protected PDFs, signed and trimmed',
        body: 'Open password-protected PDFs and keep, add, change, or remove protection with AES-256, AES-128, or explicitly opted-in RC4 and granular permissions. Sign with a PEM certificate and key or a PKCS#12 bundle as a detached PKCS#7 signature, list existing signatures, and confirm before rewriting a signed file. Recompress unfiltered and Flate streams losslessly and edit title, author, subject, keywords, creator, producer, and dates in both the Info dictionary and catalog XMP.',
      },
      {
        title: 'Line edits that reopen as one line',
        body: 'Click a line, type the replacement, and NookEdit covers the original with its sampled background and redraws the new text at the same baseline. A hidden Stamp marker rebuilds one editable line on reopen, so re-editing does not stack a visible copy. There is no paragraph reflow.',
      },
      {
        title: 'Office previews and export',
        body: 'DOCX, ODT, and XLSX open in a read-only, sandboxed preview. Images can be rotated or flipped on export. Every format exports a copy; untouched files are copied byte for byte.',
      },
    ],
    limits: [
      'NookEdit is an alpha, and the tagged builds target Windows first.',
      'PDF text editing is line-level; paragraph and page reflow are not offered.',
      'XFA forms are not supported. Visual signatures added here are Stamp annotations; certificate signatures are separate AcroForm signature fields placed near the lower left of the chosen page.',
      'Password protection and certificate signing cannot be combined in one save. Certificate signatures are not updated incrementally: saving any edit rewrites the document and invalidates existing signatures, and there is no timestamp authority, revocation lookup, or trusted-root validation UI.',
      'Metadata dates use UTC and custom XMP namespaces are not editable. Compression only rewrites unfiltered and Flate streams; combined edits with compression may still grow the file.',
      'DOCX, ODT, and XLSX are read-only; export copies the original bytes.',
      'Duplicated pages show their form widgets and saved annotations on the first copy only.',
      'Free-text boxes use Helvetica; characters outside its WinAnsi set appear as ? in the page appearance while the stored comment keeps them.',
      'Note geometry cannot be resized, ink is move-only, and annotations cannot be rotated.',
      'Flattened exports are final: annotation markers and form widgets are removed, so editing the flattened copy cannot recover them.',
      'Saved reusable signatures live in the app config folder, not the shared library.',
      'Document search reads the PDF text layer only (no OCR), matches literal case-insensitive substrings, and stops at 500 hits with approximate highlight boxes.',
      'Undo/redo history is in memory, keeps at most 100 steps, and clears when the PDF is saved, reverted, or reopened.',
      'Inserted blank, external-PDF, and image pages are preview-only until Save; they can be moved, rotated, duplicated, deleted, and undone beforehand, while text editing, search, annotations, and inline form controls apply after saving.',
      'Extracted and merged PDFs, and pages copied from another PDF, keep page content, rotations, and page annotations but not document-level outlines or AcroForm definitions.',
      'Redaction marks apply only to source pages; inserted pages cannot be marked until saved. Whole intersecting text runs, painted paths, and Form XObjects are removed, so content partly overlapping a mark can be over-redacted, and document metadata and attachments are not changed.',
    ],
    downloads: [
      {
        label: 'Download NookEdit 0.6.0 (installer)',
        href: `${site.repo}/releases/download/nookedit-v0.6.0/NookEdit_0.6.0_x64-setup.exe`,
      },
      {
        label: 'NookSuite Helper (.exe)',
        href: `${site.repo}/releases/download/nookedit-v0.6.0/nooksuite-host-setup.exe`,
      },
      {
        label: 'Release notes',
        href: `${site.repo}/releases/tag/nookedit-v0.6.0`,
      },
    ],
    install: {
      label: 'Build from source',
      note: 'Per-user install, no administrator rights. It also installs the helper that connects NookBin to the same library, and uninstalling removes the helper while keeping your documents. Builds are unsigned, so Windows shows an unknown publisher until a certificate exists; compare the installer against SHA256SUMS.txt.',
      steps: [
        'Install Node 20+, Rust with Cargo, and the MSVC C++ Build Tools.',
        'Clone the repository and install the workspace.',
        'Build the helper setup, then the desktop app.',
        'Run the binary from the Tauri release output.',
      ],
      commands: [
        'npm install',
        'npm run build:setup -w @nooksuite/host-setup',
        'cd tools/nookedit/desktop',
        'npm run tauri build',
      ],
      buildNote:
        'The desktop README covers prerequisites, the headless checks, and the current known limits.',
    },
  },
];
