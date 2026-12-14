# NookSuite Helper setup

`nooksuite-host-setup.exe` installs the native messaging host that lets the
NookBin extension read and write NookEdit's library. It embeds the host binary,
so the download is a single file.

For the reasoning behind the host, see
[`../host/README.md`](../host/README.md). This document covers only the
installer.

## What it touches

Per user, with no administrator rights:

| Path | Purpose |
| --- | --- |
| `%LOCALAPPDATA%\NookSuite\host\nooksuite-host.exe` | The helper |
| `%LOCALAPPDATA%\NookSuite\host\dev.nooksuite.host.json` | The manifest Chrome reads |
| `HKCU\Software\Google\Chrome\NativeMessagingHosts\dev.nooksuite.host` | Points Chrome at the manifest |
| `HKCU\Software\Microsoft\Edge\NativeMessagingHosts\dev.nooksuite.host` | Points Edge at the manifest |

It does **not** write to `HKLM`, install a service, add a startup entry, or make
network connections. Uninstalling removes the two files and the two registry
keys and leaves the document library exactly as it was.

## Commands

```text
nooksuite-host-setup.exe                 install, then register Chrome and Edge
nooksuite-host-setup.exe --check         verify the installed helper answers
nooksuite-host-setup.exe --uninstall     remove the helper, keep the library
nooksuite-host-setup.exe --version       print the setup version

  --silent        no dialogs and no normal output (used by installers)
  --dir <path>    install somewhere other than %LOCALAPPDATA%\NookSuite\host
  --no-register   write the files but skip the registry entries
```

Exit codes: `0` success, `1` failure, `2` bad usage, `3` the helper is running
and Windows will not let setup replace it.

The executable is built for the Windows GUI subsystem, so double-clicking it
shows no console window. Shells do not wait for GUI programs, which means
`$LASTEXITCODE` is empty immediately after running it from PowerShell. To run it
synchronously in a script, use `Start-Process -Wait` or an installer's
`ExecWait`; both get the real exit code.

Automated runs must pass `--silent`. Without a console the program reports
failures in a dialog, and an unattended run would sit there waiting for someone
to dismiss it.

`--dir` and `--no-register` exist for the tests and for a portable install. A
normal install needs neither.

## Why a compiled executable

The previous installer was a Node script. It worked, but it required Node and
Rust, ran from a terminal, and discovered the extension ID by parsing browser
`Preferences` files, which only works after the extension has been loaded from a
known folder.

This replaces all of that:

- **One file.** The host is embedded with `include_bytes!`.
- **No prerequisite.** No Node, no Rust, no PowerShell execution policy.
- **A fixed origin.** The extension ID is derived from NookBin's manifest `key`
  at build time (`build.rs`), so the manifest allows exactly one origin and no
  profile parsing happens at install time.
- **A real verification step.** `--check` launches the installed binary and
  speaks one Chrome framing `ping` to it. Reading files back only proves that
  copying worked.

## Safety properties

- **Per-user only.** Both registry keys are under `HKCU`. A missing elevation
  prompt is the visible sign that it cannot affect other accounts.
- **Atomic replacement.** The binary is written to `nooksuite-host.exe.new` and
  then renamed over the destination, so a failed copy never leaves a truncated
  executable.
- **Upgrades do not require closing anything.** A connected helper holds its own
  executable open, so setup stops that one process (matched by full image path,
  not by name), waits for it to exit, and retries the rename. The browser
  restarts it on the next request. If the file is still locked after three
  attempts, setup reports it and leaves the previous install working.
- **The manifest is validated.** `--check` refuses a manifest whose origin or
  binary path does not match the build it was shipped with.
- **The library is never touched.** Importing documents is the host's job; setup
  only installs the host. An import interrupted by an upgrade can leave an
  unreferenced document folder, never a damaged document.

## Building

The host must be built first, because setup embeds it:

```bash
npm run build:setup --workspace @nooksuite/host-setup
```

That runs `cargo build --release` in `../host` and then in this directory.
Building this crate alone fails with an explanatory message if the host is
missing, rather than producing an installer with no helper inside it.

## Shipping it

`nooksuite-host-setup.exe` is bundled with NookEdit as an app resource
(`$INSTDIR\nooksuite-host-setup.exe`) and runs from the NSIS hooks in
`../desktop/src-tauri/nsis/installer-hooks.nsh`:

| Point | Action |
| --- | --- |
| Post-install | `nooksuite-host-setup.exe --silent` |
| Pre-uninstall | `nooksuite-host-setup.exe --uninstall --silent`, skipped on updates |

The same file is the standalone download for people who only want NookBin, so
the installer build has to run after `npm run build:setup`.

## Testing

```bash
npm run test:setup --workspace @nooksuite/host-setup
```

Runs the crate's unit tests, then an end-to-end pass against a temporary install
directory and a temporary library: install, parse the manifest, ping the
installed helper, uninstall, and confirm the library survived. Nothing is
written to the real profile and no registry keys are created.

The one thing the automated check cannot cover is the registry itself, because
writing real `HKCU` keys during a test would leave state behind. That path is
exercised by running the setup on a clean Windows profile.

## Layout

```text
host-setup/
├── build.rs            # embeds the host, derives the pinned extension ID
├── src/
│   ├── main.rs         # command dispatch and output
│   ├── args.rs         # argument parsing and usage text
│   ├── install.rs      # file placement, manifest, atomic replace, removal
│   ├── registry.rs     # per-user Chrome and Edge registration
│   ├── check.rs        # ping handshake with the installed helper
│   └── dialog.rs       # MessageBox when there is no console to print to
└── scripts/
    ├── build.mjs       # builds the host, then the setup
    └── test.mjs        # unit tests plus the end-to-end pass
```
