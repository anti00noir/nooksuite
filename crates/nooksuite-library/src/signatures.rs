//! Reusable signatures, saved in the app config directory.
//!
//! Signatures are personal assets, not library records: they live beside
//! drafts under `<config>/signatures/<signatureId>.json` so switching
//! libraries or removing a document never deletes them.
//!
//! Only the editable source is stored (drawn/uploaded image data URL or typed
//! name with the bundled Caveat font). The PDF marker annotation records the
//! same payload so a signature stays editable after reopening a document.

use crate::library::atomic_write;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

pub const SIGNATURES_DIR: &str = "signatures";
pub const DEFAULT_SIGNATURE_COLOR: &str = "#1f2227";
const MAX_DATA_URL_LENGTH: usize = 4_500_000;
const MAX_NAME_LENGTH: usize = 80;
const MAX_TEXT_LENGTH: usize = 120;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum SignatureSource {
    Image {
        #[serde(rename = "dataUrl")]
        data_url: String,
        width: f64,
        height: f64,
    },
    Typed {
        text: String,
        font: String,
        #[serde(rename = "fontSize")]
        font_size: f64,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedSignature {
    pub id: String,
    pub name: String,
    pub source: SignatureSource,
    pub color: String,
    pub saved_at: String,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-' || character == '_')
}

fn valid_color(color: &str) -> bool {
    color.len() == 7
        && color.starts_with('#')
        && color[1..].chars().all(|character| character.is_ascii_hexdigit())
}

fn valid_data_url(value: &str) -> bool {
    if value.len() > MAX_DATA_URL_LENGTH {
        return false;
    }
    let lower = value.to_ascii_lowercase();
    let prefix = if lower.starts_with("data:image/png;base64,") {
        "data:image/png;base64,"
    } else if lower.starts_with("data:image/jpeg;base64,") {
        "data:image/jpeg;base64,"
    } else if lower.starts_with("data:image/jpg;base64,") {
        "data:image/jpg;base64,"
    } else {
        return false;
    };
    let body = &value[prefix.len()..];
    !body.is_empty()
        && body.chars().all(|character| {
            character.is_ascii_alphanumeric()
                || character == '+'
                || character == '/'
                || character == '='
                || character.is_whitespace()
        })
}

fn normalize_text(text: &str) -> String {
    let mut clean = String::new();
    for word in text.split_whitespace() {
        if !clean.is_empty() {
            clean.push(' ');
        }
        clean.push_str(word);
    }
    clean.chars().take(MAX_TEXT_LENGTH).collect()
}

impl SavedSignature {
    /// Clean up free-form fields and reject payloads the PDF writer cannot use.
    pub fn validated(mut self) -> Result<Self, String> {
        if !valid_id(&self.id) {
            return Err(format!("Invalid signature id: {:?}.", self.id));
        }
        self.name = self.name.trim().chars().take(MAX_NAME_LENGTH).collect();
        if self.name.is_empty() {
            self.name = "Signature".to_string();
        }
        if !valid_color(&self.color) {
            self.color = DEFAULT_SIGNATURE_COLOR.to_string();
        }
        self.saved_at = self.saved_at.trim().chars().take(40).collect();

        match &mut self.source {
            SignatureSource::Image {
                data_url,
                width,
                height,
            } => {
                if !valid_data_url(data_url) {
                    return Err("Signature image must be a PNG or JPEG data URL.".to_string());
                }
                if !width.is_finite()
                    || !height.is_finite()
                    || *width <= 0.0
                    || *height <= 0.0
                    || *width > 4000.0
                    || *height > 4000.0
                {
                    return Err("Signature image dimensions are out of range.".to_string());
                }
            }
            SignatureSource::Typed {
                text,
                font,
                font_size,
            } => {
                *text = normalize_text(text);
                if text.is_empty() {
                    return Err("Signature text cannot be empty.".to_string());
                }
                if font != "caveat" {
                    return Err("Unsupported signature font.".to_string());
                }
                if !font_size.is_finite() || *font_size < 10.0 || *font_size > 96.0 {
                    return Err("Signature font size is out of range.".to_string());
                }
            }
        }

        Ok(self)
    }
}

/// `<config>/signatures/<id>.json`.
pub fn signature_path(config_dir: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("Invalid signature id: {id:?}."));
    }
    Ok(config_dir.join(SIGNATURES_DIR).join(format!("{id}.json")))
}

/// Save (or replace) a reusable signature atomically.
pub fn save_signature(config_dir: &Path, signature: &SavedSignature) -> Result<SavedSignature, String> {
    let signature = signature.clone().validated()?;
    let path = signature_path(config_dir, &signature.id)?;
    let text = serde_json::to_string_pretty(&signature)
        .map_err(|error| format!("Could not serialize signature: {error}"))?;
    atomic_write(&path, format!("{text}\n").as_bytes())?;
    Ok(signature)
}

/// Read one signature. Missing or corrupt entries are `None`; corrupt files
/// are removed so they cannot fail on every open.
pub fn read_signature(config_dir: &Path, id: &str) -> Result<Option<SavedSignature>, String> {
    let path = signature_path(config_dir, id)?;
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(format!(
                "Could not read signature {}: {error}",
                path.display()
            ))
        }
    };
    let signature: SavedSignature = match serde_json::from_str(&text) {
        Ok(signature) => signature,
        Err(_) => {
            let _ = fs::remove_file(&path);
            return Ok(None);
        }
    };
    let signature = match signature.validated() {
        Ok(signature) => signature,
        Err(_) => {
            let _ = fs::remove_file(&path);
            return Ok(None);
        }
    };
    if signature.id != id {
        return Ok(None);
    }
    Ok(Some(signature))
}

/// Remove a saved signature. Missing files are ignored.
pub fn delete_signature(config_dir: &Path, id: &str) -> Result<(), String> {
    let path = signature_path(config_dir, id)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!(
            "Could not remove signature {}: {error}",
            path.display()
        )),
    }
}

/// Every valid saved signature, newest first. Corrupt files are ignored and
/// cleaned up.
pub fn list_signatures(config_dir: &Path) -> Result<Vec<SavedSignature>, String> {
    let directory = config_dir.join(SIGNATURES_DIR);
    let entries = match fs::read_dir(&directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(format!(
                "Could not list signatures in {}: {error}",
                directory.display()
            ))
        }
    };

    let mut signatures = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|extension| extension.to_str()) != Some("json") {
            continue;
        }
        let Some(id) = path.file_stem().and_then(|stem| stem.to_str()) else {
            continue;
        };
        if !valid_id(id) {
            continue;
        }
        let Ok(text) = fs::read_to_string(&path) else {
            continue;
        };
        let Ok(signature) = serde_json::from_str::<SavedSignature>(&text) else {
            let _ = fs::remove_file(&path);
            continue;
        };
        match signature.validated() {
            Ok(signature) if signature.id == id => signatures.push(signature),
            _ => {
                let _ = fs::remove_file(&path);
            }
        }
    }

    signatures.sort_by(|left, right| {
        right
            .saved_at
            .cmp(&left.saved_at)
            .then_with(|| left.id.cmp(&right.id))
    });
    Ok(signatures)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn temp_dir(label: &str) -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let serial = COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "nookedit-signatures-{label}-{}-{serial}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&path);
        path
    }

    fn typed(id: &str, text: &str, saved_at: &str) -> SavedSignature {
        SavedSignature {
            id: id.to_string(),
            name: "Work".to_string(),
            source: SignatureSource::Typed {
                text: text.to_string(),
                font: "caveat".to_string(),
                font_size: 36.0,
            },
            color: "#1f2227".to_string(),
            saved_at: saved_at.to_string(),
        }
    }

    #[test]
    fn saves_reads_lists_and_deletes_signatures() {
        let config = temp_dir("roundtrip");
        let mut older = typed("sig_work", "  Ada   Lovelace ", "2026-01-01T00:00:00.000Z");
        older.name = "  Work  ".to_string();
        let saved = save_signature(&config, &older).unwrap();
        assert_eq!(saved.name, "Work");
        assert!(matches!(
            &saved.source,
            SignatureSource::Typed { text, .. } if text == "Ada Lovelace"
        ));
        assert!(signature_path(&config, &older.id).unwrap().exists());

        let loaded = read_signature(&config, &older.id).unwrap().unwrap();
        assert_eq!(loaded, saved);

        let image = SavedSignature {
            id: "sig_image".to_string(),
            name: "Initials".to_string(),
            source: SignatureSource::Image {
                data_url: "data:image/png;base64,iVBORw0KGgo=".to_string(),
                width: 120.0,
                height: 40.0,
            },
            color: "#1c3f94".to_string(),
            saved_at: "2026-02-01T00:00:00.000Z".to_string(),
        };
        save_signature(&config, &image).unwrap();

        let listed = list_signatures(&config).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].id, "sig_image");
        assert_eq!(listed[1].id, "sig_work");

        delete_signature(&config, "sig_work").unwrap();
        assert!(read_signature(&config, "sig_work").unwrap().is_none());
        assert_eq!(list_signatures(&config).unwrap().len(), 1);

        // Deleting twice is harmless.
        delete_signature(&config, "sig_work").unwrap();

        let _ = fs::remove_dir_all(&config);
    }

    #[test]
    fn rejects_bad_ids_payloads_and_paths() {
        let config = temp_dir("validation");
        let mut bad = typed("../evil", "Ada", "");
        assert!(save_signature(&config, &bad).is_err());
        bad.id = "sig_ok".to_string();
        bad.source = SignatureSource::Typed {
            text: "   ".to_string(),
            font: "caveat".to_string(),
            font_size: 36.0,
        };
        assert!(save_signature(&config, &bad).is_err());
        bad.source = SignatureSource::Typed {
            text: "Ada".to_string(),
            font: "times".to_string(),
            font_size: 36.0,
        };
        assert!(save_signature(&config, &bad).is_err());
        bad.source = SignatureSource::Image {
            data_url: "data:text/html;base64,AAAA".to_string(),
            width: 10.0,
            height: 10.0,
        };
        assert!(save_signature(&config, &bad).is_err());
        bad.source = SignatureSource::Image {
            data_url: "data:image/png;base64,AAAA".to_string(),
            width: 0.0,
            height: 10.0,
        };
        assert!(save_signature(&config, &bad).is_err());

        assert!(signature_path(&config, "../evil").is_err());
        assert!(read_signature(&config, "a/b").is_err());
        assert!(delete_signature(&config, "..").is_err());
        assert!(list_signatures(&config).unwrap().is_empty());
    }

    #[test]
    fn ignores_and_removes_corrupt_signatures() {
        let config = temp_dir("corrupt");
        let path = signature_path(&config, "sig_broken").unwrap();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, b"not json").unwrap();

        let good = typed("sig_good", "Ada", "2026-01-01T00:00:00.000Z");
        save_signature(&config, &good).unwrap();
        let other = signature_path(&config, "sig_other").unwrap();
        fs::write(&other, b"{\"id\":\"sig_other\"}").unwrap();

        let listed = list_signatures(&config).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, "sig_good");
        assert!(!path.exists());
        assert!(!other.exists());

        let _ = fs::remove_dir_all(&config);
    }
}
