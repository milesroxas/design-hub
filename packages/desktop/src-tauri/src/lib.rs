//! The window around the core: the app's commands, the events it sends its window, and the
//! project that is open. Everything that decides something is in `design-hub-desktop-core`.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use design_hub_desktop_core::agent::claude::{self, ClaudeState, Offers};
use design_hub_desktop_core::chat::{Image, Room, Tell, Told, View};
use design_hub_desktop_core::env::Env;
use design_hub_desktop_core::items::now_ms;
use design_hub_desktop_core::keychain;
use design_hub_desktop_core::mcp::{Focus, Screen, Server};
use design_hub_desktop_core::project::{self, Hub, Known, OpenError, Prototype};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder};

/// What the app's window shows, as the agent reads it through `canvas`.
struct Window {
    app: AppHandle,
    folder: PathBuf,
    hub: String,
    /// The hub frame as the window last reported it: its address, size and title.
    frame: Mutex<Value>,
}

/// The part of a hub address that names a prototype: its first path segment, unless it is one
/// of the hub's own pages.
fn prototype_of(path: &str, prototypes: &[String]) -> Option<String> {
    let first = path.trim_start_matches('/').split('/').next()?;
    prototypes.iter().find(|p| *p == first).cloned()
}

/// The artboard a frame's address is: its prototype and variant, read from the address alone.
fn artboard(frame: &Value, hub: &str, prototypes: &[String]) -> Value {
    let href = frame["href"].as_str().unwrap_or("");
    let rest = href.strip_prefix(hub).unwrap_or("/");
    let (path, query) = rest
        .split('#')
        .next()
        .unwrap_or("/")
        .split_once('?')
        .unwrap_or((rest.split('#').next().unwrap_or("/"), ""));
    let variant = query
        .split('&')
        .find_map(|pair| pair.strip_prefix("v="))
        .and_then(|v| v.parse::<i64>().ok());
    let prototype = prototype_of(path, prototypes);
    json!({
        "address": rest,
        "prototype": prototype,
        // A prototype with variants shows its first when the address names none.
        "variant": variant,
        "title": frame["title"],
        "viewport": {"width": frame["width"], "height": frame["height"]},
        "dials": null,
    })
}

impl Screen for Window {
    fn canvas(&self) -> Value {
        let prototypes = self.prototypes();
        let frame = self.frame.lock().map(|f| f.clone()).unwrap_or(Value::Null);
        json!({
            "project": {"name": self.folder.file_name().map(|n| n.to_string_lossy().into_owned()), "folder": self.folder},
            "hub": self.hub,
            "mode": "hub",
            "artboards": [artboard(&frame, &self.hub, &prototypes)],
            "prototypes": prototypes,
            "note": "One full-size hub frame. `dials` is null: dial values on screen are not readable until the project serves the desktop bridge. `variant` is null when the address names none (the prototype then shows its first).",
        })
    }

    fn prototypes(&self) -> Vec<String> {
        project::prototypes(&self.folder)
            .into_iter()
            .map(|p| p.slug)
            .collect()
    }

    fn show(&self, focus: Focus) -> Result<String, String> {
        self.app
            .emit("hub://show", &focus.path)
            .map_err(|e| format!("The app's window did not take it: {e}"))?;
        Ok(format!("Showing {} in the app's window.", focus.path))
    }
}

/// The project that is open: its hub, its chat, and the MCP server its turns read the window
/// through.
struct Open {
    folder: PathBuf,
    hub: Hub,
    room: Arc<Room>,
    window: Arc<Window>,
    _mcp: Server,
}

impl Open {
    /// The project as the window shows it.
    fn opened(&self) -> Opened {
        Opened {
            id: project::project_id(&self.folder),
            name: self
                .folder
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            folder: self.folder.to_string_lossy().into_owned(),
            url: self.hub.url(),
            version: self.hub.version.clone(),
            adopted: self.hub.adopted,
            prototypes: project::prototypes(&self.folder),
            chat: self.room.view(),
        }
    }
}

struct Desk {
    env: Env,
    open: Mutex<Option<Open>>,
    /// Held while a project opens: two opens at once would each start a dev server on the
    /// same port, and the one that lost the port would be the one kept.
    opening: Mutex<()>,
}

impl Desk {
    fn room(&self) -> Result<Arc<Room>, String> {
        let open = self
            .open
            .lock()
            .map_err(|_| "The app lost track of the project.")?;
        open.as_ref()
            .map(|o| o.room.clone())
            .ok_or_else(|| "No project is open.".into())
    }

    /// Close the project: stop its turn, and the dev server the app started.
    fn close(&self) {
        let taken = self.open.lock().ok().and_then(|mut o| o.take());
        if let Some(open) = taken {
            open.room.stop();
            open.hub.stop();
        }
    }
}

/// Claude Code on this Mac, and whether an API key is kept.
#[derive(Serialize)]
struct Claude {
    #[serde(flatten)]
    state: ClaudeState,
    has_key: bool,
}

#[tauri::command(async)]
fn claude_state(desk: State<'_, Desk>) -> Claude {
    Claude {
        state: claude::state(&desk.env),
        has_key: keychain::get().is_some(),
    }
}

#[tauri::command(async)]
fn claude_offers(desk: State<'_, Desk>) -> Option<Offers> {
    let folder = desk.open.lock().ok()?.as_ref().map(|o| o.folder.clone())?;
    claude::offers(&desk.env, &folder)
}

/// The folder the app was started with, as in `open -a "Design Hub" --args <folder>`: the
/// window opens it at once.
#[tauri::command]
fn launch_folder() -> Option<String> {
    std::env::args().nth(1).filter(|a| Path::new(a).is_dir())
}

#[tauri::command]
fn projects(desk: State<'_, Desk>) -> Vec<Known> {
    project::known(&desk.env.home)
}

#[tauri::command]
fn forget_project(desk: State<'_, Desk>, folder: String) -> Result<(), String> {
    project::forget(&desk.env.home, &folder)
}

/// The open project, as the window shows it.
#[derive(Serialize)]
struct Opened {
    id: String,
    name: String,
    folder: String,
    url: String,
    version: String,
    /// The dev server was already running, so the app leaves it running when it closes.
    adopted: bool,
    prototypes: Vec<Prototype>,
    chat: View,
}

fn failed(message: impl Into<String>) -> OpenError {
    OpenError::Failed {
        message: message.into(),
    }
}

#[tauri::command(async)]
fn open_project(
    app: AppHandle,
    desk: State<'_, Desk>,
    folder: String,
) -> Result<Opened, OpenError> {
    let _one = desk.opening.lock().unwrap_or_else(|p| p.into_inner());
    let folder = project::real(Path::new(&folder));
    // Asked for the project that is already open: it is the answer.
    if let Ok(open) = desk.open.lock()
        && let Some(o) = open.as_ref().filter(|o| o.folder == folder)
    {
        return Ok(o.opened());
    }
    desk.close();
    let progress = app.clone();
    let hub = project::open(&desk.env, &folder, &|step| {
        let _ = progress.emit("open://progress", step);
    })?;
    let window = Arc::new(Window {
        app: app.clone(),
        folder: folder.clone(),
        hub: hub.url(),
        frame: Mutex::new(json!({"href": format!("{}/", hub.url())})),
    });
    let mcp = Server::start(window.clone()).map_err(failed)?;
    let config = mcp
        .write_config(
            &project::state_dir(&desk.env.home).join("mcp"),
            &format!("{}.json", project::project_id(&folder)),
        )
        .map_err(|e| failed(format!("The app could not write its MCP config: {e}")))?;
    let teller = app.clone();
    let tell: Tell = Arc::new(move |told: Told| {
        let _ = teller.emit("chat://told", &told);
    });
    let room = Room::open(desk.env.clone(), &folder, Some(config), tell);
    let _ = project::remember(&desk.env.home, &folder, now_ms());
    let open = Open {
        folder,
        hub,
        room,
        window,
        _mcp: mcp,
    };
    let opened = open.opened();
    if let Ok(mut kept) = desk.open.lock() {
        *kept = Some(open);
    }
    Ok(opened)
}

#[tauri::command(async)]
fn close_project(desk: State<'_, Desk>) {
    desk.close();
}

#[tauri::command(async)]
fn upgrade_project(desk: State<'_, Desk>, folder: String) -> Result<(), OpenError> {
    project::upgrade(&desk.env, Path::new(&folder))
}

#[tauri::command]
fn prototypes(desk: State<'_, Desk>) -> Vec<Prototype> {
    let folder = desk
        .open
        .lock()
        .ok()
        .and_then(|o| o.as_ref().map(|o| o.folder.clone()));
    folder.map(|f| project::prototypes(&f)).unwrap_or_default()
}

/// The window says where its hub frame is now.
#[tauri::command]
fn set_frame(desk: State<'_, Desk>, frame: Value) {
    if let Ok(open) = desk.open.lock()
        && let Some(o) = open.as_ref()
        && frame["href"]
            .as_str()
            .is_some_and(|h| h.starts_with(&o.window.hub))
        && let Ok(mut kept) = o.window.frame.lock()
    {
        *kept = frame;
    }
}

#[tauri::command]
fn chat_view(desk: State<'_, Desk>) -> Result<View, String> {
    Ok(desk.room()?.view())
}

#[tauri::command(async)]
fn chat_send(
    desk: State<'_, Desk>,
    text: String,
    images: Vec<Image>,
    model: Option<String>,
    effort: Option<String>,
) -> Result<(), String> {
    desk.room()?.send(&text, &images, model, effort)
}

#[tauri::command]
fn chat_stop(desk: State<'_, Desk>) -> Result<(), String> {
    desk.room()?.stop();
    Ok(())
}

#[tauri::command]
fn chat_answer(desk: State<'_, Desk>, id: String, allow: bool) -> Result<(), String> {
    desk.room()?.answer(&id, allow)
}

#[tauri::command(async)]
fn chat_revert(desk: State<'_, Desk>, turn: i64) -> Result<usize, String> {
    desk.room()?.revert(turn)
}

#[tauri::command(async)]
fn chat_terminal(desk: State<'_, Desk>) -> Result<(), String> {
    desk.room()?.open_in_terminal()
}

#[tauri::command]
fn chat_new(desk: State<'_, Desk>) -> Result<(), String> {
    desk.room()?.clear()
}

/// Keep a Console API key in the Keychain. It is never sent back to the window.
#[tauri::command]
fn key_set(key: String) -> Result<(), String> {
    keychain::set(&key)
}

#[tauri::command]
fn key_clear() -> Result<(), String> {
    keychain::clear()
}

/// A page outside the project, such as the studio's site, in a window of its own: a plain web
/// page, with none of the app's commands. No capability names these windows, so nothing in
/// them reaches the app.
#[tauri::command]
fn open_web(app: AppHandle, url: String) -> Result<(), String> {
    let parsed: tauri::Url = url.parse().map_err(|_| "That is not an address.")?;
    if !matches!(parsed.scheme(), "https" | "http") {
        return Err("Only web pages open in a window.".into());
    }
    let label = format!("web-{}", now_ms());
    let title = parsed.host_str().unwrap_or("Web page").to_string();
    WebviewWindowBuilder::new(&app, label, WebviewUrl::External(parsed))
        .title(title)
        .inner_size(1180.0, 820.0)
        .build()
        .map(|_| ())
        .map_err(|e| format!("The page did not open: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Desk {
            env: Env::read(),
            open: Mutex::new(None),
            opening: Mutex::new(()),
        })
        .setup(|app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Design Hub")
                .inner_size(1440.0, 900.0)
                .min_inner_size(960.0, 600.0)
                // No title bar of the system's: the window's own headers sit under its buttons.
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .traffic_light_position(tauri::LogicalPosition::new(18.0, 24.0))
                // In the hub's frame only: it says where the frame is (frame.js).
                .initialization_script_for_all_frames(include_str!("frame.js"))
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            claude_state,
            claude_offers,
            launch_folder,
            projects,
            forget_project,
            open_project,
            close_project,
            upgrade_project,
            prototypes,
            set_frame,
            chat_view,
            chat_send,
            chat_stop,
            chat_answer,
            chat_revert,
            chat_terminal,
            chat_new,
            key_set,
            key_clear,
            open_web,
        ])
        .build(tauri::generate_context!())
        .expect("the Design Hub app starts");
    app.run(|handle, event| {
        // Closing the app stops the dev server it started and any running turn.
        if matches!(event, RunEvent::Exit) {
            handle.state::<Desk>().close();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_artboard_is_read_from_the_frames_address() {
        let protos = vec!["sample-list".to_string(), "sample-page".to_string()];
        let frame = json!({"href": "http://localhost:3100/sample-list/?theme=dark&v=2#/items/4", "width": 900, "height": 700, "title": "Sample list"});
        let a = artboard(&frame, "http://localhost:3100", &protos);
        assert_eq!(a["prototype"], "sample-list");
        assert_eq!(a["variant"], 2);
        assert_eq!(a["address"], "/sample-list/?theme=dark&v=2#/items/4");
        assert_eq!(a["viewport"]["width"], 900);
        // The index, a guide and the dev studio are no prototype.
        for href in [
            "http://localhost:3100/",
            "http://localhost:3100/guide/sample/",
            "http://localhost:3100/_studio/#/",
        ] {
            let a = artboard(&json!({"href": href}), "http://localhost:3100", &protos);
            assert_eq!(a["prototype"], Value::Null, "{href}");
            assert_eq!(a["variant"], Value::Null);
        }
    }
}
