// Release history for the NookSuite tools.
//
// Entries with `publishedAt` and `url` appear on /releases and in the Atom
// feed. Entries still marked "preparing" show what the first tagged release
// will contain. When a release ships, fill in `publishedAt`, `url`, `assets`,
// and `checksum`, then set the tool's `releaseState` to "published" in
// tools.js.

export const releases = [
  {
    id: 'nookbin-0.2.0',
    tool: 'nookbin',
    version: '0.2.0',
    status: 'preparing',
    publishedAt: null,
    url: null,
    summary:
      'The first tagged build of the floating file panel, packaged for manual installation in Chrome.',
    items: [
      'Extension zip built from tools/nookbin/extension/dist.',
      'Manifest version aligned with the package version.',
      'Install steps for Load unpacked and for the optional native host.',
      'SHA-256 checksums published with the release assets.',
    ],
    note: 'No public build yet.',
  },
  {
    id: 'nookedit-0.1.0',
    tool: 'nookedit',
    version: '0.1.0',
    status: 'preparing',
    publishedAt: null,
    url: null,
    summary:
      'The first public alpha of the desktop document library, targeting Windows.',
    items: [
      'Windows installer and portable build from the Tauri bundle.',
      'Notes on the unsigned build and the WebView2 requirement.',
      'Known limits linked to docs/deferred-work.md.',
      'SHA-256 checksums published with the release assets.',
    ],
    note: 'No public build yet.',
  },
];
