//! Minimal Win32 dialogs.
//!
//! The setup program is built as a GUI binary so double-clicking it does not
//! flash a console window. That means a failure with no dialog would be
//! completely silent, so errors and results are surfaced through MessageBox.
//! When it is launched from a terminal the console is inherited and plain text
//! output is used instead.

use std::ffi::c_void;
use std::ptr;

pub const ERROR: u32 = 0x0000_0010;
pub const INFORMATION: u32 = 0x0000_0040;

#[link(name = "user32")]
extern "system" {
    fn MessageBoxW(window: *mut c_void, text: *const u16, caption: *const u16, flags: u32) -> i32;
    fn GetConsoleWindow() -> *mut c_void;
}

/// True when a console is attached, which is the case when the program is run
/// from cmd, PowerShell, or another installer rather than double-clicked.
pub fn has_console() -> bool {
    // SAFETY: returns a borrowed handle to this process's console, or null.
    unsafe { !GetConsoleWindow().is_null() }
}

pub fn message(text: &str, kind: u32) {
    let text = wide(text);
    let caption = wide("NookSuite Helper");

    // SAFETY: both pointers are null-terminated UTF-16 buffers that outlive the
    // call; MessageBoxW only reads them.
    unsafe {
        MessageBoxW(
            ptr::null_mut(),
            text.as_ptr(),
            caption.as_ptr(),
            kind,
        );
    }
}

/// Show a dialog only when there is no terminal to read output from.
pub fn show_if_headless(text: &str, kind: u32) {
    if !has_console() {
        message(text, kind);
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}
