# Third-party notices

NookSuite is licensed under the MIT License (see [LICENSE](LICENSE)). The
shipped builds include third-party components under their own licenses. This
file lists the ones that appear in release artifacts, with the licenses that
require notice propagation (Apache-2.0, BSD). The full text of each license is
in the corresponding package under `node_modules/` and in `Cargo.lock`-pinned
crates under `~/.cargo/registry/`.

## NookEdit desktop application

| Component | Version | License |
| --- | --- | --- |
| React, React DOM | 19.3 | MIT |
| CodeMirror and `@codemirror/*` language packages | 6.x | MIT |
| `@codemirror/theme-one-dark` | 6.1 | MIT |
| pdf.js (`pdfjs-dist`) | 6.5 | Apache-2.0 |
| pdf-lib | 1.17 | MIT |
| `@pdf-lib/fontkit` | 1.1 | MIT |
| mammoth | 1.13 | BSD-2-Clause |
| fflate | 0.8 | MIT |
| react-markdown, remark-gfm | 10.x / 4.x | MIT |
| Tauri (`tauri`, `tauri-plugin-dialog`, `@tauri-apps/api`) | 2.x | MIT OR Apache-2.0 |
| serde, serde_json | 1.x | MIT OR Apache-2.0 |
| encoding_rs | 0.8 | (MIT OR Apache-2.0) AND BSD-3-Clause |
| percent-encoding | 2.x | MIT OR Apache-2.0 |

### Apache-2.0 notice

`pdfjs-dist` is distributed under the Apache License 2.0. A copy of that license
ships with the package at `node_modules/pdfjs-dist/LICENSE`. NookEdit uses it
unmodified except for the configuration passed at runtime; no files are
patched.

### SIL Open Font License notice

Typed signatures use Caveat (Copyright 2014 The Caveat Project Authors,
https://github.com/googlefonts/caveat), bundled under the SIL Open Font License
1.1. The license text ships at
`tools/nookedit/desktop/src/assets/fonts/OFL.txt` and is included with the
application's source; the font is embedded, subset, only into PDFs that contain
a typed signature.

### WebView2

NookEdit renders through Microsoft Edge WebView2. The WebView2 Evergreen
Runtime is installed by Microsoft on Windows 10/11 and is **not** bundled in
NookSuite installers, so it is not redistributed here.

## NookBin extension

NookBin bundles `@nooksuite/core` (MIT, part of this repository) and IBM Plex
Mono (SIL Open Font License 1.1, license text at
`tools/nookbin/extension/src/fonts/OFL.txt`). Its build output contains no
other third-party runtime code; `esbuild` is a build-time dependency only.

## NookSuite native host

| Component | Version | License |
| --- | --- | --- |
| base64 | 0.22 | MIT OR Apache-2.0 |
| dirs | 6.x | MIT OR Apache-2.0 |
| serde, serde_json | 1.x | MIT OR Apache-2.0 |
| encoding_rs | 0.8 | (MIT OR Apache-2.0) AND BSD-3-Clause |

## NookSuite Helper setup

The setup program embeds the host binary and adds:

| Component | Version | License |
| --- | --- | --- |
| dirs | 6.x | MIT OR Apache-2.0 |
| serde_json | 1.x | MIT OR Apache-2.0 |

`base64` and `sha2` are build-time dependencies only: they derive the pinned
extension ID from NookBin's manifest key, and are not part of the shipped
executable's behaviour at runtime.

## Website

The static site in `apps/website` uses no third-party runtime code. It serves
IBM Plex Mono under the SIL Open Font License 1.1; the license text is published
at `apps/website/site/fonts/OFL.txt` and copied into the build as
`/fonts/OFL.txt`.
