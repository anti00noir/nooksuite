# NookSuite

A suite of small browser tools, structured as an npm-workspaces monorepo. Each
tool lives under `tools/` with one folder per target (browser extension, native
port), and target-agnostic logic lives in `packages/core` so every tool — and
every port of a tool — can reuse it.

## Tools

**NookBin** (`tools/nookbin`) — a Manifest V3 Chrome extension for keeping
frequently used documents in a floating panel and sending them to a file upload
control on the active page. Store a file once, then reuse it without opening
the file picker again.

Current behavior:

1. Click the NookBin toolbar icon, or press **Alt+Shift+N**, to open the floating panel.
2. The panel docks to the right side of the page. Drag its header to move it anywhere, use the dock button to snap it back to the right, or close it with the **×** button.
3. Drop one or more files into the drop guide, or click it (or the header **Add files** button) to browse.
4. Files are stored as records in the shared on-disk library when the native host is installed; otherwise they stay in the extension's IndexedDB. The footer shows which source is active.
5. Search, filter by PDF/Images, or sort the list by name or size.
6. Open a page with an upload form and click the send icon next to a stored file.

The content script finds a file input, attaches the file to it, and fires the events an upload widget normally listens for. If no file input is found, it falls back to simulating a drag-and-drop on an element that looks like an upload area.

Because the panel is rendered inside the page rather than as Chrome's native action popup, it stays on screen when the page enters fullscreen. Its last position is remembered between openings.

On pages where Chrome does not allow content scripts (for example `chrome://` pages, the Chrome Web Store, or the PDF viewer), NookBin opens a movable standalone popup window instead.

**NookEdit** (`tools/nookedit`) — a native document editor (Tauri 2 + React) for
opening, editing, and exporting documents from the same on-disk library NookBin
uses. Planned formats are PDF, plain text, and Markdown; PDF scope is view,
page operations, annotations/forms, and in-place line text editing rather than
paragraph or page reflow.

NookEdit is at **Phase 5**: the desktop app opens a library folder, imports
documents, and opens them for editing. The library supports search, type
filters, sorting, multi-select, bulk delete, and PDF merging with order and
page ranges. Text and Markdown use CodeMirror (with a Markdown preview), PDFs
use a pdf.js viewer with an explicit Read/Edit mode, a thumbnail grid for
inserting, rotating, reordering, duplicating, and deleting pages, page
extraction, form filling on the page or from the side panel, content-removing
redaction, password protection and permissions, certificate signing, lossless
compression, document metadata editing, note, text-markup, ink, text-box, and
signature annotations, in-place line text editing, inline typing, document
search, and one unified undo/redo stack across page, form, annotation, text,
and redaction changes.
Every format can be exported,
the interface has dark and light themes, and `?` opens the keyboard shortcut
list. Deferred work and known limits are tracked in
[`docs/deferred-work.md`](docs/deferred-work.md).
The on-disk format is specified in
[`docs/library-format.md`](docs/library-format.md). NookBin now reads the same
library through the native messaging host in `tools/nookedit/host` and falls
back to IndexedDB when the host is not installed. PDF form filling on the page
or in the side panel, blank/external/image page insertion, page extraction,
ordered and ranged PDF merging, content-removing redaction with an
irreversible-action warning, password protection and permission settings,
certificate-based PDF signing, lossless compression, metadata editing, movable
notes, movable or resizable text-markup annotations, drawable ink, movable,
resizable, editable text boxes, typed/drawn/uploaded signatures with saved
reusables, a unified selection/properties bar, explicit flatten-on-export, and
in-place line text edits are available in NookEdit. The PDF slice plan and
decisions live in [`docs/pdf-slices.md`](docs/pdf-slices.md). See
[`docs/architecture.md`](docs/architecture.md) for how
the pieces fit together and
[`docs/spikes/p0/README.md`](docs/spikes/p0/README.md) for the feasibility
results.

See [`docs/architecture.md`](docs/architecture.md) for detailed architecture notes.

## Repository layout

```text
nooksuite/
├── package.json                      # Root: npm workspaces, shared scripts
├── docs/
│   ├── architecture.md               # Suite-wide architecture notes
│   ├── library-format.md             # Shared on-disk library format v1
│   └── spikes/                       # Phase 0 feasibility findings
├── spikes/
│   └── p0/
│       └── fsa-extension/            # Throwaway MV3 extension: FSA context matrix
├── packages/
│   └── core/                         # @nooksuite/core (target-agnostic)
│       ├── src/
│       │   ├── index.js              # Public exports
│       │   ├── panel-position.js     # Floating-panel geometry helpers
│       │   ├── record-storage.js     # Record storage interface + shared rules
│       │   ├── library/              # Library format: ids, records, library.json
│       │   ├── native/               # Native messaging client + library adapter
│       │   └── backends/
│       │       └── idb-record-storage.js  # IndexedDB backend + legacy migration
│       └── tests/                    # node --test unit tests
├── crates/
│   └── nooksuite-library/            # Shared Rust library format v1
├── apps/
│   └── website/                      # @nooksuite/website — overview site
│       ├── site/                     # index.html, css/, data/tools.js, fonts/
│       ├── build.mjs                 # copies site/ → dist/, renders the tool roster
│       └── dist/                     # static output; point any static host here
└── tools/
    ├── nookbin/
    │   └── extension/                # The Chrome MV3 extension
    │       ├── src/
    │       │   ├── manifest.json     # Extension manifest and permissions
    │       │   ├── background.js     # Toolbar/shortcut handling, native bridge
    │       │   ├── content.js        # Floating panel host, file injection
    │       │   ├── native-host.js    # Panel-side native transport
    │       │   ├── popup.js          # Panel logic and storage orchestration
    │       │   ├── popup/            # Panel markup and styles
    │       │   └── fonts/            # Bundled IBM Plex Mono (SIL OFL)
    │       ├── build.mjs             # esbuild: bundles into dist/
    │       ├── scripts/              # extension-id.mjs: prints the pinned ID
    │       └── dist/                 # Build output (Chrome loads this)
    └── nookedit/                     # Native document editor (Tauri 2 + React)
        ├── desktop/                  # Library, text/Markdown editor, PDF viewer
        ├── host/                     # Native messaging host for NookBin
        └── host-setup/               # Installs the host and registers browsers
```

## Releases

Tagged builds are attached to [GitHub Releases](https://github.com/anti00noir/nooksuite/releases):

| Tool | Tag | Assets |
| --- | --- | --- |
| NookBin | `nookbin-v0.2.1` | `NookBin_0.2.1.zip`, `SHA256SUMS.txt` |
| NookEdit | `nookedit-v0.6.0` | `NookEdit_0.6.0_x64-setup.exe`, `nooksuite-host-setup.exe`, `SHA256SUMS.txt` |

`.github/workflows/release.yml` builds one tool per tag, refuses a tag that
disagrees with the packaged version, writes the checksum file, and publishes.
Release notes come from `CHANGELOG.md`. Builds are unsigned, so verify the
download against `SHA256SUMS.txt`.

## Development

```bash
npm install        # once, from the repo root (workspaces handle the rest)
npm run build      # build every tool's bundles into its dist/
npm run dev        # watch mode; rebuilds on save
npm test           # run every workspace's unit tests
```

Checks run on every push to `master` and on pull requests
(`.github/workflows/ci.yml`): unit tests, version consistency
(`node scripts/check-versions.mjs`), the pinned extension id, the packaged zip
contents, the site build, the Rust tests, and `cargo check` for the desktop
shell. The full per-user installer cycle runs weekly and on demand in
`.github/workflows/installer-smoke.yml`.

Chrome's **Load unpacked** must point at `tools/nookbin/extension/dist/`, not
the source folder. After changes, reload the extension from `chrome://extensions`.

NookBin uses the shared on-disk library when the native host is installed. The
host is a small Rust binary in `tools/nookedit/host`; build and register it:

```bash
npm run build:host --workspace @nooksuite/host
npm run host:check --workspace @nooksuite/host     # end-to-end protocol check
npm run host:install --workspace @nooksuite/host   # Chrome + Edge registration
```

`npm run build:setup --workspace @nooksuite/host-setup` builds the single-file
installer that embeds the host, writes the same registrations, and verifies the
result. That is what releases ship; the Node script above stays as development
tooling. See
[`tools/nookedit/host-setup/README.md`](tools/nookedit/host-setup/README.md).

The extension ID is pinned by the `key` field in
`tools/nookbin/extension/src/manifest.json`, so it is identical on every machine
and in every folder. `node tools/nookbin/extension/scripts/extension-id.mjs`
prints it and exits non-zero if the key ever changes:

```text
NookBin 0.2.1 -> chrome-extension://cnpamhgjbjdgndnbgjjmmhkoajgppnlb/
```

The matching private key is deliberately not in the repository. It is stored
outside the working tree at
`%LOCALAPPDATA%\NookSuite\keys\nookbin-extension-private.pem` and is only needed
if a signed `.crx` is ever produced. Do not regenerate it casually: a new key
means a new `chrome-extension://` origin, and records stored under the old one
become unreachable. Without the host, the panel falls back to IndexedDB and the
footer says "Local only".

The website builds alongside the tools: `apps/website/dist/` is a plain static
multi-page site with no runtime JavaScript, generated by
`apps/website/build.mjs`. You can open `dist/index.html` from disk or point a
static host at the folder. Page copy lives in `apps/website/site/*.html`, and
the shared header, footer, spec sheets, install blocks, permission tables, and
release lists are rendered at build time from `apps/website/site/data/`
(`tools.js`, `releases.js`, `site.js`). Adding a tool is one roster entry and a
rebuild; recording a release is one entry in `releases.js` plus
`npm run build -w @nooksuite/website`, which also regenerates `sitemap.xml`,
`robots.txt`, and the Atom feed at `releases.xml`.

Screenshots for the site and portfolio are captured from a synthetic demo
library so no personal files or paths appear. The seed generator, mock upload
page, CDP capture scripts, and 1600×1000 processor live in
[`tools/screenshot-demo/`](tools/screenshot-demo/README.md).

The browser tools have no runtime dependencies; the extension ships only its
own code and bundled `@nooksuite/core` logic. `esbuild` is the only build tool,
and unit tests use Node's built-in test runner with `fake-indexeddb`. Rust tests
run through Cargo for `crates/nooksuite-library`, the desktop app, and the host.

The NookEdit desktop workspace is the one exception: it is a Tauri app with its
own React/Vite toolchain, and it builds through the same root scripts. Running
it needs Node, Rust, and the MSVC C++ Build Tools:

```bash
npm run tauri dev --workspace @nooksuite/nookedit-desktop
```

Its `dev:web` script (browser-only harness) is deliberately not named `dev`, so
the root `npm run dev` watch build is not blocked by a long-running dev server.

Adding a new tool means adding `tools/<name>/extension/` with its own manifest
and build script — no changes are needed at the suite level.

## License

NookSuite is released under the [MIT License](LICENSE).
Copyright © 2026 Kabelo Rabalao.

Bundled third-party components and their licenses are listed in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Per-tool changes are recorded
in [CHANGELOG.md](CHANGELOG.md); NookBin and NookEdit are versioned and tagged
independently as `nookbin-vX.Y.Z` and `nookedit-vX.Y.Z`.
