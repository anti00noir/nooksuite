//! The NookSuite on-disk library, shared by every native tool.
//!
//! `library` implements format v1 (see `docs/library-format.md`) and is the
//! single Rust implementation used by the NookEdit desktop app and by the
//! native messaging host NookBin talks to.
//!
//! `text` decodes and encodes document text while preserving its encoding,
//! line endings, and byte-order mark. `drafts` keeps unsaved editor buffers in
//! the app config directory for crash recovery.
//!
//! `settings` persists the chosen library folder in the same `settings.json`
//! the desktop app writes, so the host opens the library the user picked.
//! `signatures` keeps reusable signatures in the app config directory.

pub mod drafts;
pub mod library;
pub mod settings;
pub mod signatures;
pub mod text;
