//! The files a turn's commands wrote for the person. `design-hub export` adds a line for each to
//! the file the turn's environment names (`core/desktop.ts` in the package), whatever ran it and
//! whatever became of its output, and the chat shows each as a card.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Deserialize;

use crate::items::{MadeFile, now_ms};

/// Names the list to a turn's commands: `MADE_ENV` in the package.
pub const MADE_ENV: &str = "DESIGN_HUB_MADE";
/// A card's small picture, on its longer side: sharp at the card's size on a Retina screen.
const FACE: &str = "480";

/// A line of the list.
#[derive(Deserialize)]
struct Line {
    file: PathBuf,
    width: Option<i64>,
    height: Option<i64>,
    pages: Option<i64>,
}

/// One turn's list, read as it grows.
pub struct List {
    path: PathBuf,
    /// The bytes read so far.
    read: usize,
}

impl List {
    /// An empty list at `path`.
    pub fn new(path: PathBuf) -> List {
        let _ = std::fs::remove_file(&path);
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        List { path, read: 0 }
    }

    /// The files added since the last look, each with its small picture in `faces`. A line still
    /// being written waits for the next look, and a file written twice is one card.
    pub fn more(&mut self, faces: &Path) -> Vec<MadeFile> {
        let bytes = std::fs::read(&self.path).unwrap_or_default();
        let new = bytes.get(self.read..).unwrap_or_default();
        let Some(end) = new.iter().rposition(|b| *b == b'\n') else {
            return vec![];
        };
        self.read += end + 1;
        let mut lines: Vec<Line> = vec![];
        for line in String::from_utf8_lossy(&new[..end]).lines() {
            if let Ok(line) = serde_json::from_str::<Line>(line) {
                lines.retain(|l| l.file != line.file);
                lines.push(line);
            }
        }
        lines
            .into_iter()
            .enumerate()
            .filter_map(|(n, line)| made(line, faces, n))
            .collect()
    }
}

impl Drop for List {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Whether the app opens `file` for the person: a picture or a document, never a program.
pub fn opens(file: &Path) -> bool {
    let kind = file.extension().and_then(|e| e.to_str()).unwrap_or("");
    file.is_file() && ["png", "pdf"].contains(&kind.to_ascii_lowercase().as_str())
}

fn made(line: Line, faces: &Path, n: usize) -> Option<MadeFile> {
    // Where it really is, so a link's name cannot pass for a picture.
    let file = std::fs::canonicalize(&line.file).ok()?;
    if !line.file.is_absolute() || !opens(&file) {
        return None;
    }
    let face = small(
        &file,
        &faces.join(format!("face-{}-{n}.png", now_ms())),
        FACE,
    );
    Some(MadeFile {
        name: file.file_name()?.to_string_lossy().into_owned(),
        file: file.to_string_lossy().into_owned(),
        face: face.map(|f| f.to_string_lossy().into_owned()),
        width: line.width,
        height: line.height,
        pages: line.pages,
    })
}

/// The file's small picture written to `out`, `side` pixels on its longer side, a document's of
/// its first page, by the Mac's own `sips`. None when it could not be drawn.
pub fn small(file: &Path, out: &Path, side: &str) -> Option<PathBuf> {
    std::fs::create_dir_all(out.parent()?).ok()?;
    Command::new("/usr/bin/sips")
        .args(["-s", "format", "png", "-Z", side])
        .arg(file)
        .arg("--out")
        .arg(out)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .ok()?;
    // It ends well for a file it could not read, too.
    out.is_file().then(|| out.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn a_list_is_read_as_it_grows_and_holds_only_files_the_app_opens() {
        let dir = std::env::temp_dir().join(format!("dh-made-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let dir = std::fs::canonicalize(dir).unwrap();
        let (list, faces) = (dir.join("list/made.jsonl"), dir.join("faces"));
        let mut made = List::new(list.clone());
        assert!(made.more(&faces).is_empty(), "nothing is written yet");

        let icon = include_bytes!("../../../icons/128x128.png");
        std::fs::write(dir.join("post one.png"), icon).unwrap();
        std::fs::write(dir.join("deck.pdf"), "not a document").unwrap();
        std::fs::write(dir.join("run.command"), "echo").unwrap();
        std::os::unix::fs::symlink(dir.join("run.command"), dir.join("link.png")).unwrap();
        let mut file = std::fs::File::create(&list).unwrap();
        let mut say = |text: String| file.write_all(text.as_bytes()).unwrap();
        let line = |name: &str, rest: &str| {
            format!("{{\"file\":\"{}\"{rest}}}\n", dir.join(name).display())
        };
        say(line("post one.png", ",\"width\":10,\"height\":10"));
        say(line("post one.png", ",\"width\":1080,\"height\":1350"));
        for name in ["run.command", "link.png", "gone.png"] {
            say(line(name, ""));
        }
        say("{\"file\":\"deck.pdf\"}\nnot json\n".into());
        let whole = line("deck.pdf", ",\"pages\":12");
        let (half, rest) = whole.split_at(10);
        say(half.into());

        let first = made.more(&faces);
        assert_eq!(first.len(), 1, "{first:?}");
        assert_eq!(first[0].name, "post one.png");
        assert_eq!((first[0].width, first[0].height), (Some(1080), Some(1350)));
        assert!(Path::new(first[0].face.as_ref().unwrap()).starts_with(&faces));
        assert!(made.more(&faces).is_empty());

        say(rest.into());
        let second = made.more(&faces);
        assert_eq!((second.len(), second[0].pages), (1, Some(12)));
        // A file with no picture of it still has its card.
        assert_eq!(second[0].face, None);
        drop(made);
        assert!(!list.exists());
        let _ = std::fs::remove_dir_all(dir);
    }
}
