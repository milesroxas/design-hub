//! The environment the app's helpers run in. An app started from Finder gets a bare PATH, so
//! the login shell's is read once; and the app may itself be started from inside Claude Code
//! or a harness, whose variables must never reach the project's own Claude or dev server.

use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// How long the login shell has to print its PATH.
const SHELL_WAIT: Duration = Duration::from_secs(8);

/// The PATH and home folder every helper is started with.
#[derive(Debug, Clone)]
pub struct Env {
    pub path: OsString,
    pub home: PathBuf,
}

/// Variables a child never inherits: Claude Code's own (a nested Claude reads them as its
/// parent's), and a harness's port, which would move the project's dev server off its own.
fn stripped(name: &str) -> bool {
    (name.starts_with("CLAUDE") && name != "CLAUDE_CONFIG_DIR")
        || name.starts_with("T3CODE_")
        || name == "DESIGN_HUB_PORT"
        || name == "CONDUCTOR_PORT"
        || name == "DESIGN_HUB_ROOT"
}

impl Env {
    /// This Mac's: the login shell's PATH, else the app's own with the usual places added.
    pub fn read() -> Env {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_default();
        let own = std::env::var_os("PATH").unwrap_or_default();
        let path = login_path().unwrap_or_else(|| with_usual(&own, &home));
        Env { path, home }
    }

    /// `program` with this environment, none of the stripped variables, and no terminal.
    pub fn command(&self, program: impl AsRef<std::ffi::OsStr>) -> Command {
        let mut cmd = Command::new(program);
        for (name, _) in std::env::vars_os() {
            if name.to_str().is_some_and(stripped) {
                cmd.env_remove(name);
            }
        }
        cmd.env("PATH", &self.path).stdin(Stdio::null());
        cmd
    }

    /// Where `program` is on this PATH.
    pub fn find(&self, program: &str) -> Option<PathBuf> {
        std::env::split_paths(&self.path)
            .map(|dir| dir.join(program))
            .find(|p| p.is_file())
    }
}

/// The app's own PATH with the places Node, pnpm and Claude Code are usually installed.
fn with_usual(own: &OsString, home: &Path) -> OsString {
    let mut dirs: Vec<PathBuf> = std::env::split_paths(own).collect();
    for extra in [
        home.join(".local/bin"),
        home.join("Library/pnpm"),
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
    ] {
        if !dirs.contains(&extra) {
            dirs.push(extra);
        }
    }
    std::env::join_paths(dirs).unwrap_or_else(|_| own.clone())
}

/// The PATH the person's login shell sets, read between two marks so whatever the shell's
/// own start-up prints is left out.
fn login_path() -> Option<OsString> {
    let shell = std::env::var_os("SHELL").filter(|s| !s.is_empty())?;
    let mut child = Command::new(shell)
        .args(["-ilc", "printf '__DH_PATH__%s__DH_END__' \"$PATH\""])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut out = child.stdout.take()?;
    let read = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = out.read_to_string(&mut s);
        s
    });
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < SHELL_WAIT => {
                std::thread::sleep(Duration::from_millis(30))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    marked_path(&read.join().ok()?).map(OsString::from)
}

/// The PATH between the marks, if the shell printed one.
fn marked_path(out: &str) -> Option<String> {
    let (_, rest) = out.split_once("__DH_PATH__")?;
    let (path, _) = rest.split_once("__DH_END__")?;
    (!path.trim().is_empty()).then(|| path.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_path_is_read_between_its_marks() {
        assert_eq!(
            marked_path("Welcome!\n__DH_PATH__/a/bin:/b/bin__DH_END__").as_deref(),
            Some("/a/bin:/b/bin")
        );
        assert_eq!(marked_path("__DH_PATH____DH_END__"), None);
        assert_eq!(marked_path("no marks"), None);
    }

    #[test]
    fn a_child_never_gets_claude_codes_or_a_harnesss_variables() {
        for name in [
            "CLAUDECODE",
            "CLAUDE_CODE_ENTRYPOINT",
            "CLAUDE_PID",
            "T3CODE_WORKTREE_PATH",
            "DESIGN_HUB_PORT",
            "CONDUCTOR_PORT",
        ] {
            assert!(stripped(name), "{name}");
        }
        for name in ["CLAUDE_CONFIG_DIR", "PATH", "HOME", "ANTHROPIC_API_KEY"] {
            assert!(!stripped(name), "{name}");
        }
    }

    #[test]
    fn the_usual_places_are_added_once() {
        let home = Path::new("/Users/ana");
        let got = with_usual(&OsString::from("/usr/bin:/opt/homebrew/bin"), home);
        let dirs: Vec<PathBuf> = std::env::split_paths(&got).collect();
        assert_eq!(dirs[0], PathBuf::from("/usr/bin"));
        assert_eq!(
            dirs.iter()
                .filter(|d| *d == Path::new("/opt/homebrew/bin"))
                .count(),
            1
        );
        assert!(dirs.contains(&home.join(".local/bin")));
    }

    #[test]
    fn programs_are_found_on_the_path() {
        let env = Env {
            path: OsString::from("/nonexistent:/bin"),
            home: PathBuf::new(),
        };
        assert_eq!(env.find("sh"), Some(PathBuf::from("/bin/sh")));
        assert_eq!(env.find("design-hub-no-such-program"), None);
    }
}
