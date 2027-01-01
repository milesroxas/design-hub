//! A project's chats: the ones that are open, and every other one it had. Each is a file named by
//! its id in `~/.design-hub/desktop/chats/`: the project's own id for its first, and that with
//! when it began for each after. Which are open is kept beside them, in `<project id>.tabs`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};

use crate::chat::{Chat, Image, Line, Place, Room, Selection, Told, View, chats_dir, sweep};
use crate::items::now_ms;
use crate::project::{Known, project_id};

/// What a chat tells the window, with which one it is.
#[derive(Debug, Clone, Serialize)]
pub struct ChatTold {
    pub chat: String,
    #[serde(flatten)]
    pub told: Told,
}

pub type TellChat = Arc<dyn Fn(ChatTold) + Send + Sync>;

/// The chats open in tabs, in their order, and the one that shows.
#[derive(Debug, Clone, Serialize)]
pub struct Tabs {
    pub open: Vec<Tab>,
    pub active: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Tab {
    pub id: String,
    pub view: View,
}

/// A chat in the list of every project's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Listed {
    pub id: String,
    /// The project's folder.
    pub folder: String,
    #[serde(flatten)]
    pub line: Line,
}

/// How long a turn that waited on the person has to end once they said something else.
const STOP_WAIT: Duration = Duration::from_secs(10);
/// The most chats a project keeps open. The one that shows and one Claude works in stay.
const OPEN_MOST: usize = 8;

/// The tabs, as their file keeps them.
#[derive(Debug, Default, Serialize, Deserialize)]
struct Kept {
    open: Vec<String>,
    active: String,
}

struct Open {
    rooms: Vec<Arc<Room>>,
    active: String,
}

pub struct Chats {
    place: Place,
    tell: TellChat,
    open: Mutex<Open>,
}

/// Every chat file of the project, by the chat's id.
pub fn files(home: &Path, folder: &Path) -> Vec<(String, PathBuf)> {
    let first = project_id(folder);
    let later = format!("{first}.");
    let Ok(dir) = std::fs::read_dir(chats_dir(home)) else {
        return vec![];
    };
    dir.filter_map(Result::ok)
        .filter_map(|file| {
            let path = file.path();
            let name = file.file_name().to_string_lossy().into_owned();
            let id = name.strip_suffix(".json")?.to_string();
            (id == first || id.starts_with(&later)).then_some((id, path))
        })
        .collect()
}

/// The chat kept in `file`, in a line. `None` for one with nothing in it, or a file that is no
/// chat. The list is read often and a chat's file can be long, so a file that did not change is
/// not read again.
fn kept_line(file: &Path) -> Option<Line> {
    type Read = HashMap<PathBuf, (SystemTime, Option<Line>)>;
    static READ: Mutex<Option<Read>> = Mutex::new(None);
    let at = std::fs::metadata(file).ok()?.modified().ok()?;
    let mut read = READ.lock().unwrap_or_else(|p| p.into_inner());
    let read = read.get_or_insert_default();
    if let Some((then, line)) = read.get(file)
        && *then == at
    {
        return line.clone();
    }
    let line = kept(file).and_then(|chat| chat.line(false));
    read.insert(file.to_path_buf(), (at, line.clone()));
    line
}

fn kept(file: &Path) -> Option<Chat> {
    Chat::read(&std::fs::read_to_string(file).ok()?)
}

/// A chat of the project in `folder` as it is kept: for the window to show while that project
/// is still starting.
pub fn peek(home: &Path, folder: &Path, id: &str) -> Option<View> {
    let (_, file) = files(home, folder).into_iter().find(|(one, _)| one == id)?;
    Some(kept(&file)?.view(false))
}

/// The chats of all `projects`, newest first. `open` are the projects that are open: their
/// chats say where they stand, and every other chat is one nothing runs in.
pub fn everywhere(home: &Path, projects: &[Known], open: &[Arc<Chats>]) -> Vec<Listed> {
    let live: Vec<Arc<Room>> = open.iter().flat_map(|c| c.lock().rooms.clone()).collect();
    let mut all: Vec<Listed> = vec![];
    for project in projects {
        let first = project_id(Path::new(&project.folder));
        let mine = |id: &str| id == first || id.starts_with(&format!("{first}."));
        let listed = |id: String, line: Line| Listed {
            id,
            folder: project.folder.clone(),
            line,
        };
        let rooms = live.iter().filter(|r| mine(&r.id));
        all.extend(rooms.filter_map(|r| Some(listed(r.id.clone(), r.line()?))));
        all.extend(
            files(home, Path::new(&project.folder))
                .into_iter()
                .filter(|(id, _)| !live.iter().any(|r| &r.id == id))
                .filter_map(|(id, file)| Some(listed(id, kept_line(&file)?))),
        );
    }
    all.sort_by_key(|c| std::cmp::Reverse(c.line.at));
    all
}

impl Chats {
    /// The project's chats, with the tabs as they were left.
    pub fn open(place: Place, tell: TellChat) -> Chats {
        sweep(&place.env.home, &place.folder, SystemTime::now());
        let first = project_id(&place.folder);
        let chats = Chats {
            open: Mutex::new(Open {
                rooms: vec![],
                active: String::new(),
            }),
            place,
            tell,
        };
        let kept: Kept = std::fs::read_to_string(chats.tabs_file())
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        {
            let mut open = chats.lock();
            for id in kept.open.iter().filter(|id| chats.owns(id)) {
                open.rooms.push(chats.room_of(id));
            }
            if open.rooms.is_empty() {
                open.rooms.push(chats.room_of(&first));
            }
            open.active = open
                .rooms
                .iter()
                .find(|r| r.id == kept.active)
                .unwrap_or(&open.rooms[0])
                .id
                .clone();
        }
        chats
    }

    fn lock(&self) -> MutexGuard<'_, Open> {
        self.open.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn tabs_file(&self) -> PathBuf {
        chats_dir(&self.place.env.home).join(format!("{}.tabs", project_id(&self.place.folder)))
    }

    /// Whether an id is one this project's chats can have: it names a file.
    fn owns(&self, id: &str) -> bool {
        let first = project_id(&self.place.folder);
        id == first
            || id
                .strip_prefix(&format!("{first}."))
                .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
    }

    fn room_of(&self, id: &str) -> Arc<Room> {
        let (tell, chat) = (self.tell.clone(), id.to_string());
        let told = move |told| {
            tell(ChatTold {
                chat: chat.clone(),
                told,
            });
        };
        Room::open(self.place.clone(), id, Arc::new(told))
    }

    /// Close the chats shown longest ago, past the most a project keeps open. Each is still in
    /// the list.
    fn few(&self, open: &mut Open) {
        while open.rooms.len() > OPEN_MOST {
            let Some(at) = open
                .rooms
                .iter()
                .position(|r| r.id != open.active && !r.running())
            else {
                return;
            };
            open.rooms.remove(at).settle_files();
        }
    }

    fn keep(&self, open: &Open) -> Tabs {
        let kept = Kept {
            open: open.rooms.iter().map(|r| r.id.clone()).collect(),
            active: open.active.clone(),
        };
        let file = self.tabs_file();
        if let (Some(dir), Ok(text)) = (file.parent(), serde_json::to_string(&kept)) {
            // Tabs that are not kept open as the last ones did: nothing is lost.
            let _ = std::fs::create_dir_all(dir).and_then(|()| std::fs::write(&file, text));
        }
        tabs(open)
    }

    pub fn tabs(&self) -> Tabs {
        tabs(&self.lock())
    }

    /// The chat in the tab `id`.
    pub fn room(&self, id: &str) -> Result<Arc<Room>, String> {
        let open = self.lock();
        let room = open.rooms.iter().find(|r| r.id == id).cloned();
        room.ok_or_else(|| "That chat is not open.".into())
    }

    /// Send the person's turn in the chat `id`.
    pub fn send(
        &self,
        id: &str,
        text: &str,
        images: &[Image],
        model: Option<String>,
        effort: Option<String>,
        selection: Selection,
    ) -> Result<(), String> {
        let room = self.room(id)?;
        // Words sent over a question are the answer to it: not that, this.
        if room.waits() {
            room.stop();
            let until = Instant::now() + STOP_WAIT;
            while room.running() && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(20));
            }
        }
        room.send(text, images, model, effort, selection)?;
        self.settle_others(id);
        Ok(())
    }

    /// Keep what the person changed by hand, as a step of the chat `id`.
    pub fn keep_edits(
        &self,
        id: &str,
        changes: Vec<String>,
        write: impl FnOnce() -> Result<Vec<String>, String>,
    ) -> Result<(), String> {
        self.room(id)?.keep(changes, write)?;
        self.settle_others(id);
        Ok(())
    }

    /// The project's other chats: a revert there would take this one's work with it from now on,
    /// so their checkpoints go.
    fn settle_others(&self, id: &str) {
        let others: Vec<Arc<Room>> = {
            let open = self.lock();
            open.rooms.iter().filter(|r| r.id != id).cloned().collect()
        };
        for room in others {
            room.settle_files();
        }
    }

    /// A new chat in a tab of its own, or the empty one that is open already.
    pub fn new_chat(&self) -> Tabs {
        let mut open = self.lock();
        let empty = open.rooms.iter().find(|r| r.empty()).map(|r| r.id.clone());
        open.active = empty.unwrap_or_else(|| {
            let id = format!("{}.{}", project_id(&self.place.folder), now_ms());
            open.rooms.push(self.room_of(&id));
            id
        });
        self.few(&mut open);
        self.keep(&open)
    }

    /// Show a chat: its tab, or a new tab for one from before.
    pub fn show(&self, id: &str) -> Result<Tabs, String> {
        let mut open = self.lock();
        if !open.rooms.iter().any(|r| r.id == id) {
            if !self.owns(id) {
                return Err("That is not a chat of this project.".into());
            }
            let room = self.room_of(id);
            // Other work may have changed the files since.
            room.settle_files();
            // It takes the place of a tab with nothing in it.
            open.rooms.retain(|r| !r.empty());
            open.rooms.push(room);
        } else if let Some(at) = open.rooms.iter().position(|r| r.id == id) {
            // The last is the one shown last.
            let room = open.rooms.remove(at);
            open.rooms.push(room);
        }
        open.active = id.to_string();
        self.few(&mut open);
        Ok(self.keep(&open))
    }

    /// The chat Claude works in.
    pub fn working(&self) -> Option<String> {
        let open = self.lock();
        open.rooms
            .iter()
            .find(|r| r.running())
            .map(|r| r.id.clone())
    }

    /// Whether Claude works in one of the chats.
    pub fn running(&self) -> bool {
        self.working().is_some()
    }

    /// Stop whatever runs.
    pub fn stop(&self) {
        for room in &self.lock().rooms {
            room.stop();
        }
    }
}

fn tabs(open: &Open) -> Tabs {
    Tabs {
        open: open
            .rooms
            .iter()
            .map(|r| Tab {
                id: r.id.clone(),
                view: r.view(),
            })
            .collect(),
        active: open.active.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat::Stands;
    use crate::chat::tests::{place, wait};

    const TURN: &str = "read said; echo \"$said\" >> a.css; case \"$said\" in *wait*) sleep 30;; esac; echo 'result leaf'";

    fn chats(place: &Place) -> Chats {
        Chats::open(place.clone(), Arc::new(|_| {}))
    }

    fn say(chats: &Chats, id: &str, text: &str) -> Result<(), String> {
        chats.send(id, text, &[], None, None, Selection::default())
    }

    #[test]
    fn the_chats_that_were_open_come_back_and_the_oldest_give_way() {
        let place = place("open", TURN);
        let all = chats(&place);
        let first = all.tabs().active;
        // Nothing said yet: a new chat is the one that is there.
        assert_eq!(all.new_chat().active, first);
        say(&all, &first, "/miles-deck make a deck\nfor the client").unwrap();
        wait(&all.room(&first).unwrap());
        all.room(&first)
            .unwrap()
            .turn_to(Some("client-deck".into()));
        let two = all.new_chat();
        assert_eq!(two.open.len(), 2);
        assert_eq!(two.open[0].view.title, "Make a deck");
        assert_eq!(two.open[1].view.title, "New chat");
        say(&all, &two.active, "second").unwrap();
        wait(&all.room(&two.active).unwrap());

        // The app quits and opens again.
        let again = chats(&place);
        assert_eq!(again.tabs().active, two.active);
        assert_eq!(again.tabs().open.len(), 2);

        // Past the most, the one shown longest ago closes, and is still there to show.
        again.show(&first).unwrap();
        for n in 2..=OPEN_MOST {
            let id = again.new_chat().active;
            say(&again, &id, &format!("more {n}")).unwrap();
            wait(&again.room(&id).unwrap());
            std::thread::sleep(std::time::Duration::from_millis(3));
        }
        assert_eq!(again.tabs().open.len(), OPEN_MOST);
        assert!(again.room(&two.active).is_err());
        assert!(again.room(&first).is_ok());
        let home = &place.env.home;
        let kept = peek(home, &place.folder, &two.active).unwrap();
        assert_eq!((&*kept.title, kept.running), ("Second", false));
        let shown = again.show(&two.active).unwrap();
        assert_eq!((shown.active, shown.open.len()), (two.active, OPEN_MOST));
        let kept = peek(home, &place.folder, &first).unwrap();
        assert_eq!(kept.about.as_deref(), Some("client-deck"));

        // Only this project's chats, and never another file.
        let other = format!("{}.x", project_id(&place.folder));
        for id in ["", "../x", "other", &*other] {
            assert!(again.show(id).is_err(), "{id}");
            assert!(peek(home, &place.folder, id).is_none(), "{id}");
        }
        let _ = std::fs::remove_dir_all(place.folder.parent().unwrap());
    }

    #[test]
    fn the_chats_of_every_project_are_one_list_that_says_which_of_them_run() {
        let one = place("list-one", TURN);
        let mut two = place("list-two", TURN);
        two.env.home = one.env.home.clone();
        let (a, b) = (Arc::new(chats(&one)), Arc::new(chats(&two)));
        let (first, second) = (a.tabs().active, b.tabs().active);
        let known = |p: &Place| Known {
            id: project_id(&p.folder),
            name: p.folder.to_string_lossy().into_owned(),
            folder: p.folder.to_string_lossy().into_owned(),
            client: None,
            label: String::new(),
            opened: 0,
            link: None,
            studio: None,
            version: None,
        };
        let projects = [known(&one), known(&two)];
        let list = |open: &[Arc<Chats>]| -> Vec<(String, Stands)> {
            everywhere(&one.env.home, &projects, open)
                .into_iter()
                .map(|c| (c.line.title, c.line.stands))
                .collect()
        };
        assert_eq!(list(&[a.clone(), b.clone()]), [], "nothing is said yet");

        say(&a, &first, "wait here").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        // Another project's turn runs beside it: they change other files.
        say(&b, &second, "second").unwrap();
        wait(&b.room(&second).unwrap());
        assert!(a.running() && !b.running());
        assert_eq!(a.working(), Some(first.clone()));
        let said = |t: &str, s| (t.to_string(), s);
        assert_eq!(
            list(&[a.clone(), b.clone()]),
            [
                said("Second", Stands::Idle),
                said("Wait here", Stands::Working)
            ]
        );
        a.stop();
        wait(&a.room(&first).unwrap());
        // With no project open, the list is the same, from the files.
        let mut closed = list(&[]);
        closed.sort_by(|x, y| x.0.cmp(&y.0));
        assert_eq!(
            closed,
            [
                said("Second", Stands::Idle),
                said("Wait here", Stands::Idle)
            ]
        );
        for p in [&one, &two] {
            let _ = std::fs::remove_dir_all(p.folder.parent().unwrap());
        }
    }

    #[test]
    fn one_turn_runs_in_all_the_chats_and_only_the_last_to_change_the_files_can_revert() {
        let place = place("others", TURN);
        let all = chats(&place);
        let first = all.tabs().active;
        say(&all, &first, "one").unwrap();
        wait(&all.room(&first).unwrap());
        assert_eq!(all.room(&first).unwrap().view().checkpoints, [1]);

        let second = all.new_chat().active;
        say(&all, &second, "wait").unwrap();
        assert!(
            say(&all, &first, "two")
                .unwrap_err()
                .contains("another chat")
        );
        // Reverting the first would take the second's work with it.
        assert!(all.room(&first).unwrap().view().checkpoints.is_empty());
        assert!(all.room(&first).unwrap().revert(1).is_err());
        all.stop();
        wait(&all.room(&second).unwrap());
        assert_eq!(all.room(&second).unwrap().revert(1).unwrap(), 1);
        let css = std::fs::read_to_string(place.folder.join("a.css")).unwrap();
        assert_eq!(css, "one\none\n");
        let _ = std::fs::remove_dir_all(place.folder.parent().unwrap());
    }
}
