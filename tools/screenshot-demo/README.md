# Screenshot demo harness

Reusable tooling for the NookBin and NookEdit screenshots used on the NookSuite
site and the portfolio case study. Every image is captured from a released
build against a synthetic, fictional library — never from real user documents.

The raw captures are 2400×1500 or 3200×2000 and are downscaled to 1600×1000
(16:10) for the portfolio gallery (`case-shot img` applies the same 16:10
ratio and a grayscale filter in CSS).

## What is here

| File | Purpose |
| --- | --- |
| `make-brand-notes.ps1` | Draws the synthetic `Brand-Notes.png` with System.Drawing. |
| `make-demo.mjs` | Rebuilds the demo library (`Harbor & Pine`) with fixed metadata, a 3-page annotated PDF, invoice, checklist, brief and PNG. |
| `server.mjs` + `mock/index.html` | Serves a fictional client upload portal on `http://127.0.0.1:4173/` with a real `<input type="file">`. |
| `cdp.mjs` | Minimal Chrome DevTools Protocol client used by both capture scripts. |
| `capture-nookedit.mjs` | Captures NookEdit 0.6.0 library, Read, Edit, page-insert dialog and annotation shots over CDP port 9222. |
| `capture-nookedit-forms.mjs` | Captures Edit mode with **Fill on page** on `Harbor-Pine-Intake.pdf`; run after a fresh launch. |
| `capture-nookedit-redact.mjs` | Captures Edit mode with the **Redact** tool and two pending areas on `Services-Agreement.pdf`; run after a fresh launch. |
| `capture-nookedit-security.mjs` | Captures the Password protection, Document properties, and Certificate signature dialogs on `Services-Agreement.pdf` using synthetic passwords and a generated demo certificate; run after a fresh launch. |
| `capture-nookbin.mjs` | Opens the NookBin panel in a clean Edge profile, sends `Services-Agreement.pdf` to the mock page and captures both states over CDP port 9333. |
| `process-shots.ps1` | Downscales the selected raw captures to 1600×1000 PNGs. |

The seeded library contains only fictional material:

- `Services-Agreement.pdf` — Northwind Studio → Harbor & Pine Coffee Co., 3 pages,
  with a highlight, a note and a text annotation on the demo content.
- `Harbor-Pine-Intake.pdf` — a one-page AcroForm intake sheet with prefilled
  text, dropdown, checkbox, radio and notes fields.
- `Invoice-Template.pdf`
- `Onboarding-Checklist.md`
- `Project-Brief.txt`
- `Brand-Notes.png`

## Environment variables

| Variable | Default | Used by |
| --- | --- | --- |
| `NOOKSUITE_SHOTS_DIR` | `%TEMP%\nooksuite-shots` | All capture/seed/process scripts |
| `NOOKSUITE_DEMO_LIBRARY_ROOT` | `C:\NookSuite\Harbor-Pine` (Windows) | `make-demo.mjs`, and must match the library shown by NookEdit / NookBin |
| `NOOKSUITE_EDIT_CDP_PORT` | `9222` | `capture-nookedit.mjs` |
| `NOOKSUITE_BIN_CDP_PORT` | `9333` | `capture-nookbin.mjs` |

The default library root is deliberately outside any user profile so that
NookEdit's library view cannot display a personal path. Never point it at the
real `Documents\NookSuite` library.

## 1. Seed the demo library

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/screenshot-demo/make-brand-notes.ps1
node tools/screenshot-demo/make-demo.mjs
```

The script deletes and recreates the demo library at the configured root,
stages the PDFs with `pdf-lib` (installed at the repo root) and writes fixed
timestamps so every capture looks identical.

## 2. Capture NookEdit

Use the released NookEdit 0.6.0 build (or a 0.6.0 binary built from the same
source). Back up the existing settings, point `libraryPath` at the demo root,
and launch with WebView2 remote debugging (write `settings.json` as UTF-8
without a BOM):

```powershell
$settings = "$env:APPDATA\dev.nooksuite.nookedit\settings.json"
$work = if ($env:NOOKSUITE_SHOTS_DIR) { $env:NOOKSUITE_SHOTS_DIR } else { Join-Path $env:TEMP 'nooksuite-shots' }
New-Item -ItemType Directory -Force $work | Out-Null
if (Test-Path $settings) { Copy-Item $settings (Join-Path $work 'settings.backup.json') -Force }
@'
{
  "libraryPath": "C:\\NookSuite\\Harbor-Pine",
  "theme": "dark"
}
'@ | Set-Content $settings -Encoding utf8

$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9222'
Start-Process "$env:LOCALAPPDATA\NookEdit\nookedit.exe"
# Wait for the library view to load, then:
node tools/screenshot-demo/capture-nookedit.mjs
```

The script writes `raw/edit-library.png`, `raw/edit-read.png`,
`raw/edit-mode.png`, `raw/edit-pages.png` (Insert dialog with an external PDF
and page range), and `raw/edit-detail.png` into the work directory.

For the inline form shot, relaunch NookEdit on the same demo library and run
`node tools/screenshot-demo/capture-nookedit-forms.mjs`; it writes
`raw/edit-forms.png` with **Fill on page** active on `Harbor-Pine-Intake.pdf`.

For the redaction shot, relaunch NookEdit on the same demo library and run
`node tools/screenshot-demo/capture-nookedit-redact.mjs`; it writes
`raw/edit-redact.png` with the **Redact** tool open and two pending areas on
`Services-Agreement.pdf`.

For the security and metadata shots, relaunch NookEdit on the same demo library
and run `node tools/screenshot-demo/capture-nookedit-security.mjs`; it writes
`raw/edit-security.png`, `raw/edit-metadata.png`, and
`raw/edit-certificate.png` using synthetic passwords and a generated demo
certificate.

- Run `capture-nookedit.mjs` only while the app is freshly loaded; avoid using
  CDP to click `Library` or `Import` (stale IDs / native dialogs). Kill and
  relaunch if the state is wrong.
- In headed WebView2, `Page.captureScreenshot` with
  `captureBeyondViewport: true` misrenders the PDF canvas. Keep
  `fromSurface: true` without it (as the script does) and use device-metrics
  emulation before clicking **Fit width**.

Afterwards, stop `nookedit` and restore the original settings:

```powershell
Get-Process nookedit -ErrorAction SilentlyContinue | Stop-Process -Force
Copy-Item (Join-Path $work 'settings.backup.json') $settings -Force
```

## 3. Capture NookBin

Build the extension (`npm run build --workspace @nooksuite/nookbin-extension`),
then start the mock portal and a clean Edge profile with the extension loaded.
`NOOKSUITE_LIBRARY_ROOT` is inherited by the native messaging host so NookBin
reads the demo library without touching the default library.

```powershell
node tools/screenshot-demo/server.mjs   # separate terminal, leave running

$dist = (Resolve-Path 'tools\nookbin\extension\dist').Path
$work = if ($env:NOOKSUITE_SHOTS_DIR) { $env:NOOKSUITE_SHOTS_DIR } else { Join-Path $env:TEMP 'nooksuite-shots' }
$profileDir = Join-Path $work 'edge-profile'
$env:NOOKSUITE_LIBRARY_ROOT = 'C:\NookSuite\Harbor-Pine'
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
Start-Process $edge -ArgumentList @(
  "--user-data-dir=$profileDir",
  '--no-first-run',
  '--no-default-browser-check',
  '--remote-debugging-port=9333',
  "--load-extension=$dist",
  "--disable-extensions-except=$dist",
  '--disable-features=DisableLoadExtensionCommandLineSwitch',
  '--window-size=1600,1350',
  '--window-position=0,0',
  'http://127.0.0.1:4173/'
)
# Wait for the page, then:
node tools/screenshot-demo/capture-nookbin.mjs
```

This writes `raw/bin-panel.png` and `raw/bin-sent.png`. The panel footer
reads `NookSuite library` (not `Local only`), confirming the native host is
active.

- Do not add `--force-device-scale-factor=1`: it halves the embedded iframe
  viewport. Emulation is applied by the capture script to the top-level page
  (1600×1000 at 1.5×); the extension iframe renders at 540×600 @ 1.5.
- The MV3 service worker idles out of `/json/list` quickly. The script wakes
  it via the content script, toggles the panel through the service worker, and
  clicks **Send** inside the out-of-process iframe target. The status message
  resets after ~3 seconds, so the script captures immediately after sending.

Stop Edge (including the profile process), the mock server and remove the
temporary profile when finished:

```powershell
Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*Edge*' } | Stop-Process -Force
Remove-Item -Recurse -Force (Join-Path $work 'edge-profile') -ErrorAction SilentlyContinue
# stop the node process running server.mjs
```

## 4. Downscale for the portfolio

The portfolio repo is a sibling checkout; point `-OutDir` at its `assets`
folder (or anywhere else for review):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/screenshot-demo/process-shots.ps1 -OutDir ..\portfolio_website\assets
```

Mapping:

| Raw | 1600×1000 output |
| --- | --- |
| `bin-panel.png` | `nookbin-library.png` |
| `bin-sent.png` | `nookbin-upload.png` |
| `edit-read.png` | `nookedit-read.png` |
| `edit-detail.png` | `nookedit-edit.png` |
| `edit-pages.png` | `nookedit-pages.png` |
| `edit-forms.png` | `nookedit-forms.png` |
| `edit-redact.png` | `nookedit-redact.png` |
| `edit-security.png` | `nookedit-security.png` |
| `edit-metadata.png` | `nookedit-metadata.png` |
| `edit-certificate.png` | `nookedit-certificate.png` |

Pass `-RawDir` to read from a different capture folder. Review the resulting
PNGs before committing: no real names, email addresses, personal paths, taskbar
or cursor should appear, and all ten should read clearly under the gallery's
grayscale filter.

## Cleanup and privacy checklist

- The default library `%USERPROFILE%\Documents\NookSuite` must be untouched.
- Restore NookEdit's `settings.json` from `settings.backup.json` after capture.
- Remove the temporary Edge profile; it is the only place the synthetic
  library's extension state is stored.
- Delete the demo library at `C:\NookSuite\Harbor-Pine` if it is no longer
  needed.
