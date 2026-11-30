//! Text decoding and encoding for documents.
//!
//! The editor works on a normalized buffer: every line ending is `\n` and any
//! byte-order mark has already been removed. This module remembers what the
//! file looked like on disk so a save can put the same encoding, line endings,
//! and BOM back.
//!
//! Detection is deliberately predictable:
//!
//! 1. A UTF-8 or UTF-16 BOM wins.
//! 2. Bytes without NULs that are valid UTF-8 are UTF-8.
//! 3. Even-length byte runs with a UTF-16 NUL pattern are UTF-16 without a BOM.
//! 4. Anything else that does not look binary is Windows-1252.
//!
//! Windows-1252 maps every byte to a character, so the fallback never drops
//! data. If a file cannot be decoded cleanly, `lossy` is set and the caller
//! should ask before saving over the original bytes.

use encoding_rs::WINDOWS_1252;
use serde::{Deserialize, Serialize};

pub const UTF8_BOM: &[u8] = b"\xEF\xBB\xBF";
pub const UTF16LE_BOM: &[u8] = b"\xFF\xFE";
pub const UTF16BE_BOM: &[u8] = b"\xFE\xFF";

/// The encoding a text document is stored in.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TextEncoding {
    Utf8,
    Utf8Bom,
    Utf16Le,
    Utf16Be,
    Windows1252,
}

impl TextEncoding {
    /// The name shown in the status bar and encoding picker.
    pub fn label(self) -> &'static str {
        match self {
            TextEncoding::Utf8 => "UTF-8",
            TextEncoding::Utf8Bom => "UTF-8 with BOM",
            TextEncoding::Utf16Le => "UTF-16 LE",
            TextEncoding::Utf16Be => "UTF-16 BE",
            TextEncoding::Windows1252 => "Windows-1252",
        }
    }

    /// Whether files in this encoding normally start with a BOM.
    pub fn uses_bom(self) -> bool {
        matches!(
            self,
            TextEncoding::Utf8Bom | TextEncoding::Utf16Le | TextEncoding::Utf16Be
        )
    }
}

/// The line ending a text document uses.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LineEnding {
    Lf,
    Crlf,
    Cr,
}

impl LineEnding {
    pub fn as_str(self) -> &'static str {
        match self {
            LineEnding::Lf => "\n",
            LineEnding::Crlf => "\r\n",
            LineEnding::Cr => "\r",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            LineEnding::Lf => "LF",
            LineEnding::Crlf => "CRLF",
            LineEnding::Cr => "CR",
        }
    }
}

/// A decoded text document plus everything needed to write it back.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TextDocument {
    /// Editor text: line endings normalized to `\n`, no BOM.
    pub text: String,
    pub encoding: TextEncoding,
    /// The dominant line ending. Mixed files use this style on save.
    pub line_ending: LineEnding,
    pub bom: bool,
    pub mixed_line_endings: bool,
    pub final_newline: bool,
    /// True when decoding had to insert replacement characters.
    pub lossy: bool,
}

/// Why a byte run could not be treated as text.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DecodeError {
    Binary,
}

/// Decode bytes using the same rules the editor uses on open.
pub fn decode(bytes: &[u8]) -> Result<TextDocument, DecodeError> {
    let (text, encoding, bom, lossy) = detect(bytes)?;
    Ok(build_document(text, encoding, bom, lossy))
}

/// Decode bytes as a specific encoding, for the "Reopen with encoding" action.
pub fn decode_as(bytes: &[u8], encoding: TextEncoding) -> TextDocument {
    let (text, bom, lossy) = match encoding {
        TextEncoding::Utf8 => {
            let (text, lossy) = decode_utf8(strip_optional_bom(bytes, UTF8_BOM));
            (text, false, lossy)
        }
        TextEncoding::Utf8Bom => {
            let (text, lossy) = decode_utf8(strip_optional_bom(bytes, UTF8_BOM));
            (text, true, lossy)
        }
        TextEncoding::Utf16Le => {
            let (text, lossy) = decode_utf16(strip_optional_bom(bytes, UTF16LE_BOM), true);
            (text, true, lossy)
        }
        TextEncoding::Utf16Be => {
            let (text, lossy) = decode_utf16(strip_optional_bom(bytes, UTF16BE_BOM), false);
            (text, true, lossy)
        }
        TextEncoding::Windows1252 => {
            let (text, _, lossy) = WINDOWS_1252.decode(bytes);
            (text.into_owned(), false, lossy)
        }
    };

    build_document(text, encoding, bom, lossy)
}

/// Encode editor text for disk, restoring line endings and the BOM.
pub fn encode(
    text: &str,
    encoding: TextEncoding,
    line_ending: LineEnding,
) -> Result<Vec<u8>, String> {
    let normalized = normalize_line_endings(text);
    let text = normalized.replace('\n', line_ending.as_str());

    match encoding {
        TextEncoding::Utf8 => Ok(text.into_bytes()),
        TextEncoding::Utf8Bom => {
            let mut bytes = UTF8_BOM.to_vec();
            bytes.extend_from_slice(text.as_bytes());
            Ok(bytes)
        }
        TextEncoding::Utf16Le => Ok(encode_utf16(&text, true)),
        TextEncoding::Utf16Be => Ok(encode_utf16(&text, false)),
        TextEncoding::Windows1252 => {
            let (bytes, _, had_errors) = WINDOWS_1252.encode(&text);
            if had_errors {
                return Err(unrepresentable_message(&text));
            }
            Ok(bytes.into_owned())
        }
    }
}

fn detect(bytes: &[u8]) -> Result<(String, TextEncoding, bool, bool), DecodeError> {
    if bytes.starts_with(UTF8_BOM) {
        let (text, lossy) = decode_utf8(&bytes[UTF8_BOM.len()..]);
        return Ok((text, TextEncoding::Utf8Bom, true, lossy));
    }

    if bytes.starts_with(UTF16LE_BOM) {
        let (text, lossy) = decode_utf16(&bytes[UTF16LE_BOM.len()..], true);
        return Ok((text, TextEncoding::Utf16Le, true, lossy));
    }

    if bytes.starts_with(UTF16BE_BOM) {
        let (text, lossy) = decode_utf16(&bytes[UTF16BE_BOM.len()..], false);
        return Ok((text, TextEncoding::Utf16Be, true, lossy));
    }

    // NUL bytes are valid UTF-8, so check the UTF-16 pattern first. A text
    // file with NULs and no UTF-16 shape is treated as binary below.
    if !bytes.contains(&0) {
        if let Ok(text) = std::str::from_utf8(bytes) {
            return Ok((text.to_string(), TextEncoding::Utf8, false, false));
        }
    }

    if let Some((text, encoding)) = guess_utf16(bytes) {
        return Ok((text, encoding, false, false));
    }

    if looks_binary_bytes(bytes) {
        return Err(DecodeError::Binary);
    }

    // Every byte maps to a character in Windows-1252, so this is a lossless
    // fallback for legacy files.
    let (text, _, lossy) = WINDOWS_1252.decode(bytes);
    Ok((text.into_owned(), TextEncoding::Windows1252, false, lossy))
}

fn build_document(text: String, encoding: TextEncoding, bom: bool, lossy: bool) -> TextDocument {
    let (line_ending, mixed_line_endings, final_newline) = analyze_line_endings(&text);

    TextDocument {
        text: normalize_line_endings(&text),
        encoding,
        line_ending,
        bom,
        mixed_line_endings,
        final_newline,
        lossy,
    }
}

fn decode_utf8(bytes: &[u8]) -> (String, bool) {
    match std::str::from_utf8(bytes) {
        Ok(text) => (text.to_string(), false),
        Err(_) => (String::from_utf8_lossy(bytes).into_owned(), true),
    }
}

fn decode_utf16(bytes: &[u8], little_endian: bool) -> (String, bool) {
    let mut lossy = bytes.len() % 2 != 0;
    let mut text = String::with_capacity(bytes.len() / 2);

    let units = bytes.chunks_exact(2).map(|pair| {
        if little_endian {
            u16::from_le_bytes([pair[0], pair[1]])
        } else {
            u16::from_be_bytes([pair[0], pair[1]])
        }
    });

    for character in char::decode_utf16(units) {
        match character {
            Ok(character) => text.push(character),
            Err(_) => {
                text.push(char::REPLACEMENT_CHARACTER);
                lossy = true;
            }
        }
    }

    (text, lossy)
}

fn encode_utf16(text: &str, little_endian: bool) -> Vec<u8> {
    let mut bytes = if little_endian {
        UTF16LE_BOM.to_vec()
    } else {
        UTF16BE_BOM.to_vec()
    };

    for unit in text.encode_utf16() {
        if little_endian {
            bytes.extend_from_slice(&unit.to_le_bytes());
        } else {
            bytes.extend_from_slice(&unit.to_be_bytes());
        }
    }

    bytes
}

fn guess_utf16(bytes: &[u8]) -> Option<(String, TextEncoding)> {
    if bytes.len() < 2 || bytes.len() % 2 != 0 {
        return None;
    }

    let units = bytes.len() / 2;
    let mut even_nuls = 0;
    let mut odd_nuls = 0;

    for (index, byte) in bytes.iter().enumerate() {
        if *byte == 0 {
            if index % 2 == 0 {
                even_nuls += 1;
            } else {
                odd_nuls += 1;
            }
        }
    }

    // ASCII-heavy UTF-16LE puts NUL high bytes at odd positions; BE at even.
    if odd_nuls >= units / 2 && odd_nuls > even_nuls {
        let (text, lossy) = decode_utf16(bytes, true);
        if !lossy && !looks_binary_text(&text) {
            return Some((text, TextEncoding::Utf16Le));
        }
    }

    if even_nuls >= units / 2 && even_nuls > odd_nuls {
        let (text, lossy) = decode_utf16(bytes, false);
        if !lossy && !looks_binary_text(&text) {
            return Some((text, TextEncoding::Utf16Be));
        }
    }

    None
}

fn looks_binary_bytes(bytes: &[u8]) -> bool {
    if bytes.is_empty() {
        return false;
    }

    let mut controls = 0;

    for byte in bytes {
        if *byte == 0 {
            return true;
        }
        if *byte < 0x20 && !matches!(*byte, b'\t' | b'\n' | b'\r' | 0x0C) {
            controls += 1;
        }
    }

    controls * 100 > bytes.len() * 5
}

fn looks_binary_text(text: &str) -> bool {
    if text.is_empty() {
        return false;
    }

    let mut controls = 0;
    let mut characters = 0;

    for character in text.chars() {
        if character == '\0' {
            return true;
        }
        characters += 1;
        if (character as u32) < 0x20 && !matches!(character, '\t' | '\n' | '\r' | '\u{0C}') {
            controls += 1;
        }
    }

    controls * 100 > characters * 5
}

fn analyze_line_endings(text: &str) -> (LineEnding, bool, bool) {
    let bytes = text.as_bytes();
    let mut crlf = 0;
    let mut lf = 0;
    let mut cr = 0;
    let mut index = 0;

    while index < bytes.len() {
        match bytes[index] {
            b'\r' if bytes.get(index + 1) == Some(&b'\n') => {
                crlf += 1;
                index += 2;
            }
            b'\r' => {
                cr += 1;
                index += 1;
            }
            b'\n' => {
                lf += 1;
                index += 1;
            }
            _ => index += 1,
        }
    }

    let line_ending = if crlf > 0 && crlf >= lf && crlf >= cr {
        LineEnding::Crlf
    } else if lf > 0 && lf >= cr {
        LineEnding::Lf
    } else if cr > 0 {
        LineEnding::Cr
    } else {
        LineEnding::Lf
    };

    let styles = usize::from(crlf > 0) + usize::from(lf > 0) + usize::from(cr > 0);
    let final_newline = text.ends_with('\n') || text.ends_with('\r');

    (line_ending, styles > 1, final_newline)
}

fn normalize_line_endings(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut characters = text.chars().peekable();

    while let Some(character) = characters.next() {
        if character == '\r' {
            if characters.peek() == Some(&'\n') {
                characters.next();
            }
            out.push('\n');
        } else {
            out.push(character);
        }
    }

    out
}

fn strip_optional_bom<'a>(bytes: &'a [u8], bom: &[u8]) -> &'a [u8] {
    bytes.strip_prefix(bom).unwrap_or(bytes)
}

fn unrepresentable_message(text: &str) -> String {
    for character in text.chars() {
        let mut buffer = [0u8; 4];
        let encoded = character.encode_utf8(&mut buffer);
        if WINDOWS_1252.encode(encoded).2 {
            return format!(
                "Windows-1252 cannot represent {:?} (U+{:04X}). Choose UTF-8 in the Encoding menu and save again.",
                character, character as u32
            );
        }
    }

    "Windows-1252 cannot represent some characters. Choose UTF-8 in the Encoding menu and save again."
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(bytes: &[u8]) -> TextDocument {
        decode(bytes).unwrap()
    }

    #[test]
    fn decodes_plain_utf8_and_keeps_metadata() {
        let document = doc(b"first\nsecond\n");
        assert_eq!(document.text, "first\nsecond\n");
        assert_eq!(document.encoding, TextEncoding::Utf8);
        assert_eq!(document.line_ending, LineEnding::Lf);
        assert!(!document.bom);
        assert!(!document.mixed_line_endings);
        assert!(document.final_newline);
        assert!(!document.lossy);
    }

    #[test]
    fn strips_a_utf8_bom() {
        let document = doc(b"\xEF\xBB\xBFhello\r\n");
        assert_eq!(document.text, "hello\n");
        assert_eq!(document.encoding, TextEncoding::Utf8Bom);
        assert!(document.bom);
        assert_eq!(document.line_ending, LineEnding::Crlf);
    }

    #[test]
    fn decodes_utf16_with_a_bom() {
        let mut le = UTF16LE_BOM.to_vec();
        for unit in "hello\r\n".encode_utf16() {
            le.extend_from_slice(&unit.to_le_bytes());
        }
        let document = doc(&le);
        assert_eq!(document.text, "hello\n");
        assert_eq!(document.encoding, TextEncoding::Utf16Le);
        assert_eq!(document.line_ending, LineEnding::Crlf);

        let mut be = UTF16BE_BOM.to_vec();
        for unit in "hello\r\n".encode_utf16() {
            be.extend_from_slice(&unit.to_be_bytes());
        }
        let document = doc(&be);
        assert_eq!(document.text, "hello\n");
        assert_eq!(document.encoding, TextEncoding::Utf16Be);
    }

    #[test]
    fn guesses_utf16_without_a_bom() {
        let mut le = Vec::new();
        for unit in "plain ascii\n".encode_utf16() {
            le.extend_from_slice(&unit.to_le_bytes());
        }
        let document = doc(&le);
        assert_eq!(document.text, "plain ascii\n");
        assert_eq!(document.encoding, TextEncoding::Utf16Le);
        assert!(!document.bom);

        let mut be = Vec::new();
        for unit in "plain ascii\n".encode_utf16() {
            be.extend_from_slice(&unit.to_be_bytes());
        }
        let document = doc(&be);
        assert_eq!(document.text, "plain ascii\n");
        assert_eq!(document.encoding, TextEncoding::Utf16Be);
    }

    #[test]
    fn falls_back_to_windows_1252() {
        let document = doc(b"caf\xe9\r\nsecond\r\n");
        assert_eq!(document.text, "café\nsecond\n");
        assert_eq!(document.encoding, TextEncoding::Windows1252);
        assert_eq!(document.line_ending, LineEnding::Crlf);
        assert!(!document.lossy);
    }

    #[test]
    fn reports_mixed_line_endings_and_the_dominant_style() {
        let document = doc(b"one\r\ntwo\nthree\r\nfour\r\n");
        assert_eq!(document.line_ending, LineEnding::Crlf);
        assert!(document.mixed_line_endings);
        assert_eq!(document.text, "one\ntwo\nthree\nfour\n");
    }

    #[test]
    fn detects_a_missing_final_newline() {
        let document = doc(b"no newline");
        assert!(!document.final_newline);
    }

    #[test]
    fn rejects_binary_bytes() {
        assert!(matches!(
            decode(&[0x00, 0x01, 0x02]),
            Err(DecodeError::Binary)
        ));
        // A BOM still identifies the file, even if the payload is malformed.
        assert!(decode(&[0xFF, 0xFE, 0x00]).is_ok());
    }

    #[test]
    fn round_trips_every_encoding_and_line_ending() {
        let text = "first\nsecond ✓\n";

        for encoding in [
            TextEncoding::Utf8,
            TextEncoding::Utf8Bom,
            TextEncoding::Utf16Le,
            TextEncoding::Utf16Be,
        ] {
            for line_ending in [LineEnding::Lf, LineEnding::Crlf, LineEnding::Cr] {
                let bytes = encode(text, encoding, line_ending).unwrap();
                let document = decode(&bytes).unwrap();
                assert_eq!(document.text, text, "{encoding:?} {line_ending:?}");
                assert_eq!(document.encoding, encoding);
                assert_eq!(document.line_ending, line_ending);
                assert_eq!(document.bom, encoding.uses_bom());
                assert!(document.final_newline);
                assert!(!document.lossy);
            }
        }
    }

    #[test]
    fn round_trips_windows_1252() {
        let text = "café\nnaïve\n";
        let bytes = encode(text, TextEncoding::Windows1252, LineEnding::Crlf).unwrap();
        assert_eq!(bytes, b"caf\xe9\r\nna\xefve\r\n");

        let document = decode(&bytes).unwrap();
        assert_eq!(document.text, text);
        assert_eq!(document.encoding, TextEncoding::Windows1252);
        assert_eq!(document.line_ending, LineEnding::Crlf);
    }

    #[test]
    fn refuses_characters_windows_1252_cannot_represent() {
        let error = encode("price ✓ 10\n", TextEncoding::Windows1252, LineEnding::Lf)
            .err()
            .unwrap();
        assert!(error.contains("Windows-1252 cannot represent"), "{error}");
        assert!(error.contains("U+2713"), "{error}");
        assert!(error.contains("UTF-8"), "{error}");
    }

    #[test]
    fn forced_decoding_uses_the_requested_encoding() {
        let bytes = b"caf\xe9\n";
        let document = decode_as(bytes, TextEncoding::Windows1252);
        assert_eq!(document.text, "café\n");

        let document = decode_as(b"\xEF\xBB\xBFhello\n", TextEncoding::Utf8);
        assert_eq!(document.text, "hello\n");
        assert!(!document.bom);
    }

    #[test]
    fn decoding_is_lossy_when_utf8_is_malformed() {
        let document = doc(b"\xEF\xBB\xBFok \xFF\n");
        assert!(document.lossy);
        assert_eq!(document.encoding, TextEncoding::Utf8Bom);

        // The explicit "Save as UTF-8" path writes the replacement character.
        let bytes = encode(&document.text, TextEncoding::Utf8, document.line_ending).unwrap();
        assert_eq!(bytes, "ok \u{FFFD}\n".as_bytes());
    }
}
