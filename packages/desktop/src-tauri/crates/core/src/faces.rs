//! A small picture of each prototype, for the window's lists: the project's own `design-hub
//! screenshot` draws it while the project is open, and it is kept in
//! `~/.design-hub/desktop/faces/<project id>/<slug>.png` for when the project is not.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use crate::env::Env;
use crate::items::now_ms;
use crate::made::small;
use crate::project::{self, Shot, project_id, state_dir};

/// The window a prototype is drawn in.
const WIDTH: i64 = 1280;
const HEIGHT: i64 = 800;
/// A picture's longer side: sharp on the largest card of a Retina screen.
const SIDE: &str = "800";

fn dir(home: &Path, folder: &Path) -> PathBuf {
    state_dir(home).join("faces").join(project_id(folder))
}

/// The prototype's picture and when it was drawn, in ms since the epoch.
pub fn of(home: &Path, folder: &Path, slug: &str) -> Option<(String, i64)> {
    let file = dir(home, folder).join(format!("{slug}.png"));
    let drawn = std::fs::metadata(&file).ok()?.modified().ok()?;
    let at = drawn.duration_since(SystemTime::UNIX_EPOCH).ok()?;
    Some((file.to_string_lossy().into_owned(), at.as_millis() as i64))
}

/// When anything in `dir` last changed.
fn changed(dir: &Path) -> Option<SystemTime> {
    let mut last = None;
    for file in std::fs::read_dir(dir).ok()?.filter_map(Result::ok) {
        let Ok(meta) = file.metadata() else { continue };
        let at = match meta.is_dir() {
            true => changed(&file.path()),
            false => meta.modified().ok(),
        };
        last = last.max(at);
    }
    last
}

/// How long one that could not be drawn is left alone, unless it changes first.
const AGAIN: Duration = Duration::from_secs(24 * 60 * 60);

/// The prototypes with no picture as new as they are.
pub fn stale(home: &Path, folder: &Path) -> Vec<String> {
    let dir = dir(home, folder);
    let when = |name: String| std::fs::metadata(dir.join(name)).ok()?.modified().ok();
    project::prototypes(folder)
        .into_iter()
        .map(|p| p.slug)
        .filter(|slug| {
            let failed = when(format!("{slug}.none"))
                .filter(|at| at.elapsed().is_ok_and(|since| since < AGAIN));
            let tried = when(format!("{slug}.png")).max(failed);
            tried.is_none() || tried < changed(&folder.join("prototypes").join(slug))
        })
        .collect()
}

/// Draw the prototype's picture. The project's dev server, on `port`, has to run.
pub fn draw(env: &Env, folder: &Path, port: u16, slug: &str) -> Result<(), String> {
    let dir = dir(&env.home, folder);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let none = dir.join(format!("{slug}.none"));
    let drawn = project::screenshot(
        env,
        folder,
        &Shot {
            prototype: slug.to_string(),
            variant: None,
            path: String::new(),
            width: WIDTH,
            height: HEIGHT,
            full: false,
            scale: 1,
            dials: serde_json::Value::Null,
            named: None,
        },
    )
    .and_then(|taken| {
        let whole = dir.join(format!("{slug}.{}.whole", now_ms()));
        let part = whole.with_extension("part");
        std::fs::write(&whole, taken.png).map_err(|e| e.to_string())?;
        let made = small(&whole, &part, SIDE).ok_or("The picture could not be made small.");
        let _ = std::fs::remove_file(&whole);
        // Whole or not at all: the window may be reading the last one.
        std::fs::rename(made?, dir.join(format!("{slug}.png"))).map_err(|e| e.to_string())
    });
    match &drawn {
        Ok(()) => std::fs::remove_file(none).unwrap_or_default(),
        // One whose server went away meanwhile is not at fault.
        Err(_) if project::lives(port) => std::fs::write(none, "").unwrap_or_default(),
        Err(_) => {}
    }
    drawn
}

/// The project left the list, and its pictures go with it.
pub fn forget(home: &Path, folder: &Path) {
    let _ = std::fs::remove_dir_all(dir(home, folder));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_picture_is_drawn_again_only_once_its_prototype_changed() {
        let home = std::env::temp_dir().join(format!("dh-faces-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let folder = home.join("project");
        let proto = folder.join("prototypes/list");
        std::fs::create_dir_all(proto.join("parts")).unwrap();
        std::fs::write(proto.join("README.md"), "---\ntitle: List\n---\n").unwrap();
        assert_eq!(stale(&home, &folder), ["list"]);
        assert_eq!(of(&home, &folder, "list"), None);

        let faces = dir(&home, &folder);
        std::fs::create_dir_all(&faces).unwrap();
        let wait = || std::thread::sleep(Duration::from_millis(15));
        for kept in ["list.png", "list.none"] {
            wait();
            std::fs::write(faces.join(kept), "").unwrap();
            assert!(stale(&home, &folder).is_empty(), "{kept}");
            wait();
            // A file however deep in it counts.
            std::fs::write(proto.join("parts/row.css"), kept).unwrap();
            assert_eq!(stale(&home, &folder), ["list"], "{kept}");
        }
        assert!(of(&home, &folder, "list").is_some());
        forget(&home, &folder);
        assert_eq!(of(&home, &folder, "list"), None);
        assert!(proto.is_dir());
        let _ = std::fs::remove_dir_all(home);
    }
}
