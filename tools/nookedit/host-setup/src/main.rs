#![cfg_attr(windows, windows_subsystem = "windows")]

//! Installs the NookSuite native messaging host.
//!
//! NookBin runs inside Chrome, which cannot read the folder NookEdit uses. The
//! helper is a small local process that Chrome starts on demand, and this
//! program puts it in the user's profile and tells Chrome and Edge where it is.
//!
//! Nothing here needs administrator rights, writes outside `HKCU` and
//! `%LOCALAPPDATA%`, or touches the document library.

#[cfg(windows)]
mod args;
#[cfg(windows)]
mod check;
#[cfg(windows)]
mod dialog;
#[cfg(windows)]
mod install;
#[cfg(windows)]
mod registry;

#[cfg(windows)]
use std::path::Path;

#[cfg(windows)]
use args::{Mode, Options};
#[cfg(windows)]
use install::SetupError;

#[cfg(windows)]
const OK: i32 = 0;
#[cfg(windows)]
const FAILED: i32 = 1;
#[cfg(windows)]
const USAGE: i32 = 2;
#[cfg(windows)]
const LOCKED: i32 = 3;

#[cfg(windows)]
fn main() {
    std::process::exit(run());
}

#[cfg(windows)]
fn run() -> i32 {
    let options = match args::parse(std::env::args().skip(1)) {
        Ok(options) => options,
        Err(message) => {
            say(None, &message);
            dialog::show_if_headless(&message, dialog::ERROR);
            return USAGE;
        }
    };
    let printer = Printer::new(&options);

    match options.mode {
        Mode::Help => {
            printer.line(args::USAGE);
            if !dialog::has_console() {
                dialog::message(args::USAGE, dialog::INFORMATION);
            }
            OK
        }
        Mode::Version => {
            let text = format!(
                "nooksuite-host-setup {}\nallowed origin chrome-extension://{}/",
                env!("CARGO_PKG_VERSION"),
                install::EXTENSION_ID
            );
            printer.line(&text);
            if !dialog::has_console() {
                dialog::message(&text, dialog::INFORMATION);
            }
            OK
        }
        _ => {
            let dir = match &options.dir {
                Some(dir) => dir.clone(),
                None => match install::default_install_dir() {
                    Ok(dir) => dir,
                    Err(error) => return fail(&options, &printer, &error),
                },
            };

            let outcome = match options.mode {
                Mode::Install => install_mode(&options, &printer, &dir),
                Mode::Uninstall => uninstall_mode(&options, &printer, &dir),
                Mode::Check => check_mode(&printer, &dir),
                Mode::Help | Mode::Version => Ok(()),
            };

            match outcome {
                Ok(()) => OK,
                Err(error) => fail(&options, &printer, &error),
            }
        }
    }
}

#[cfg(windows)]
fn install_mode(options: &Options, printer: &Printer, dir: &Path) -> Result<(), SetupError> {
    printer.line(&format!(
        "NookSuite Helper setup {}",
        env!("CARGO_PKG_VERSION")
    ));

    install::write_files(dir)?;
    printer.line(&format!("  files     {}", dir.display()));
    printer.line(&format!(
        "  origin    chrome-extension://{}/",
        install::EXTENSION_ID
    ));

    if options.skip_registry {
        printer.line("  browsers  skipped (--no-register)");
    } else {
        let browsers = registry::register(&install::manifest_path(dir))?;
        printer.line(&format!("  browsers  {}", browsers.join(", ")));
    }

    // Prove the thing we just wrote actually starts and talks. A failure here
    // is reported but does not undo the install: the panel shows its own
    // connection state, and a read-only library folder can fail this check
    // while still being a valid setup.
    match check::run(dir) {
        Ok(report) => {
            printer.line(&format!(
                "  helper    {} (protocol {})",
                report.host_version, report.protocol_version
            ));
            printer.line(&format!("  library   {}", report.library_root));

            if !options.silent {
                dialog::show_if_headless(
                    "The NookSuite Helper is installed.\n\n\
                     NookBin can now read and write your NookSuite folder.\n\
                     Reopen the NookBin panel to connect.",
                    dialog::INFORMATION,
                );
            }
        }
        Err(error) => {
            printer.line(&format!("  warning   self-check failed: {}", error.message()));
            if !options.silent {
                dialog::show_if_headless(
                    &format!(
                        "The helper was installed, but it did not pass its self-check.\n\n{}\n\n\
                         Open the NookBin panel to see the current state.",
                        error.message()
                    ),
                    dialog::ERROR,
                );
            }
        }
    }

    Ok(())
}

#[cfg(windows)]
fn uninstall_mode(options: &Options, printer: &Printer, dir: &Path) -> Result<(), SetupError> {
    if !options.skip_registry {
        let browsers = registry::unregister()?;
        printer.line(&format!("  browsers  {}", browsers.join(", ")));
    }

    install::remove_files(dir)?;
    printer.line("Removed the NookSuite Helper.");
    printer.line("Your document library was not touched.");

    if !options.silent {
        dialog::show_if_headless(
            "The NookSuite Helper was removed.\n\n\
             NookBin will use its own browser storage until the helper is installed again.\n\
             Your documents were not touched.",
            dialog::INFORMATION,
        );
    }

    Ok(())
}

#[cfg(windows)]
fn check_mode(printer: &Printer, dir: &Path) -> Result<(), SetupError> {
    let report = check::run(dir)?;

    printer.line(&format!(
        "Helper {} answers with protocol {}",
        report.host_version, report.protocol_version
    ));
    printer.line(&format!("  library   {}", report.library_root));

    if report.browsers.is_empty() {
        printer.line("  browsers  none registered - NookBin cannot connect yet");
    } else {
        printer.line(&format!("  browsers  {}", report.browsers.join(", ")));
    }

    Ok(())
}

#[cfg(windows)]
fn fail(options: &Options, printer: &Printer, error: &SetupError) -> i32 {
    let code = match error {
        SetupError::Locked(_) => LOCKED,
        SetupError::Failed(_) => FAILED,
    };

    printer.error(error.message());

    if !options.silent {
        dialog::show_if_headless(error.message(), dialog::ERROR);
    }

    code
}

#[cfg(windows)]
fn say(options: Option<&Options>, text: &str) {
    let silent = options.map(|options| options.silent).unwrap_or(false);
    if silent {
        return;
    }
    use std::io::Write;
    let _ = writeln!(std::io::stderr(), "{text}");
}

#[cfg(windows)]
struct Printer {
    /// Plain text only when a console can show it and the caller wants it.
    text: bool,
    silent: bool,
}

#[cfg(windows)]
impl Printer {
    fn new(options: &Options) -> Self {
        // Always attempt the write. When there is no console the handle is
        // invalid and the write fails harmlessly; the dialog is the fallback.
        Self {
            text: !options.silent,
            silent: options.silent,
        }
    }

    fn line(&self, text: &str) {
        if !self.text {
            return;
        }
        use std::io::Write;
        let _ = writeln!(std::io::stdout(), "{text}");
    }

    fn error(&self, text: &str) {
        if self.silent {
            return;
        }
        use std::io::Write;
        let _ = writeln!(std::io::stderr(), "{text}");
    }
}

#[cfg(not(windows))]
fn main() {
    eprintln!(
        "nooksuite-host-setup installs a Windows helper. \
         On other platforms, use tools/nookedit/host/scripts/install.mjs."
    );
    std::process::exit(1);
}
