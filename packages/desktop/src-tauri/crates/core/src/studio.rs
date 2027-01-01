//! The chats that belong to no project. A studio page's button asks for work that has no folder
//! yet, such as a new client or a project this Mac never had, so its chat runs in a folder of the
//! app's own. It is no project: it has no hub, no prototypes, and is not in the project list.

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Map, Value};

use crate::project::{Known, npm_version, project_id, real, state_dir};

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
        link: None,
        version: None,
    }
}

fn read(file: &Path) -> Value {
    std::fs::read_to_string(file)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

/// The studios of this Mac (`~/.design-hub/studios.json`, `scripts/lib/studios.ts` in the
/// package): one part of the list, `studios` or `joined`.
fn listed(home: &Path, part: &str) -> Map<String, Value> {
    let list = read(&home.join(".design-hub").join("studios.json"));
    list[part].as_object().cloned().unwrap_or_default()
}

/// A studio this Mac works in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Studio {
    pub id: String,
    pub name: String,
    /// Its own page's address.
    pub host: String,
    /// Its folder is here, so this Mac can add clients to it and update it.
    pub owned: bool,
    /// The Design Hub in its folder, for one that is owned.
    pub version: Option<String>,
}

/// Every studio of this Mac's, by name: those whose folder is here, and those it joined.
pub fn all(home: &Path) -> Vec<Studio> {
    let mut out: Vec<Studio> = Vec::new();
    for entry in listed(home, "studios").values() {
        let Some(dir) = entry["dir"].as_str().map(Path::new) else {
            continue;
        };
        let studio = read(&dir.join("studio.json"));
        let said = |key: &str| studio[key].as_str().filter(|s| !s.is_empty());
        let (Some(id), Some(apex)) = (said("id"), said("apex")) else {
            continue;
        };
        out.push(Studio {
            id: id.into(),
            name: said("name").unwrap_or(apex).into(),
            host: format!("studio.{apex}"),
            owned: true,
            version: npm_version(dir),
        });
    }
    for (id, joined) in listed(home, "joined") {
        let Some(host) = joined["address"].as_str() else {
            continue;
        };
        if out.iter().any(|s| s.id == id) {
            continue;
        }
        out.push(Studio {
            id,
            // Nothing on this Mac has the name of a studio it only joined.
            name: host.strip_prefix("studio.").unwrap_or(host).into(),
            host: host.into(),
            owned: false,
            version: None,
        });
    }
    out.sort_by_key(|s| s.name.to_lowercase());
    out
}

/// Whether `host` is a studio of this Mac's: one it joined, by the address it joined at, or one
/// whose own folder is here, its clients' addresses included. Both are in
/// `~/.design-hub/studios.json` (`scripts/lib/studios.ts` in the package). A request from any
/// other site is not taken.
pub fn knows(home: &Path, host: &str) -> bool {
    let joined = listed(home, "joined")
        .values()
        .any(|j| j["address"].as_str() == Some(host));
    joined
        || listed(home, "studios").values().any(|s| {
            let Some(dir) = s["dir"].as_str() else {
                return false;
            };
            let studio = read(&Path::new(dir).join("studio.json"));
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
        let (north, south) = ("b".repeat(32), "a".repeat(32));
        std::fs::write(
            own.join("studio.json"),
            serde_json::json!({"id": south, "apex": "south.test", "name": "South"}).to_string(),
        )
        .unwrap();
        let mut list = list;
        list["joined"] = serde_json::json!({
            north.clone(): {"address": "studio.north.test", "owner": null},
            south.clone(): {"address": "studio.south.test", "owner": null},
        });
        std::fs::write(home.join(".design-hub/studios.json"), list.to_string()).unwrap();
        let found: Vec<_> = all(&home)
            .into_iter()
            .map(|s| (s.id, s.name, s.host, s.owned))
            .collect();
        assert_eq!(
            found,
            [
                (
                    north,
                    "north.test".into(),
                    "studio.north.test".into(),
                    false
                ),
                (south, "South".into(), "studio.south.test".into(), true),
            ],
            "one that is both here and joined is there once"
        );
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
