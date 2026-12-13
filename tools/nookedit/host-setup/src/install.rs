//! Placing the helper on disk and making the manifest match it.

use std::ffi::OsString;
use std::fmt;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde_json::json;

pub const HOST_NAME: &str = "dev.nooksuite.host";
pub const HOST_EXE: &str = "nooksuite-host.exe";
pub const MANIFEST_NAME: &str = "dev.nooksuite.host.json";

/// Derived at build time from NookBin's manifest `key`. See build.rs.
pub const EXTENSION_ID: &str = env!("NOOKBIN_EXTENSION_ID");

/// The host is embedded so the setup program is one file to download.
const HOST_BYTES: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/nooksuite-host.exe"));

#[derive(Debug)]
pub enum SetupError {
    /// The helper is running, so Windows will not let us replace or delete it.
    Locked(String),
    Failed(String),
}

impl SetupError {
    pub fn message(&self) -> &str {
        match self {
            Self::Locked(message) | Self::Failed(message) => message,
        }
    }
}

impl fmt::Display for SetupError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.message())
    }
}

impl From<std::io::Error> for SetupError {
    fn from(error: std::io::Error) -> Self {
        Self::Failed(error.to_string())
    }
}

pub fn default_install_dir() -> Result<PathBuf, SetupError> {
    dirs::data_local_dir()
        .map(|dir| dir.join("NookSuite").join("host"))
        .ok_or_else(|| {
            SetupError::Failed(
                "Windows did not report a LocalAppData folder, so there is nowhere to install."
                    .to_string(),
            )
        })
}

pub fn manifest_path(dir: &Path) -> PathBuf {
    dir.join(MANIFEST_NAME)
}

pub fn host_path(dir: &Path) -> PathBuf {
    dir.join(HOST_EXE)
}

/// The manifest Chrome reads. It trusts exactly one origin, because the
/// extension ID is pinned by the manifest key.
pub fn manifest_value(dir: &Path) -> serde_json::Value {
    json!({
        "name": HOST_NAME,
        "description": "NookSuite library host for NookBin",
        "path": host_path(dir).display().to_string(),
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{EXTENSION_ID}/")],
    })
}

/// Write both files. The binary goes first: a manifest that points at a
/// half-written executable is worse than no manifest at all.
pub fn write_files(dir: &Path) -> Result<(), SetupError> {
    fs::create_dir_all(dir).map_err(|error| {
        SetupError::Failed(format!(
            "Could not create {}: {error}",
            dir.display()
        ))
    })?;

    replace(host_path(dir).as_path(), HOST_BYTES)?;

    let manifest = manifest_value(dir);
    let text = serde_json::to_string_pretty(&manifest)
        .map_err(|error| SetupError::Failed(error.to_string()))?;
    let text = format!("{text}\n");
    replace(manifest_path(dir).as_path(), text.as_bytes())?;

    Ok(())
}

/// Replace a file without ever leaving a truncated copy in place.
///
/// A running helper locks its executable on Windows. Writing beside it and
/// renaming over it fails cleanly in that case, so the previous install keeps
/// working and the error can say what to do about it.
fn replace(path: &Path, contents: &[u8]) -> Result<(), SetupError> {
    let staged = staged_name(path);

    fs::write(&staged, contents).map_err(|error| {
        SetupError::Failed(format!("Could not write {}: {error}", staged.display()))
    })?;

    if let Err(error) = fs::rename(&staged, path) {
        let _ = fs::remove_file(&staged);

        if is_lock_error(&error) {
            return Err(SetupError::Locked(format!(
                "Could not replace {} because the helper is running.\n\
                 Close the NookBin panel (or quit the browser) and run setup again.",
                path.display()
            )));
        }

        return Err(SetupError::Failed(format!(
            "Could not install {}: {error}",
            path.display()
        )));
    }

    Ok(())
}

fn staged_name(path: &Path) -> PathBuf {
    let mut name = OsString::from(path.as_os_str());
    name.push(".new");
    PathBuf::from(name)
}

/// Windows reports a locked executable as sharing/permission errors.
fn is_lock_error(error: &std::io::Error) -> bool {
    matches!(
        error.kind(),
        ErrorKind::PermissionDenied | ErrorKind::WouldBlock
    ) || matches!(error.raw_os_error(), Some(5) | Some(32) | Some(33))
}

/// Remove the helper and its folder. The library is never touched.
pub fn remove_files(dir: &Path) -> Result<(), SetupError> {
    if !dir.exists() {
        return Ok(());
    }

    // A staged `.new` file from an interrupted install would otherwise block
    // directory removal on some systems; it is always safe to drop.
    let _ = fs::remove_file(staged_name(&host_path(dir)));
    let _ = fs::remove_file(staged_name(&manifest_path(dir)));

    match fs::remove_dir_all(dir) {
        Ok(()) => Ok(()),
        Err(error) if is_lock_error(&error) => Err(SetupError::Locked(format!(
            "Could not remove {} because the helper is running.\n\
             Close the NookBin panel (or quit the browser) and run setup again.",
            dir.display()
        ))),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(SetupError::Failed(format!(
            "Could not remove {}: {error}",
            dir.display()
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "nooksuite-setup-{label}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn embedded_host_is_a_windows_executable() {
        assert!(HOST_BYTES.len() > 1024, "the embedded host looks empty");
        assert_eq!(&HOST_BYTES[..2], b"MZ", "the embedded host is not an exe");
    }

    #[test]
    fn the_extension_id_looks_like_a_chrome_id() {
        assert_eq!(EXTENSION_ID.len(), 32);
        assert!(EXTENSION_ID.chars().all(|c| ('a'..='p').contains(&c)));
    }

    #[test]
    fn the_manifest_trusts_only_the_pinned_origin() {
        let dir = temp_dir("manifest");
        let manifest = manifest_value(&dir);

        assert_eq!(manifest["name"], HOST_NAME);
        assert_eq!(manifest["type"], "stdio");
        assert_eq!(
            manifest["allowed_origins"],
            json!([format!("chrome-extension://{EXTENSION_ID}/")])
        );

        // The path has to be absolute and use backslashes, or Chrome ignores it.
        let path = manifest["path"].as_str().unwrap();
        assert!(Path::new(path).is_absolute());
        assert!(!path.contains('/'));

        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn write_files_produces_a_valid_manifest_and_binary() {
        let dir = temp_dir("write");
        write_files(&dir).unwrap();

        let written = fs::read(host_path(&dir)).unwrap();
        assert_eq!(written, HOST_BYTES);

        let text = fs::read_to_string(manifest_path(&dir)).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(
            parsed["path"],
            host_path(&dir).display().to_string().as_str()
        );

        // No staging files are left behind on success.
        assert!(!staged_name(&host_path(&dir)).exists());

        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn replace_overwrites_an_existing_file() {
        let dir = temp_dir("replace");
        let file = dir.join("value.txt");

        replace(&file, b"one").unwrap();
        replace(&file, b"two").unwrap();

        assert_eq!(fs::read(&file).unwrap(), b"two");
        assert_eq!(
            fs::read_dir(&dir).unwrap().count(),
            1,
            "staging files should not accumulate"
        );

        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn removal_is_idempotent() {
        let dir = temp_dir("remove");
        write_files(&dir).unwrap();

        remove_files(&dir).unwrap();
        assert!(!dir.exists());

        // A second call must not fail.
        remove_files(&dir).unwrap();
    }
}
