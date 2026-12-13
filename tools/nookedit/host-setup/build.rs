//! Prepares the setup executable's inputs at compile time.
//!
//! Two things have to be true before `nooksuite-host-setup.exe` can be built:
//!
//! 1. The host binary exists, so it can be embedded with `include_bytes!`.
//!    Cargo cannot express "build this other crate first", so the build fails
//!    with instructions instead of guessing. `npm run build:setup` from this
//!    folder builds the host and then this crate.
//! 2. The extension ID is derived from NookBin's manifest `key`, not typed in
//!    by hand. The host manifest trusts exactly one origin, and a stale
//!    constant there would break every install silently.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use sha2::{Digest, Sha256};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn main() {
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR is always set by Cargo"));
    embed_host(&out_dir);
    expose_extension_id();

    println!("cargo:rerun-if-changed=build.rs");
}

fn embed_host(out_dir: &Path) {
    // Each crate in this repository has its own target directory, so the host
    // is not next to this crate's build output. Look in the places it can be,
    // and say exactly which paths were tried if none of them exist.
    let profile = env::var("PROFILE").expect("PROFILE is always set for build scripts");
    let manifest_dir =
        PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR is always set"));

    let candidates: Vec<PathBuf> = [
        // Explicit override, used by release tooling.
        env::var_os("NOOKSUITE_HOST_BIN").map(PathBuf::from),
        // The normal layout: tools/nookedit/host/target/<profile>/
        Some(
            manifest_dir
                .join("..")
                .join("host")
                .join("target")
                .join(&profile)
                .join("nooksuite-host.exe"),
        ),
        // A shared target directory, when CARGO_TARGET_DIR or a workspace sets one.
        // OUT_DIR is <target>/<profile>/build/<crate>-<hash>/out.
        out_dir
            .ancestors()
            .nth(3)
            .map(|profile_dir| profile_dir.join("nooksuite-host.exe")),
    ]
    .into_iter()
    .flatten()
    .collect();

    if env::var_os("NOOKSUITE_HOST_BIN").is_some() {
        println!("cargo:rerun-if-env-changed=NOOKSUITE_HOST_BIN");
    }

    let host = candidates
        .iter()
        .find(|candidate| candidate.is_file())
        .cloned()
        .unwrap_or_else(|| {
            let tried = candidates
                .iter()
                .map(|candidate| format!("    {}", candidate.display()))
                .collect::<Vec<_>>()
                .join("\n");
            panic!(
                "\n\nnooksuite-host.exe is not built, so it cannot be embedded.\n\
                 Looked in:\n{tried}\n\n\
                 Build the host first, then this crate:\n\n    \
                 npm run build:setup\n\n\
                 (that runs `cargo build --release` in tools/nookedit/host first)\n"
            )
        });

    println!("cargo:rerun-if-changed={}", host.display());

    let destination = out_dir.join("nooksuite-host.exe");
    let fresh = fs::read(&host).expect("the host binary can be read");
    let current = fs::read(&destination).unwrap_or_default();

    if current != fresh {
        fs::write(&destination, &fresh).expect("the host binary can be copied into OUT_DIR");
    }
}

fn expose_extension_id() {
    let manifest_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../nookbin/extension/src/manifest.json");
    println!("cargo:rerun-if-changed={}", manifest_path.display());

    let raw = fs::read_to_string(&manifest_path).unwrap_or_else(|error| {
        panic!(
            "Could not read {}: {error}",
            manifest_path.display()
        )
    });
    let manifest: serde_json::Value =
        serde_json::from_str(&raw).expect("NookBin's manifest.json is valid JSON");

    let key = manifest
        .get("key")
        .and_then(|value| value.as_str())
        .unwrap_or_else(|| {
            panic!(
                "{} has no \"key\" field. Without it Chrome derives the extension ID \
                 from the folder path, and no fixed allowed_origins entry is possible.",
                manifest_path.display()
            )
        });

    let der = STANDARD
        .decode(key)
        .expect("the manifest key is base64-encoded DER");
    let digest = Sha256::digest(&der);

    // Chrome keeps the first 16 bytes and maps each hex nibble onto a-p.
    let id: String = digest[..16]
        .iter()
        .flat_map(|byte| [byte >> 4, byte & 0x0f])
        .map(|nibble| char::from(b'a' + nibble))
        .collect();

    debug_assert_eq!(id.len(), 32);
    println!("cargo:rustc-env=NOOKBIN_EXTENSION_ID={id}");
}
