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
    status: { label: 'Source available', tone: 'available' },
    version: '0.2.0',
    releaseState: 'preparing',
    platforms: ['Chrome 114+', 'Optional native host'],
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
      'The native host is installed separately from the extension.',
    ],
    install: {
      label: 'First tagged release is in preparation',
      note: 'The extension source is available now. Tagged builds will be attached to GitHub Releases; until then, build it from source and load it unpacked.',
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
        'The extension works without the native host; it falls back to extension-local IndexedDB. Install NookEdit or the host separately to share the on-disk library.',
    },
  },
  {
    id: 'nookedit',
    name: 'NookEdit',
    kind: 'Desktop editor',
    tagline: 'Light-touch edits right before a file leaves your hands.',
    summary:
      'A local-first document library for text, Markdown, PDF, images, and read-only office previews, with page operations, annotations, and in-place line edits.',
    status: { label: 'Alpha', tone: 'alpha' },
    version: '0.1.0',
    releaseState: 'preparing',
    platforms: ['Windows'],
    requirements: ['Windows 10/11', 'WebView2'],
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
        body: 'Rotate, reorder, duplicate, and delete pages; fill AcroForm fields; add notes, highlights, underline, strikeout, squiggly markup, ink, and resizable free-text boxes; then move, resize, edit, or delete saved annotations before saving.',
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
      'XFA forms and signature fields are not supported.',
      'DOCX, ODT, and XLSX are read-only; export copies the original bytes.',
      'Duplicated pages show their form widgets and saved annotations on the first copy only.',
      'Free-text boxes use Helvetica; characters outside its WinAnsi set appear as ? in the page appearance while the stored comment keeps them.',
      'Note geometry cannot be resized, and annotations cannot be rotated.',
    ],
    install: {
      label: 'First tagged release is in preparation',
      note: 'The source is available now. Tagged Windows builds will be attached to GitHub Releases; until then, build the app from source. Builds are unsigned, so Windows may show a SmartScreen warning.',
      steps: [
        'Install Node 20+, Rust with Cargo, and the MSVC C++ Build Tools.',
        'Clone the repository and install the workspace.',
        'Build the desktop app.',
        'Run the binary from the Tauri release output.',
      ],
      commands: ['npm install', 'cd tools/nookedit/desktop', 'npm run tauri build'],
      buildNote:
        'The desktop README covers prerequisites, the headless checks, and the current known limits.',
    },
  },
];
