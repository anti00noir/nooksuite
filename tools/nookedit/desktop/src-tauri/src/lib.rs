use nooksuite_library::drafts::{self, Draft};
use nooksuite_library::library::{ImportOutcome, Library, LibrarySnapshot, Record};
use nooksuite_library::settings::{self, Settings};
use nooksuite_library::signatures::{self, SavedSignature};
use nooksuite_library::text::{LineEnding, TextDocument, TextEncoding};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|directory| directory.join(settings::SETTINGS_FILE))
        .map_err(|error| error.to_string())
}

fn drafts_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|error| error.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HeadlessConfig {
    report_path: String,
    library_root: Option<String>,
    pdf_path: Option<String>,
    form_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HeadlessLibraryReport {
    root: String,
    library_id: String,
    imported_id: String,
    imported_name: String,
    renamed_name: String,
    record_count: usize,
    reopened_count: usize,
    persisted: bool,
    saved_size: u64,
    reopened_text: String,
    exported_bytes: u64,
    exported_text: String,
    text_encoding: String,
    text_line_ending: String,
    text_mixed_line_endings: bool,
    text_final_newline: bool,
    text_round_trip: bool,
}

#[tauri::command]
fn default_library_path(app: tauri::AppHandle) -> Result<String, String> {
    let documents = app
        .path()
        .document_dir()
        .map_err(|error| error.to_string())?;
    Ok(documents.join("NookSuite").display().to_string())
}

#[tauri::command]
fn load_settings(app: tauri::AppHandle) -> Settings {
    settings_path(&app)
        .map(|path| settings::read_settings(&path))
        .unwrap_or_default()
}

#[tauri::command]
fn save_settings(app: tauri::AppHandle, settings: Settings) -> Result<(), String> {
    let path = settings_path(&app)?;
    settings::write_settings(&path, &settings)
}

#[tauri::command]
fn open_library(path: String) -> Result<LibrarySnapshot, String> {
    Ok(Library::open_or_create(Path::new(&path))?.snapshot())
}

#[tauri::command]
fn import_documents(root: String, paths: Vec<String>) -> Result<ImportOutcome, String> {
    let mut library = Library::open_or_create(Path::new(&root))?;
    let mut imported = Vec::new();
    let mut errors = Vec::new();

    for path in paths {
        match library.import_path(Path::new(&path)) {
            Ok(record) => imported.push(record),
            Err(error) => errors.push(error),
        }
    }

    Ok(ImportOutcome {
        library: library.snapshot(),
        imported,
        errors,
    })
}

#[tauri::command]
fn rename_document(root: String, id: String, name: String) -> Result<LibrarySnapshot, String> {
    let mut library = Library::open_or_create(Path::new(&root))?;
    library.rename(&id, &name)?;
    Ok(library.snapshot())
}

#[tauri::command]
fn remove_document(
    app: tauri::AppHandle,
    root: String,
    id: String,
) -> Result<LibrarySnapshot, String> {
    let mut library = Library::open_or_create(Path::new(&root))?;
    let library_id = library.file().library_id.clone();
    library.remove(&id)?;

    // A removed record must not leave a recoverable draft behind.
    if let Ok(config) = drafts_dir(&app) {
        let _ = drafts::remove_draft(&config, &library_id, &id);
    }

    Ok(library.snapshot())
}

#[tauri::command]
fn read_document_text(root: String, id: String) -> Result<String, String> {
    Library::open_or_create(Path::new(&root))?.read_text(&id)
}

#[tauri::command]
fn read_text_document(root: String, id: String) -> Result<TextDocument, String> {
    Library::open_or_create(Path::new(&root))?.read_text_document(&id)
}

/// Re-read a document as a specific encoding for "Reopen with encoding".
#[tauri::command]
fn read_text_document_as(
    root: String,
    id: String,
    encoding: TextEncoding,
) -> Result<TextDocument, String> {
    Library::open_or_create(Path::new(&root))?.read_text_document_as(&id, encoding)
}

/// Raw bytes, so pdf.js can parse a PDF without a JSON round trip.
#[tauri::command]
fn read_document_bytes(root: String, id: String) -> Result<tauri::ipc::Response, String> {
    let bytes = Library::open_or_create(Path::new(&root))?.read_bytes(&id)?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn save_document(root: String, id: String, text: String) -> Result<Record, String> {
    let mut library = Library::open_or_create(Path::new(&root))?;
    library.save_text(&id, &text)
}

#[tauri::command]
fn save_text_document(
    root: String,
    id: String,
    text: String,
    encoding: TextEncoding,
    line_ending: LineEnding,
) -> Result<Record, String> {
    let mut library = Library::open_or_create(Path::new(&root))?;
    library.save_text_document(&id, &text, encoding, line_ending)
}

const ROOT_HEADER: &str = "x-nooksuite-root";
const ID_HEADER: &str = "x-nooksuite-id";
const NAME_HEADER: &str = "x-nooksuite-name";
const MEDIA_TYPE_HEADER: &str = "x-nooksuite-media-type";
const DESTINATION_HEADER: &str = "x-nooksuite-destination";

/// Read a request header as text. Raw-body commands pass their metadata here,
/// because the body itself is the binary payload.
fn header_value<'a>(request: &'a tauri::ipc::Request<'_>, name: &str) -> Result<&'a str, String> {
    request
        .headers()
        .get(name)
        .ok_or_else(|| format!("Missing {name} header."))?
        .to_str()
        .map_err(|_| format!("Invalid {name} header."))
}

/// Undo the `encodeURIComponent` used by the frontend so non-ASCII paths work.
fn decode_header_value(value: &str) -> Result<String, String> {
    percent_encoding::percent_decode_str(value)
        .decode_utf8()
        .map(|decoded| decoded.into_owned())
        .map_err(|_| "Header is not valid UTF-8 after percent-decoding.".to_string())
}

fn raw_body<'a>(request: &'a tauri::ipc::Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => Ok(bytes),
        _ => Err("Expected a raw byte body.".to_string()),
    }
}

/// Save bytes that the frontend built (currently a rewritten PDF). Metadata
/// travels in headers because the request body is the raw document.
#[tauri::command]
fn save_document_bytes(request: tauri::ipc::Request<'_>) -> Result<Record, String> {
    let root = decode_header_value(header_value(&request, ROOT_HEADER)?)?;
    let id = decode_header_value(header_value(&request, ID_HEADER)?)?;
    let bytes = raw_body(&request)?;

    let mut library = Library::open_or_create(Path::new(&root))?;
    library.save_bytes(&id, bytes)
}

/// Add bytes that the frontend produced, such as a merged or split PDF, as a
/// new library document. The name and media type travel in headers.
#[tauri::command]
fn import_bytes(request: tauri::ipc::Request<'_>) -> Result<Record, String> {
    let root = decode_header_value(header_value(&request, ROOT_HEADER)?)?;
    let name = decode_header_value(header_value(&request, NAME_HEADER)?)?;
    let media_type = match request.headers().get(MEDIA_TYPE_HEADER) {
        Some(value) => {
            Some(decode_header_value(value.to_str().map_err(|_| {
                "Invalid x-nooksuite-media-type header.".to_string()
            })?)?)
        }
        None => None,
    };
    let bytes = raw_body(&request)?;

    let mut library = Library::open_or_create(Path::new(&root))?;
    library.import_bytes(&name, media_type.as_deref(), bytes)
}

/// Write rewritten bytes to a path the user picked in the export dialog.
#[tauri::command]
fn export_bytes(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let destination = decode_header_value(header_value(&request, DESTINATION_HEADER)?)?;
    let bytes = raw_body(&request)?;

    nooksuite_library::library::atomic_write(Path::new(&destination), bytes)
        .map_err(|error| format!("Could not write {destination}: {error}"))
}

#[tauri::command]
fn export_document(
    root: String,
    id: String,
    destination: String,
    text: Option<String>,
) -> Result<(), String> {
    Library::open_or_create(Path::new(&root))?.export(&id, Path::new(&destination), text.as_deref())
}

/// Export editor text using the document's encoding and line endings.
#[tauri::command]
fn export_text_document(
    root: String,
    id: String,
    destination: String,
    text: String,
    encoding: TextEncoding,
    line_ending: LineEnding,
) -> Result<(), String> {
    Library::open_or_create(Path::new(&root))?.export_text_document(
        &id,
        Path::new(&destination),
        &text,
        encoding,
        line_ending,
    )
}

/// Drafts live in the app config directory, outside the library, so a crash
/// cannot leave partial files beside a record.
#[tauri::command]
fn save_draft(app: tauri::AppHandle, draft: Draft) -> Result<(), String> {
    drafts::save_draft(&drafts_dir(&app)?, &draft)
}

#[tauri::command]
fn read_draft(
    app: tauri::AppHandle,
    library_id: String,
    document_id: String,
) -> Result<Option<Draft>, String> {
    drafts::read_draft(&drafts_dir(&app)?, &library_id, &document_id)
}

#[tauri::command]
fn remove_draft(
    app: tauri::AppHandle,
    library_id: String,
    document_id: String,
) -> Result<(), String> {
    drafts::remove_draft(&drafts_dir(&app)?, &library_id, &document_id)
}

#[tauri::command]
fn list_drafts(app: tauri::AppHandle, library_id: String) -> Result<Vec<Draft>, String> {
    drafts::list_drafts(&drafts_dir(&app)?, &library_id)
}

/// Reusable signatures also live in the app config directory, never in the
/// library, so every document can use the same saved signatures.
#[tauri::command]
fn list_saved_signatures(app: tauri::AppHandle) -> Result<Vec<SavedSignature>, String> {
    signatures::list_signatures(&drafts_dir(&app)?)
}

#[tauri::command]
fn save_signature(
    app: tauri::AppHandle,
    signature: SavedSignature,
) -> Result<SavedSignature, String> {
    signatures::save_signature(&drafts_dir(&app)?, &signature)
}

#[tauri::command]
fn delete_signature(app: tauri::AppHandle, id: String) -> Result<(), String> {
    signatures::delete_signature(&drafts_dir(&app)?, &id)
}

/// Set NOOKEDIT_HEADLESS_REPORT to run the checks on launch, write the results
/// to that path, and exit. Used by scripts/run-headless.mjs so the library and
/// PDF benchmark can run in WebView2 without a human clicking.
#[tauri::command]
fn headless_config() -> Option<HeadlessConfig> {
    let report_path = std::env::var("NOOKEDIT_HEADLESS_REPORT").ok()?;
    Some(HeadlessConfig {
        report_path,
        library_root: std::env::var("NOOKEDIT_HEADLESS_LIBRARY_ROOT").ok(),
        pdf_path: std::env::var("NOOKEDIT_HEADLESS_PDF_PATH").ok(),
        form_path: std::env::var("NOOKEDIT_HEADLESS_FORM_PATH").ok(),
    })
}

/// Create a library in `root`, import a file, rename it, edit it, export it,
/// reopen the library, and report what survived. This exercises the same code
/// paths as the UI, through IPC.
#[tauri::command]
fn headless_library_check(root: String) -> Result<HeadlessLibraryReport, String> {
    let root_path = PathBuf::from(&root);
    fs::create_dir_all(&root_path).map_err(|error| error.to_string())?;

    let sample = root_path.join("headless sample.txt");
    fs::write(&sample, b"headless library check\n").map_err(|error| error.to_string())?;

    let mut library = Library::open_or_create(&root_path)?;
    let imported = library.import_path(&sample)?;
    let renamed = library.rename(&imported.id, "renamed.txt")?;

    let edited = "edited by headless\n";
    let saved = library.save_text(&imported.id, edited)?;

    // Import a Windows-1252 file with CRLF endings, read it as editor text,
    // save an edit, and confirm the bytes kept both the encoding and endings.
    let legacy = root_path.join("legacy sample.txt");
    fs::write(&legacy, b"caf\xe9\r\nsecond\r\n").map_err(|error| error.to_string())?;
    let legacy_record = library.import_path(&legacy)?;
    let legacy_document = library.read_text_document(&legacy_record.id)?;
    library.save_text_document(
        &legacy_record.id,
        "café\nsecond\nthird\n",
        TextEncoding::Windows1252,
        LineEnding::Crlf,
    )?;
    let legacy_bytes = library.read_bytes(&legacy_record.id)?;
    let text_round_trip = legacy_document.text == "café\nsecond\n"
        && legacy_document.encoding == TextEncoding::Windows1252
        && legacy_document.line_ending == LineEnding::Crlf
        && legacy_bytes == b"caf\xe9\r\nsecond\r\nthird\r\n";

    let export_path = root_path.join("exported.txt");
    library.export(&imported.id, &export_path, Some(edited))?;
    let exported_text = fs::read_to_string(&export_path).map_err(|error| error.to_string())?;
    let exported_bytes = fs::metadata(&export_path)
        .map(|metadata| metadata.len())
        .unwrap_or(0);

    let library_id = library.file().library_id.clone();
    let record_count = library.file().records.len();
    drop(library);

    let reopened = Library::open_or_create(&root_path)?;
    let reopened_count = reopened.file().records.len();
    let reopened_record = reopened.file().records.get(&imported.id);
    let persisted = reopened_record
        .map(|record| record.name == "renamed.txt")
        .unwrap_or(false);
    let reopened_text = reopened.read_text(&imported.id)?;

    let _ = fs::remove_file(&sample);
    let _ = fs::remove_file(&legacy);

    Ok(HeadlessLibraryReport {
        root,
        library_id,
        imported_id: imported.id,
        imported_name: imported.name,
        renamed_name: renamed.name,
        record_count,
        reopened_count,
        persisted,
        saved_size: saved.size,
        reopened_text,
        exported_bytes,
        exported_text,
        text_encoding: legacy_document.encoding.label().to_string(),
        text_line_ending: legacy_document.line_ending.label().to_string(),
        text_mixed_line_endings: legacy_document.mixed_line_endings,
        text_final_newline: legacy_document.final_newline,
        text_round_trip,
    })
}

#[tauri::command]
fn save_report(path: String, body: String) -> Result<(), String> {
    fs::write(&path, body).map_err(|error| error.to_string())
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            default_library_path,
            load_settings,
            save_settings,
            open_library,
            import_documents,
            rename_document,
            remove_document,
            read_document_text,
            read_text_document,
            read_text_document_as,
            read_document_bytes,
            save_document,
            save_text_document,
            save_document_bytes,
            import_bytes,
            export_document,
            export_text_document,
            export_bytes,
            save_draft,
            read_draft,
            remove_draft,
            list_drafts,
            list_saved_signatures,
            save_signature,
            delete_signature,
            headless_config,
            headless_library_check,
            save_report,
            quit_app
        ])
        .run(tauri::generate_context!())
        .expect("error while running NookEdit");
}

#[cfg(test)]
mod tests {
    use super::*;
    use nooksuite_library::library;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn temp_root(label: &str) -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let serial = COUNTER.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!(
            "nookedit-headless-{label}-{}-{serial}",
            std::process::id()
        ))
    }

    #[test]
    fn decodes_percent_encoded_headers() {
        assert_eq!(
            decode_header_value("C%3A%5CUsers%5CJos%C3%A9%5CNookSuite").unwrap(),
            "C:\\Users\\José\\NookSuite"
        );
        assert_eq!(decode_header_value("doc_abcdefghij").unwrap(), "doc_abcdefghij");
        assert!(decode_header_value("%FF").is_err());
    }

    #[test]
    fn headless_check_imports_renames_and_reopens() {
        let root = temp_root("library");
        let _ = fs::remove_dir_all(&root);

        let report = headless_library_check(root.display().to_string()).unwrap();

        assert_eq!(report.imported_name, "headless sample.txt");
        assert_eq!(report.renamed_name, "renamed.txt");
        assert_eq!(report.record_count, 2);
        assert_eq!(report.reopened_count, 2);
        assert!(report.persisted);
        assert_eq!(report.saved_size, "edited by headless\n".len() as u64);
        assert_eq!(report.reopened_text, "edited by headless\n");
        assert_eq!(report.exported_text, "edited by headless\n");
        assert_eq!(report.exported_bytes, "edited by headless\n".len() as u64);
        assert_eq!(report.text_encoding, "Windows-1252");
        assert_eq!(report.text_line_ending, "CRLF");
        assert!(!report.text_mixed_line_endings);
        assert!(report.text_final_newline);
        assert!(report.text_round_trip);
        assert!(library::is_library_id(&report.library_id));

        fs::remove_dir_all(&root).unwrap();
    }
}
