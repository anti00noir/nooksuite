//! Crash-recovery drafts for the text editor.
//!
//! Drafts live in the app config directory, not in the library, so a crash can
//! never leave half-written bytes next to a record:
//!
//! ```text
//! <config>/drafts/<libraryId>/<documentId>.json
//! ```
//!
//! A draft stores the normalized editor buffer plus the metadata needed to save
//! it, and the record's `updatedAt`/size when the buffer started. Comparing
//! those two values on recovery detects a file that changed on disk while the
//! draft was waiting.

use crate::library::{atomic_write, is_document_id, is_library_id, now_iso8601};
use crate::text::{LineEnding, TextEncoding};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub const DRAFTS_DIR: &str = "drafts";

/// One unsaved editor buffer.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub library_id: String,
    pub document_id: String,
    pub document_name: String,
    /// Editor text: line endings normalized to `\n`, no BOM.
    pub text: String,
    pub encoding: TextEncoding,
    pub line_ending: LineEnding,
    /// The record's `updatedAt` when the draft started.
    pub base_updated_at: String,
    /// The record's size when the draft started.
    pub base_size: u64,
    pub saved_at: String,
}

impl Draft {
    pub fn new(
        library_id: impl Into<String>,
        document_id: impl Into<String>,
        document_name: impl Into<String>,
        text: impl Into<String>,
        encoding: TextEncoding,
        line_ending: LineEnding,
        base_updated_at: impl Into<String>,
        base_size: u64,
    ) -> Self {
        Self {
            library_id: library_id.into(),
            document_id: document_id.into(),
            document_name: document_name.into(),
            text: text.into(),
            encoding,
            line_ending,
            base_updated_at: base_updated_at.into(),
            base_size,
            saved_at: now_iso8601(),
        }
    }

    /// True when the record changed after the draft's base bytes were read.
    pub fn conflicts_with(&self, updated_at: &str, size: u64) -> bool {
        self.base_updated_at != updated_at || self.base_size != size
    }
}

/// `<config>/drafts/<libraryId>/<documentId>.json`.
pub fn draft_path(
    config_dir: &Path,
    library_id: &str,
    document_id: &str,
) -> Result<PathBuf, String> {
    if !is_library_id(library_id) {
        return Err(format!("Invalid library id: {library_id:?}."));
    }
    if !is_document_id(document_id) {
        return Err(format!("Invalid document id: {document_id:?}."));
    }

    Ok(config_dir
        .join(DRAFTS_DIR)
        .join(library_id)
        .join(format!("{document_id}.json")))
}

/// Write a draft atomically. The caller may call this on every autosave tick.
pub fn save_draft(config_dir: &Path, draft: &Draft) -> Result<(), String> {
    let path = draft_path(config_dir, &draft.library_id, &draft.document_id)?;
    let text = serde_json::to_string_pretty(draft)
        .map_err(|error| format!("Could not serialize draft: {error}"))?;

    atomic_write(&path, format!("{text}\n").as_bytes())
}

/// Read a draft. A missing or unreadable draft is `None`: recovery is
/// best-effort and must never keep a document from opening.
pub fn read_draft(
    config_dir: &Path,
    library_id: &str,
    document_id: &str,
) -> Result<Option<Draft>, String> {
    let path = draft_path(config_dir, library_id, document_id)?;
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Could not read draft {}: {error}", path.display())),
    };

    let draft: Draft = match serde_json::from_str(&text) {
        Ok(draft) => draft,
        Err(_) => {
            // A corrupt draft cannot be recovered. Remove it so it does not
            // fail on every open.
            let _ = fs::remove_file(&path);
            return Ok(None);
        }
    };

    if draft.library_id != library_id || draft.document_id != document_id {
        return Ok(None);
    }

    Ok(Some(draft))
}

/// Remove a draft and its empty library folder. Missing files are ignored.
pub fn remove_draft(config_dir: &Path, library_id: &str, document_id: &str) -> Result<(), String> {
    let path = draft_path(config_dir, library_id, document_id)?;

    match fs::remove_file(&path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => {
            return Err(format!(
                "Could not remove draft {}: {error}",
                path.display()
            ))
        }
    }

    if let Some(directory) = path.parent() {
        let _ = fs::remove_dir(directory);
    }

    Ok(())
}

/// Every readable draft for a library, newest first.
pub fn list_drafts(config_dir: &Path, library_id: &str) -> Result<Vec<Draft>, String> {
    if !is_library_id(library_id) {
        return Err(format!("Invalid library id: {library_id:?}."));
    }

    let directory = config_dir.join(DRAFTS_DIR).join(library_id);
    let entries = match fs::read_dir(&directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(format!(
                "Could not list drafts in {}: {error}",
                directory.display()
            ))
        }
    };

    let mut drafts = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|extension| extension.to_str()) != Some("json") {
            continue;
        }

        let Ok(text) = fs::read_to_string(&path) else {
            continue;
        };
        let Ok(draft) = serde_json::from_str::<Draft>(&text) else {
            continue;
        };

        if draft.library_id == library_id {
            drafts.push(draft);
        }
    }

    drafts.sort_by(|left, right| right.saved_at.cmp(&left.saved_at));
    Ok(drafts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn temp_dir(label: &str) -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let serial = COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "nookedit-drafts-{label}-{}-{serial}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&path);
        path
    }

    fn draft(text: &str) -> Draft {
        Draft::new(
            "lib_abcdefghij",
            "doc_abcdefghij",
            "notes.txt",
            text,
            TextEncoding::Windows1252,
            LineEnding::Crlf,
            "2026-01-01T00:00:00.000Z",
            12,
        )
    }

    #[test]
    fn saves_reads_and_removes_a_draft() {
        let config = temp_dir("roundtrip");
        let draft = draft("hello\nworld\n");

        save_draft(&config, &draft).unwrap();
        assert!(draft_path(&config, &draft.library_id, &draft.document_id)
            .unwrap()
            .exists());

        let loaded = read_draft(&config, &draft.library_id, &draft.document_id)
            .unwrap()
            .unwrap();
        assert_eq!(loaded, draft);

        remove_draft(&config, &draft.library_id, &draft.document_id).unwrap();
        assert_eq!(
            read_draft(&config, &draft.library_id, &draft.document_id).unwrap(),
            None
        );
        // The empty library folder is cleaned up too.
        assert!(!config.join(DRAFTS_DIR).join(&draft.library_id).exists());

        // Removing a draft twice is harmless.
        remove_draft(&config, &draft.library_id, &draft.document_id).unwrap();

        let _ = fs::remove_dir_all(&config);
    }

    #[test]
    fn missing_and_corrupt_drafts_are_none() {
        let config = temp_dir("corrupt");
        let draft = draft("hello\n");

        assert_eq!(
            read_draft(&config, &draft.library_id, &draft.document_id).unwrap(),
            None
        );

        let path = draft_path(&config, &draft.library_id, &draft.document_id).unwrap();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, b"not json").unwrap();
        assert_eq!(
            read_draft(&config, &draft.library_id, &draft.document_id).unwrap(),
            None
        );
        assert!(!path.exists());

        let _ = fs::remove_dir_all(&config);
    }

    #[test]
    fn lists_only_the_requested_library_newest_first() {
        let config = temp_dir("list");

        let mut older = draft("older\n");
        older.saved_at = "2026-01-01T00:00:00.000Z".to_string();
        save_draft(&config, &older).unwrap();

        let mut newer = draft("newer\n");
        newer.document_id = "doc_klmnopqrst".to_string();
        newer.saved_at = "2026-01-02T00:00:00.000Z".to_string();
        save_draft(&config, &newer).unwrap();

        let mut other = draft("other\n");
        other.library_id = "lib_klmnopqrst".to_string();
        save_draft(&config, &other).unwrap();

        let drafts = list_drafts(&config, "lib_abcdefghij").unwrap();
        assert_eq!(drafts.len(), 2);
        assert_eq!(drafts[0].text, "newer\n");
        assert_eq!(drafts[1].text, "older\n");

        let _ = fs::remove_dir_all(&config);
    }

    #[test]
    fn detects_a_file_that_changed_since_the_draft() {
        let draft = draft("hello\n");
        assert!(!draft.conflicts_with("2026-01-01T00:00:00.000Z", 12));
        assert!(draft.conflicts_with("2026-01-02T00:00:00.000Z", 12));
        assert!(draft.conflicts_with("2026-01-01T00:00:00.000Z", 13));
    }

    #[test]
    fn rejects_ids_that_could_escape_the_drafts_folder() {
        let config = temp_dir("ids");
        assert!(draft_path(&config, "../evil", "doc_abcdefghij").is_err());
        assert!(draft_path(&config, "lib_abcdefghij", "../evil").is_err());
        assert!(list_drafts(&config, "../evil").is_err());
    }
}
