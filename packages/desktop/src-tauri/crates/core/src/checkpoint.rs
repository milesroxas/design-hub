//! Checkpoints: the project's files as they were before each turn, kept as commits under
//! `refs/design-hub/checkpoints/<chat>/<turn>` in the project's own git repo, and the revert
//! that brings them back. T3 Code's design. The person's branch, index and history are never
//! touched: a checkpoint is made through an index of its own, and nothing is ever checked out
//! into theirs.
//!
//! A revert first checks it can finish (the checkpoint is there, every file it would write is
//! in a folder it may write to) and takes a checkpoint of the files as they are; only then
//! does it write. One that fails midway puts back what it changed.

use std::collections::BTreeSet;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// The ref a chat's checkpoint before `turn` is kept under.
pub fn ref_name(chat: &str, turn: i64) -> String {
    format!("refs/design-hub/checkpoints/{}/{turn}", safe(chat))
}

/// The ref that holds the files as they were just before the chat's last revert.
pub fn undo_ref(chat: &str) -> String {
    format!("refs/design-hub/checkpoints/{}/before-revert", safe(chat))
}

/// A chat id as a ref name: letters, digits, `-` and `_` only.
fn safe(chat: &str) -> String {
    chat.chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect()
}

/// A git repo as the checkpoints see it: its top folder, its git folder, and the project's
/// folder inside it (`packages/app/`, or nothing when the project is the repo).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Repo {
    top: PathBuf,
    git_dir: PathBuf,
    prefix: String,
}

fn run(mut cmd: Command, input: Option<&[u8]>) -> Result<Vec<u8>, String> {
    cmd.stdin(if input.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    })
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("git did not start: {e}"))?;
    if let (Some(bytes), Some(mut stdin)) = (input, child.stdin.take()) {
        let _ = stdin.write_all(bytes);
    }
    let out = child.wait_with_output().map_err(|e| format!("git: {e}"))?;
    match out.status.success() {
        true => Ok(out.stdout),
        false => Err(String::from_utf8_lossy(&out.stderr).trim().to_string()),
    }
}

impl Repo {
    /// The repo `folder` is in, or none when it is in no repo.
    pub fn of(folder: &Path) -> Option<Repo> {
        let ask = |what: &str| {
            let mut cmd = Command::new("git");
            cmd.arg("-C").arg(folder).args(["rev-parse", what]);
            run(cmd, None).ok().map(|o| {
                String::from_utf8_lossy(&o)
                    .trim_end_matches('\n')
                    .to_string()
            })
        };
        let top = PathBuf::from(ask("--show-toplevel")?);
        let git_dir = PathBuf::from(ask("--absolute-git-dir")?);
        Some(Repo {
            top,
            git_dir,
            prefix: ask("--show-prefix")?,
        })
    }

    /// `git` at the repo's top, with an index of its own when `index` names one, as an author
    /// that needs no git identity of the person's.
    fn git(&self, index: Option<&Path>) -> Command {
        let mut cmd = Command::new("git");
        cmd.arg("-C")
            .arg(&self.top)
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_AUTHOR_NAME", "Design Hub")
            .env("GIT_AUTHOR_EMAIL", "design-hub@localhost")
            .env("GIT_COMMITTER_NAME", "Design Hub")
            .env("GIT_COMMITTER_EMAIL", "design-hub@localhost");
        if let Some(i) = index {
            cmd.env("GIT_INDEX_FILE", i);
        }
        cmd
    }

    fn text(&self, index: Option<&Path>, args: &[&str]) -> Result<String, String> {
        let mut cmd = self.git(index);
        cmd.args(args);
        run(cmd, None).map(|o| String::from_utf8_lossy(&o).trim().to_string())
    }

    /// The project's folder as a pathspec from the repo's top.
    fn spec(&self) -> &str {
        match self.prefix.as_str() {
            "" => ".",
            p => p,
        }
    }

    /// An index file of this process's own, gone when the guard drops.
    fn scratch_index(&self) -> ScratchIndex {
        let mut bytes = [0u8; 8];
        let _ = getrandom::fill(&mut bytes);
        let name: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        ScratchIndex(self.git_dir.join(format!("design-hub-index-{name}")))
    }

    /// The project's files as they are now, as a commit: every file git does not ignore.
    fn snapshot(&self, message: &str) -> Result<String, String> {
        let index = self.scratch_index();
        // From HEAD when there is one, so only what changed is read from disk.
        if self
            .text(None, &["rev-parse", "--verify", "-q", "HEAD^{tree}"])
            .is_ok()
        {
            self.text(Some(&index.0), &["read-tree", "HEAD"])?;
        }
        self.text(Some(&index.0), &["add", "-A", "--", self.spec()])?;
        let tree = self.text(Some(&index.0), &["write-tree"])?;
        self.text(None, &["commit-tree", &tree, "-m", message])
    }

    /// Keep the files as they are as the chat's checkpoint before `turn`.
    pub fn take(&self, chat: &str, turn: i64) -> Result<String, String> {
        let commit = self.snapshot(&format!("Design Hub: before turn {turn}"))?;
        self.text(None, &["update-ref", &ref_name(chat, turn), &commit])?;
        Ok(commit)
    }

    /// Whether the chat has a checkpoint before `turn`.
    pub fn has(&self, chat: &str, turn: i64) -> bool {
        let name = format!("{}^{{commit}}", ref_name(chat, turn));
        self.text(None, &["rev-parse", "--verify", "-q", &name])
            .is_ok()
    }

    /// The project's paths that differ between two commits: those `to` holds, and those only
    /// `from` holds.
    fn differ(&self, from: &str, to: &str) -> Result<(Vec<String>, Vec<String>), String> {
        let mut cmd = self.git(None);
        cmd.args([
            "diff",
            "--name-status",
            "--no-renames",
            "-z",
            from,
            to,
            "--",
            self.spec(),
        ]);
        let out = run(cmd, None)?;
        let mut parts = out.split(|b| *b == 0).filter(|p| !p.is_empty());
        let (mut held, mut gone) = (Vec::new(), Vec::new());
        while let (Some(status), Some(path)) = (parts.next(), parts.next()) {
            let path = String::from_utf8_lossy(path).into_owned();
            match status.first() {
                Some(b'D') => gone.push(path),
                _ => held.push(path),
            }
        }
        Ok((held, gone))
    }

    /// Make `paths` on disk what `commit` holds: written where it has them, removed where it
    /// does not.
    fn put(&self, commit: &str, held: &[String], gone: &[String]) -> Result<(), String> {
        if !held.is_empty() {
            let index = self.scratch_index();
            self.text(Some(&index.0), &["read-tree", commit])?;
            let mut cmd = self.git(Some(&index.0));
            cmd.args(["checkout-index", "-f", "-z", "--stdin"]);
            let list: Vec<u8> = held.iter().flat_map(|p| p.bytes().chain([0])).collect();
            run(cmd, Some(&list))?;
        }
        for path in gone {
            let file = self.top.join(path);
            match std::fs::remove_file(&file) {
                Ok(()) => self.prune(&file),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(format!("{path}: {e}")),
            }
        }
        Ok(())
    }

    /// Remove the folders a removed file left empty, never above the project's own.
    fn prune(&self, file: &Path) {
        let stop = self.top.join(&self.prefix);
        let mut dir = file.parent();
        while let Some(d) = dir {
            if d == stop || d == self.top || std::fs::remove_dir(d).is_err() {
                break;
            }
            dir = d.parent();
        }
    }

    /// Whether every path can be written or removed: the nearest folder that exists above it
    /// is one this person may write to.
    fn writable(&self, paths: &[String]) -> Result<(), String> {
        let mut dirs = BTreeSet::new();
        for path in paths {
            let mut dir = self.top.join(path);
            while dir.pop() {
                if dir.is_dir() {
                    dirs.insert(dir);
                    break;
                }
            }
        }
        for dir in dirs {
            let locked = std::fs::metadata(&dir)
                .map(|m| m.permissions().readonly())
                .unwrap_or(true);
            if locked {
                return Err(format!("{} cannot be written to", dir.display()));
            }
        }
        Ok(())
    }

    /// Bring the project's files back to the chat's checkpoint before `turn`. Answers how many
    /// files changed. An error means no file was changed.
    pub fn revert(&self, chat: &str, turn: i64) -> Result<usize, String> {
        let target = self
            .text(
                None,
                &[
                    "rev-parse",
                    "--verify",
                    "-q",
                    &format!("{}^{{commit}}", ref_name(chat, turn)),
                ],
            )
            .map_err(|_| format!("There is no checkpoint before turn {turn}."))?;
        // The files as they are: what the revert works from, and what it puts back if it fails.
        let now = self.snapshot("Design Hub: before a revert")?;
        let (held, gone) = self.differ(&now, &target)?;
        let all: Vec<String> = held.iter().chain(&gone).cloned().collect();
        self.writable(&all)?;
        self.text(None, &["update-ref", &undo_ref(chat), &now])?;
        if let Err(why) = self.put(&target, &held, &gone) {
            // Back to how it was: what `now` holds of these paths, and none of the rest.
            let (back, extra) = self.differ(&target, &now).unwrap_or_default();
            let undone = self.put(&now, &back, &extra);
            return Err(match undone {
                Ok(()) => format!("The revert could not finish, so no file was changed: {why}"),
                Err(e) => format!(
                    "The revert stopped midway ({why}) and could not put every file back ({e}). The files as they were are kept at {}.",
                    undo_ref(chat)
                ),
            });
        }
        Ok(all.len())
    }

    /// Forget the chat's checkpoints from `turn` on: those turns are gone from the chat.
    pub fn forget_from(&self, chat: &str, turn: i64) {
        let under = format!("refs/design-hub/checkpoints/{}/", safe(chat));
        let Ok(refs) = self.text(None, &["for-each-ref", "--format=%(refname)", &under]) else {
            return;
        };
        for name in refs.lines() {
            let n = name.rsplit('/').next().and_then(|n| n.parse::<i64>().ok());
            if n.is_some_and(|n| n >= turn) {
                let _ = self.text(None, &["update-ref", "-d", name]);
            }
        }
    }
}

struct ScratchIndex(PathBuf);

impl Drop for ScratchIndex {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
        let _ = std::fs::remove_file(self.0.with_extension("lock"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sh(dir: &Path, line: &str) -> String {
        let out = Command::new("sh")
            .arg("-c")
            .arg(line)
            .current_dir(dir)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{line}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// A repo with one commit: three files, one of them ignored.
    fn repo(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dh-checkpoint-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("kit")).unwrap();
        std::fs::write(dir.join("a.txt"), "a1\n").unwrap();
        std::fs::write(dir.join("kit/b.css"), "b1\n").unwrap();
        std::fs::write(dir.join("kit/c.css"), "c1\n").unwrap();
        std::fs::write(dir.join(".gitignore"), ".env\n").unwrap();
        std::fs::write(dir.join(".env"), "PORT=1\n").unwrap();
        sh(
            &dir,
            "git init -q -b main . && git add -A && git -c user.name=t -c user.email=t@t commit -q -m first",
        );
        // The folder as git names it, whatever links lead to it.
        PathBuf::from(sh(&dir, "git rev-parse --show-toplevel"))
    }

    fn read(dir: &Path, file: &str) -> Option<String> {
        std::fs::read_to_string(dir.join(file)).ok()
    }

    #[test]
    fn a_revert_restores_three_files_exactly_and_leaves_the_persons_git_alone() {
        let dir = repo("three");
        let r = Repo::of(&dir).unwrap();
        // The person's own work before the turn: one staged change, one not.
        std::fs::write(dir.join("a.txt"), "a2 mine\n").unwrap();
        sh(&dir, "git add a.txt");
        let head = sh(&dir, "git rev-parse HEAD");
        let staged = sh(&dir, "git diff --cached --name-only");
        r.take("chat", 1).unwrap();
        assert!(r.has("chat", 1) && !r.has("chat", 2));

        // The turn: edits one file, deletes one, adds one in a new folder, and writes .env.
        std::fs::write(dir.join("a.txt"), "a3 turn\n").unwrap();
        std::fs::remove_file(dir.join("kit/c.css")).unwrap();
        std::fs::create_dir_all(dir.join("new/deep")).unwrap();
        std::fs::write(dir.join("new/deep/d.txt"), "d\n").unwrap();
        std::fs::write(dir.join(".env"), "PORT=2\n").unwrap();

        assert_eq!(r.revert("chat", 1), Ok(3));
        assert_eq!(read(&dir, "a.txt").as_deref(), Some("a2 mine\n"));
        assert_eq!(read(&dir, "kit/c.css").as_deref(), Some("c1\n"));
        assert_eq!(read(&dir, "kit/b.css").as_deref(), Some("b1\n"));
        assert!(
            !dir.join("new").exists(),
            "the folders the turn made are gone with its file"
        );
        assert_eq!(
            read(&dir, ".env").as_deref(),
            Some("PORT=2\n"),
            "an ignored file is never touched"
        );
        // Their branch, their index and their history are as they were.
        assert_eq!(sh(&dir, "git rev-parse HEAD"), head);
        assert_eq!(sh(&dir, "git diff --cached --name-only"), staged);
        assert_eq!(sh(&dir, "git branch --show-current"), "main");
        assert_eq!(sh(&dir, "git log --oneline | wc -l").trim(), "1");
        // What the revert undid is kept.
        assert_eq!(
            sh(&dir, &format!("git show {}:a.txt", undo_ref("chat"))),
            "a3 turn"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_revert_with_no_checkpoint_changes_nothing() {
        let dir = repo("none");
        let r = Repo::of(&dir).unwrap();
        std::fs::write(dir.join("a.txt"), "changed\n").unwrap();
        assert_eq!(
            r.revert("chat", 4),
            Err("There is no checkpoint before turn 4.".into())
        );
        assert_eq!(read(&dir, "a.txt").as_deref(), Some("changed\n"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_revert_that_cannot_finish_touches_no_file() {
        use std::os::unix::fs::PermissionsExt;
        let dir = repo("locked");
        let r = Repo::of(&dir).unwrap();
        r.take("chat", 1).unwrap();
        std::fs::write(dir.join("a.txt"), "a turn\n").unwrap();
        std::fs::write(dir.join("kit/b.css"), "b turn\n").unwrap();
        // The kit folder cannot be written to: the revert could change a.txt and not b.css.
        std::fs::set_permissions(dir.join("kit"), std::fs::Permissions::from_mode(0o555)).unwrap();
        let got = r.revert("chat", 1);
        std::fs::set_permissions(dir.join("kit"), std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(got.is_err(), "{got:?}");
        assert_eq!(read(&dir, "a.txt").as_deref(), Some("a turn\n"));
        assert_eq!(read(&dir, "kit/b.css").as_deref(), Some("b turn\n"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_project_inside_a_bigger_repo_keeps_and_restores_only_its_own_files() {
        let dir = repo("inside");
        let r = Repo::of(&dir.join("kit")).unwrap();
        r.take("chat", 1).unwrap();
        std::fs::write(dir.join("a.txt"), "outside the project\n").unwrap();
        std::fs::write(dir.join("kit/b.css"), "b turn\n").unwrap();
        assert_eq!(r.revert("chat", 1), Ok(1));
        assert_eq!(read(&dir, "kit/b.css").as_deref(), Some("b1\n"));
        assert_eq!(
            read(&dir, "a.txt").as_deref(),
            Some("outside the project\n")
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn later_checkpoints_are_forgotten_and_a_folder_in_no_repo_has_none() {
        let dir = repo("forget");
        let r = Repo::of(&dir).unwrap();
        for turn in 1..=3 {
            r.take("chat", turn).unwrap();
        }
        r.forget_from("chat", 2);
        assert!(r.has("chat", 1) && !r.has("chat", 2) && !r.has("chat", 3));
        assert_eq!(ref_name("a/b c", 2), "refs/design-hub/checkpoints/abc/2");
        let _ = std::fs::remove_dir_all(dir);
        let plain = std::env::temp_dir().join(format!("dh-no-repo-{}", std::process::id()));
        std::fs::create_dir_all(&plain).unwrap();
        // The temp folder may itself sit in a repo on some machines; only a folder with none is asserted.
        if Command::new("git")
            .arg("-C")
            .arg(&plain)
            .args(["rev-parse", "--git-dir"])
            .output()
            .is_ok_and(|o| !o.status.success())
        {
            assert_eq!(Repo::of(&plain), None);
        }
        let _ = std::fs::remove_dir_all(plain);
    }
}
