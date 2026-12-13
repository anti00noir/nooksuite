//! Command-line parsing.
//!
//! Kept separate from the work so the accepted surface can be unit-tested
//! without touching the registry or the filesystem.

use std::path::PathBuf;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Mode {
    Install,
    Check,
    Uninstall,
    Help,
    Version,
}

#[derive(Debug, Eq, PartialEq)]
pub struct Options {
    pub mode: Mode,
    /// Suppress chatter and dialogs. The NSIS hook passes this.
    pub silent: bool,
    /// Override the install directory. Tests use it; users do not need it.
    pub dir: Option<PathBuf>,
    /// Skip the browser registrations, leaving only the files on disk.
    pub skip_registry: bool,
}

pub const USAGE: &str = "\
NookSuite Helper setup

Installs the native messaging host that lets the NookBin extension read and
write the same document library as NookEdit.

Usage:
  nooksuite-host-setup.exe                 install, then register Chrome and Edge
  nooksuite-host-setup.exe --check         verify the installed helper answers
  nooksuite-host-setup.exe --uninstall     remove the helper, keep the library
  nooksuite-host-setup.exe --version       print the setup version

Options:
  --silent          no dialogs and no normal output (used by installers)
  --dir <path>      install somewhere other than %LOCALAPPDATA%\\NookSuite\\host
  --no-register     write the files but skip the registry entries
  -h, --help        show this text

The helper lives in your own profile, needs no administrator rights, and makes
no network connections. Your documents stay in the library folder you chose.
";

pub fn parse<I>(args: I) -> Result<Options, String>
where
    I: IntoIterator<Item = String>,
{
    let mut options = Options {
        mode: Mode::Install,
        silent: false,
        dir: None,
        skip_registry: false,
    };
    let mut mode: Option<Mode> = None;
    let mut args = args.into_iter();

    while let Some(arg) = args.next() {
        let (flag, inline) = match arg.split_once('=') {
            Some((flag, value)) if flag.starts_with("--") => (flag.to_string(), Some(value.to_string())),
            _ => (arg.clone(), None),
        };

        // Only --dir takes a value, so --silent=yes is a mistake rather than a
        // flag that silently ignores the value.
        if inline.is_some() && flag != "--dir" {
            return Err(format!("{flag} does not take a value."));
        }

        match flag.as_str() {
            "--check" => set_mode(&mut mode, Mode::Check)?,
            "--uninstall" => set_mode(&mut mode, Mode::Uninstall)?,
            "--version" => set_mode(&mut mode, Mode::Version)?,
            "--help" | "-h" => set_mode(&mut mode, Mode::Help)?,
            "--silent" => options.silent = true,
            "--no-register" => options.skip_registry = true,
            "--dir" => {
                let value = match inline {
                    Some(value) => value,
                    None => args
                        .next()
                        .ok_or_else(|| "--dir needs a folder path.".to_string())?,
                };
                if value.trim().is_empty() {
                    return Err("--dir needs a folder path.".to_string());
                }
                options.dir = Some(PathBuf::from(value));
            }
            _ => return Err(format!("Unknown argument \"{arg}\".\n\n{USAGE}")),
        }
    }

    options.mode = mode.unwrap_or(Mode::Install);
    Ok(options)
}

fn set_mode(mode: &mut Option<Mode>, requested: Mode) -> Result<(), String> {
    match mode {
        Some(existing) if *existing != requested => {
            Err(format!("{existing:?} and {requested:?} cannot be combined."))
        }
        _ => {
            *mode = Some(requested);
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_args(args: &[&str]) -> Result<Options, String> {
        parse(args.iter().map(|value| value.to_string()))
    }

    #[test]
    fn install_is_the_default() {
        let options = parse_args(&[]).unwrap();
        assert_eq!(options.mode, Mode::Install);
        assert!(!options.silent);
        assert!(!options.skip_registry);
        assert!(options.dir.is_none());
    }

    #[test]
    fn reads_check_and_uninstall() {
        assert_eq!(parse_args(&["--check"]).unwrap().mode, Mode::Check);
        assert_eq!(parse_args(&["--uninstall"]).unwrap().mode, Mode::Uninstall);
    }

    #[test]
    fn accepts_a_directory_in_both_forms() {
        let spaced = parse_args(&["--dir", "C:\\temp\\host"]).unwrap();
        assert_eq!(spaced.dir, Some(PathBuf::from("C:\\temp\\host")));

        let inline = parse_args(&["--dir=C:\\temp\\host"]).unwrap();
        assert_eq!(inline.dir, Some(PathBuf::from("C:\\temp\\host")));
    }

    #[test]
    fn silent_and_no_register_are_independent() {
        let options = parse_args(&["--silent", "--no-register"]).unwrap();
        assert!(options.silent);
        assert!(options.skip_registry);
        assert_eq!(options.mode, Mode::Install);
    }

    #[test]
    fn rejects_conflicting_modes() {
        assert!(parse_args(&["--check", "--uninstall"]).is_err());
    }

    #[test]
    fn rejects_unknown_and_malformed_arguments() {
        assert!(parse_args(&["--verbose"]).is_err());
        assert!(parse_args(&["--dir"]).is_err());
        assert!(parse_args(&["--silent=yes"]).is_err());
        assert!(parse_args(&["--dir="]).is_err());
    }
}
