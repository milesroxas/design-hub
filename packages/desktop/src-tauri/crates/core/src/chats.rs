//! A project's chats: the ones open in tabs, and every other one it had. Each is a file named by
//! its id in `~/.design-hub/desktop/chats/`: the project's own id for its first, and that with
//! when it began for each after. The tabs are kept beside them, in `<project id>.tabs`.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};

use crate::chat::{Chat, Image, Place, Room, Selection, Stands, Told, View, chats_dir, sweep};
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

/// A chat that is in no tab.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Past {
    pub id: String,
    pub title: String,
    /// When something was last said in it, in ms since the epoch.
    pub at: i64,
}

/// A chat in the list of every project's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Listed {
    pub id: String,
    pub title: String,
    /// When something was last said in it, in ms since the epoch.
    pub at: i64,
    pub stands: Stands,
    /// The project's name and folder.
    pub project: String,
    pub folder: String,
}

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

/// The chat kept in `file`: what it is called and when something was last said in it. `None`
/// for one with nothing in it, or a file that is no chat.
fn kept_chat(file: &Path) -> Option<(String, i64)> {
    let chat = Chat::read(&std::fs::read_to_string(file).ok()?)?;
    Some((chat.title(), chat.items.last()?.at))
}

/// The chats of all `projects`, newest first. `open` are the projects that are open: their
/// chats say where they stand, and every other chat is one nothing runs in.
pub fn everywhere(home: &Path, projects: &[Known], open: &[Arc<Chats>]) -> Vec<Listed> {
    let live: Vec<Arc<Room>> = open.iter().flat_map(|c| c.lock().rooms.clone()).collect();
    let mut all: Vec<Listed> = vec![];
    for project in projects {
        let first = project_id(Path::new(&project.folder));
        let mine = |id: &str| id == first || id.starts_with(&format!("{first}."));
        let listed = |id: String, (title, at, stands): (String, i64, Stands)| Listed {
            id,
            title,
            at,
            stands,
            project: project.name.clone(),
            folder: project.folder.clone(),
        };
        let rooms = live.iter().filter(|r| mine(&r.id));
        all.extend(rooms.filter_map(|r| Some(listed(r.id.clone(), r.stands()?))));
        let files = files(home, Path::new(&project.folder)).into_iter();
        all.extend(
            files
                .filter(|(id, _)| !live.iter().any(|r| &r.id == id))
                .filter_map(|(id, file)| {
                    let (title, at) = kept_chat(&file)?;
                    Some(listed(id, (title, at, Stands::Idle)))
                }),
        );
    }
    all.sort_by_key(|c| std::cmp::Reverse(c.at));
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
        self.room(id)?
            .send(text, images, model, effort, selection)?;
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
        }
        open.active = id.to_string();
        Ok(self.keep(&open))
    }

    /// Close a chat's tab. The chat stays in the history.
    pub fn close(&self, id: &str) -> Result<Tabs, String> {
        let mut open = self.lock();
        let Some(at) = open.rooms.iter().position(|r| r.id == id) else {
            return Ok(self.keep(&open));
        };
        if open.rooms[at].running() {
            return Err("Claude is working in this chat. Stop it before you close it.".into());
        }
        open.rooms.remove(at).settle_files();
        if open.rooms.is_empty() {
            let id = format!("{}.{}", project_id(&self.place.folder), now_ms());
            open.rooms.push(self.room_of(&id));
        }
        if open.active == id {
            open.active = open.rooms[at.min(open.rooms.len() - 1)].id.clone();
        }
        Ok(self.keep(&open))
    }

    /// The chats in no tab, newest first.
    pub fn history(&self) -> Vec<Past> {
        let open: Vec<String> = self.lock().rooms.iter().map(|r| r.id.clone()).collect();
        let mut past: Vec<Past> = files(&self.place.env.home, &self.place.folder)
            .into_iter()
            .filter(|(id, _)| self.owns(id) && !open.contains(id))
            .filter_map(|(id, file)| {
                let (title, at) = kept_chat(&file)?;
                Some(Past { id, title, at })
            })
            .collect();
        past.sort_by_key(|p| std::cmp::Reverse(p.at));
        past
    }

    /// Whether Claude works in one of the chats.
    pub fn running(&self) -> bool {
        self.lock().rooms.iter().any(|r| r.running())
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
    use crate::chat::tests::{place, wait};

    const TURN: &str = "read said; echo \"$said\" >> a.css; case \"$said\" in *wait*) sleep 30;; esac; echo 'result leaf'";

    fn chats(place: &Place) -> Chats {
        Chats::open(place.clone(), Arc::new(|_| {}))
    }

    fn say(chats: &Chats, id: &str, text: &str) -> Result<(), String> {
        chats.send(id, text, &[], None, None, Selection::default())
    }

    #[test]
    fn chats_open_in_tabs_come_back_and_a_closed_one_is_in_the_history() {
        let place = place("tabs", TURN);
        let all = chats(&place);
        let first = all.tabs().active;
        // Nothing said yet: a new chat is the one that is there.
        assert_eq!(all.new_chat().active, first);
        say(&all, &first, "/miles-deck make a deck\nfor the client").unwrap();
        wait(&all.room(&first).unwrap());
        let two = all.new_chat();
        assert_eq!(two.open.len(), 2);
        assert_eq!(two.open[0].view.title, "make a deck");
        assert_eq!(two.open[1].view.title, "New chat");
        say(&all, &two.active, "second").unwrap();
        wait(&all.room(&two.active).unwrap());

        // The app quits and opens again.
        let again = chats(&place);
        assert_eq!(again.tabs().active, two.active);
        assert_eq!(again.tabs().open.len(), 2);
        assert_eq!(again.history(), []);

        let left = again.close(&first).unwrap();
        assert_eq!(left.active, two.active);
        let past = again.history();
        assert_eq!(past.len(), 1);
        assert_eq!((&*past[0].id, &*past[0].title), (&*first, "make a deck"));
        let shown = again.show(&first).unwrap();
        assert_eq!(shown.active, first);
        assert_eq!(shown.open.len(), 2);

        // Closing the last leaves a new one.
        again.close(&first).unwrap();
        let last = again.close(&two.active).unwrap();
        assert_eq!(last.open.len(), 1);
        assert!(last.open[0].view.items.is_empty());
        assert_eq!(again.history().len(), 2);
        // Only this project's chats, and never another file.
        let other = format!("{}.x", project_id(&place.folder));
        for id in ["", "../x", "other", &*other] {
            assert!(again.show(id).is_err(), "{id}");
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
            opened: 0,
        };
        let projects = [known(&one), known(&two)];
        let list = |open: &[Arc<Chats>]| -> Vec<(String, Stands)> {
            everywhere(&one.env.home, &projects, open)
                .into_iter()
                .map(|c| (c.title, c.stands))
                .collect()
        };
        assert_eq!(list(&[a.clone(), b.clone()]), [], "nothing is said yet");

        say(&a, &first, "wait here").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        // Another project's turn runs beside it: they change other files.
        say(&b, &second, "second").unwrap();
        wait(&b.room(&second).unwrap());
        assert!(a.running() && !b.running());
        let said = |t: &str, s| (t.to_string(), s);
        assert_eq!(
            list(&[a.clone(), b.clone()]),
            [
                said("second", Stands::Idle),
                said("wait here", Stands::Working)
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
                said("second", Stands::Idle),
                said("wait here", Stands::Idle)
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
        assert!(all.close(&second).is_err());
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
