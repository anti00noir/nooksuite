//! `--check`: prove the installed helper actually works.
//!
//! Reading files and registry keys only shows that setup ran. The useful
//! question is whether Chrome's side of the pipe answers, so this launches the
//! installed binary and speaks one `ping` frame to it.

use std::io::{self, Read, Write};
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use serde_json::{json, Value};

use crate::install::{
    host_path, manifest_path, SetupError, EXTENSION_ID, HOST_NAME, MANIFEST_NAME,
};
use crate::registry;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const PING_TIMEOUT: Duration = Duration::from_secs(10);

pub struct Report {
    pub host_version: String,
    pub protocol_version: u64,
    pub library_root: String,
    pub browsers: Vec<&'static str>,
}

pub fn run(dir: &Path) -> Result<Report, SetupError> {
    let host = host_path(dir);

    if !host.is_file() {
        return Err(SetupError::Failed(format!(
            "No helper is installed in {}.\nRun setup without --check to install it.",
            dir.display()
        )));
    }

    check_manifest(dir)?;

    let response = ping(&host)?;

    let host_version = response["hostVersion"]
        .as_str()
        .unwrap_or("unknown")
        .to_string();
    let protocol_version = response["protocolVersion"].as_u64().unwrap_or(0);
    let library_root = response["library"]["root"]
        .as_str()
        .unwrap_or("unknown")
        .to_string();

    if protocol_version == 0 {
        return Err(SetupError::Failed(
            "The helper answered, but without a protocol version.".to_string(),
        ));
    }

    Ok(Report {
        host_version,
        protocol_version,
        library_root,
        browsers: registry::registered_with(&manifest_path(dir)),
    })
}

/// The manifest is the security boundary: one pinned origin, one exact binary.
fn check_manifest(dir: &Path) -> Result<(), SetupError> {
    let path = manifest_path(dir);
    let raw = std::fs::read_to_string(&path).map_err(|error| {
        SetupError::Failed(format!(
            "Could not read {}: {error}\nRun setup again to rewrite it.",
            path.display()
        ))
    })?;
    let manifest: Value = serde_json::from_str(&raw).map_err(|error| {
        SetupError::Failed(format!("{} is not valid JSON: {error}", path.display()))
    })?;

    let expected_host = host_path(dir);
    let recorded = manifest["path"].as_str().unwrap_or_default();
    let manifest_matches = manifest["name"] == json!(HOST_NAME)
        && manifest["allowed_origins"]
            == json!([format!("chrome-extension://{EXTENSION_ID}/")])
        && recorded.eq_ignore_ascii_case(&expected_host.display().to_string());

    if !manifest_matches {
        return Err(SetupError::Failed(format!(
            "{} does not match this helper. Run setup again to rewrite it.",
            MANIFEST_NAME
        )));
    }

    Ok(())
}

fn ping(host: &Path) -> Result<Value, SetupError> {
    let mut child = spawn(host)?;

    let request = json!({ "requestId": 1, "op": "ping" }).to_string();
    {
        let stdin = child
            .stdin
            .as_mut()
            .ok_or_else(|| SetupError::Failed("The helper has no input pipe.".to_string()))?;
        write_frame(stdin, request.as_bytes())?;
        stdin.flush().ok();
    }
    // Closing the pipe tells the host there is nothing more to read, so it
    // answers and exits instead of waiting forever.
    drop(child.stdin.take());

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| SetupError::Failed("The helper has no output pipe.".to_string()))?;
    let stderr = child.stderr.take();

    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let mut stdout = stdout;
        let _ = sender.send(read_frame(&mut stdout));
    });

    let diagnostics = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(mut stderr) = stderr {
            let _ = stderr.read_to_string(&mut text);
        }
        text
    });

    let payload = match receiver.recv_timeout(PING_TIMEOUT) {
        Ok(Ok(payload)) => payload,
        Ok(Err(error)) => {
            stop(&mut child);
            let diagnostics = join(diagnostics);
            return Err(SetupError::Failed(with_diagnostics(
                format!("The helper did not answer: {error}"),
                diagnostics,
            )));
        }
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(SetupError::Failed(format!(
                "The helper did not answer within {} seconds.",
                PING_TIMEOUT.as_secs()
            )));
        }
    };

    let status = child.wait().ok();
    let diagnostics = join(diagnostics);

    let response: Value = serde_json::from_slice(&payload).map_err(|error| {
        SetupError::Failed(with_diagnostics(
            format!("The helper answered with something that is not JSON: {error}"),
            diagnostics.clone(),
        ))
    })?;

    if response["ok"] != json!(true) {
        let message = response["error"]["message"]
            .as_str()
            .unwrap_or("the helper reported a failure");
        return Err(SetupError::Failed(with_diagnostics(
            message.to_string(),
            diagnostics,
        )));
    }

    if let Some(status) = status {
        if !status.success() {
            return Err(SetupError::Failed(with_diagnostics(
                format!("The helper exited with {status} after answering."),
                diagnostics,
            )));
        }
    }

    Ok(response)
}

fn spawn(host: &Path) -> Result<Child, SetupError> {
    Command::new(host)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|error| {
            SetupError::Failed(format!(
                "Could not start {}: {error}\nRun setup again to restore it.",
                host.display()
            ))
        })
}

/// Give the child a short moment to exit before the stderr reader is joined.
fn stop(child: &mut Child) {
    for _ in 0..40 {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn join(handle: std::thread::JoinHandle<String>) -> Option<String> {
    let text = handle.join().ok()?.trim().to_string();
    (!text.is_empty()).then_some(text)
}

fn with_diagnostics(message: String, diagnostics: Option<String>) -> String {
    match diagnostics {
        Some(details) => format!("{message}\n\n{details}"),
        None => message,
    }
}

fn write_frame<W: Write>(writer: &mut W, payload: &[u8]) -> io::Result<()> {
    let length = u32::try_from(payload.len())
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "the request is too large"))?;
    writer.write_all(&length.to_le_bytes())?;
    writer.write_all(payload)?;
    writer.flush()
}

fn read_frame<R: Read>(reader: &mut R) -> io::Result<Vec<u8>> {
    let mut header = [0u8; 4];
    reader.read_exact(&mut header)?;
    let length = u32::from_le_bytes(header) as usize;

    if length > 64 * 1024 * 1024 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "the response is implausibly large",
        ));
    }

    let mut payload = vec![0u8; length];
    reader.read_exact(&mut payload)?;
    Ok(payload)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_round_trip() {
        let mut buffer = Vec::new();
        write_frame(&mut buffer, b"{\"requestId\":1}").unwrap();

        // Chrome's framing: little-endian length, then the payload.
        assert_eq!(&buffer[..4], &15u32.to_le_bytes());

        let mut cursor = std::io::Cursor::new(buffer);
        assert_eq!(read_frame(&mut cursor).unwrap(), b"{\"requestId\":1}");
    }

    #[test]
    fn an_empty_pipe_is_an_error_not_a_hang() {
        let mut cursor = std::io::Cursor::new(Vec::new());
        assert!(read_frame(&mut cursor).is_err());
    }

    #[test]
    fn a_manifest_with_the_wrong_origin_is_rejected() {
        let dir = std::env::temp_dir().join(format!("nooksuite-check-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();

        let manifest = json!({
            "name": HOST_NAME,
            "path": host_path(&dir).display().to_string(),
            "type": "stdio",
            "allowed_origins": ["chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/"],
        });
        std::fs::write(manifest_path(&dir), manifest.to_string()).unwrap();

        assert!(check_manifest(&dir).is_err());

        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_matching_manifest_is_accepted() {
        let dir = std::env::temp_dir().join(format!("nooksuite-check-ok-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        crate::install::write_files(&dir).unwrap();

        check_manifest(&dir).unwrap();

        std::fs::remove_dir_all(dir).unwrap();
    }
}
