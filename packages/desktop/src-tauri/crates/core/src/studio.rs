//! The chats that belong to no project. A studio page's button asks for work that has no folder
//! yet, such as a new client or a project this Mac never had, so its chat runs in a folder of the
//! app's own. It is no project: it has no hub, no prototypes, and is not in the project list.

use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::project::{Known, project_id, real, state_dir};

/// Its name is what the window calls these chats' place.
const NAME: &str = "Studio";

/// The folder those chats run in, made when it is not there.
pub fn folder(home: &Path) -> Result<PathBuf, String> {
    let dir = state_dir(home).join(NAME);
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("The app could not make its Studio folder: {e}"))?;
    Ok(real(&dir))
}

/// The same as a place chats are in, beside the projects.
pub fn place(home: &Path) -> Known {
    let dir = real(&state_dir(home).join(NAME));
    Known {
        id: project_id(&dir),
        name: NAME.into(),
        folder: dir.to_string_lossy().into_owned(),
        client: None,
        label: NAME.into(),
        opened: 0,
    }
}

/// Whether `host` is a studio of this Mac's: one it joined, by the address it joined at, or one
/// whose own folder is here, its clients' addresses included. Both are in
/// `~/.design-hub/studios.json` (`scripts/lib/studios.ts` in the package). A request from any
/// other site is not taken.
pub fn knows(home: &Path, host: &str) -> bool {
    let read = |file: PathBuf| -> Value {
        std::fs::read_to_string(file)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    };
    let list = read(home.join(".design-hub").join("studios.json"));
    let all = |key: &str| list[key].as_object().cloned().unwrap_or_default();
    let joined = all("joined")
        .values()
        .any(|j| j["address"].as_str() == Some(host));
    joined
        || all("studios").values().any(|s| {
            let Some(dir) = s["dir"].as_str() else {
                return false;
            };
            let studio = read(Path::new(dir).join("studio.json"));
            studio["apex"]
                .as_str()
                .is_some_and(|apex| !apex.is_empty() && host.ends_with(&format!(".{apex}")))
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::known;

    fn home(name: &str) -> PathBuf {
        let home = std::env::temp_dir().join(format!("dh-studio-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(home.join(".design-hub")).unwrap();
        home
    }

    #[test]
    fn the_folder_is_the_place_and_no_project() {
        let home = home("folder");
        let dir = folder(&home).unwrap();
        assert!(dir.is_dir());
        assert_eq!(Path::new(&place(&home).folder), dir);
        assert!(known(&home).is_empty());
        std::fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_studio_is_known_once_joined_or_kept_here() {
        let home = home("knows");
        assert!(!knows(&home, "studio.north.test"));
        let own = home.join("south");
        std::fs::create_dir_all(&own).unwrap();
        std::fs::write(own.join("studio.json"), r#"{"apex":"south.test"}"#).unwrap();
        let list = serde_json::json!({
            "studios": {"south": {"dir": own}, "gone": {"dir": home.join("gone")}},
            "joined": {"id": {"address": "studio.north.test", "owner": null}},
        });
        std::fs::write(home.join(".design-hub/studios.json"), list.to_string()).unwrap();
        for host in ["studio.north.test", "studio.south.test", "acme.south.test"] {
            assert!(knows(&home, host), "{host}");
        }
        for host in [
            "acme.north.test",
            "south.test",
            "studio.evilsouth.test",
            "studio.south.test.evil.test",
            "studio.other.test",
            "",
        ] {
            assert!(!knows(&home, host), "{host}");
        }
        std::fs::remove_dir_all(&home).unwrap();
    }
}
