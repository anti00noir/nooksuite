//! Per-user registration with the browsers that support native messaging.
//!
//! Chrome and Edge look up the host under `HKCU`, which is why this needs no
//! administrator rights and why the host is installed per user rather than per
//! machine.

use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Output};

use crate::install::SetupError;

/// Do not flash a console window when called from an installer.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub struct Browser {
    pub label: &'static str,
    /// Full key path, including the `HKCU` prefix.
    pub key: &'static str,
}

pub const BROWSERS: [Browser; 2] = [
    Browser {
        label: "Chrome",
        key: "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\dev.nooksuite.host",
    },
    Browser {
        label: "Edge",
        key: "HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\dev.nooksuite.host",
    },
];

/// Point every browser at the manifest. Writing a key for a browser that is not
/// installed is inert; skipping an installed one would be a silent failure, so
/// both are always written.
pub fn register(manifest: &Path) -> Result<Vec<&'static str>, SetupError> {
    let value = manifest.display().to_string();
    let mut done = Vec::new();

    for browser in &BROWSERS {
        let output = run(&[
            "add",
            browser.key,
            "/ve",
            "/t",
            "REG_SZ",
            "/d",
            &value,
            "/f",
        ])?;

        if !output.status.success() {
            return Err(SetupError::Failed(format!(
                "Could not register the helper with {}: {}",
                browser.label,
                describe(&output)
            )));
        }

        done.push(browser.label);
    }

    Ok(done)
}

/// Remove the registrations. A key that is already gone counts as success, so
/// uninstalling twice is harmless.
pub fn unregister() -> Result<Vec<&'static str>, SetupError> {
    let mut done = Vec::new();

    for browser in &BROWSERS {
        let output = run(&["delete", browser.key, "/f"])?;

        if !output.status.success() && !mentions_missing(&output) {
            return Err(SetupError::Failed(format!(
                "Could not unregister the helper from {}: {}",
                browser.label,
                describe(&output)
            )));
        }

        done.push(browser.label);
    }

    Ok(done)
}

/// Browsers whose stored value matches this manifest. Used by `--check` to tell
/// "installed" apart from "installed and connected".
pub fn registered_with(manifest: &Path) -> Vec<&'static str> {
    let expected = normalize(&manifest.display().to_string());

    BROWSERS
        .iter()
        .filter(|browser| {
            run(&["query", browser.key, "/ve"])
                .map(|output| {
                    output.status.success()
                        && normalize(&String::from_utf8_lossy(&output.stdout)).contains(&expected)
                })
                .unwrap_or(false)
        })
        .map(|browser| browser.label)
        .collect()
}

fn run(args: &[&str]) -> Result<Output, SetupError> {
    Command::new("reg")
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|error| SetupError::Failed(format!("Could not run reg.exe: {error}")))
}

fn describe(output: &Output) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr);
    let text = stderr.trim();
    if text.is_empty() {
        format!("reg.exe exited with {}", output.status)
    } else {
        text.to_string()
    }
}

fn mentions_missing(output: &Output) -> bool {
    let mut text = String::from_utf8_lossy(&output.stderr).to_lowercase();
    text.push_str(&String::from_utf8_lossy(&output.stdout).to_lowercase());
    text.contains("unable to find") || text.contains("cannot find")
}

/// Registry comparisons are case-insensitive, and a forward slash would be a
/// different string even though it names the same file.
fn normalize(value: &str) -> String {
    value.replace('/', "\\").to_lowercase()
}

/// Kept honest: the host name appears once, in the key, and must match the
/// manifest the setup writes.
#[cfg(test)]
mod tests {
    use super::*;
    use crate::install::HOST_NAME;

    #[test]
    fn registrations_are_per_user_and_named_after_the_host() {
        for browser in &BROWSERS {
            assert!(browser.key.starts_with("HKCU\\"), "{} must be per user", browser.label);
            assert!(
                browser.key.ends_with(HOST_NAME),
                "{} must be keyed by the host name",
                browser.label
            );
            assert!(browser.key.contains("NativeMessagingHosts"));
        }
    }

    #[test]
    fn chrome_and_edge_are_both_covered() {
        assert_eq!(BROWSERS.len(), 2);
        assert_eq!(BROWSERS[0].label, "Chrome");
        assert_eq!(BROWSERS[1].label, "Edge");
    }

    #[test]
    fn path_comparison_ignores_case_and_separators() {
        assert_eq!(
            normalize(r"C:\Users\Elyas\AppData\Local\NookSuite\host\dev.nooksuite.host.json"),
            normalize("c:/users/elyas/appdata/local/nooksuite/host/dev.nooksuite.host.json")
        );
    }
}
