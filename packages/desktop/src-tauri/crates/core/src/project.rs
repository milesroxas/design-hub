//! A Design Hub project on this Mac: which ones the app knows, what is in one, and its dev
//! server. The app never rebuilds the hub: it runs the project's own `design-hub dev` and
//! shows it, so what the person sees is the hub the project's own version serves.

use std::fs::File;
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::agent::turn::{STOP_GRACE, own_group, signal, tail};
use crate::env::Env;

/// The desktop API numbers this app works with (`core/desktop.ts` in the package): a project
/// below the range updates Design Hub first, one above it needs a newer app.
pub const DESKTOP_APIS: (i64, i64) = (3, 3);
/// Where a project's dev server answers its number.
const DESKTOP_PATH: &str = "/_dh/desktop";
/// Where it takes a hand edit.
const EDIT_PATH: &str = "/_dh/edit";
/// Where it does what a presentation's editor asks.
const DECK_PATH: &str = "/_dh/deck";
/// Where it takes what the app asks of a prototype's concepts.
const CONCEPTS_PATH: &str = "/_dh/concepts";
/// Where it does what the app asks of one prototype.
const PROTOTYPE_PATH: &str = "/_dh/prototype";
/// How long a hand edit may take.
const EDIT_WAIT: Duration = Duration::from_secs(10);
/// How long a prototype's status, or an answer of its studio, may take.
const PROTOTYPE_WAIT: Duration = Duration::from_secs(60);
/// How long the longest thing a presentation asks for may take: an export draws every slide, and
/// a share builds and uploads the project.
const DECK_WAIT: Duration = Duration::from_secs(15 * 60);
/// How long a dev server has to answer after it starts.
const START_WAIT: Duration = Duration::from_secs(90);
/// How long an install or a setup step may take.
const STEP_WAIT: Duration = Duration::from_secs(600);

/// `~/.design-hub/desktop`: the app's own state.
pub fn state_dir(home: &Path) -> PathBuf {
    home.join(".design-hub").join("desktop")
}

/// A folder as one name: its path with every character but a letter or digit turned into `-`.
/// The project's id: its chat's file and its checkpoints are named by it.
pub fn project_id(folder: &Path) -> String {
    folder
        .to_string_lossy()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

/// The folder as the system names it, whatever links lead to it.
pub fn real(folder: &Path) -> PathBuf {
    std::fs::canonicalize(folder).unwrap_or_else(|_| folder.to_path_buf())
}

/// A project the app can open.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Known {
    pub id: String,
    pub name: String,
    pub folder: String,
    /// The client it is for, in words, or none for a project of the person's own.
    pub client: Option<String>,
    /// What it is called beside its client's name.
    pub label: String,
    /// When the app last opened it, in ms since the epoch; 0 for one it never opened.
    pub opened: i64,
    /// Its place in a studio, or none for a project that is linked to none.
    pub link: Option<Link>,
    /// The id of the studio the person put it in, in the app alone. Its link comes first.
    pub studio: Option<String>,
    /// The Design Hub it has from npm, or none: not installed yet, or on a checkout of its own.
    pub version: Option<String>,
}

/// Where a project stands in its studio, by short names (`.design-hub/studio.json`, which
/// `design-hub project link` writes).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Link {
    /// The studio's id: two studios can share a name, and both can have an Internal.
    pub id: String,
    pub client: String,
    pub project: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Recent {
    folder: String,
    opened: i64,
    /// The person took it off the list. Kept, since the CLI's own record would bring it back.
    #[serde(default)]
    hidden: bool,
    /// The studio the person put it in ([`put_in_studio`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    studio: Option<String>,
}

fn recents_file(home: &Path) -> PathBuf {
    state_dir(home).join("projects.json")
}

fn read_recents(home: &Path) -> Vec<Recent> {
    std::fs::read_to_string(recents_file(home))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn write_recents(home: &Path, list: &[Recent]) -> Result<(), String> {
    let file = recents_file(home);
    std::fs::create_dir_all(state_dir(home)).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    std::fs::write(file, text + "\n").map_err(|e| e.to_string())
}

fn name_of(folder: &Path) -> String {
    folder
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| folder.to_string_lossy().into_owned())
}

/// A slug as words: `north-pier` is North Pier.
fn words(slug: &str) -> String {
    let word = |w: &str| {
        let mut chars = w.chars();
        let first = chars.next().map(|c| c.to_uppercase().to_string());
        first.unwrap_or_default() + chars.as_str()
    };
    let all = slug.split(['-', '_', ' ']).filter(|w| !w.is_empty());
    all.map(word).collect::<Vec<_>>().join(" ")
}

/// A project's link to a studio, or none when it has none that is whole.
fn link_of(folder: &Path) -> Option<Link> {
    let text = std::fs::read_to_string(folder.join(".design-hub/studio.json")).ok()?;
    let link: Link = serde_json::from_str(&text).ok()?;
    let whole = [&link.id, &link.client, &link.project];
    whole.iter().all(|part| !part.is_empty()).then_some(link)
}

/// The client a project is for, and what the project is called beside that name. Its link to a
/// studio says both; without one, a folder kept under `clients/<client>/` says the first.
fn client_of(folder: &Path, link: Option<&Link>) -> (Option<String>, String) {
    let name = name_of(folder);
    if let Some(link) = link {
        return (Some(words(&link.client)), words(&link.project));
    }
    let parts: Vec<_> = folder
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    // The folder after `clients` is a client only when the project is somewhere below it.
    let client = parts
        .iter()
        .rposition(|p| p == "clients")
        .filter(|at| at + 2 < parts.len())
        .map(|at| parts[at + 1].clone());
    let Some(client) = client else {
        return (None, name);
    };
    let label = name
        .strip_prefix(&client)
        .map(|rest| rest.trim_start_matches(['-', '_']))
        .filter(|rest| !rest.is_empty())
        .unwrap_or(&name);
    (Some(words(&client)), words(label))
}

/// The projects on this Mac: those the app opened, newest first, then those the CLI recorded
/// in `~/.design-hub/projects.json` (`design-hub work` and `project link`). A folder that is
/// gone is left out, and so is one the person took off the list.
pub fn known(home: &Path) -> Vec<Known> {
    let mut recents = read_recents(home);
    recents.sort_by_key(|r| std::cmp::Reverse(r.opened));
    let linked: Vec<String> =
        std::fs::read_to_string(home.join(".design-hub").join("projects.json"))
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v.as_object().cloned())
            .map(|o| {
                o.values()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
    let hidden: Vec<String> = recents
        .iter()
        .filter(|r| r.hidden)
        .map(|r| r.folder.clone())
        .collect();
    let mut out: Vec<Known> = Vec::new();
    let all = recents
        .into_iter()
        .chain(linked.into_iter().map(|folder| Recent {
            folder,
            opened: 0,
            hidden: false,
            studio: None,
        }));
    for r in all {
        let folder = PathBuf::from(&r.folder);
        if !folder.is_dir()
            || hidden.contains(&r.folder)
            || out.iter().any(|k| k.folder == r.folder)
        {
            continue;
        }
        let link = link_of(&folder);
        let (client, label) = client_of(&folder, link.as_ref());
        out.push(Known {
            id: project_id(&folder),
            name: name_of(&folder),
            client,
            label,
            version: npm_version(&folder),
            folder: r.folder,
            opened: r.opened,
            link,
            studio: r.studio,
        });
    }
    out
}

/// Record that the app opened `folder` at `now`.
pub fn remember(home: &Path, folder: &Path, now: i64) -> Result<(), String> {
    let folder = folder.to_string_lossy().into_owned();
    let mut list = read_recents(home);
    let had = list.iter().find(|r| r.folder == folder);
    let studio = had.and_then(|r| r.studio.clone());
    list.retain(|r| r.folder != folder);
    list.push(Recent {
        folder,
        opened: now,
        hidden: false,
        studio,
    });
    write_recents(home, &list)
}

/// Show `folder` among a studio's projects, by the studio's id, or in none. Only the app's own
/// file says so: the project is not linked to the studio, and nothing of it is shared.
pub fn put_in_studio(home: &Path, folder: &str, studio: Option<String>) -> Result<(), String> {
    let mut list = read_recents(home);
    match list.iter_mut().find(|r| r.folder == folder) {
        Some(had) => had.studio = studio,
        None => list.push(Recent {
            folder: folder.into(),
            opened: 0,
            hidden: false,
            studio,
        }),
    }
    write_recents(home, &list)
}

/// Take `folder` off the list until the app opens it again. The folder itself is not touched.
pub fn forget(home: &Path, folder: &str) -> Result<(), String> {
    let mut list = read_recents(home);
    list.retain(|r| r.folder != folder);
    list.push(Recent {
        folder: folder.into(),
        opened: 0,
        hidden: true,
        studio: None,
    });
    write_recents(home, &list)
}

/// Whether `folder` is a Design Hub project: it depends on the package and has prototypes.
pub fn check(folder: &Path) -> Result<(), String> {
    let package = std::fs::read_to_string(folder.join("package.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok());
    let depends = package.is_some_and(|p| {
        ["dependencies", "devDependencies"]
            .iter()
            .any(|k| p[k].get("@milesroxas/design-hub").is_some())
    });
    match depends && folder.join("prototypes").is_dir() {
        true => Ok(()),
        false => Err(format!(
            "{} is not a Design Hub project: it needs @milesroxas/design-hub in its package.json and a prototypes folder.",
            name_of(folder)
        )),
    }
}

/// A prototype, as its README's frontmatter names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Prototype {
    pub slug: String,
    pub title: String,
    /// The milestone it belongs to; empty for a tool.
    pub feature: String,
    pub kind: String,
    pub status: String,
    /// What it stands on, as `design-hub new` wrote it: `deck` is a presentation.
    pub context: String,
    pub track: String,
    pub summary: String,
    pub created: String,
    /// The day the client saw it, for one that is `presented`.
    pub presented: String,
    /// The one question it answers, on one line; empty without one.
    pub question: String,
}

const KINDS: [&str; 4] = ["sprint", "alternate", "exploration", "tool"];

/// A README's frontmatter: flat `key: value` lines between two `---` lines, quotes stripped.
pub fn frontmatter(readme: &str) -> Vec<(String, String)> {
    let mut lines = readme.lines();
    if lines.next().map(str::trim) != Some("---") {
        return vec![];
    }
    lines
        .take_while(|l| l.trim() != "---")
        .filter_map(|l| {
            let (key, value) = l.split_once(':')?;
            let value = value.trim();
            let value = value
                .strip_prefix('"')
                .and_then(|v| v.strip_suffix('"'))
                .or_else(|| value.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')))
                .unwrap_or(value);
            Some((key.trim().to_string(), value.to_string()))
        })
        .collect()
}

/// The first paragraph under `## Question`, on one line, as the package's `core/catalog.ts` reads it.
fn question_of(readme: &str) -> String {
    readme
        .lines()
        .skip_while(|l| l.trim_end() != "## Question")
        .skip(1)
        .skip_while(|l| l.is_empty())
        .take_while(|l| !l.is_empty() && !l.starts_with(['#', '|']))
        .flat_map(str::split_whitespace)
        .collect::<Vec<_>>()
        .join(" ")
}

/// The milestones with a guide: each folder under `docs/sprints/` with a `guide.md`, by name.
pub fn guides(folder: &Path) -> Vec<String> {
    let Ok(dir) = std::fs::read_dir(folder.join("docs/sprints")) else {
        return vec![];
    };
    let mut out: Vec<String> = dir
        .filter_map(Result::ok)
        .filter(|d| d.path().join("guide.md").is_file())
        .map(|d| d.file_name().to_string_lossy().into_owned())
        .collect();
    out.sort();
    out
}

/// The project's prototypes: each folder under `prototypes/` with a README, by slug.
pub fn prototypes(folder: &Path) -> Vec<Prototype> {
    let Ok(dir) = std::fs::read_dir(folder.join("prototypes")) else {
        return vec![];
    };
    let mut out: Vec<Prototype> = dir
        .filter_map(Result::ok)
        .filter_map(|d| {
            let slug = d.file_name().to_string_lossy().into_owned();
            let readme = std::fs::read_to_string(d.path().join("README.md")).ok()?;
            let data = frontmatter(&readme);
            let get = |k: &str| {
                data.iter()
                    .find(|(key, _)| key == k)
                    .map(|(_, v)| v.clone())
                    .unwrap_or_default()
            };
            // What it leaves out is what the package's `readMeta` says of it.
            let or = |k: &str, usual: &str| {
                Some(get(k))
                    .filter(|v| !v.is_empty())
                    .unwrap_or_else(|| usual.into())
            };
            let kind = Some(get("kind")).filter(|k| KINDS.contains(&k.as_str()));
            Some(Prototype {
                title: or("title", &slug),
                feature: get("feature"),
                kind: kind.unwrap_or_else(|| "exploration".into()),
                status: or("status", "exploring"),
                context: get("context"),
                track: get("track"),
                summary: get("summary"),
                created: get("created"),
                presented: get("presented"),
                question: question_of(&readme),
                slug,
            })
        })
        .collect();
    out.sort_by(|a, b| a.slug.cmp(&b.slug));
    out
}

/// The port in the project's `.env`, as `design-hub dev` and `bootstrap` claim it.
pub fn port_of(folder: &Path) -> Option<u16> {
    let env = std::fs::read_to_string(folder.join(".env")).ok()?;
    env.lines().find_map(|l| {
        let (key, value) = l.trim().split_once('=')?;
        (key.trim() == "PORT")
            .then(|| value.trim().trim_matches(['"', '\'']).parse::<u16>().ok())
            .flatten()
    })
}

/// The process listening on a port.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Holder {
    pub pid: u32,
    pub command: String,
    pub cwd: String,
}

/// The fields of `lsof -F` output: each line is a letter and its value.
fn lsof_field(out: &str, letter: char) -> Option<&str> {
    out.lines().find_map(|l| l.strip_prefix(letter))
}

/// Who listens on `port`, with the folder it runs in.
pub fn holder_of(port: u16) -> Option<Holder> {
    let run = |args: &[&str]| {
        let out = std::process::Command::new("lsof")
            .args(args)
            .stdin(Stdio::null())
            .output()
            .ok()?;
        out.status
            .success()
            .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    };
    let listening = run(&["-nP", &format!("-iTCP:{port}"), "-sTCP:LISTEN", "-Fpc"])?;
    let pid: u32 = lsof_field(&listening, 'p')?.parse().ok()?;
    let cwd = run(&["-a", "-p", &pid.to_string(), "-d", "cwd", "-Fn"])
        .and_then(|o| lsof_field(&o, 'n').map(str::to_string))
        .unwrap_or_default();
    Some(Holder {
        pid,
        command: lsof_field(&listening, 'c').unwrap_or("").to_string(),
        cwd,
    })
}

/// What a dev server says of itself.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Answer {
    pub api: i64,
    pub version: String,
    pub root: String,
}

/// What asking a port gave.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Asked {
    /// Nothing listens yet.
    Silent,
    /// A server answers, but not this question: a Design Hub from before the desktop app.
    Old,
    Answer(Answer),
}

/// What the body of an answer is.
pub fn read_answer(body: &str) -> Asked {
    match serde_json::from_str::<Answer>(body) {
        Ok(a) => Asked::Answer(a),
        Err(_) => Asked::Old,
    }
}

/// Ask the dev server on `port` which desktop API it serves.
pub fn ask(port: u16) -> Asked {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(4)))
        .build()
        .into();
    match agent
        .get(format!("http://localhost:{port}{DESKTOP_PATH}"))
        .call()
    {
        Ok(mut response) => read_answer(&response.body_mut().read_to_string().unwrap_or_default()),
        Err(_) => Asked::Silent,
    }
}

/// Whether something still listens on `port`. A server busy with a build answers this too.
pub fn lives(port: u16) -> bool {
    ("localhost", port).to_socket_addrs().is_ok_and(|mut at| {
        at.any(|a| TcpStream::connect_timeout(&a, Duration::from_secs(1)).is_ok())
    })
}

/// The token a hand edit carries, in a file only this person reads: the app makes it once, and
/// each project's dev server reads it there.
pub fn edit_token(home: &Path) -> Result<String, String> {
    let dir = state_dir(home);
    let kept = std::fs::read_to_string(dir.join("edit-token")).unwrap_or_default();
    if !kept.trim().is_empty() {
        return Ok(kept.trim().to_string());
    }
    let token = crate::mcp::new_token();
    crate::agent::turn::private_file(&dir, "edit-token", &token)
        .map_err(|e| format!("The app could not write its edit token: {e}"))?;
    Ok(token)
}

/// Ask the project's dev server for something only the app may: its JSON answer.
fn post(home: &Path, port: u16, path: &str, body: &Value, wait: Duration) -> Result<Value, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(wait))
        .build()
        .into();
    let mut response = agent
        .post(format!("http://localhost:{port}{path}"))
        .header("Content-Type", "application/json")
        .header("Authorization", format!("Bearer {}", edit_token(home)?))
        .send(body.to_string())
        .map_err(|_| "The project's dev server did not answer, so nothing was written.")?;
    let body = response.body_mut().read_to_string().unwrap_or_default();
    Ok(serde_json::from_str(&body).unwrap_or_default())
}

/// Have the project's dev server do what a presentation's editor asks (`DeckDo` in
/// `core/desktop.ts`). Its answer goes to the editor as it is, refusals and all.
pub fn deck(home: &Path, port: u16, what: &Value) -> Result<Value, String> {
    match post(home, port, DECK_PATH, what, DECK_WAIT)? {
        Value::Null => Err("The project's dev server gave no answer.".into()),
        answer => Ok(answer),
    }
}

/// Have the project's dev server do something to a prototype's concepts (`ConceptDo` in
/// `core/desktop.ts`): its answer. One from before concepts answers nothing.
pub fn concept(home: &Path, port: u16, ask: &Value) -> Result<Value, String> {
    let answer = post(home, port, CONCEPTS_PATH, ask, EDIT_WAIT)?;
    if answer["ok"] == true {
        return Ok(answer);
    }
    Err(answer["error"]
        .as_str()
        .unwrap_or("This project needs a newer Design Hub to make concepts. Update it in Settings.")
        .to_string())
}

/// The files an answer of the dev server names.
pub fn files_of(answer: &Value) -> Vec<String> {
    let files = answer["files"].as_array().cloned().unwrap_or_default();
    files
        .iter()
        .filter_map(|f| f.as_str().map(str::to_string))
        .collect()
}

/// Have the project's dev server do something to one prototype (`PrototypeDo` in
/// `core/desktop.ts`). A Design Hub from before it has no such page and answers no JSON.
pub fn prototype(home: &Path, port: u16, what: &Value) -> Result<Value, String> {
    match post(home, port, PROTOTYPE_PATH, what, PROTOTYPE_WAIT)? {
        Value::Null => {
            Err("This project needs the newest Design Hub for that. Update it in Settings.".into())
        }
        answer => Ok(answer),
    }
}

/// A page of a presentation being given: `what` is its slides or its notes, and `at` the slide's
/// own address (`#/<slide>`).
pub fn present_url(
    hub: &str,
    folder: &Path,
    slug: &str,
    what: &str,
    at: &str,
) -> Result<String, String> {
    let deck = prototypes(folder).into_iter().find(|p| p.slug == slug);
    if deck.is_none_or(|p| p.context != "deck") {
        return Err("There is no presentation with that name in this project.".into());
    }
    let slide = at.strip_prefix("#/").unwrap_or_default();
    let plain = slide
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    let at = if plain { slide } else { "" };
    Ok(format!("{hub}/{slug}/?{what}#/{at}"))
}

/// The file at `file` in the project's `exports` folder, for the person to open: a picture or a
/// document the project's own export made, never anything else of the Mac.
pub fn exported(folder: &Path, file: &str) -> Result<PathBuf, String> {
    let exports = real(&folder.join("exports"));
    std::fs::canonicalize(folder.join(file))
        .ok()
        .filter(|f| f.starts_with(&exports) && crate::made::opens(f))
        .ok_or_else(|| "That file is no longer in the project's exports.".into())
}

/// Have the project's dev server write hand edits to source. Answers the files it wrote; an
/// error means it wrote none.
pub fn edit(home: &Path, port: u16, edits: &Value) -> Result<Vec<String>, String> {
    let edits = serde_json::json!({ "edits": edits });
    let answer = post(home, port, EDIT_PATH, &edits, EDIT_WAIT)?;
    if answer["ok"] != true {
        let why = answer["error"]
            .as_str()
            .unwrap_or("The dev server refused the change.");
        return Err(why.to_string());
    }
    Ok(files_of(&answer))
}

/// Where the canvas is kept: in the project, in the folder its git ignores.
fn canvas_file(folder: &Path) -> PathBuf {
    folder.join(".design-hub").join("canvas.json")
}

/// The project's canvas as it was left, or null.
pub fn read_canvas(folder: &Path) -> Value {
    std::fs::read_to_string(canvas_file(folder))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

pub fn write_canvas(folder: &Path, canvas: &Value) -> Result<(), String> {
    let file = canvas_file(folder);
    let tmp = file.with_extension("json.tmp");
    std::fs::create_dir_all(folder.join(".design-hub")).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(canvas).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, text + "\n").map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &file).map_err(|e| e.to_string())
}

/// A picture of a prototype: its size, variant, page and dials.
#[derive(Debug, Clone, PartialEq)]
pub struct Shot {
    pub prototype: String,
    pub variant: Option<i64>,
    /// What follows `/<prototype>/` in its address.
    pub path: String,
    pub width: i64,
    pub height: i64,
    pub full: bool,
    pub dials: Value,
    /// The variant as the person knows it: `Cards`.
    pub named: Option<String>,
}

/// The arguments of `design-hub screenshot` for a picture written to `out`.
fn shot_args(shot: &Shot, out: &Path) -> Vec<String> {
    let mut args = vec![
        "screenshot".to_string(),
        shot.prototype.clone(),
        format!("--width={}", shot.width),
        format!("--height={}", shot.height),
        format!("--out={}", out.display()),
    ];
    if !shot.path.is_empty() {
        args.push(format!("--path={}", shot.path));
    }
    if let Some(v) = shot.variant {
        args.push(format!("--variant={v}"));
    }
    if shot.full {
        args.push("--full".into());
    }
    if shot.dials.as_object().is_some_and(|d| !d.is_empty()) {
        args.push(format!("--dials={}", shot.dials));
    }
    args
}

/// A picture that was taken: the PNG's bytes, and what the command said of it. The file the
/// command wrote is gone by then, so its path is not in `said`.
#[derive(Debug, Clone, PartialEq)]
pub struct Taken {
    pub png: Vec<u8>,
    pub said: Value,
}

impl Taken {
    fn of(png: Vec<u8>, words: &str) -> Taken {
        let mut said = printed(words);
        if let Some(said) = said.as_object_mut() {
            said.remove("file");
        }
        Taken { png, said }
    }
}

/// Take the picture with the project's own command.
pub fn screenshot(env: &Env, folder: &Path, shot: &Shot) -> Result<Taken, String> {
    let name = format!("design-hub-shot-{}.png", &crate::mcp::new_token()[..12]);
    let out = std::env::temp_dir().join(name);
    let mut cmd = env.command(cli(folder));
    cmd.args(shot_args(shot, &out)).current_dir(folder);
    let said = step(cmd, "design-hub screenshot").map_err(|why| match why {
        OpenError::Failed { message } => message,
        _ => "The picture could not be taken.".into(),
    })?;
    let bytes = std::fs::read(&out).map_err(|e| format!("The picture was not written: {e}"));
    let _ = std::fs::remove_file(&out);
    Ok(Taken::of(bytes?, &said))
}

/// The JSON object a `design-hub` command printed, after any words of the app's own.
fn printed(text: &str) -> Value {
    text.find('{')
        .and_then(|at| serde_json::from_str(&text[at..]).ok())
        .unwrap_or_default()
}

/// Why a project did not open.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "why", rename_all = "kebab-case")]
pub enum OpenError {
    /// The project's Design Hub is older than the app needs: update it first.
    UpdateDesignHub {
        version: Option<String>,
    },
    /// The project's Design Hub is newer than this app knows: update the app.
    UpdateApp {
        version: String,
    },
    /// The folder is no Design Hub project: another try changes nothing.
    NotAProject {
        message: String,
    },
    Failed {
        message: String,
    },
}

fn failed(message: impl Into<String>) -> OpenError {
    OpenError::Failed {
        message: message.into(),
    }
}

/// Whether the answer is one this app works with, for the project in `folder`.
pub fn fits(answer: &Answer, folder: &Path) -> Result<(), OpenError> {
    if real(Path::new(&answer.root)) != real(folder) {
        return Err(failed(format!(
            "The server on this project's port serves another folder ({}). Stop it, then open the project again.",
            answer.root
        )));
    }
    if answer.api < DESKTOP_APIS.0 {
        return Err(OpenError::UpdateDesignHub {
            version: Some(answer.version.clone()),
        });
    }
    if answer.api > DESKTOP_APIS.1 {
        return Err(OpenError::UpdateApp {
            version: answer.version.clone(),
        });
    }
    Ok(())
}

/// The project's running hub.
#[derive(Debug)]
pub struct Hub {
    pub port: u16,
    pub version: String,
    pub api: i64,
    /// The server was already running, as from a terminal: the app leaves it running.
    pub adopted: bool,
    /// The package's own folder as the server started from it. pnpm keeps each version in a
    /// folder of its own and removes the old one.
    package: PathBuf,
    child: Mutex<Option<Child>>,
}

/// How a project's dev server stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Standing {
    Runs,
    /// Design Hub was updated under it: it listens, and has no files left to serve.
    Replaced,
    Stopped,
}

impl Hub {
    pub fn standing(&self, folder: &Path) -> Standing {
        if !lives(self.port) {
            return Standing::Stopped;
        }
        match self.replaced(folder) {
            true => Standing::Replaced,
            false => Standing::Runs,
        }
    }

    /// Whether the project has another Design Hub than the one the server started from. One
    /// from a terminal is the person's to restart, so it counts only once its files are gone.
    fn replaced(&self, folder: &Path) -> bool {
        // None in the middle of an install: not replaced yet.
        let Some(installed) = version_in(&package_of(folder)) else {
            return false;
        };
        version_in(&self.package).is_none() || (!self.adopted && installed != self.version)
    }

    pub fn url(&self) -> String {
        format!("http://localhost:{}", self.port)
    }

    /// Stop the dev server the app started: SIGTERM to its process group, then SIGKILL.
    pub fn stop(&self) {
        let Some(mut child) = self.child.lock().ok().and_then(|mut c| c.take()) else {
            return;
        };
        let group = child.id();
        signal(group, "TERM");
        let until = Instant::now() + STOP_GRACE;
        while Instant::now() < until {
            if matches!(child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(40));
        }
        signal(group, "KILL");
        let _ = child.wait();
    }
}

impl Drop for Hub {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Run a step of the project's setup to its end: its stdout, or what went wrong.
fn step(mut cmd: std::process::Command, what: &str) -> Result<String, OpenError> {
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| failed(format!("{what} did not start: {e}")))?;
    let out = child.stdout.take().map(tail);
    let err = child.stderr.take().map(tail);
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if started.elapsed() < STEP_WAIT => {
                std::thread::sleep(Duration::from_millis(100))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(failed(format!("{what} did not finish.")));
            }
        }
    };
    let lines = |h: Option<std::thread::JoinHandle<Vec<String>>>| {
        h.and_then(|h| h.join().ok()).unwrap_or_default().join("\n")
    };
    let (out, err) = (lines(out), lines(err));
    match status.success() {
        true => Ok(out),
        false => Err(failed(format!(
            "{what} failed.\n{}",
            if err.trim().is_empty() { out } else { err }
        ))),
    }
}

/// The project's own `design-hub`, as its install links it.
fn cli(folder: &Path) -> PathBuf {
    folder.join("node_modules").join(".bin").join("design-hub")
}

/// The Design Hub the project has installed.
fn package_of(folder: &Path) -> PathBuf {
    folder.join("node_modules/@milesroxas/design-hub")
}

/// The version of the package in `dir`, or none when it is not there.
fn version_in(dir: &Path) -> Option<String> {
    let text = std::fs::read_to_string(dir.join("package.json")).ok()?;
    let package: Value = serde_json::from_str(&text).ok()?;
    package["version"].as_str().map(str::to_string)
}

/// The Design Hub `dir` has from npm. None for one on a checkout, which no update moves
/// (`decide` in the package's `scripts/lib/update.ts`).
pub fn npm_version(dir: &Path) -> Option<String> {
    let text = std::fs::read_to_string(dir.join("package.json")).ok()?;
    let package: Value = serde_json::from_str(&text).ok()?;
    let spec = ["dependencies", "devDependencies"]
        .iter()
        .find_map(|k| package[k]["@milesroxas/design-hub"].as_str())?;
    let own = ["workspace:", "link:", "file:", "portal:"];
    if own.iter().any(|kind| spec.starts_with(kind)) {
        return None;
    }
    version_in(&package_of(dir))
}

/// The newest Design Hub on npm, or none when npm does not answer.
pub fn newest(env: &Env) -> Option<String> {
    let mut cmd = env.command("npm");
    cmd.args(["view", "@milesroxas/design-hub", "version"])
        .current_dir(&env.home);
    let said = step(cmd, "npm view").ok()?;
    let version = said.trim();
    let whole = version.split('.').count() == 3
        && version
            .split('.')
            .all(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    whole.then(|| version.to_string())
}

/// Install the project's packages when it has none yet.
fn install(env: &Env, folder: &Path) -> Result<(), OpenError> {
    if env.find("node").is_none() {
        return Err(failed(
            "Node is not installed on this Mac. Install the current LTS from nodejs.org, then open the project again.",
        ));
    }
    let manager = ["pnpm", "npm"]
        .into_iter()
        .find(|m| env.find(m).is_some())
        .unwrap_or("npm");
    let mut cmd = env.command(manager);
    cmd.arg("install").current_dir(folder);
    step(cmd, &format!("{manager} install")).map(|_| ())
}

/// What a project's dev server prints, in two files the next start of it writes over. Never a
/// pipe: a server outlives an app that was force-quit, the next app takes it over, and with
/// nobody at the pipe's other end it would end at the next line it prints, as on a save.
struct Said {
    out: PathBuf,
    err: PathBuf,
}

impl Said {
    /// Have `cmd` print there.
    fn by(cmd: &mut std::process::Command, home: &Path, folder: &Path) -> std::io::Result<Said> {
        let dir = state_dir(home).join("servers");
        std::fs::create_dir_all(&dir)?;
        let file = |what: &str| dir.join(format!("{}.{what}.log", project_id(folder)));
        let said = Said {
            out: file("out"),
            err: file("err"),
        };
        cmd.stdout(File::create(&said.out)?)
            .stderr(File::create(&said.err)?);
        Ok(said)
    }

    /// Its last lines: its errors, or else what it printed.
    fn last(&self) -> String {
        let lines = |path: &Path| {
            let read = File::open(path).ok().and_then(|f| tail(f).join().ok());
            read.unwrap_or_default().join("\n")
        };
        let err = lines(&self.err);
        if err.trim().is_empty() {
            lines(&self.out)
        } else {
            err
        }
    }
}

/// What the person reads while a project opens.
pub type Progress<'a> = &'a dyn Fn(&str);

/// Open the project: install it if it never was, claim its port, check nothing else holds it,
/// start `design-hub dev`, and read its desktop API number.
pub fn open(env: &Env, folder: &Path, say: Progress) -> Result<Hub, OpenError> {
    check(folder).map_err(|message| OpenError::NotAProject { message })?;
    if !cli(folder).exists() {
        say("Installing the project");
        install(env, folder)?;
        if !cli(folder).exists() {
            return Err(failed(
                "The install finished without Design Hub's command. Run pnpm install in the project, then open it again.",
            ));
        }
    }
    if port_of(folder).is_none() {
        say("Setting the project up on this Mac");
        let mut cmd = env.command(cli(folder));
        cmd.args(["bootstrap", "--no-install"]).current_dir(folder);
        step(cmd, "design-hub bootstrap")?;
    }
    let port = port_of(folder)
        .ok_or_else(|| failed("The project has no port in its .env after setup."))?;
    if let Some(holder) = holder_of(port) {
        return adopt(port, &holder, folder);
    }
    say("Starting the project");
    let package = real(&package_of(folder));
    let mut cmd = env.command(cli(folder));
    cmd.arg("dev").current_dir(folder);
    let said = Said::by(&mut cmd, &env.home, folder)
        .map_err(|e| failed(format!("The app cannot keep what design-hub dev says: {e}")))?;
    let mut child = own_group(&mut cmd)
        .spawn()
        .map_err(|e| failed(format!("design-hub dev did not start: {e}")))?;
    let started = Instant::now();
    let mut port = port;
    let answer = loop {
        // A folder copied from another project gets a port of its own as its server starts.
        port = port_of(folder).unwrap_or(port);
        if let Ok(Some(status)) = child.try_wait() {
            return Err(failed(format!(
                "design-hub dev ended ({status}).\n{}",
                said.last()
            )));
        }
        match ask(port) {
            Asked::Silent if started.elapsed() < START_WAIT => {
                std::thread::sleep(Duration::from_millis(200))
            }
            Asked::Silent => {
                signal(child.id(), "KILL");
                let _ = child.wait();
                return Err(failed("The project did not answer in time."));
            }
            asked => break asked,
        }
    };
    let hub = Hub {
        port,
        version: String::new(),
        api: 0,
        adopted: false,
        package,
        child: Mutex::new(Some(child)),
    };
    settle(hub, answer, folder)
}

/// A server already on the project's port: the project's own, as started in a terminal, is
/// used as it is and left running; anyone else's is named.
fn adopt(port: u16, holder: &Holder, folder: &Path) -> Result<Hub, OpenError> {
    if real(Path::new(&holder.cwd)) != real(folder) {
        return Err(failed(format!(
            "Port {port} is held by {} (pid {}) in {}. Stop it, then open the project again.",
            holder.command, holder.pid, holder.cwd
        )));
    }
    let hub = Hub {
        port,
        version: String::new(),
        api: 0,
        adopted: true,
        package: real(&package_of(folder)),
        child: Mutex::new(None),
    };
    settle(hub, ask(port), folder)
}

/// The hub once its server answered, or why the app cannot use it. A server the app started
/// and cannot use is stopped.
fn settle(mut hub: Hub, asked: Asked, folder: &Path) -> Result<Hub, OpenError> {
    let answer = match asked {
        Asked::Answer(a) => a,
        Asked::Old => return Err(OpenError::UpdateDesignHub { version: None }),
        Asked::Silent => return Err(failed("What runs on the project's port did not answer.")),
    };
    fits(&answer, folder)?;
    hub.version = answer.version;
    hub.api = answer.api;
    Ok(hub)
}

/// Update the project to the newest Design Hub: its own `design-hub upgrade`.
pub fn upgrade(env: &Env, folder: &Path) -> Result<(), OpenError> {
    if !cli(folder).exists() {
        install(env, folder)?;
    }
    let mut cmd = env.command(cli(folder));
    cmd.arg("upgrade").current_dir(folder);
    step(cmd, "design-hub upgrade")
        .map(|_| ())
        .map_err(|e| match e {
            OpenError::Failed { message } => failed(upgrade_words(&message)),
            other => other,
        })
}

/// Why an update did not finish, as a person reads it. The command answers in JSON, for an agent.
fn upgrade_words(said: &str) -> String {
    let answer = said
        .find('{')
        .and_then(|at| serde_json::from_str::<Value>(&said[at..]).ok())
        .unwrap_or_default();
    let Some(error) = answer["outcome"]["error"].as_str() else {
        return said.to_string();
    };
    let version = answer["latest"].as_str().unwrap_or("the newest version");
    if error.contains("404") {
        return format!(
            "Design Hub {version} is so new that it cannot be downloaded yet. Try again in a few minutes."
        );
    }
    format!("The update to Design Hub {version} did not finish.\n{error}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dh-project-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn project(dir: &Path) {
        std::fs::create_dir_all(dir.join("prototypes/sample-list")).unwrap();
        std::fs::create_dir_all(dir.join("prototypes/no-readme")).unwrap();
        std::fs::write(
            dir.join("package.json"),
            r#"{"dependencies": {"@milesroxas/design-hub": "^0.18.0"}}"#,
        )
        .unwrap();
        std::fs::write(
            dir.join("prototypes/sample-list/README.md"),
            "---\ntitle: \"Sample: list\"\nfeature: sample\nkind: sprint\nstatus: exploring\ncreated: 2026-11-24\n---\n\n# Sample list\n\n## Question\n\nDoes the row hold\nup?\n\nMore.\n",
        )
        .unwrap();
    }

    #[test]
    fn a_server_prints_on_with_no_app_to_read_it() {
        let home = temp("said");
        let run = |script: &str| {
            let mut cmd = std::process::Command::new("sh");
            cmd.args(["-c", script]);
            let said = Said::by(&mut cmd, &home, Path::new("/a/project")).unwrap();
            let mut child = cmd.spawn().unwrap();
            // What an app that is gone leaves: nothing holds the other end of a pipe.
            drop((child.stdout.take(), child.stderr.take()));
            assert!(child.wait().unwrap().success());
            said.last()
        };
        assert_eq!(run("echo ready && echo saved"), "ready\nsaved");
        // The next start writes over it, and its errors are what a person reads.
        assert_eq!(run("echo ready && echo broken >&2"), "broken");
        assert_eq!(run("echo again"), "again");
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn a_server_is_replaced_once_design_hub_was_updated_under_it() {
        let dir = temp("replaced");
        let store = |v: &str| dir.join(format!("node_modules/.pnpm/hub@{v}"));
        let put = |v: &str| {
            std::fs::create_dir_all(store(v)).unwrap();
            let package = format!(r#"{{"version": "{v}"}}"#);
            std::fs::write(store(v).join("package.json"), package).unwrap();
        };
        let link = package_of(&dir);
        std::fs::create_dir_all(link.parent().unwrap()).unwrap();
        put("0.20.7");
        std::os::unix::fs::symlink(store("0.20.7"), &link).unwrap();
        let hub = |adopted| Hub {
            port: 1,
            version: "0.20.7".into(),
            api: 1,
            adopted,
            package: real(&link),
            child: Mutex::new(None),
        };
        let (own, terminal) = (hub(false), hub(true));
        assert!(!own.replaced(&dir) && !terminal.replaced(&dir));

        // In the middle of an install the project has none.
        std::fs::remove_file(&link).unwrap();
        assert!(!own.replaced(&dir));

        put("0.20.8");
        std::os::unix::fs::symlink(store("0.20.8"), &link).unwrap();
        assert!(own.replaced(&dir) && !terminal.replaced(&dir));

        std::fs::remove_dir_all(store("0.20.7")).unwrap();
        assert!(own.replaced(&dir) && terminal.replaced(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_picture_names_its_size_and_only_what_was_asked_for() {
        let shot = Shot {
            prototype: "sample-list".into(),
            variant: None,
            path: String::new(),
            width: 390,
            height: 844,
            full: false,
            dials: Value::Null,
            named: None,
        };
        let out = Path::new("/tmp/a.png");
        assert_eq!(
            shot_args(&shot, out),
            [
                "screenshot",
                "sample-list",
                "--width=390",
                "--height=844",
                "--out=/tmp/a.png"
            ]
        );
        let more = Shot {
            variant: Some(2),
            path: "?q=1#/items/4".into(),
            full: true,
            dials: serde_json::json!({"View": {"gap": 2}}),
            ..shot
        };
        assert_eq!(
            shot_args(&more, out)[5..],
            [
                "--path=?q=1#/items/4",
                "--variant=2",
                "--full",
                r#"--dials={"View":{"gap":2}}"#
            ]
        );
    }

    #[test]
    fn a_picture_never_says_where_its_file_was() {
        let taken = Taken::of(vec![], r#"{"ok":true,"file":"/tmp/a.png","width":390}"#);
        assert_eq!(taken.said, serde_json::json!({"ok": true, "width": 390}));
    }

    #[test]
    fn a_design_hub_project_is_told_from_any_other_folder() {
        let dir = temp("check");
        assert!(check(&dir).is_err());
        project(&dir);
        assert_eq!(check(&dir), Ok(()));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn prototypes_are_read_from_their_readmes() {
        let dir = temp("protos");
        project(&dir);
        assert_eq!(
            prototypes(&dir),
            [Prototype {
                slug: "sample-list".into(),
                title: "Sample: list".into(),
                feature: "sample".into(),
                kind: "sprint".into(),
                status: "exploring".into(),
                context: String::new(),
                track: String::new(),
                summary: String::new(),
                created: "2026-11-24".into(),
                presented: String::new(),
                question: "Does the row hold up?".into(),
            }]
        );
        // One that says nothing of itself reads as the hub reads it.
        std::fs::write(dir.join("prototypes/no-readme/README.md"), "# Plain\n").unwrap();
        let plain = prototypes(&dir).remove(0);
        assert_eq!(
            (
                plain.title.as_str(),
                plain.kind.as_str(),
                plain.status.as_str()
            ),
            ("no-readme", "exploration", "exploring")
        );
        assert!(frontmatter("# no frontmatter").is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_question_is_the_first_paragraph_under_its_heading() {
        for (body, says) in [
            ("## Question\n\n\nWhy?\n", "Why?"),
            ("## Question \nWhy?\n## Flows\n", "Why?"),
            ("## Question\n\n## Flows\n\nNone.\n", ""),
            ("## Questions\n\nWhy?\n", ""),
        ] {
            assert_eq!(question_of(body), says, "{body}");
        }
    }

    #[test]
    fn a_milestone_has_a_guide_once_its_file_is_there() {
        let dir = temp("guides");
        assert!(guides(&dir).is_empty());
        for name in ["site", "list", "none"] {
            std::fs::create_dir_all(dir.join("docs/sprints").join(name)).unwrap();
        }
        for name in ["site", "list"] {
            std::fs::write(dir.join("docs/sprints").join(name).join("guide.md"), "").unwrap();
        }
        assert_eq!(guides(&dir), ["list", "site"]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_port_is_the_projects_own_from_its_env() {
        let dir = temp("port");
        assert_eq!(port_of(&dir), None);
        std::fs::write(dir.join(".env"), "# local\nTYPESAFE_API_KEY=x\nPORT=3104\n").unwrap();
        assert_eq!(port_of(&dir), Some(3104));
        std::fs::write(dir.join(".env"), "PORT=\"nope\"\n").unwrap();
        assert_eq!(port_of(&dir), None);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_app_knows_the_projects_it_opened_and_those_the_cli_recorded() {
        let home = temp("home");
        let (a, b, c) = (home.join("a"), home.join("b"), home.join("c"));
        for dir in [&a, &b, &c] {
            std::fs::create_dir_all(dir).unwrap();
        }
        remember(&home, &a, 100).unwrap();
        remember(&home, &b, 200).unwrap();
        std::fs::write(
            home.join(".design-hub/projects.json"),
            serde_json::json!({"id/client/c": c, "id/client/gone": home.join("gone"), "id/client/a": a}).to_string(),
        )
        .unwrap();
        let names: Vec<String> = known(&home).into_iter().map(|k| k.name).collect();
        assert_eq!(
            names,
            ["b", "a", "c"],
            "newest first, then the CLI's, each once, none that is gone"
        );
        forget(&home, &b.to_string_lossy()).unwrap();
        assert_eq!(known(&home).len(), 2);
        forget(&home, &a.to_string_lossy()).unwrap();
        let names = |home: &Path| known(home).into_iter().map(|k| k.name).collect::<Vec<_>>();
        assert_eq!(
            names(&home),
            ["c"],
            "the CLI's record does not bring it back"
        );
        remember(&home, &a, 300).unwrap();
        assert_eq!(names(&home), ["a", "c"], "opening it does");
        assert_eq!(
            project_id(Path::new("/Users/ana/My App")),
            "-Users-ana-My-App"
        );
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn a_project_stays_in_the_studio_the_person_put_it_in() {
        let home = temp("put");
        let (a, b) = (home.join("a"), home.join("b"));
        for dir in [&a, &b] {
            std::fs::create_dir_all(dir).unwrap();
        }
        // As a version before this one kept it.
        std::fs::create_dir_all(state_dir(&home)).unwrap();
        std::fs::write(
            recents_file(&home),
            serde_json::json!([{"folder": a, "opened": 100}]).to_string(),
        )
        .unwrap();
        let of = |folder: &Path| {
            let all = known(&home);
            let one = all.into_iter().find(|k| Path::new(&k.folder) == folder);
            one.map(|k| (k.studio, k.opened))
        };
        assert_eq!(of(&a), Some((None, 100)));
        let put = |folder: &Path, studio: Option<&str>| {
            put_in_studio(&home, &folder.to_string_lossy(), studio.map(str::to_string)).unwrap();
        };
        put(&a, Some("s1"));
        put(&b, Some("s2"));
        assert_eq!(of(&a), Some((Some("s1".into()), 100)));
        assert_eq!(of(&b), Some((Some("s2".into()), 0)), "one never opened too");
        remember(&home, &a, 300).unwrap();
        assert_eq!(
            of(&a),
            Some((Some("s1".into()), 300)),
            "opening it keeps it"
        );
        assert!(link_of(&a).is_none(), "nothing is written in the project");
        put(&a, None);
        assert_eq!(of(&a), Some((None, 300)));
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn a_project_is_its_clients_by_its_link_or_by_its_folder() {
        let home = temp("clients");
        let of = |path: &str, link: Option<&str>| {
            let folder = home.join(path);
            std::fs::create_dir_all(folder.join(".design-hub")).unwrap();
            if let Some(link) = link {
                std::fs::write(folder.join(".design-hub/studio.json"), link).unwrap();
            }
            let (client, label) = client_of(&folder, link_of(&folder).as_ref());
            (client.unwrap_or_default(), label)
        };
        let said = |client: &str, label: &str| (client.to_string(), label.to_string());
        let link = r#"{"id": "a1", "client": "harbor-lane", "project": "spring-site"}"#;
        assert_eq!(of("any", Some(link)), said("Harbor Lane", "Spring Site"));
        assert_eq!(of("clients/harbor/harbor-app", None), said("Harbor", "App"));
        assert_eq!(
            of("clients/harbor/tickets", None),
            said("Harbor", "Tickets")
        );
        assert_eq!(of("clients/harbor", None), said("", "harbor"));
        assert_eq!(of("my-thing", Some("not json")), said("", "my-thing"));
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn an_answer_is_read_and_one_that_is_no_answer_is_an_old_design_hub() {
        assert_eq!(
            read_answer(r#"{"api": 1, "version": "0.19.0", "root": "/w/app"}"#),
            Asked::Answer(Answer {
                api: 1,
                version: "0.19.0".into(),
                root: "/w/app".into()
            })
        );
        assert_eq!(read_answer("<!doctype html><html>"), Asked::Old);
    }

    #[test]
    fn an_update_that_failed_is_said_in_words() {
        let said = |error: &str| {
            let answer =
                serde_json::json!({"ok": false, "latest": "0.20.5", "outcome": {"error": error}});
            upgrade_words(&format!("design-hub upgrade failed.\n{answer:#}"))
        };
        assert!(said("Tarball server returned HTTP 404").contains("Try again in a few minutes"));
        assert_eq!(
            said("no network"),
            "The update to Design Hub 0.20.5 did not finish.\nno network"
        );
        assert_eq!(upgrade_words("it did not start"), "it did not start");
    }

    #[test]
    fn a_project_too_old_or_too_new_is_never_half_working() {
        let dir = real(&temp("fits"));
        let answer = |api: i64, root: &Path| Answer {
            api,
            version: "0.19.0".into(),
            root: root.to_string_lossy().into_owned(),
        };
        assert_eq!(fits(&answer(DESKTOP_APIS.0, &dir), &dir), Ok(()));
        assert_eq!(
            fits(&answer(DESKTOP_APIS.0 - 1, &dir), &dir),
            Err(OpenError::UpdateDesignHub {
                version: Some("0.19.0".into())
            })
        );
        assert_eq!(
            fits(&answer(DESKTOP_APIS.1 + 1, &dir), &dir),
            Err(OpenError::UpdateApp {
                version: "0.19.0".into()
            })
        );
        assert!(matches!(
            fits(&answer(1, Path::new("/somewhere/else")), &dir),
            Err(OpenError::Failed { .. })
        ));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_server_that_stopped_is_told_from_one_that_runs() {
        let listener = std::net::TcpListener::bind("localhost:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(lives(port));
        drop(listener);
        // A child another test starts at this moment holds a copy of the socket until it execs.
        let gone = (0..100).any(|_| {
            std::thread::sleep(Duration::from_millis(20));
            !lives(port)
        });
        assert!(gone);
    }

    #[test]
    fn lsof_fields_are_read_by_their_letter() {
        let out = "p4242\ncnode\n";
        assert_eq!(lsof_field(out, 'p'), Some("4242"));
        assert_eq!(lsof_field(out, 'c'), Some("node"));
        assert_eq!(lsof_field(out, 'n'), None);
    }

    #[test]
    fn a_presentation_opens_at_its_slide_and_nothing_else_opens() {
        let dir = std::env::temp_dir().join(format!("dh-present-{}", std::process::id()));
        for (slug, context) in [("pitch", "deck"), ("site", "app")] {
            let at = dir.join("prototypes").join(slug);
            std::fs::create_dir_all(&at).unwrap();
            let readme = format!("---\ntitle: {slug}\ncontext: {context}\n---\n");
            std::fs::write(at.join("README.md"), readme).unwrap();
        }
        let url = |slug, at| present_url("http://localhost:3100", &dir, slug, "present", at);
        let at = "http://localhost:3100/pitch/?present#/";
        assert_eq!(url("pitch", "#/cover"), Ok(format!("{at}cover")));
        assert_eq!(url("pitch", "#/../x?y"), Ok(at.into()));
        assert!(url("site", "#/cover").is_err());
        assert!(url("../pitch", "#/cover").is_err());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn only_a_file_the_project_exported_opens() {
        let dir = real(&std::env::temp_dir()).join(format!("dh-exports-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("exports/pitch")).unwrap();
        for file in ["exports/pitch/pitch.pdf", "exports/run.sh", "secret.pdf"] {
            std::fs::write(dir.join(file), "x").unwrap();
        }
        let pdf = dir.join("exports/pitch/pitch.pdf");
        assert_eq!(exported(&dir, "exports/pitch/pitch.pdf"), Ok(pdf.clone()));
        assert_eq!(exported(&dir, &pdf.to_string_lossy()), Ok(pdf));
        for file in [
            "exports/run.sh",
            "secret.pdf",
            "exports/../secret.pdf",
            "exports",
            "gone.pdf",
        ] {
            assert!(exported(&dir, file).is_err(), "{file}");
        }
        let _ = std::fs::remove_dir_all(dir);
    }
}
