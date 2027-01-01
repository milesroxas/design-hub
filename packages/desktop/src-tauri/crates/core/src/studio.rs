//! The chats that belong to no project: those the person starts before they pick one, and what a
//! studio page's button asks for that has no folder yet, such as a new client or a project this
//! Mac never had. They run in a folder of the app's own. It is no project: it has no hub, no
//! prototypes, and is not in the project list. Claude there reads which projects this Mac has
//! and moves the person to one ([`Loose`]).

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Map, Value, json};

use crate::mcp::{Tools, text_result, unknown_tool};
use crate::project::{Known, check, known, npm_version, project_id, prototypes, real, state_dir};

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
        studio: None,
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

/// Where Claude moves the person: a project, and what its new chat starts with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Switch {
    pub folder: String,
    /// The first message there. None only opens the project.
    pub message: Option<String>,
}

type Move = Box<dyn Fn(Switch) -> Result<(), String> + Send + Sync>;

/// What Claude in a chat of no project can do in the app.
pub struct Loose {
    home: PathBuf,
    go: Move,
}

/// What the agent knows before its first step in a chat of no project.
const INSTRUCTIONS: &str = "The Design Hub app, in a chat that belongs to no project. `projects` lists the Design Hub projects on this Mac. To answer a question about one, read its files by its folder. Work in a project belongs in that project's own chat: before you change anything in one, and once a project the person wants to work in is made, cloned or downloaded, call `switch_project`. Do it without asking when it is clear which project they mean, and ask when two fit. The app then installs the project, starts its dev server and opens it, so do none of that yourself, and never tell the person to open a folder, an address or a new session. For a new project or a new client, use the miles-design-hub skill; if it is not installed, install it first: npx skills add milesroxas/design-hub --skill miles-design-hub -g -y. For a studio's project that is not on this Mac, run npx -y @milesroxas/design-hub@latest work --studio <address> --client <client> --project <project>. For a repo, ask where to clone it unless the person said. One that is no Design Hub project cannot open in the app: say so, and offer to make a Design Hub project for that work. Never make a project in the folder this chat runs in.";

/// What the agent is told once the move is set.
const MOVES: &str = "The app moves the person there when this turn ends, and what you passed on is sent there as a new chat's first message. End your turn now with one short sentence that says which project you are opening.";

impl Loose {
    pub fn new(
        home: &Path,
        go: impl Fn(Switch) -> Result<(), String> + Send + Sync + 'static,
    ) -> Loose {
        Loose {
            home: home.to_path_buf(),
            go: Box::new(go),
        }
    }

    fn projects(&self) -> Value {
        let one = |k: Known| {
            let all = prototypes(Path::new(&k.folder)).into_iter();
            let all = all.map(|p| json!({"slug": p.slug, "title": p.title}));
            json!({
                "name": k.label,
                "client": k.client,
                "folder": k.folder,
                "prototypes": all.collect::<Vec<_>>(),
            })
        };
        known(&self.home).into_iter().map(one).collect()
    }

    fn switch(&self, args: &Value) -> Result<(), String> {
        let folder = args["folder"].as_str().map(Path::new);
        let folder = folder
            .filter(|f| f.is_absolute())
            .ok_or("Give the project's folder as a full path.")?;
        check(folder)?;
        let message = args["message"].as_str().map(str::trim);
        (self.go)(Switch {
            folder: real(folder).to_string_lossy().into_owned(),
            message: message.filter(|m| !m.is_empty()).map(str::to_string),
        })
    }
}

impl Tools for Loose {
    fn instructions(&self) -> String {
        INSTRUCTIONS.into()
    }

    fn tools(&self) -> Value {
        json!([
            {
                "name": "projects",
                "description": "The Design Hub projects on this Mac: each one's name, client, folder and prototypes.",
                "inputSchema": {"type": "object", "properties": {}, "additionalProperties": false},
                "annotations": {"readOnlyHint": true}
            },
            {
                "name": "switch_project",
                "description": "Move the person to a project, where a new chat carries on with the work. Make it your last step.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "folder": {"type": "string", "description": "The project's folder, as a full path. It may be one that `projects` does not list yet."},
                        "message": {"type": "string", "description": "What is to be done there, as the person's own request: their words where you can, and what was decided or found here that the work needs, since the new chat knows nothing of this one. It is sent as that chat's first message. Leave it out when they only want to open the project."}
                    },
                    "required": ["folder"],
                    "additionalProperties": false
                }
            }
        ])
    }

    fn call(&self, params: &Value) -> Result<Value, (i64, String)> {
        match params["name"].as_str() {
            Some("projects") => {
                let all = serde_json::to_string_pretty(&self.projects()).unwrap_or_default();
                Ok(text_result(all, false))
            }
            Some("switch_project") => Ok(match self.switch(&params["arguments"]) {
                Ok(()) => text_result(MOVES.into(), false),
                Err(why) => text_result(why, true),
            }),
            _ => Err(unknown_tool(params)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::answer;
    use crate::project::remember;
    use std::sync::{Arc, Mutex};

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
    fn claude_sees_the_projects_and_moves_the_person_only_to_one() {
        let home = home("switch");
        let site = home.join("clients/acme/site");
        std::fs::create_dir_all(site.join("prototypes/home")).unwrap();
        let package = r#"{"dependencies":{"@milesroxas/design-hub":"1"}}"#;
        std::fs::write(site.join("package.json"), package).unwrap();
        std::fs::write(
            site.join("prototypes/home/README.md"),
            "---\ntitle: Home\n---\n",
        )
        .unwrap();
        remember(&home, &site, 1).unwrap();
        let moved: Arc<Mutex<Vec<Switch>>> = Arc::default();
        let to = moved.clone();
        let loose = Loose::new(&home, move |s| {
            to.lock().unwrap().push(s);
            Ok(())
        });
        let ask = |name: &str, args: Value| {
            let params = json!({"name": name, "arguments": args});
            let call = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": params});
            answer(&call, &loose).unwrap()["result"].clone()
        };
        let listed = ask("projects", json!({}));
        let listed = listed["content"][0]["text"].as_str().unwrap().to_string();
        let listed: Value = serde_json::from_str(&listed).unwrap();
        assert_eq!(listed[0]["client"], "Acme");
        assert_eq!(listed[0]["folder"], json!(site));
        assert_eq!(listed[0]["prototypes"][0]["slug"], "home");

        for folder in [
            json!("site"),
            json!(home),
            json!(home.join("gone")),
            Value::Null,
        ] {
            assert_eq!(
                ask("switch_project", json!({"folder": folder}))["isError"],
                true
            );
        }
        assert!(moved.lock().unwrap().is_empty());
        for message in ["Make the title smaller.", " "] {
            let said = ask(
                "switch_project",
                json!({"folder": site, "message": message}),
            );
            assert_eq!(said["isError"], false);
        }
        let folder = real(&site).to_string_lossy().into_owned();
        let to = |message: Option<&str>| Switch {
            folder: folder.clone(),
            message: message.map(str::to_string),
        };
        assert_eq!(
            *moved.lock().unwrap(),
            [to(Some("Make the title smaller.")), to(None)]
        );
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
