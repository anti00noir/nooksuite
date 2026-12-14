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

    // Only the executable is ever held open, and only by its own process.
    replace(host_path(dir).as_path(), HOST_BYTES, true)?;

    let manifest = manifest_value(dir);
    let text = serde_json::to_string_pretty(&manifest)
        .map_err(|error| SetupError::Failed(error.to_string()))?;
    let text = format!("{text}\n");
    replace(manifest_path(dir).as_path(), text.as_bytes(), false)?;

    Ok(())
}

/// Replace a file without ever leaving a truncated copy in place.
///
/// A running helper locks its executable on Windows. Writing beside it and
/// renaming over it fails cleanly in that case, so the previous install keeps
/// working rather than being half-replaced.
///
/// The helper is a stateless pipe server, so when it is the thing holding the
/// file we stop it and retry. Without that, every upgrade would ask the user to
/// work out that a browser panel is holding a file open. Stopping it mid-import
/// can leave an unreferenced document folder; it cannot damage an existing
/// document, because imports are copied into a new folder before being indexed.
fn replace(path: &Path, contents: &[u8], may_stop_helper: bool) -> Result<(), SetupError> {
    let staged = staged_name(path);

    fs::write(&staged, contents).map_err(|error| {
        SetupError::Failed(format!("Could not write {}: {error}", staged.display()))
    })?;

    let mut failure = match fs::rename(&staged, path) {
        Ok(()) => return Ok(()),
        Err(error) => error,
    };

    // The browser can respawn the helper while a panel is open, so stopping it
    // and renaming is retried a few times rather than assumed to win once.
    if is_lock_error(&failure) && may_stop_helper {
        for _ in 0..3 {
            if !stop_running_helper(path) {
                break;
            }

            std::thread::sleep(std::time::Duration::from_millis(120));

            match fs::rename(&staged, path) {
                Ok(()) => return Ok(()),
                Err(error) => {
                    let retryable = is_lock_error(&error);
                    failure = error;
                    if !retryable {
                        break;
                    }
                }
            }
        }
    }

    // The staging file is only removed once it is certain it will not be used.
    let _ = fs::remove_file(&staged);

    if is_lock_error(&failure) {
        Err(SetupError::Locked(format!(
            "Could not replace {} because another program is using it.\n\
             Close the NookBin panel, then run setup again.",
            path.display()
        )))
    } else {
        Err(SetupError::Failed(format!(
            "Could not install {}: {failure}",
            path.display()
        )))
    }
}

/// Stop the helper if it is running, so its executable can be replaced.
///
/// Matched by full image path, not by name: another copy of the helper (a
/// portable install, or a test directory) must not be killed just because this
/// one is being upgraded. Returns whether anything was stopped, which is what
/// makes the retry worth attempting.
///
/// The browser can respawn the helper while the panel is open, so the caller
/// retries with this a few times.
fn stop_running_helper(target: &Path) -> bool {
    let mut stopped = false;

    for pid in helper_processes() {
        let Some(image) = image_path(pid) else {
            continue;
        };

        if same_path(&image, target) && terminate(pid) {
            stopped = true;
        }
    }

    stopped
}

fn same_path(left: &Path, right: &Path) -> bool {
    let normalize = |path: &Path| {
        std::path::absolute(path)
            .unwrap_or_else(|_| path.to_path_buf())
            .to_string_lossy()
            .replace('/', "\\")
            .to_lowercase()
    };

    normalize(left) == normalize(right)
}

/// Every process whose executable is named `nooksuite-host.exe`.
fn helper_processes() -> Vec<u32> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    let mut pids = Vec::new();

    // SAFETY: the snapshot handle is checked, the entry size is set as the API
    // requires, and every union of failure paths closes the handle.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return pids;
        }

        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;

        let mut more = Process32FirstW(snapshot, &mut entry) != 0;
        while more {
            let end = entry
                .szExeFile
                .iter()
                .position(|unit| *unit == 0)
                .unwrap_or(entry.szExeFile.len());
            let name = String::from_utf16_lossy(&entry.szExeFile[..end]);

            if name.eq_ignore_ascii_case(HOST_EXE) {
                pids.push(entry.th32ProcessID);
            }

            more = Process32NextW(snapshot, &mut entry) != 0;
        }

        CloseHandle(snapshot);
    }

    pids
}

fn image_path(pid: u32) -> Option<PathBuf> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    // SAFETY: the handle is closed on every path, and the buffer length is
    // reported back by the API before it is read.
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return None;
        }

        let mut buffer = [0u16; 32 * 1024];
        let mut length = buffer.len() as u32;
        let ok = QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut length);
        CloseHandle(process);

        if ok == 0 {
            return None;
        }

        Some(PathBuf::from(String::from_utf16_lossy(
            &buffer[..length as usize],
        )))
    }
}

fn terminate(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, TerminateProcess, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE, WaitForSingleObject,
    };

    // SAFETY: the handle is closed on every path. Waiting for the process to
    // exit before returning is what releases the lock on the executable.
    unsafe {
        let process = OpenProcess(PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, 0, pid);
        if process.is_null() {
            return false;
        }

        let killed = TerminateProcess(process, 1) != 0;
        if killed {
            WaitForSingleObject(process, 5_000);
        }
        CloseHandle(process);

        killed
    }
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
        Err(error) if is_lock_error(&error) => {
            // Uninstalling while a browser is connected is normal, and the
            // helper holds nothing worth preserving, so stop it and retry.
            if stop_running_helper(&host_path(dir)) {
                match fs::remove_dir_all(dir) {
                    Ok(()) => return Ok(()),
                    Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
                    Err(_) => {}
                }
            }

            Err(SetupError::Locked(format!(
                "Could not remove {} because another program is using it.\n\
                 Close the NookBin panel, then run setup again.",
                dir.display()
            )))
        }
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

        replace(&file, b"one", false).unwrap();
        replace(&file, b"two", false).unwrap();

        assert_eq!(fs::read(&file).unwrap(), b"two");
        assert_eq!(
            fs::read_dir(&dir).unwrap().count(),
            1,
            "staging files should not accumulate"
        );

        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn windows_sharing_violations_count_as_locks() {
        for code in [5, 32, 33] {
            let error = std::io::Error::from_raw_os_error(code);
            assert!(is_lock_error(&error), "error {code} should be a lock");
        }

        assert!(!is_lock_error(&std::io::Error::from_raw_os_error(
            2
        )));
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
