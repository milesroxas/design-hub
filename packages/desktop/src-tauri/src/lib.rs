//! The window around the core: the app's commands, the events it sends its window, and the
//! projects that are open. Everything that decides something is in `design-hub-desktop-core`.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use design_hub_desktop_core::agent::claude::{self, ClaudeState, Offers};
use design_hub_desktop_core::allowed::{self, Allowed};
use design_hub_desktop_core::appearance::{self, Appearance};
use design_hub_desktop_core::chat::{self, Image, Place, Room, Selection, View};
use design_hub_desktop_core::chats::{self, Chats, Listed, Tabs, TellChat};
use design_hub_desktop_core::env::Env;
use design_hub_desktop_core::faces;
use design_hub_desktop_core::items::{Picture, now_ms};
use design_hub_desktop_core::keychain;
use design_hub_desktop_core::mcp::{Focus, Screen, Server};
use design_hub_desktop_core::project::{
    self, Hub, Known, OpenError, Prototype, Shot, Standing, Taken,
};
use design_hub_desktop_core::steps::{self, Step, Stopped};
use design_hub_desktop_core::studio::{self, Loose, Switch};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::{
    AppHandle, Emitter, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

/// What the app's window shows, as the agent reads it.
struct Window {
    app: AppHandle,
    env: Env,
    folder: PathBuf,
    hub: String,
    /// The stage as the window last reported it (`src/screen.ts`): its mode, its artboards and
    /// the elements the person selected.
    screen: Mutex<Value>,
    front: Front,
}

/// The folder of the project the window shows.
type Front = Arc<Mutex<Option<PathBuf>>>;

impl Window {
    fn screen(&self) -> Value {
        self.screen.lock().map(|s| s.clone()).unwrap_or_default()
    }
}

impl Screen for Window {
    fn canvas(&self) -> Value {
        let screen = self.screen();
        json!({
            "project": {"name": self.folder.file_name().map(|n| n.to_string_lossy().into_owned()), "folder": self.folder},
            "hub": self.hub,
            "mode": screen["mode"],
            "artboards": screen["artboards"],
            "prototypes": self.prototypes(),
            "note": "In `page` mode the one artboard is the prototype's own page beside the chat, full size. In `project` mode the person looks at the list of the project's prototypes, and in `guide` mode at a milestone's guide. `moved` holds the dials the person set away from what the prototype opens with.",
        })
    }

    fn selection(&self) -> Value {
        self.screen()["selection"].clone()
    }

    fn shoot(&self, shot: &Shot) -> Result<Taken, String> {
        project::screenshot(&self.env, &self.folder, shot)
    }

    fn keep(&self, shot: &Shot, taken: &Taken) -> Option<Picture> {
        let title = project::prototypes(&self.folder)
            .into_iter()
            .find(|p| p.slug == shot.prototype)
            .map_or_else(|| shot.prototype.clone(), |p| p.title);
        chat::keep_picture(&self.env.home, &self.folder, &title, shot, taken).ok()
    }

    fn prototypes(&self) -> Vec<String> {
        project::prototypes(&self.folder)
            .into_iter()
            .map(|p| p.slug)
            .collect()
    }

    fn show(&self, focus: Focus) -> Result<String, String> {
        // A turn can go on in a project the person left: it never moves the one they look at.
        if self
            .front
            .lock()
            .map_or(true, |f| *f != Some(self.folder.clone()))
        {
            return Err(
                "The person is not looking at this project now, so nothing was shown. Say in the chat what to look at."
                    .into(),
            );
        }
        self.app
            .emit("hub://show", &focus)
            .map_err(|e| format!("The app's window did not take it: {e}"))?;
        Ok(format!("Showing {} in the app's window.", focus.path))
    }
}

/// A project that is open: its chats, and what it shows. The Studio folder, whose chats are of no
/// project, has only the chats.
struct Open {
    folder: PathBuf,
    chats: Arc<Chats>,
    shows: Option<Shows>,
    /// What its turns reach the app through.
    _mcp: Server,
}

/// A project's hub, and the window as its turns read it.
struct Shows {
    hub: Hub,
    window: Arc<Window>,
}

impl Open {
    /// The project as the window shows it.
    fn opened(&self) -> Opened {
        let shown = self.shows.as_ref().map(|s| &s.hub);
        Opened {
            id: project::project_id(&self.folder),
            name: self
                .folder
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            folder: self.folder.to_string_lossy().into_owned(),
            url: shown.map(Hub::url).unwrap_or_default(),
            version: shown.map(|h| h.version.clone()).unwrap_or_default(),
            adopted: shown.is_some_and(|h| h.adopted),
            chats: self.chats.tabs(),
        }
    }
}

/// How many projects stay open with nothing running in them, so going back to one is at once.
/// Each has a dev server of its own.
const KEPT: usize = 3;

/// The projects that are open, the one shown last at the end: those the person was in last, and
/// each one they left while Claude worked in it.
struct Desk {
    env: Env,
    open: Mutex<Vec<Open>>,
    front: Front,
    /// Held while a project opens: two opens at once would each start a dev server on the
    /// same port, and the one that lost the port would be the one kept.
    opening: Mutex<()>,
    /// Held while prototypes are drawn: one browser at a time.
    drawing: Mutex<()>,
}

impl Desk {
    /// What `read` takes from the project the window shows.
    fn of<T>(&self, read: impl FnOnce(&Open) -> T) -> Result<T, String> {
        let front = self.front().ok_or("No project is open.")?;
        self.at(&front, read)
    }

    /// The open project in `folder`, whether or not the window shows it.
    fn at<T>(&self, folder: &Path, read: impl FnOnce(&Open) -> T) -> Result<T, String> {
        let open = self
            .open
            .lock()
            .map_err(|_| "The app lost track of the project.")?;
        open.iter()
            .find(|o| o.folder == folder)
            .map(read)
            .ok_or_else(|| "That project is not open.".into())
    }

    /// What `read` takes from what the project the window shows has to show.
    fn shown<T>(&self, read: impl FnOnce(&Open, &Shows) -> T) -> Result<T, String> {
        self.of(|o| o.shows.as_ref().map(|s| read(o, s)))?
            .ok_or_else(|| "This chat is about no project.".into())
    }

    fn front(&self) -> Option<PathBuf> {
        self.front.lock().ok()?.clone()
    }

    fn show(&self, folder: Option<PathBuf>) {
        if let Ok(mut front) = self.front.lock() {
            *front = folder;
        }
    }

    fn chats(&self) -> Result<Arc<Chats>, String> {
        self.of(|o| o.chats.clone())
    }

    fn room(&self, chat: &str) -> Result<Arc<Room>, String> {
        self.chats()?.room(chat)
    }

    /// Whether Claude works in this project.
    fn works(&self, folder: &Path) -> bool {
        self.open
            .lock()
            .is_ok_and(|open| open.iter().any(|o| o.folder == folder && o.chats.running()))
    }

    /// Close every project `ends` picks: stop its turn, and the dev server the app started.
    fn close(&self, ends: impl Fn(&Open) -> bool) {
        let taken: Vec<Open> = match self.open.lock() {
            Ok(mut open) => open.extract_if(.., |o| ends(o)).collect(),
            Err(_) => return,
        };
        // Each server has a moment to end, so they end side by side.
        std::thread::scope(|all| {
            for open in &taken {
                all.spawn(|| {
                    open.chats.stop();
                    if let Some(shows) = &open.shows {
                        shows.hub.stop();
                    }
                });
            }
        });
    }

    /// Close the projects shown longest ago, past those that stay open. One Claude works in is
    /// never closed.
    fn trim(&self, most: usize) {
        let idle: Vec<PathBuf> = match self.open.lock() {
            Ok(open) => open
                .iter()
                .rev()
                .filter(|o| !o.chats.running())
                .map(|o| o.folder.clone())
                .collect(),
            Err(_) => return,
        };
        let ends = idle.get(most..).unwrap_or_default();
        self.close(|o| ends.contains(&o.folder) && !o.chats.running());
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
    let folder = desk.of(|o| o.folder.clone()).ok()?;
    claude::offers(&desk.env, &folder)
}

/// Every window of the app follows it, and so do the pages in them.
fn theme(picked: Appearance) -> Option<tauri::Theme> {
    match picked {
        Appearance::Mac => None,
        Appearance::Light => Some(tauri::Theme::Light),
        Appearance::Dark => Some(tauri::Theme::Dark),
    }
}

#[tauri::command]
fn appearance(desk: State<'_, Desk>) -> Appearance {
    appearance::read(&desk.env.home)
}

#[tauri::command]
fn appearance_set(
    app: AppHandle,
    desk: State<'_, Desk>,
    appearance: Appearance,
) -> Result<(), String> {
    app.set_theme(theme(appearance));
    appearance::write(&desk.env.home, appearance)
}

#[tauri::command]
fn allowed(desk: State<'_, Desk>) -> Allowed {
    allowed::read(&desk.env.home)
}

#[tauri::command]
fn allowed_remove(desk: State<'_, Desk>, folder: String, rule: String) -> Result<(), String> {
    allowed::remove(&desk.env.home, Path::new(&folder), &rule)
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

#[tauri::command(async)]
fn put_in_studio(
    desk: State<'_, Desk>,
    folder: String,
    studio: Option<String>,
) -> Result<(), String> {
    let _one = desk.opening.lock().unwrap_or_else(|p| p.into_inner());
    project::put_in_studio(&desk.env.home, &folder, studio)
}

#[tauri::command(async)]
fn forget_project(desk: State<'_, Desk>, folder: String) -> Result<(), String> {
    let _one = desk.opening.lock().unwrap_or_else(|p| p.into_inner());
    let at = PathBuf::from(&folder);
    if desk.works(&at) {
        return Err("Claude is working in this project. Stop it first.".into());
    }
    desk.close(|o| o.folder == at);
    faces::forget(&desk.env.home, &at);
    allowed::forget(&desk.env.home, &at)?;
    project::forget(&desk.env.home, &folder)
}

/// A project's prototypes, each with its last picture.
#[derive(Serialize)]
struct Shelf {
    folder: String,
    prototypes: Vec<Framed>,
    /// The milestones with a guide.
    guides: Vec<String>,
}

#[derive(Serialize)]
struct Framed {
    #[serde(flatten)]
    prototype: Prototype,
    face: Option<String>,
    /// When the picture was drawn: a new one has the same name.
    drawn: i64,
}

/// The prototypes of every project this Mac knows, open or not.
#[tauri::command(async)]
fn prototypes_everywhere(desk: State<'_, Desk>) -> Vec<Shelf> {
    let home = &desk.env.home;
    let framed = |folder: &Path, prototype: Prototype| {
        let face = faces::of(home, folder, &prototype.slug);
        let (face, drawn) = face.map_or((None, 0), |(file, at)| (Some(file), at));
        Framed {
            prototype,
            face,
            drawn,
        }
    };
    project::known(home)
        .into_iter()
        .map(|known| {
            let folder = Path::new(&known.folder);
            let all = project::prototypes(folder).into_iter();
            Shelf {
                prototypes: all.map(|p| framed(folder, p)).collect(),
                guides: project::guides(folder),
                folder: known.folder,
            }
        })
        .collect()
}

/// Draw the open project's prototypes that changed since their last picture, one at a time, and
/// tell the window of each. It ends once the person is in another project.
#[tauri::command(async)]
fn draw_faces(app: AppHandle, desk: State<'_, Desk>) {
    let Ok((folder, port)) = desk.shown(|o, s| (o.folder.clone(), s.hub.port)) else {
        return;
    };
    let _one = desk.drawing.lock().unwrap_or_else(|p| p.into_inner());
    for slug in faces::stale(&desk.env.home, &folder) {
        if desk.front().as_ref() != Some(&folder) {
            return;
        }
        if faces::draw(&desk.env, &folder, port, &slug).is_ok() {
            let _ = app.emit("faces://drawn", &slug);
        }
    }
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
    chats: Tabs,
}

/// Claude in the chat `chat`, of no project, moves the person to one.
#[derive(Clone, Serialize)]
struct Moved {
    chat: String,
    #[serde(flatten)]
    to: Switch,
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
    // Asked for a project that is already open: it is the answer.
    let front = |folder: &PathBuf| {
        desk.show(Some(folder.clone()));
        desk.of(Open::opened)
    };
    if let Ok(opened) = front(&folder) {
        if let Ok(mut open) = desk.open.lock()
            && let Some(at) = open.iter().position(|o| o.folder == folder)
        {
            let shown = open.remove(at);
            open.push(shown);
        }
        return Ok(opened);
    }
    desk.show(None);
    desk.trim(KEPT - 1);
    let teller = app.clone();
    let tell: TellChat = Arc::new(move |told| {
        let _ = teller.emit("chat://told", &told);
    });
    let keep = |shows: Option<Shows>, mcp: Server| {
        let config = mcp
            .write_config(
                &project::state_dir(&desk.env.home).join("mcp"),
                &format!("{}.json", project::project_id(&folder)),
            )
            .map_err(|e| failed(format!("The app could not write its MCP config: {e}")))?;
        let place = Place::new(desk.env.clone(), &folder, Some(config));
        let chats = Arc::new(Chats::open(place, tell));
        if let Ok(mut open) = desk.open.lock() {
            open.push(Open {
                folder: folder.clone(),
                chats,
                shows,
                _mcp: mcp,
            });
        }
        front(&folder).map_err(failed)
    };
    if studio::folder(&desk.env.home).map_err(failed)? == folder {
        let (app, from) = (app.clone(), folder.clone());
        let loose = Loose::new(&desk.env.home, move |to| {
            let working = app.state::<Desk>().at(&from, |o| o.chats.working())?;
            let chat = working.ok_or("The chat ended, so the app stays here.")?;
            app.emit("chat://switch", Moved { chat, to })
                .map_err(|e| format!("The app's window did not take it: {e}"))
        });
        return keep(None, Server::start(Arc::new(loose)).map_err(failed)?);
    }
    // The project's dev server reads the token when an edit comes.
    project::edit_token(&desk.env.home).map_err(failed)?;
    let progress = app.clone();
    let hub = project::open(&desk.env, &folder, &|step| {
        let _ = progress.emit("open://progress", step);
    })?;
    let window = Arc::new(Window {
        app: app.clone(),
        env: desk.env.clone(),
        folder: folder.clone(),
        hub: hub.url(),
        screen: Mutex::new(json!({"mode": "project", "artboards": [], "selection": []})),
        front: desk.front.clone(),
    });
    let mcp = Server::start(window.clone()).map_err(failed)?;
    let _ = project::remember(&desk.env.home, &folder, now_ms());
    keep(Some(Shows { hub, window }), mcp)
}

/// The scheme of a link into the app (`core/asks.ts` in the package, `Info.plist` here).
const SCHEME: &str = "design-hub";

/// The link the app was last opened with, until the window takes it.
#[derive(Default)]
struct Link(Mutex<Option<String>>);

/// Hold a link for the window and bring the window to the front. The window reads what the link
/// asks and refuses what it does not know (`useAsks.ts`): nothing is run from here.
fn came(app: &AppHandle, link: &tauri::Url) {
    if link.scheme() != SCHEME {
        return;
    }
    if let Ok(mut held) = app.state::<Link>().0.lock() {
        *held = Some(link.to_string());
    }
    let _ = app.emit("link://came", ());
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn link_take(link: State<'_, Link>) -> Option<String> {
    link.0.lock().ok()?.take()
}

/// The folder whose chats are of no project, and whether `host` is a studio of this Mac's.
#[derive(Serialize)]
struct Studio {
    folder: String,
    known: bool,
}

#[tauri::command(async)]
fn studio(desk: State<'_, Desk>, host: String) -> Result<Studio, String> {
    let home = &desk.env.home;
    Ok(Studio {
        folder: studio::folder(home)?.to_string_lossy().into_owned(),
        known: studio::knows(home, &host),
    })
}

/// Every studio this Mac works in.
#[tauri::command]
fn studios(desk: State<'_, Desk>) -> Vec<studio::Studio> {
    studio::all(&desk.env.home)
}

/// A studio's own page, in the person's browser, where they are signed in to it. Its buttons
/// come back here as links.
#[tauri::command]
fn open_studio(desk: State<'_, Desk>, host: String) -> Result<(), String> {
    if !studio::knows(&desk.env.home, &host) {
        return Err(format!("This Mac has not joined {host} yet."));
    }
    tauri_plugin_opener::open_url(format!("https://{host}/"), None::<&str>)
        .map_err(|e| format!("The studio page did not open: {e}"))
}

/// The newest Design Hub on npm, or none when npm does not answer.
#[tauri::command(async)]
fn newest_hub(desk: State<'_, Desk>) -> Option<String> {
    project::newest(&desk.env)
}

/// One step of what a studio page asked for, once the person said yes to it.
#[tauri::command(async)]
fn studio_step(desk: State<'_, Desk>, host: String, step: Step) -> Result<Value, Stopped> {
    let answer = steps::run(&desk.env, &host, &step)?;
    if let Some(page) = steps::sign_in_page(&step, &answer) {
        let _ = tauri_plugin_opener::open_url(page, None::<&str>);
    }
    Ok(answer)
}

/// The chats of every project this Mac knows, newest first.
#[tauri::command(async)]
fn chats_everywhere(desk: State<'_, Desk>) -> Vec<Listed> {
    let open: Vec<Arc<Chats>> = match desk.open.lock() {
        Ok(open) => open.iter().map(|o| o.chats.clone()).collect(),
        Err(_) => vec![],
    };
    let mut places = project::known(&desk.env.home);
    places.push(studio::place(&desk.env.home));
    chats::everywhere(&desk.env.home, &places, &open)
}

/// How the open project's dev server stands: the app's own can crash, one started in a terminal
/// goes with it, and an update of Design Hub takes the files from under either.
#[tauri::command(async)]
fn hub_standing(desk: State<'_, Desk>) -> Standing {
    desk.shown(|o, s| s.hub.standing(&o.folder))
        .unwrap_or(Standing::Runs)
}

/// Start the open project's dev server again, on the same port. The chat and the window stay.
#[tauri::command(async)]
fn restart_hub(desk: State<'_, Desk>) -> Result<(), String> {
    let _one = desk.opening.lock().unwrap_or_else(|p| p.into_inner());
    let (folder, port) = desk.shown(|o, s| (o.folder.clone(), s.hub.port))?;
    match desk.shown(|o, s| (s.hub.standing(&o.folder), s.hub.adopted))? {
        (Standing::Runs, _) => return Ok(()),
        (Standing::Replaced, true) => {
            return Err("The project’s dev server runs in a terminal. Stop it there with Control-C, then start it again here.".into());
        }
        _ => desk.shown(|_, s| s.hub.stop())?,
    }
    let hub = project::open(&desk.env, &folder, &|_| {}).map_err(|why| match why {
        OpenError::Failed { message } => message,
        _ => "Close the project and open it again.".into(),
    })?;
    // The window's pages are on the old address.
    if hub.port != port {
        return Err("The project's port changed. Close the project and open it again.".into());
    }
    let mut open = desk
        .open
        .lock()
        .map_err(|_| "The app lost track of the project.")?;
    // One closed meanwhile takes its new server with it.
    if let Some(shows) = open
        .iter_mut()
        .find(|o| o.folder == folder)
        .and_then(|o| o.shows.as_mut())
    {
        shows.hub = hub;
    }
    Ok(())
}

#[tauri::command(async)]
fn upgrade_project(desk: State<'_, Desk>, folder: String) -> Result<(), OpenError> {
    let _one = desk.opening.lock().unwrap_or_else(|p| p.into_inner());
    let at = project::real(Path::new(&folder));
    if desk.works(&at) {
        return Err(failed("Claude is working in this project."));
    }
    project::upgrade(&desk.env, &at)
}

/// The window says what its stage shows now.
#[tauri::command]
fn set_screen(desk: State<'_, Desk>, screen: Value) -> Result<(), String> {
    let window = desk.shown(|_, s| s.window.clone())?;
    if let Ok(mut kept) = window.screen.lock() {
        *kept = screen;
    }
    Ok(())
}

/// Open the file on a chat's card in the Mac's own app for it, or show it in the Finder. The
/// window names the row and which of its cards, never a file.
#[tauri::command(async)]
fn open_file(
    desk: State<'_, Desk>,
    chat: String,
    id: String,
    n: usize,
    reveal: bool,
) -> Result<(), String> {
    let file = desk.room(&chat)?.file(&id, n)?;
    match reveal {
        true => tauri_plugin_opener::reveal_item_in_dir(file),
        false => tauri_plugin_opener::open_path(file, None::<&str>),
    }
    .map_err(|e| format!("The file did not open: {e}"))
}

/// Open a page of an open project's hub in the person's own browser. The window names the page,
/// never another address.
#[tauri::command(async)]
fn open_browser(desk: State<'_, Desk>, folder: String, path: String) -> Result<(), String> {
    let hub = desk
        .at(Path::new(&folder), |o| {
            o.shows.as_ref().map(|s| s.hub.url())
        })?
        .ok_or("This chat is about no project.")?;
    let path = path.trim_start_matches('/');
    tauri_plugin_opener::open_url(format!("{hub}/{path}"), None::<&str>)
        .map_err(|e| format!("The browser did not open: {e}"))
}

/// The canvas of the open project in `folder`, as the person left it.
#[tauri::command]
fn canvas_read(desk: State<'_, Desk>, folder: String) -> Result<Value, String> {
    let open = desk.at(Path::new(&folder), |o| o.folder.clone())?;
    Ok(project::read_canvas(&open))
}

/// Keep the canvas of the project at `folder`. The window names it, because a write can arrive
/// after the person moved to another project.
#[tauri::command(async)]
fn canvas_write(desk: State<'_, Desk>, folder: String, canvas: Value) -> Result<(), String> {
    let open = desk.at(Path::new(&folder), |o| o.folder.clone())?;
    project::write_canvas(&open, &canvas)
}

/// Write what the person changed by hand to the project's source, as one step of the chat that
/// shows, which they can revert. `said` is each change as a line.
#[tauri::command(async)]
fn keep_edits(
    desk: State<'_, Desk>,
    chat: String,
    edits: Value,
    said: Vec<String>,
) -> Result<(), String> {
    let (chats, port) = desk.shown(|o, s| (o.chats.clone(), s.hub.port))?;
    chats.keep_edits(&chat, said, || project::edit(&desk.env.home, port, &edits))
}

/// Have a project's dev server do something to a prototype's concepts that the prototype does not feel.
#[tauri::command(async)]
fn concept_do(desk: State<'_, Desk>, folder: String, ask: Value) -> Result<Value, String> {
    let port = desk
        .at(Path::new(&folder), |o| o.shows.as_ref().map(|s| s.hub.port))?
        .ok_or("This chat is about no project.")?;
    project::concept(&desk.env.home, port, &ask)
}

/// The same for what the person may want back: one step of the chat that shows, which they can
/// revert. `said` is what was done, as a line.
#[tauri::command(async)]
fn concept_keep(
    desk: State<'_, Desk>,
    chat: String,
    ask: Value,
    said: String,
) -> Result<(), String> {
    let (chats, port) = desk.shown(|o, s| (o.chats.clone(), s.hub.port))?;
    chats.keep_edits(&chat, vec![said], || {
        project::concept(&desk.env.home, port, &ask).map(|answer| project::files_of(&answer))
    })
}

/// Have a project's dev server do what the presentation's editor asks. The window passes on what
/// the editor's frame said, after checking that it is about the open presentation. The editor
/// saves a moment after a change, when the person may be in another project.
#[tauri::command(async)]
fn deck_do(desk: State<'_, Desk>, folder: String, ask: Value) -> Result<Value, String> {
    let port = desk
        .at(Path::new(&folder), |o| o.shows.as_ref().map(|s| s.hub.port))?
        .ok_or("This chat is about no project.")?;
    project::deck(&desk.env.home, port, &ask)
}

/// Have something done to a prototype of an open project by its dev server: its status, who sees
/// it in the studio, or a request of its comments.
#[tauri::command(async)]
fn prototype_do(desk: State<'_, Desk>, folder: String, ask: Value) -> Result<Value, String> {
    let port = desk
        .at(Path::new(&folder), |o| o.shows.as_ref().map(|s| s.hub.port))?
        .ok_or("This chat is about no project.")?;
    project::prototype(&desk.env.home, port, &ask)
}

/// Open a file the project exported in the Mac's own app for it.
#[tauri::command(async)]
fn open_export(desk: State<'_, Desk>, file: String) -> Result<(), String> {
    let file = project::exported(&desk.of(|o| o.folder.clone())?, &file)?;
    tauri_plugin_opener::open_path(file, None::<&str>)
        .map_err(|e| format!("The file did not open: {e}"))
}

/// Show a chat of the open project.
#[tauri::command(async)]
fn chat_show(desk: State<'_, Desk>, chat: String) -> Result<Tabs, String> {
    desk.chats()?.show(&chat)
}

/// A chat of the project in `folder` as it is kept, while that project is still starting.
#[tauri::command(async)]
fn chat_peek(desk: State<'_, Desk>, folder: String, chat: String) -> Option<View> {
    chats::peek(&desk.env.home, Path::new(&folder), &chat)
}

/// The window shows the prototype `slug` beside a chat from now on.
#[tauri::command(async)]
fn chat_about(desk: State<'_, Desk>, chat: String, slug: Option<String>) -> Result<(), String> {
    desk.room(&chat)?.turn_to(slug);
    Ok(())
}

#[tauri::command(async)]
fn chat_send(
    desk: State<'_, Desk>,
    chat: String,
    text: String,
    images: Vec<Image>,
    model: Option<String>,
    effort: Option<String>,
    selection: Option<Selection>,
) -> Result<(), String> {
    let selection = selection.unwrap_or_default();
    desk.chats()?
        .send(&chat, &text, &images, model, effort, selection)
}

#[tauri::command]
fn chat_stop(desk: State<'_, Desk>, chat: String) -> Result<(), String> {
    desk.room(&chat)?.stop();
    Ok(())
}

#[tauri::command]
fn chat_answer(
    desk: State<'_, Desk>,
    chat: String,
    id: String,
    allow: bool,
    always: Option<bool>,
    answers: Option<serde_json::Value>,
) -> Result<(), String> {
    desk.room(&chat)?
        .answer(&id, allow, always == Some(true), answers)
}

#[tauri::command(async)]
fn chat_revert(desk: State<'_, Desk>, chat: String, turn: i64) -> Result<usize, String> {
    desk.room(&chat)?.revert(turn)
}

/// A new chat.
#[tauri::command(async)]
fn chat_new(desk: State<'_, Desk>) -> Result<Tabs, String> {
    Ok(desk.chats()?.new_chat())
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
/// them reaches the app but a link of the app's own, which asks no more there than in a browser.
#[tauri::command]
fn open_web(app: AppHandle, url: String) -> Result<(), String> {
    let parsed: tauri::Url = url.parse().map_err(|_| "That is not an address.")?;
    if !matches!(parsed.scheme(), "https" | "http") {
        return Err("Only web pages open in a window.".into());
    }
    let asked = app.clone();
    let label = format!("web-{}", now_ms());
    let title = parsed.host_str().unwrap_or("Web page").to_string();
    WebviewWindowBuilder::new(&app, label, WebviewUrl::External(parsed))
        .title(title)
        .inner_size(1180.0, 820.0)
        // The studio page then sends its requests here without asking where they go (shell/ask.ts).
        .initialization_script("window.__designHubAsks = true;")
        .on_navigation(move |to| {
            came(&asked, to);
            to.scheme() != SCHEME
        })
        .build()
        .map(|_| ())
        .map_err(|e| format!("The page did not open: {e}"))
}

/// The two windows of a presentation being given.
const SLIDES: &str = "slides";
const NOTES: &str = "notes";

/// Give a presentation: its slides over a whole screen, and its notes in a window on the screen
/// the app is on. With two screens the slides take the other one. Both are plain pages of the
/// project's dev server, with none of the app's commands, and closing one ends both.
#[tauri::command(async)]
fn present(app: AppHandle, desk: State<'_, Desk>, slug: String, at: String) -> Result<(), String> {
    let (hub, folder) = desk.shown(|o, s| (s.hub.url(), o.folder.clone()))?;
    let page = |what: &str| project::present_url(&hub, &folder, &slug, what, &at);
    let (slides, notes) = (page("present")?, page("presenter")?);
    present_end(app.clone());
    let main = app.get_webview_window("main");
    let here = main
        .as_ref()
        .and_then(|w| w.current_monitor().ok().flatten());
    let other = app
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .find(|m| here.as_ref().is_some_and(|h| h.position() != m.position()));
    let failed = |e: tauri::Error| format!("The presentation did not open: {e}");
    let open = |label: &str, url: String| {
        let url = url.parse().map_err(|_| "That is not an address.")?;
        Ok::<_, String>(WebviewWindowBuilder::new(
            &app,
            label,
            WebviewUrl::External(url),
        ))
    };
    let notes = open(NOTES, notes)?
        .title("Speaker notes")
        .inner_size(1180.0, 760.0)
        .build()
        .map_err(failed)?;
    let mut slides = open(SLIDES, slides)?.title("Slides");
    if let Some(screen) = other.as_ref() {
        let at = screen.position().to_logical::<f64>(screen.scale_factor());
        slides = slides.position(at.x, at.y);
    }
    let slides = slides.fullscreen(true).build().map_err(failed)?;
    for window in [&notes, &slides] {
        let app = app.clone();
        window.on_window_event(move |event| {
            if matches!(event, WindowEvent::Destroyed) {
                present_end(app.clone());
            }
        });
    }
    // The keys move the slides from either window; the notes are the one the person looks at.
    let front = if other.is_some() { notes } else { slides };
    front.set_focus().map_err(failed)
}

#[tauri::command]
fn present_end(app: AppHandle) {
    for label in [SLIDES, NOTES] {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.destroy();
        }
    }
}

/// How tall the stripes over the window are, which only the app in dev has (`.dev-band` in src/window.css).
const DEV_BAND: f64 = if tauri::is_dev() { 12.0 } else { 0.0 };

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Desk {
            env: Env::read(),
            open: Mutex::default(),
            front: Front::default(),
            opening: Mutex::new(()),
            drawing: Mutex::new(()),
        })
        .manage(Link::default())
        .setup(|app| {
            // Before the window is there, so it never shows in the other one first.
            app.set_theme(theme(appearance::read(&app.state::<Desk>().env.home)));
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Design Hub")
                .inner_size(1440.0, 900.0)
                .min_inner_size(960.0, 600.0)
                // No title bar of the system's: the window's own headers sit under its buttons.
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                // In the middle of the window's top bar (`--top-bar` in src/window.css).
                .traffic_light_position(tauri::LogicalPosition::new(16.0, 24.0 + DEV_BAND))
                // In the frames only: it says when a page is whole (frame.js).
                .initialization_script_for_all_frames(include_str!("frame.js"))
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            claude_state,
            claude_offers,
            appearance,
            appearance_set,
            allowed,
            allowed_remove,
            launch_folder,
            link_take,
            studio,
            studios,
            open_studio,
            newest_hub,
            studio_step,
            projects,
            put_in_studio,
            forget_project,
            open_project,
            chats_everywhere,
            prototypes_everywhere,
            draw_faces,
            hub_standing,
            restart_hub,
            upgrade_project,
            set_screen,
            open_file,
            open_browser,
            canvas_read,
            canvas_write,
            keep_edits,
            concept_do,
            concept_keep,
            deck_do,
            prototype_do,
            open_export,
            present,
            present_end,
            chat_show,
            chat_peek,
            chat_about,
            chat_send,
            chat_stop,
            chat_answer,
            chat_revert,
            chat_new,
            key_set,
            key_clear,
            open_web,
        ])
        .build(tauri::generate_context!())
        .expect("the Design Hub app starts");
    app.run(|handle, event| {
        #[cfg(target_os = "macos")]
        if let RunEvent::Opened { urls } = &event {
            urls.iter().for_each(|link| came(handle, link));
        }
        // Closing the app stops the dev servers it started and any running turn.
        if matches!(event, RunEvent::Exit) {
            handle.state::<Desk>().close(|_| true);
        }
    });
}
