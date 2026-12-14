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
