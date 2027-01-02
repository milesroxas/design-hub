//! One of a project's chats: its items, kept in `~/.design-hub/desktop/chats/<chat id>.json`,
//! and the room that runs its turns. A project has several (`chats.rs`) and one turn at a time
//! over all of them, because they change the same files. A desktop app for one person needs no
//! database.
//!
//! [`Chat`] is the data and how a turn's events change it. [`Room`] is the chat while its
//! project is open: it sends turns, stops them, takes the person's answers, takes and reverts
//! checkpoints, and brings in what was typed on its session in a terminal.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::agent::rules::SCREENSHOT;
use crate::agent::session;
use crate::agent::stream::{TEXT_MOST, cut, summary};
use crate::agent::turn::{self, Agent, ClaudeCode, Control, Order, Say};
use crate::allowed;
use crate::checkpoint::Repo;
use crate::env::Env;
use crate::items::{Ask, Change, Event, Item, ItemKind, Picture, now_ms};
use crate::made::{self, List};
use crate::project::{Shot, Taken, project_id, state_dir};

/// The most images and PDFs one turn carries, and the most bytes of one.
pub const IMAGES_MOST: usize = 8;
pub const IMAGE_BYTES_MOST: usize = 8 * 1024 * 1024;
pub const PDF_BYTES_MOST: usize = 20 * 1024 * 1024;
/// The longest a chat's name is.
const TITLE_MOST: usize = 60;
/// How often a running turn's chat is written while it changes.
const SAVE_EVERY: Duration = Duration::from_secs(1);
/// How long a picture stays with the app once no chat shows it, counted from when it was made.
const PICTURE_KEPT: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// What the next turn is told after a revert that could not rewind the agent's memory.
const REVERT_NOTE: &str = "(The person reverted the project's files to before an earlier turn of this chat. What is on disk now is the truth: read a file again before you rely on what you remember of it.)";

/// What the next turn is told after the person changed values by hand.
const HAND_NOTE: &str = "(Since your last turn the person changed these by hand in the Design Hub app. The files hold them already: keep them.)";

/// An image or a PDF the person attached: its name, its media type and its bytes as base64.
#[derive(Debug, Clone, Deserialize)]
pub struct Image {
    pub name: String,
    pub media_type: String,
    pub data: String,
}

/// What the person had selected on the canvas when they sent a turn: a name for each thing,
/// for the chat to show, and the note that tells the agent where each is written.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Selection {
    pub labels: Vec<String>,
    pub note: String,
}

/// A change made by hand, and the turn that told the agent about it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Hand {
    pub turn: i64,
    pub said: Vec<String>,
    #[serde(default)]
    pub told: Option<i64>,
}

/// A chat, as its file keeps it.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Chat {
    pub items: Vec<Item>,
    /// How many turns it has had.
    #[serde(default)]
    pub turns: i64,
    /// The agent's session, resumed by the next turn.
    #[serde(default)]
    pub session: Option<String>,
    /// The session's last line the chat holds: what was typed in a terminal after it comes in
    /// before the next turn. None after a turn that did not end on its own, so nothing is
    /// brought in twice.
    #[serde(default)]
    pub leaf: Option<String>,
    /// Each finished turn's last line, so a revert can rewind the agent to before a turn.
    #[serde(default)]
    pub leaves: BTreeMap<i64, String>,
    /// The turns with a checkpoint of the files before them.
    #[serde(default)]
    pub checkpoints: BTreeSet<i64>,
    /// After a revert: the line the next turn resumes the session at.
    #[serde(default)]
    pub resume_at: Option<String>,
    /// After a revert that could not rewind the agent: the next turn says the files changed.
    #[serde(default)]
    pub reverted: bool,
    /// What the person changed by hand: the agent's memory of those files is stale until a
    /// turn tells it.
    #[serde(default)]
    pub hand: Vec<Hand>,
    /// The person's last pick, for the composer.
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    /// The prototype the window shows beside it, once the person or the agent chose one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub about: Option<String>,
}

/// A chat in one line, for a list of chats.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Line {
    pub title: String,
    /// When something was last said in it, in ms since the epoch.
    pub at: i64,
    pub stands: Stands,
    /// The prototype it is about, by slug.
    pub about: Option<String>,
    /// How the last answer in it begins.
    pub gist: String,
}

/// The most of an answer a line carries.
const GIST_MOST: usize = 240;

/// The prototype whose folder a path is in, or one of its concepts': `/p/prototypes/list/index.tsx`
/// and `/p/concepts/list--quiet/index.tsx` are `list`.
fn slug_in(path: &str) -> Option<&str> {
    if let Some((_, inside)) = path.rsplit_once("concepts/")
        && let Some((slug, _)) = inside.split_once('/').and_then(|(f, _)| f.split_once("--"))
    {
        return Some(slug);
    }
    let (_, inside) = path.rsplit_once("prototypes/")?;
    inside.split_once('/').map(|(slug, _)| slug)
}

impl Chat {
    /// The prototype the chat is about: the one that was chosen, else the one the agent changed
    /// last, else the one it read or showed last.
    pub fn about(&self) -> Option<String> {
        if self.about.is_some() {
            return self.about.clone();
        }
        let of = |wrote: bool| {
            self.items.iter().rev().find_map(|i| {
                let ItemKind::Tool { name, input, .. } = &i.kind else {
                    return None;
                };
                let writes = matches!(name.as_str(), "Edit" | "Write" | "MultiEdit");
                let slug = match input["file_path"].as_str() {
                    Some(path) if writes || !wrote => slug_in(path),
                    None if !wrote && name.starts_with("mcp__") => input["prototype"].as_str(),
                    _ => None,
                };
                slug.filter(|s| !s.is_empty()).map(str::to_string)
            })
        };
        of(true).or_else(|| of(false))
    }

    /// The chat in a line; `None` before anything is said in it.
    pub fn line(&self, running: bool) -> Option<Line> {
        let gist = self.items.iter().rev().find_map(|i| match &i.kind {
            ItemKind::Text { text } => Some(text.chars().take(GIST_MOST).collect()),
            _ => None,
        });
        Some(Line {
            title: self.title(),
            at: self.items.last()?.at,
            stands: match running {
                true if self.waits() => Stands::Waiting,
                true => Stands::Working,
                false => Stands::Idle,
            },
            about: self.about(),
            gist: gist.unwrap_or_default(),
        })
    }

    /// The chat as the window shows it.
    pub fn view(&self, running: bool) -> View {
        View {
            title: self.title(),
            items: self.items.clone(),
            running,
            checkpoints: self.checkpoints.iter().copied().collect(),
            model: self.model.clone(),
            effort: self.effort.clone(),
            about: self.about(),
        }
    }

    /// A chat read from its file's text, with nothing left half-done by an app that quit
    /// mid-turn: nothing streams, and a step that waited was never answered.
    pub fn read(text: &str) -> Option<Chat> {
        let mut chat: Chat = serde_json::from_str(text).ok()?;
        chat.settle();
        Some(chat)
    }

    /// Whether a step waits for the person's yes or no.
    fn waits(&self) -> bool {
        self.items.iter().any(|i| {
            matches!(
                i.kind,
                ItemKind::Tool {
                    ask: Some(Ask::Waiting),
                    ..
                }
            )
        })
    }

    /// What the chat is called: the first thing the person said in it, without the skill they
    /// ran it with, cut as [`named`] says.
    pub fn title(&self) -> String {
        let said = self.items.iter().find_map(|i| match &i.kind {
            ItemKind::User { text, .. } => text.lines().map(str::trim).find(|l| !l.is_empty()),
            _ => None,
        });
        let Some(line) = said else {
            return "New chat".into();
        };
        let line = match line.split_once(' ') {
            Some((skill, words)) if skill.starts_with('/') => words.trim(),
            _ => line,
        };
        named(line)
    }

    /// End everything a turn left open: nothing streams, and an ask no one answered is
    /// declined.
    fn settle(&mut self) -> Vec<Change> {
        let mut changes = Vec::new();
        for item in &mut self.items {
            let waiting = matches!(
                item.kind,
                ItemKind::Tool {
                    ask: Some(Ask::Waiting),
                    ..
                }
            );
            if !item.streaming && !waiting {
                continue;
            }
            item.streaming = false;
            if let ItemKind::Tool { ask, .. } = &mut item.kind
                && waiting
            {
                *ask = Some(Ask::Declined);
            }
            changes.push(Change::Item { item: item.clone() });
        }
        changes
    }

    fn find(&mut self, id: &str) -> Option<&mut Item> {
        self.items.iter_mut().rev().find(|i| i.id == id)
    }

    fn push(
        &mut self,
        id: String,
        turn: i64,
        streaming: bool,
        local: bool,
        kind: ItemKind,
    ) -> Change {
        let item = Item {
            id,
            turn,
            at: now_ms(),
            streaming,
            local,
            kind,
        };
        self.items.push(item.clone());
        Change::Item { item }
    }

    /// What one event of `turn` changes. `cwd` is the folder paths are shown from; `local`
    /// marks what happened in a terminal, outside the app.
    pub fn apply(&mut self, turn: i64, event: Event, cwd: &str, local: bool) -> Vec<Change> {
        match event {
            Event::Session(s) => {
                self.session = Some(s);
                vec![]
            }
            Event::Runs { model, effort } => {
                let asked = self.items.iter_mut().rev().find_map(|i| match i.kind {
                    ItemKind::User { .. } if i.turn == turn => Some(i),
                    _ => None,
                });
                let Some(item) = asked else {
                    return vec![];
                };
                let before = item.kind.clone();
                if let ItemKind::User {
                    model: m,
                    effort: e,
                    ..
                } = &mut item.kind
                {
                    *m = model.or(m.take());
                    *e = effort.or(e.take());
                }
                match item.kind == before {
                    true => vec![],
                    false => vec![Change::Item { item: item.clone() }],
                }
            }
            Event::Open { id, kind } => vec![self.push(id, turn, true, local, kind)],
            Event::Delta { id, text } => {
                let Some(item) = self.find(&id) else {
                    return vec![];
                };
                match &mut item.kind {
                    ItemKind::Text { text: t } | ItemKind::Thinking { text: t }
                        if t.len() < TEXT_MOST =>
                    {
                        t.push_str(&text);
                        vec![Change::Delta { id, text }]
                    }
                    _ => vec![],
                }
            }
            // Thinking the agent keeps to itself arrives as no words: no row for it.
            Event::Set {
                id,
                kind: ItemKind::Thinking { text },
            } if text.trim().is_empty() => {
                let before = self.items.len();
                self.items.retain(|i| i.id != id);
                match self.items.len() < before {
                    true => vec![Change::Gone { id }],
                    false => vec![],
                }
            }
            Event::Set { id, kind } => {
                let Some(item) = self.find(&id) else {
                    return vec![self.push(id, turn, false, local, kind)];
                };
                item.streaming = false;
                item.kind = merged(&item.kind, kind);
                vec![Change::Item { item: item.clone() }]
            }
            Event::Answered { id, mut result } => {
                let Some(item) = self.find(&id) else {
                    return vec![];
                };
                if let ItemKind::Tool {
                    name, result: r, ..
                } = &mut item.kind
                {
                    // Only the app's own tool takes a picture: another's answer can say it did.
                    result.picture = result.picture.filter(|_| name == SCREENSHOT);
                    *r = Some(result);
                }
                vec![Change::Item { item: item.clone() }]
            }
            Event::Made(files) => {
                // Written again: an earlier card of the same file shows what it opens now.
                let mut changes = vec![];
                for item in &mut self.items {
                    let ItemKind::Files { files: before } = &mut item.kind else {
                        continue;
                    };
                    let mut again = false;
                    for old in before {
                        if let Some(new) = files.iter().find(|new| new.file == old.file) {
                            *old = new.clone();
                            again = true;
                        }
                    }
                    if again {
                        changes.push(Change::Item { item: item.clone() });
                    }
                }
                let id = format!("files-{turn}-{}", now_ms());
                changes.push(self.push(id, turn, false, local, ItemKind::Files { files }));
                changes
            }
            Event::Asked { id, ask, answers } => {
                let Some(item) = self.find(&id) else {
                    return vec![];
                };
                if let ItemKind::Tool {
                    ask: a,
                    name,
                    input,
                    summary: s,
                    ..
                } = &mut item.kind
                {
                    *a = Some(ask);
                    // The chat shows what they said to each question.
                    if let (Some(answers), Some(asked)) = (answers, input.as_object_mut()) {
                        asked.insert("answers".into(), answers);
                    }
                    // It ran: the line says what it did, not what it asked to do.
                    if ask == Ask::Approved {
                        *s = summary(name, input, cwd);
                    }
                }
                vec![Change::Item { item: item.clone() }]
            }
            Event::Result {
                ok,
                duration_ms,
                cost_usd_micros,
                leaf,
            } => {
                let mut changes = self.settle();
                self.leaf = leaf.clone();
                if let Some(leaf) = leaf {
                    self.leaves.insert(turn, leaf);
                }
                let kind = ItemKind::Result {
                    ok,
                    duration_ms,
                    cost_usd_micros,
                };
                changes.push(self.push(
                    format!("result-{turn}-{}", now_ms()),
                    turn,
                    false,
                    local,
                    kind,
                ));
                changes
            }
            Event::Stopped => self.end(turn, ItemKind::Stopped),
            Event::Error(message) => self.end(turn, ItemKind::Error { message }),
        }
    }

    /// A turn that did not end on its own.
    fn end(&mut self, turn: i64, kind: ItemKind) -> Vec<Change> {
        let mut changes = self.settle();
        self.leaf = None;
        changes.push(self.push(format!("end-{turn}-{}", now_ms()), turn, false, false, kind));
        changes
    }

    /// Bring in what was typed in Claude Code in a terminal since the chat's leaf, as local
    /// items of `turn`.
    fn bring_in(&mut self, lines: &[session::Line], turn: i64, cwd: &str) -> Vec<Change> {
        let mut changes = Vec::new();
        for (n, line) in lines.iter().enumerate() {
            if let Some(text) = &line.typed {
                let kind = ItemKind::User {
                    text: text.clone(),
                    images: vec![],
                    model: None,
                    effort: None,
                    selected: vec![],
                };
                changes.push(self.push(format!("local-{turn}-{n}"), turn, false, true, kind));
            }
            for event in &line.events {
                // The terminal's own results end no turn of the app's.
                if !matches!(event, Event::Result { .. } | Event::Session(_)) {
                    changes.extend(self.apply(turn, event.clone(), cwd, true));
                }
            }
        }
        if let Some(leaf) = session::leaf(lines) {
            self.leaf = Some(leaf.to_string());
        }
        changes
    }

    /// Record what the person changed by hand as `turn`. The agent's session is where it was, so
    /// a revert to after it resumes the agent at the same line.
    fn edited(&mut self, turn: i64, changes: Vec<String>, files: Vec<String>) {
        self.turns = turn;
        self.checkpoints.insert(turn);
        if let Some(leaf) = self.leaf.clone() {
            self.leaves.insert(turn, leaf);
        }
        self.hand.push(Hand {
            turn,
            said: changes.clone(),
            told: None,
        });
        let id = format!("edited-{turn}-{}", now_ms());
        self.push(id, turn, false, false, ItemKind::Edited { changes, files });
    }

    /// What the agent has not been told of the person's own changes, told by `turn`.
    fn tell_hand(&mut self, turn: i64) -> Option<String> {
        let mut lines = Vec::new();
        for h in self.hand.iter_mut().filter(|h| h.told.is_none()) {
            h.told = Some(turn);
            lines.extend(h.said.iter().map(|s| format!("- {s}")));
        }
        (!lines.is_empty()).then(|| format!("{HAND_NOTE}\n{}", lines.join("\n")))
    }

    /// Take the chat back to before `turn`: that turn and every later one are gone, and the
    /// next turn resumes the agent from there.
    pub fn rewind(&mut self, turn: i64) {
        self.items.retain(|i| i.turn < turn);
        self.turns = turn - 1;
        self.leaves.retain(|t, _| *t < turn);
        self.checkpoints.retain(|t| *t < turn);
        self.hand.retain(|h| h.turn < turn);
        for h in &mut self.hand {
            // The turn that told the agent is gone, and what it said with it.
            h.told = h.told.filter(|t| *t < turn);
        }
        let before = self.leaves.get(&(turn - 1)).cloned();
        self.leaf = before.clone();
        match (turn, before) {
            // Before the first turn: a new session.
            (1, _) => {
                self.session = None;
                self.resume_at = None;
                self.reverted = false;
            }
            (_, Some(leaf)) => {
                self.resume_at = Some(leaf);
                self.reverted = false;
            }
            // The turn before did not end on its own, so there is no line to resume at: the
            // agent keeps what it remembers and is told the files changed.
            (_, None) => {
                self.resume_at = None;
                self.reverted = true;
            }
        }
        let kind = ItemKind::Reverted { before: turn };
        self.push(
            format!("reverted-{turn}-{}", now_ms()),
            turn - 1,
            false,
            false,
            kind,
        );
    }
}

/// A tool's new content over its old: an answer or an approval it already has is kept, and a
/// step still waiting keeps the line that says what it asks.
fn merged(old: &ItemKind, new: ItemKind) -> ItemKind {
    match (old, new) {
        (
            ItemKind::Tool {
                result: old_result,
                ask: old_ask,
                summary: old_summary,
                always: old_always,
                ..
            },
            ItemKind::Tool {
                name,
                summary,
                input,
                result,
                ask,
                always,
            },
        ) => {
            let ask = ask.or(*old_ask);
            ItemKind::Tool {
                summary: match (ask, result.is_none() && old_ask == &Some(Ask::Waiting)) {
                    (Some(Ask::Waiting), true) => old_summary.clone(),
                    _ => summary,
                },
                name,
                input,
                result: result.or_else(|| old_result.clone()),
                ask,
                always: match always.is_empty() {
                    true => old_always.clone(),
                    false => always,
                },
            }
        }
        (_, new) => new,
    }
}

/// The chat as the window shows it.
#[derive(Debug, Clone, Serialize)]
pub struct View {
    pub title: String,
    pub items: Vec<Item>,
    pub running: bool,
    /// The turns the person can revert.
    pub checkpoints: Vec<i64>,
    pub model: Option<String>,
    pub effort: Option<String>,
    /// The prototype it is about, by slug.
    pub about: Option<String>,
}

/// What a room tells the window.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "told", rename_all = "kebab-case")]
pub enum Told {
    /// Items changed while a turn runs.
    Changes { changes: Vec<Change> },
    /// The whole chat again: a turn began or ended, or the chat was reverted or cleared.
    View { view: View },
}

/// How a room tells the window.
pub type Tell = Arc<dyn Fn(Told) + Send + Sync>;

/// Makes the agent a turn runs behind. Claude Code; a test gives its own.
pub type MakeAgent = Arc<dyn Fn() -> Box<dyn Agent> + Send + Sync>;

/// The turn that runs in a project, whichever of its chats it is in.
pub type Busy = Arc<Mutex<Option<Arc<Control>>>>;

/// What every chat of a project shares.
#[derive(Clone)]
pub struct Place {
    pub env: Env,
    pub folder: PathBuf,
    mcp_config: Option<PathBuf>,
    busy: Busy,
    agent: MakeAgent,
    api_key: Arc<dyn Fn() -> Option<String> + Send + Sync>,
}

impl Place {
    pub fn new(env: Env, folder: &Path, mcp_config: Option<PathBuf>) -> Place {
        Place {
            env,
            folder: folder.to_path_buf(),
            mcp_config,
            busy: Busy::default(),
            agent: Arc::new(|| Box::new(ClaudeCode::default())),
            api_key: Arc::new(crate::keychain::get),
        }
    }

    /// The same project behind an agent of the caller's own, with no key: for a test.
    pub fn with_agent(self, agent: MakeAgent) -> Place {
        Place {
            agent,
            api_key: Arc::new(|| None),
            ..self
        }
    }
}

/// Where a chat stands: nothing runs, Claude works, or Claude waits for the person.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Stands {
    Idle,
    Working,
    Waiting,
}

/// One of a project's chats while it is open.
pub struct Room {
    pub id: String,
    place: Place,
    file: PathBuf,
    chat: Mutex<Chat>,
    running: Mutex<Option<Arc<Control>>>,
    tell: Tell,
}

/// A name from what a person wrote: its first sentence, without its full stop and with a capital,
/// and cut after a whole word when it is long.
fn named(line: &str) -> String {
    // A sentence of a word or two ("Hi.", "e.g.") names nothing, so the next one comes with it.
    let end = line.match_indices(['.', '!', '?']).find_map(|(at, mark)| {
        let next = at + mark.len();
        let ends = line[next..].starts_with(char::is_whitespace);
        (ends && line[..at].split_whitespace().count() > 2).then_some(next)
    });
    let line = match line[..end.unwrap_or(line.len())].trim_end_matches(['.', ':']) {
        "" => line,
        said => said,
    };
    let line = match line.char_indices().nth(TITLE_MOST) {
        Some((most, _)) => {
            // A word longer than the whole name has no end to cut at.
            let cut = match line[most..].starts_with(char::is_whitespace) {
                true => most,
                false => line[..most].rfind(char::is_whitespace).unwrap_or(most),
            };
            let kept = line[..cut].trim_end_matches(|c: char| !c.is_alphanumeric() && c != ')');
            format!("{kept}…")
        }
        None => line.to_string(),
    };
    // Only a plain word takes the capital: a file's name or a command is written as it is.
    let first = line.split_whitespace().next().unwrap_or_default();
    match first.chars().all(char::is_lowercase) {
        true => line
            .chars()
            .take(1)
            .flat_map(char::to_uppercase)
            .chain(line.chars().skip(1))
            .collect(),
        false => line,
    }
}

/// `~/.design-hub/desktop/chats`, where every chat is a file by its id.
pub fn chats_dir(home: &Path) -> PathBuf {
    state_dir(home).join("chats")
}

/// The folder beside a project's chats that keeps the images and pictures of them all.
fn chat_images(home: &Path, folder: &Path) -> PathBuf {
    chats_dir(home).join(project_id(folder))
}

/// Keep a picture the agent took beside the project's chat, under a name that says what it is
/// of. `title` is the prototype's.
pub fn keep_picture(
    home: &Path,
    folder: &Path,
    title: &str,
    shot: &Shot,
    taken: &Taken,
) -> std::io::Result<Picture> {
    let dir = chat_images(home, folder);
    std::fs::create_dir_all(&dir)?;
    let height = taken.said["height"].as_i64().unwrap_or(shot.height);
    let variant = shot.variant.map(|v| format!("-v{v}")).unwrap_or_default();
    let file = format!(
        "{}{variant}-{}x{height}-{}.png",
        shot.prototype,
        shot.width,
        now_ms()
    );
    std::fs::write(dir.join(&file), &taken.png)?;
    Ok(Picture {
        file,
        title: title.to_string(),
        variant: shot.named.clone(),
        width: shot.width,
        height,
        full: shot.full,
        page: taken.said["page"].as_i64(),
    })
}

/// Delete the project's pictures that none of its chats shows, once they are `PICTURE_KEPT` old:
/// a revert leaves its turns' behind. A file a chat names anywhere stays, and with a chat the app
/// cannot read they all do.
pub fn sweep(home: &Path, folder: &Path, now: SystemTime) {
    let dir = chat_images(home, folder);
    let texts: Option<Vec<String>> = crate::chats::files(home, folder)
        .iter()
        .map(|(_, file)| std::fs::read_to_string(file).ok())
        .map(|text| text.filter(|t| Chat::read(t).is_some()))
        .collect();
    let (Ok(files), Some(texts)) = (std::fs::read_dir(dir), texts) else {
        return;
    };
    let shown = texts.concat();
    for file in files.filter_map(Result::ok) {
        let old = file.metadata().is_ok_and(|m| {
            m.is_file()
                && m.modified()
                    .is_ok_and(|at| now.duration_since(at).is_ok_and(|age| age >= PICTURE_KEPT))
        });
        if old && !shown.contains(&*file.file_name().to_string_lossy()) {
            let _ = std::fs::remove_file(file.path());
        }
    }
}

/// The file a name from the agent's answer stands for: one that is in `dir` itself.
fn placed(dir: &Path, name: &str) -> Option<PathBuf> {
    let plain = Path::new(name).file_name().is_some_and(|f| f == name);
    let file = dir.join(name);
    (plain && file.is_file()).then_some(file)
}

fn extension(media_type: &str) -> Option<&'static str> {
    match media_type {
        "image/png" => Some("png"),
        "image/jpeg" => Some("jpg"),
        "image/gif" => Some("gif"),
        "image/webp" => Some("webp"),
        "application/pdf" => Some("pdf"),
        _ => None,
    }
}

/// What a kept file ends with: the name it came with, short, and without what a path or the
/// chat's JSON writes another way, since `sweep` looks for the name there.
fn kept_name(name: &str, ext: &str) -> String {
    let stem = Path::new(name).file_stem().unwrap_or_default();
    let plain: String = stem
        .to_string_lossy()
        .chars()
        .map(|c| match c.is_control() || "/\\\":".contains(c) {
            true => '-',
            false => c,
        })
        .take(50)
        .collect();
    format!("{plain}.{ext}")
}

impl Room {
    /// The chat `id` of the project, as it was left; an id with no file yet is a new one.
    pub fn open(place: Place, id: &str, tell: Tell) -> Arc<Room> {
        let file = chats_dir(&place.env.home).join(format!("{id}.json"));
        let chat = std::fs::read_to_string(&file)
            .ok()
            .and_then(|t| Chat::read(&t))
            .unwrap_or_default();
        Arc::new(Room {
            id: id.to_string(),
            place,
            file,
            chat: Mutex::new(chat),
            running: Mutex::new(None),
            tell,
        })
    }

    fn chat(&self) -> std::sync::MutexGuard<'_, Chat> {
        self.chat.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn control(&self) -> Option<Arc<Control>> {
        self.running
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    /// Take the project's one turn for this chat, or say why not: `here` when this chat has it,
    /// `elsewhere` when another does.
    fn claim(&self, here: &str, elsewhere: &str) -> Result<Arc<Control>, String> {
        let mut busy = self.place.busy.lock().unwrap_or_else(|p| p.into_inner());
        if busy.as_ref().is_some_and(|c| !c.done()) {
            return Err(if self.running() { here } else { elsewhere }.into());
        }
        let control = Arc::new(Control::of(&self.place.env.home, &self.place.folder));
        *busy = Some(control.clone());
        *self.running.lock().unwrap_or_else(|p| p.into_inner()) = Some(control.clone());
        Ok(control)
    }

    /// Whether a turn runs in any chat of the project.
    fn busy(&self) -> bool {
        let busy = self.place.busy.lock().unwrap_or_else(|p| p.into_inner());
        busy.as_ref().is_some_and(|c| !c.done())
    }

    pub fn running(&self) -> bool {
        self.control().is_some_and(|c| !c.done())
    }

    pub fn view(&self) -> View {
        let running = self.running();
        self.chat().view(running)
    }

    /// The window shows the prototype `slug` beside the chat from now on.
    pub fn turn_to(&self, slug: Option<String>) {
        self.chat().about = slug;
        // One with nothing in it has no file yet, and may never get one.
        if !self.empty() {
            self.save();
        }
        self.tell_view();
    }

    fn tell_view(&self) {
        (self.tell)(Told::View { view: self.view() });
    }

    /// Write the chat to its file, through a temp file, so a crash never leaves half of one.
    fn save(&self) {
        let text = serde_json::to_string(&*self.chat()).unwrap_or_default();
        let Some(dir) = self.file.parent() else {
            return;
        };
        let tmp = self.file.with_extension("json.tmp");
        if std::fs::create_dir_all(dir).is_ok() && std::fs::write(&tmp, text).is_ok() {
            let _ = std::fs::rename(&tmp, &self.file);
        }
    }

    fn cwd(&self) -> String {
        self.place.folder.to_string_lossy().into_owned()
    }

    fn images_dir(&self) -> PathBuf {
        chat_images(&self.place.env.home, &self.place.folder)
    }

    fn sweep(&self) {
        sweep(&self.place.env.home, &self.place.folder, SystemTime::now());
    }

    /// An event with its picture as a file the window can show, or with none.
    fn with_picture(&self, mut event: Event) -> Event {
        if let Event::Answered { result, .. } = &mut event {
            result.picture = result.picture.take().and_then(|p| {
                let file = placed(&self.images_dir(), &p.file)?;
                Some(Box::new(Picture {
                    file: file.to_string_lossy().into_owned(),
                    ..*p
                }))
            });
        }
        event
    }

    /// The file on the card `n` of the row `id`, for the person to open: a picture's row has one.
    pub fn file(&self, id: &str, n: usize) -> Result<PathBuf, String> {
        let file = self.chat().find(id).and_then(|i| match &i.kind {
            ItemKind::Tool { result, .. } => Some(result.as_ref()?.picture.as_ref()?.file.clone()),
            ItemKind::Files { files } => Some(files.get(n)?.file.clone()),
            _ => None,
        });
        // Where it is now: the file may have become a link since its card was made.
        file.and_then(|f| std::fs::canonicalize(f).ok())
            .filter(|f| made::opens(f))
            .ok_or_else(|| "That file is no longer on this Mac. Ask Claude for it again.".into())
    }

    /// Keep a turn's images and PDFs beside the chat: the files' paths, for the chat to show.
    fn keep_images(&self, turn: i64, images: &[Image]) -> Result<Vec<String>, String> {
        if images.len() > IMAGES_MOST {
            return Err(format!("A turn takes at most {IMAGES_MOST} files."));
        }
        let dir = self.images_dir();
        let mut kept = Vec::new();
        for (n, image) in images.iter().enumerate() {
            let ext = extension(&image.media_type)
                .ok_or("A turn takes PNG, JPEG, GIF and WebP images, and PDFs.")?;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(&image.data)
                .map_err(|_| "A file could not be read.")?;
            let most = match ext {
                "pdf" => PDF_BYTES_MOST,
                _ => IMAGE_BYTES_MOST,
            };
            if bytes.len() > most {
                return Err(format!("A file is larger than {} MB.", most / 1024 / 1024));
            }
            std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let name = kept_name(&image.name, ext);
            let file = dir.join(format!("{turn}-{}-{n}-{name}", now_ms()));
            std::fs::write(&file, bytes).map_err(|e| e.to_string())?;
            kept.push(file.to_string_lossy().into_owned());
        }
        Ok(kept)
    }

    /// Send the person's turn. It runs on a thread of its own; what it does reaches the window
    /// through the room's `tell`. Refused while a turn runs, and while Claude Code has the
    /// chat's session open in a terminal.
    pub fn send(
        self: &Arc<Self>,
        text: &str,
        images: &[Image],
        model: Option<String>,
        effort: Option<String>,
        selection: Selection,
    ) -> Result<(), String> {
        let text = text.trim();
        if text.is_empty() && images.is_empty() {
            return Err("Write something first.".into());
        }
        let session = self.chat().session.clone();
        if session.as_deref().is_some_and(session::open_in_terminal) {
            return Err(session::OPEN_ELSEWHERE.into());
        }
        let control = self.claim(
            "A turn is already running. Stop it, or wait for it to end.",
            "Claude is working in another chat of this project. Stop it there, or wait for it to end.",
        )?;
        let started = self.begin(text, images, model, effort, selection);
        let order = match started {
            Ok(order) => order,
            Err(why) => {
                control.ended();
                return Err(why);
            }
        };
        self.tell_view();
        let room = self.clone();
        std::thread::spawn(move || room.run(order, control));
        Ok(())
    }

    /// Everything before the agent starts: what came from a terminal, the person's item, the
    /// checkpoint of the files as they are, and the order for the agent.
    fn begin(
        &self,
        text: &str,
        images: &[Image],
        model: Option<String>,
        effort: Option<String>,
        selection: Selection,
    ) -> Result<(i64, Order), String> {
        let cwd = self.cwd();
        let turn = self.chat().turns + 1;
        let kept = self.keep_images(turn, images)?;
        // A checkpoint is the files before the turn; a folder in no repo has none.
        let checkpoint = Repo::of(&self.place.folder).and_then(|r| r.take(&self.id, turn).ok());
        let mut chat = self.chat();
        if let (Some(s), Some(leaf)) = (chat.session.clone(), chat.leaf.clone())
            && chat.resume_at.is_none()
            && let Some(lines) = session::since(&self.place.env.home, &self.place.folder, &s, &leaf)
        {
            chat.bring_in(&lines, turn, &cwd);
        }
        chat.turns = turn;
        chat.model = model.clone();
        chat.effort = effort.clone();
        if checkpoint.is_some() {
            chat.checkpoints.insert(turn);
        }
        let kind = ItemKind::User {
            text: cut(text, TEXT_MOST),
            images: kept,
            model: model.clone(),
            effort: effort.clone(),
            selected: selection.labels,
        };
        chat.push(
            format!("user-{turn}-{}", now_ms()),
            turn,
            false,
            false,
            kind,
        );
        // The person's words first: a turn that starts with `/` runs a skill.
        let mut told = vec![text.to_string()];
        if std::mem::take(&mut chat.reverted) {
            told.insert(0, REVERT_NOTE.into());
        }
        told.extend(chat.tell_hand(turn));
        told.push(selection.note);
        told.retain(|part| !part.trim().is_empty());
        let told = told.join("\n\n");
        let order = Order {
            text: told,
            images: images
                .iter()
                .map(|i| (i.media_type.clone(), i.data.clone()))
                .collect(),
            session: chat.session.clone(),
            resume_at: chat.resume_at.take(),
            model,
            effort,
            cwd: self.place.folder.clone(),
            mcp_config: self.place.mcp_config.clone(),
            made: Some(
                self.images_dir()
                    .join(format!("made-{}-{turn}.jsonl", self.id)),
            ),
            api_key: (self.place.api_key)(),
        };
        drop(chat);
        self.save();
        Ok((turn, order))
    }

    /// The turn itself, on its own thread: each event changes the chat and is told to the
    /// window, and the chat is written as it goes.
    fn run(self: Arc<Self>, (turn, order): (i64, Order), control: Arc<Control>) {
        let room = self.clone();
        let cwd = self.cwd();
        let saved = Mutex::new(Instant::now());
        let list = Mutex::new(order.made.clone().map(List::new));
        let say: Say = Box::new(move |event| {
            let streamed = matches!(event, Event::Delta { .. });
            // What the turn's commands wrote comes once, under the agent's last words: its steps
            // run at the same time, so a place among them would say nothing.
            let files = match event {
                Event::Result { .. } | Event::Stopped | Event::Error(_) => list
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .as_mut()
                    .map(|l| l.more(&room.images_dir()))
                    .unwrap_or_default(),
                _ => vec![],
            };
            let mut events = vec![room.with_picture(event)];
            if !files.is_empty() {
                events.insert(0, Event::Made(files));
            }
            let changes: Vec<Change> = events
                .into_iter()
                .flat_map(|event| room.chat().apply(turn, event, &cwd, false))
                .collect();
            if changes.is_empty() {
                return;
            }
            (room.tell)(Told::Changes { changes });
            let mut at = saved.lock().unwrap_or_else(|p| p.into_inner());
            if !streamed && at.elapsed() >= SAVE_EVERY {
                room.save();
                *at = Instant::now();
            }
        });
        let ran = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            turn::run_turn(
                (self.place.agent)().as_mut(),
                &self.place.env,
                &order,
                &say,
                &control,
            );
        }));
        // A turn that broke still ends, so the chat never stays running.
        if ran.is_err() {
            say(Event::Error("The turn broke inside the app.".into()));
        }
        drop(say);
        control.ended();
        self.save();
        self.tell_view();
    }

    /// Keep what the person changed by hand: a checkpoint of the files as they are, then
    /// `write`, which writes them and answers which files it wrote. A write that fails leaves no
    /// trace in the chat. Refused while a turn runs: a revert could not tell the two apart.
    pub fn keep(
        &self,
        changes: Vec<String>,
        write: impl FnOnce() -> Result<Vec<String>, String>,
    ) -> Result<(), String> {
        let working = "Claude is working. Keep your changes when it is done.";
        let control = self.claim(working, working)?;
        let turn = self.chat().turns + 1;
        let kept = Repo::of(&self.place.folder)
            .ok_or("The project is not in a git repo, so a change could not be reverted.".into())
            .and_then(|repo| repo.take(&self.id, turn))
            .and_then(|_| write());
        control.ended();
        self.chat().edited(turn, changes, kept?);
        self.save();
        self.tell_view();
        Ok(())
    }

    /// Stop the running turn: its whole process group.
    pub fn stop(&self) {
        if let Some(control) = self.control() {
            control.stop();
        }
    }

    /// The person's answer to a step that waits, and to each question when it asks some.
    /// `always` allows its like in this project from now on, and the others that wait with it.
    pub fn answer(
        &self,
        id: &str,
        allow: bool,
        always: bool,
        answers: Option<serde_json::Value>,
    ) -> Result<(), String> {
        let control = self.control().ok_or("No turn is running.")?;
        let rules = match allow && always {
            true => control.always(id),
            false => vec![],
        };
        let event = turn::answer(&control, id, allow, answers)
            .ok_or("That step no longer waits for an answer.")?;
        let mut events = vec![event];
        let kept = allowed::add(&self.place.env.home, &self.place.folder, &rules);
        if !rules.is_empty() {
            let others = control.allowed();
            events.extend(
                others
                    .iter()
                    .filter_map(|id| turn::answer(&control, id, true, None)),
            );
        }
        let changes = events
            .into_iter()
            .flat_map(|event| self.chat().apply(0, event, &self.cwd(), false))
            .collect();
        (self.tell)(Told::Changes { changes });
        kept.map_err(|why| format!("This step runs, but the next one will ask again: {why}"))
    }

    /// Revert the project's files to before `turn`, and the chat with them. Answers how many
    /// files changed. An error means no file was changed.
    pub fn revert(&self, turn: i64) -> Result<usize, String> {
        if self.busy() {
            return Err("Stop the running turn before you revert.".into());
        }
        if !self.chat().checkpoints.contains(&turn) {
            return Err(format!("There is no checkpoint before turn {turn}."));
        }
        let session = self.chat().session.clone();
        if session.as_deref().is_some_and(session::open_in_terminal) {
            return Err(session::OPEN_ELSEWHERE.into());
        }
        let repo = Repo::of(&self.place.folder)
            .ok_or("The project is no longer in a git repo, so there is nothing to revert to.")?;
        let changed = repo.revert(&self.id, turn)?;
        repo.forget_from(&self.id, turn);
        self.chat().rewind(turn);
        self.save();
        self.sweep();
        self.tell_view();
        Ok(changed)
    }

    /// Whether nothing was said in it yet.
    pub fn empty(&self) -> bool {
        self.chat().items.is_empty()
    }

    /// Whether a turn runs and waits for the person's yes or no.
    pub fn waits(&self) -> bool {
        self.running() && self.chat().waits()
    }

    /// The chat in a line, for a list of chats; `None` before anything is said in it.
    pub fn line(&self) -> Option<Line> {
        let running = self.running();
        self.chat().line(running)
    }

    /// Let go of the checkpoints: what they would bring back is no longer this chat's alone.
    /// Another chat changed the files since, or this one was closed.
    pub fn settle_files(&self) {
        if self.chat().checkpoints.is_empty() {
            return;
        }
        if let Some(repo) = Repo::of(&self.place.folder) {
            repo.forget_from(&self.id, 0);
        }
        self.chat().checkpoints.clear();
        self.save();
        self.tell_view();
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::agent::stream::{Parser, Request, request};
    use crate::items::ToolResult;
    use std::process::Command;
    use std::sync::mpsc::{Receiver, channel};

    const TURN: &str = include_str!("fixtures/stream-turn.jsonl");

    fn recorded(chat: &mut Chat, turn: i64) -> Vec<Change> {
        let mut p = Parser::new("/work/rec");
        let mut changes = Vec::new();
        for line in TURN.lines() {
            let events = match request(line) {
                Some(Request::Tool {
                    id, name, input, ..
                }) => {
                    let mut e = p.asked(&id, &name, &input, vec![]);
                    e.push(Event::Asked {
                        id,
                        ask: Ask::Declined,
                        answers: None,
                    });
                    e
                }
                Some(Request::Other { .. }) => vec![],
                None => p.line(line),
            };
            for e in events {
                changes.extend(chat.apply(turn, e, "/work/rec", false));
            }
        }
        changes
    }

    fn kinds(chat: &Chat) -> Vec<String> {
        chat.items
            .iter()
            .map(|i| match &i.kind {
                ItemKind::User { .. } => "user".to_string(),
                ItemKind::Edited { changes, .. } => format!("edited:{}", changes.join(",")),
                ItemKind::Text { text } => format!("text:{text}"),
                ItemKind::Thinking { .. } => "thinking".into(),
                ItemKind::Tool {
                    summary,
                    ask,
                    result,
                    ..
                } => {
                    format!("tool:{summary}:{ask:?}:{:?}", result.as_ref().map(|r| r.ok))
                }
                ItemKind::Files { files } => {
                    let names: Vec<&str> = files.iter().map(|f| f.name.as_str()).collect();
                    format!("files:{}", names.join(","))
                }
                ItemKind::Result { ok, .. } => format!("result:{ok}"),
                ItemKind::Stopped => "stopped".into(),
                ItemKind::Error { .. } => "error".into(),
                ItemKind::Reverted { before } => format!("reverted:{before}"),
            })
            .collect()
    }

    #[test]
    fn a_name_is_a_first_sentence_and_ends_on_a_whole_word() {
        assert_eq!(
            named("Reply with only the word READY. Do not use tools."),
            "Reply with only the word READY"
        );
        assert_eq!(named("make a deck"), "Make a deck");
        assert_eq!(
            named("Can you fix the header? It jumps."),
            "Can you fix the header?"
        );
        assert_eq!(named("Hi. Fix the header"), "Hi. Fix the header");
        assert_eq!(
            named("tokens.css has two greys"),
            "tokens.css has two greys"
        );
        assert_eq!(
            named("Make the cards on the list a little smaller, and the title too, on a phone"),
            "Make the cards on the list a little smaller, and the title…"
        );
        assert_eq!(named(&"é".repeat(80)), format!("{}…", "é".repeat(60)));
        assert_eq!(named("..."), "...");
    }

    #[test]
    fn a_recorded_turn_becomes_one_row_per_item_updated_in_place() {
        let mut chat = Chat::default();
        let changes = recorded(&mut chat, 1);
        assert_eq!(
            kinds(&chat),
            [
                "tool:Read notes.txt:None:Some(true)",
                "tool:Edited notes.txt:None:Some(true)",
                "tool:Run git push origin main:Some(Declined):Some(false)",
                "text:Added `world` to notes.txt; `git push origin main` was denied.",
                "result:true",
            ]
        );
        assert!(chat.items.iter().all(|i| !i.streaming && i.turn == 1));
        assert_eq!(
            chat.session.as_deref(),
            Some("422e7164-640f-40b7-82d6-549317480be2")
        );
        assert!(chat.leaf.is_some() && chat.leaves.get(&1) == chat.leaf.as_ref());
        assert!(
            changes.iter().any(|c| matches!(c, Change::Delta { .. })),
            "the answer streamed"
        );
        // It is kept and read back as it is.
        let again = Chat::read(&serde_json::to_string(&chat).unwrap()).unwrap();
        assert_eq!(again, chat);
    }

    #[test]
    fn thinking_with_no_words_leaves_no_row() {
        let mut chat = Chat::default();
        let open = Event::Open {
            id: "m:0".into(),
            kind: ItemKind::Thinking {
                text: String::new(),
            },
        };
        chat.apply(1, open, "/w", false);
        let set = Event::Set {
            id: "m:0".into(),
            kind: ItemKind::Thinking {
                text: String::new(),
            },
        };
        assert_eq!(
            chat.apply(1, set.clone(), "/w", false),
            [Change::Gone { id: "m:0".into() }]
        );
        assert!(chat.items.is_empty());
        assert!(chat.apply(1, set, "/w", false).is_empty());
        let said = Event::Set {
            id: "m:1".into(),
            kind: ItemKind::Thinking { text: "hm".into() },
        };
        chat.apply(1, said, "/w", false);
        assert_eq!(kinds(&chat), ["thinking"]);
    }

    #[test]
    fn an_approved_step_says_what_it_did() {
        let mut chat = Chat::default();
        let p = Parser::new("/w");
        let input = serde_json::json!({"command": "git push"});
        for e in p.asked("t1", "Bash", &input, vec![]) {
            chat.apply(1, e, "/w", false);
        }
        assert_eq!(kinds(&chat), ["tool:Run git push:Some(Waiting):None"]);
        // The whole message arrives after the ask: the row still asks.
        let late = Event::Set {
            id: "t1".into(),
            kind: ItemKind::Tool {
                name: "Bash".into(),
                summary: "Ran git push".into(),
                input,
                result: None,
                ask: None,
                always: vec![],
            },
        };
        chat.apply(1, late, "/w", false);
        assert_eq!(kinds(&chat), ["tool:Run git push:Some(Waiting):None"]);
        chat.apply(
            1,
            Event::Asked {
                id: "t1".into(),
                ask: Ask::Approved,
                answers: None,
            },
            "/w",
            false,
        );
        chat.apply(
            1,
            Event::Answered {
                id: "t1".into(),
                result: ToolResult {
                    ok: true,
                    output: "ok".into(),
                    picture: None,
                },
            },
            "/w",
            false,
        );
        assert_eq!(
            kinds(&chat),
            ["tool:Ran git push:Some(Approved):Some(true)"]
        );
    }

    #[test]
    fn a_chat_is_about_what_was_chosen_else_what_changed_last_else_what_was_read() {
        let tool = |n: i64, name: &str, input: serde_json::Value| Item {
            id: format!("t{n}"),
            turn: 1,
            at: n,
            streaming: false,
            local: false,
            kind: ItemKind::Tool {
                name: name.into(),
                summary: String::new(),
                input,
                result: None,
                ask: None,
                always: vec![],
            },
        };
        let at = |path: &str| serde_json::json!({"file_path": path});
        let mut chat = Chat::default();
        assert_eq!((chat.about(), chat.line(false)), (None, None));
        chat.items = vec![
            tool(1, "Read", at("/p/AGENTS.md")),
            tool(2, "Read", at("/p/prototypes/list/README.md")),
        ];
        assert_eq!(chat.about().as_deref(), Some("list"));
        chat.items
            .push(tool(3, "Edit", at("prototypes/card/parts/a.css")));
        chat.items
            .push(tool(4, "Read", at("/p/prototypes/list/index.tsx")));
        assert_eq!(chat.about().as_deref(), Some("card"));
        chat.about = Some("page".into());
        assert_eq!(chat.line(false).unwrap().about.as_deref(), Some("page"));
        // A chat kept by an older app has no such field, and an older app reads one that has.
        assert_eq!(Chat::read(r#"{"items":[]}"#).unwrap().about, None);
    }

    #[test]
    fn a_turn_keeps_the_model_and_effort_it_ran_on() {
        let mut chat = Chat::default();
        for (turn, effort) in [(1, None), (2, Some("high".to_string()))] {
            let kind = ItemKind::User {
                text: "x".into(),
                images: vec![],
                model: Some("default".into()),
                effort,
                selected: vec![],
            };
            chat.push(format!("u{turn}"), turn, false, false, kind);
        }
        let named = Event::Runs {
            model: Some("claude-opus-5-6".into()),
            effort: None,
        };
        assert_eq!(chat.apply(2, named.clone(), "/w", false).len(), 1);
        assert!(chat.apply(2, named, "/w", false).is_empty());
        let ran = |i: usize| match &chat.items[i].kind {
            ItemKind::User { model, effort, .. } => (model.as_deref(), effort.as_deref()),
            _ => (None, None),
        };
        assert_eq!(ran(0), (Some("default"), None));
        assert_eq!(ran(1), (Some("claude-opus-5-6"), Some("high")));
    }

    #[test]
    fn a_turn_that_stops_leaves_nothing_streaming_or_waiting() {
        let mut chat = Chat::default();
        chat.apply(
            1,
            Event::Open {
                id: "m:0".into(),
                kind: ItemKind::Text {
                    text: String::new(),
                },
            },
            "/w",
            false,
        );
        chat.apply(
            1,
            Event::Delta {
                id: "m:0".into(),
                text: "half".into(),
            },
            "/w",
            false,
        );
        for e in Parser::new("/w").asked(
            "t1",
            "Bash",
            &serde_json::json!({"command": "rm -rf x"}),
            vec![],
        ) {
            chat.apply(1, e, "/w", false);
        }
        chat.leaf = Some("old".into());
        chat.apply(1, Event::Stopped, "/w", false);
        assert_eq!(
            kinds(&chat),
            [
                "text:half",
                "tool:Run rm -rf x:Some(Declined):None",
                "stopped"
            ]
        );
        assert!(chat.items.iter().all(|i| !i.streaming));
        assert_eq!(
            chat.leaf, None,
            "nothing is brought in twice after a turn that did not end"
        );
        // A file left by an app that quit mid-turn reads the same way.
        let mut left = Chat::default();
        left.apply(
            1,
            Event::Open {
                id: "m:0".into(),
                kind: ItemKind::Text { text: "x".into() },
            },
            "/w",
            false,
        );
        let read = Chat::read(&serde_json::to_string(&left).unwrap()).unwrap();
        assert!(!read.items[0].streaming);
    }

    #[test]
    fn what_was_typed_in_a_terminal_comes_in_as_local_items() {
        let lines = session::read(include_str!("fixtures/claude-session.jsonl"), "/work/rec");
        let since = session::after(&lines, "acb1aae6-0d93-4ae3-9d51-51b5580ace49").unwrap();
        let mut chat = Chat::default();
        chat.bring_in(since, 3, "/work/rec");
        assert_eq!(kinds(&chat), ["user", "text:done"]);
        assert!(chat.items.iter().all(|i| i.local && i.turn == 3));
        assert_eq!(
            chat.leaf.as_deref(),
            Some("641f4133-f3ce-41c6-a80d-d5be8efe4418")
        );
    }

    #[test]
    fn a_rewind_drops_the_turn_and_every_later_one_and_resumes_the_agent_before_it() {
        let mut chat = Chat::default();
        for turn in 1..=3 {
            chat.push(
                format!("u{turn}"),
                turn,
                false,
                false,
                ItemKind::Text {
                    text: format!("turn {turn}"),
                },
            );
            chat.leaves.insert(turn, format!("leaf-{turn}"));
            chat.checkpoints.insert(turn);
        }
        chat.turns = 3;
        chat.session = Some("s".into());
        chat.rewind(2);
        assert_eq!(kinds(&chat), ["text:turn 1", "reverted:2"]);
        assert_eq!(
            (chat.turns, chat.resume_at.as_deref(), chat.reverted),
            (1, Some("leaf-1"), false)
        );
        assert_eq!(chat.checkpoints.iter().copied().collect::<Vec<_>>(), [1]);
        assert_eq!(chat.session.as_deref(), Some("s"));
        // Before the first turn: the agent starts over.
        chat.rewind(1);
        assert_eq!(
            (chat.turns, chat.session.clone(), chat.resume_at.clone()),
            (0, None, None)
        );
        // A turn before that never ended: the agent is told the files changed.
        let mut cut_short = Chat {
            turns: 2,
            session: Some("s".into()),
            ..Chat::default()
        };
        cut_short.rewind(2);
        assert!(cut_short.reverted && cut_short.resume_at.is_none());
    }

    /// An agent that is a shell script: it edits files in the project and prints a result.
    struct Script(String, bool);

    impl Agent for Script {
        fn name(&self) -> &'static str {
            "Script"
        }
        fn command(&self, env: &Env, order: &Order) -> Command {
            let mut cmd = env.command("sh");
            cmd.args(["-c", &self.0]).current_dir(&order.cwd);
            cmd
        }
        fn open(&mut self, order: &Order) -> Vec<String> {
            vec![order.text.replace('\n', " ")]
        }
        fn line(&mut self, line: &str, _: &Control) -> Vec<Event> {
            match line.strip_prefix("result ") {
                Some(leaf) => {
                    self.1 = true;
                    vec![
                        Event::Session("s1".into()),
                        Event::Result {
                            ok: true,
                            duration_ms: 1,
                            cost_usd_micros: None,
                            leaf: Some(leaf.into()),
                        },
                    ]
                }
                None => vec![Event::Set {
                    id: line.to_string(),
                    kind: ItemKind::Text {
                        text: line.to_string(),
                    },
                }],
            }
        }
        fn ended(&self) -> bool {
            self.1
        }
    }

    fn sh(dir: &Path, line: &str) {
        let out = Command::new("sh")
            .arg("-c")
            .arg(line)
            .current_dir(dir)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{line}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    /// A project in a repo and a home of its own, behind an agent that runs `script`.
    pub(crate) fn place(name: &str, script: &str) -> Place {
        let root = std::env::temp_dir().join(format!("dh-room-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let folder = root.join("project");
        std::fs::create_dir_all(folder.join("kit")).unwrap();
        for file in ["a.css", "kit/b.css", "kit/c.css"] {
            std::fs::write(folder.join(file), "one\n").unwrap();
        }
        sh(
            &folder,
            "git init -q -b main . && git add -A && git -c user.name=t -c user.email=t@t commit -q -m first",
        );
        let env = Env {
            path: std::env::var_os("PATH").unwrap_or_default(),
            home: root.join("home"),
        };
        let script = script.to_string();
        let agent: MakeAgent = Arc::new(move || Box::new(Script(script.clone(), false)));
        Place::new(env, &folder, None).with_agent(agent)
    }

    fn room(name: &str, script: &str) -> (Arc<Room>, PathBuf, Receiver<Told>) {
        let (tx, rx) = channel();
        let tx = Mutex::new(tx);
        let tell: Tell = Arc::new(move |t| {
            let _ = tx.lock().unwrap().send(t);
        });
        let place = place(name, script);
        let folder = place.folder.clone();
        let id = project_id(&folder);
        (Room::open(place, &id, tell), folder, rx)
    }

    pub(crate) fn wait(room: &Room) {
        for _ in 0..500 {
            if !room.running() {
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("the turn did not end");
    }

    #[test]
    fn a_turn_that_touched_three_files_is_reverted_exactly_and_the_chat_with_it() {
        let script = "read said; echo two > a.css; echo two > kit/b.css; rm kit/c.css; echo \"$said\"; echo 'result leaf-x'";
        let (room, folder, told) = room("revert", script);
        room.send(
            "change three files",
            &[],
            Some("sonnet".into()),
            None,
            Selection::default(),
        )
        .unwrap();
        wait(&room);
        assert_eq!(
            std::fs::read_to_string(folder.join("a.css")).unwrap(),
            "two\n"
        );
        assert!(!folder.join("kit/c.css").exists());
        let view = room.view();
        assert_eq!(view.checkpoints, [1]);
        assert!(!view.running);
        assert_eq!(view.model.as_deref(), Some("sonnet"));
        assert_eq!(
            kinds(&room.chat()),
            ["user", "text:change three files", "result:true"]
        );

        // A second turn, then revert the first: both are gone, and all three files are back.
        room.send("again", &[], None, None, Selection::default())
            .unwrap();
        wait(&room);
        assert_eq!(room.view().checkpoints, [1, 2]);
        assert_eq!(room.revert(1), Ok(3));
        for file in ["a.css", "kit/b.css", "kit/c.css"] {
            assert_eq!(
                std::fs::read_to_string(folder.join(file)).unwrap(),
                "one\n",
                "{file}"
            );
        }
        assert_eq!(kinds(&room.chat()), ["reverted:1"]);
        assert_eq!(room.view().checkpoints, Vec::<i64>::new());
        assert!(room.revert(1).is_err(), "a turn is reverted once");
        // The window heard the turns' changes and the whole chat after each step.
        let heard: Vec<Told> = told.try_iter().collect();
        assert!(heard.iter().any(|t| matches!(t, Told::Changes { .. })));
        assert!(matches!(heard.last(), Some(Told::View { .. })));
        // The chat is on disk as it stands, and a new room reads it.
        let again = Chat::read(&std::fs::read_to_string(&room.file).unwrap()).unwrap();
        assert_eq!(again.turns, 0);
        let _ = std::fs::remove_dir_all(folder.parent().unwrap());
    }

    #[test]
    fn a_hand_edit_is_a_step_the_agent_hears_of_and_a_revert_undoes_alone() {
        let (room, folder, _told) = room("hand", "read said; echo 'result leaf-1'");
        let write = |text: &'static str| {
            let file = folder.join("a.css");
            move || {
                std::fs::write(&file, text).unwrap();
                Ok(vec!["a.css".to_string()])
            }
        };
        let css = || std::fs::read_to_string(folder.join("a.css")).unwrap();
        room.send("first", &[], None, None, Selection::default())
            .unwrap();
        wait(&room);
        // A write the dev server refused leaves no trace.
        assert!(
            room.keep(vec!["x".into()], || Err("moved on".into()))
                .is_err()
        );
        assert_eq!(room.view().checkpoints, [1]);
        assert!(!room.running());

        room.keep(vec!["padding 4px to 8px".into()], write("two\n"))
            .unwrap();
        assert_eq!(room.view().checkpoints, [1, 2]);
        assert_eq!(
            kinds(&room.chat()).last().unwrap(),
            "edited:padding 4px to 8px"
        );
        // The next turn is told once, after the person's own words and before what they picked.
        let picked = Selection {
            labels: vec!["h3.title".into()],
            note: "Selected: h3.title".into(),
        };
        let (turn, order) = room.begin("/fix it", &[], None, None, picked).unwrap();
        assert_eq!(turn, 3);
        assert!(order.text.starts_with("/fix it\n\n("), "{}", order.text);
        assert!(
            order
                .text
                .ends_with("- padding 4px to 8px\n\nSelected: h3.title"),
            "{}",
            order.text
        );
        let begin = |text: &str| {
            let none = Selection::default();
            room.begin(text, &[], None, None, none).unwrap().1.text
        };
        assert_eq!(begin("and"), "and");

        // Reverting the turn that was told tells the next one again, and the edit stays.
        room.revert(3).unwrap();
        assert_eq!(css(), "two\n");
        assert_eq!(room.chat().resume_at.as_deref(), Some("leaf-1"));
        assert!(begin("once more").contains("- padding 4px to 8px"));
        // Reverting the edit puts the file back and forgets it, and the agent stays where it was.
        room.revert(2).unwrap();
        assert_eq!(css(), "one\n");
        assert_eq!(room.chat().resume_at.as_deref(), Some("leaf-1"));
        assert_eq!(begin("after"), "after");
        let _ = std::fs::remove_dir_all(folder.parent().unwrap());
    }

    #[test]
    fn a_picture_claude_took_is_kept_with_the_chat_and_opens_by_its_step() {
        let (room, folder, _told) = room("picture", "true");
        let shot = Shot {
            prototype: "sample-list".into(),
            variant: Some(2),
            path: String::new(),
            width: 1089,
            height: 700,
            full: true,
            dials: serde_json::Value::Null,
            named: Some("Cards".into()),
        };
        let taken = Taken {
            png: b"png".to_vec(),
            said: serde_json::json!({"ok": true, "width": 1089, "height": 5307}),
        };
        let kept =
            keep_picture(&room.place.env.home, &folder, "Sample list", &shot, &taken).unwrap();
        assert!(
            kept.file.starts_with("sample-list-v2-1089x5307-"),
            "{}",
            kept.file
        );
        let step = |id: &str, name: &str, file: &str| {
            let tool = Event::Set {
                id: id.into(),
                kind: ItemKind::Tool {
                    name: name.into(),
                    summary: String::new(),
                    input: serde_json::Value::Null,
                    result: None,
                    ask: None,
                    always: vec![],
                },
            };
            let answered = Event::Answered {
                id: id.into(),
                result: ToolResult {
                    ok: true,
                    picture: Some(Box::new(Picture {
                        file: file.into(),
                        ..kept.clone()
                    })),
                    ..ToolResult::default()
                },
            };
            for event in [tool, answered] {
                let event = room.with_picture(event);
                room.chat().apply(1, event, "/w", false);
            }
            room.file(id, 0)
        };
        let file = step("t1", SCREENSHOT, &kept.file).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"png");
        // A name that is not a file of this chat opens nothing, and neither does another tool's.
        std::fs::write(room.file.parent().unwrap().join("other.png"), "x").unwrap();
        for name in ["../other.png", "/etc/hosts", "gone.png", "", ".."] {
            assert!(step("t2", SCREENSHOT, name).is_err(), "{name}");
        }
        assert!(step("t3", "Bash", &kept.file).is_err());
        assert!(room.file("nothing", 0).is_err());
        // The person deleted it: the step says so.
        std::fs::remove_file(file).unwrap();
        assert!(room.file("t1", 0).unwrap_err().contains("no longer"));
        let _ = std::fs::remove_dir_all(folder.parent().unwrap());
    }

    #[test]
    fn a_picture_goes_a_month_after_it_was_made_unless_the_chat_shows_it() {
        let (room, folder, _told) = room("sweep", "read said; echo 'result leaf'");
        let image = Image {
            name: "Brand: \"guide\".png".into(),
            media_type: "image/png".into(),
            data: base64::engine::general_purpose::STANDARD.encode(b"png"),
        };
        room.send("look", &[image], None, None, Selection::default())
            .unwrap();
        wait(&room);
        // The turn's thread writes the chat once more after it ends, over what this test writes.
        while Arc::strong_count(&room) > 1 {
            std::thread::sleep(Duration::from_millis(5));
        }
        let dir = room.images_dir();
        let shown = match &room.chat().items[0].kind {
            ItemKind::User { images, .. } => PathBuf::from(&images[0]),
            other => panic!("{other:?}"),
        };
        let aged = |file: &Path, age: Duration| {
            let file = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(file)
                .unwrap();
            file.set_modified(SystemTime::now() - age).unwrap();
        };
        let (left, young) = (dir.join("left.png"), dir.join("young.png"));
        aged(&shown, PICTURE_KEPT * 2);
        aged(&left, PICTURE_KEPT);
        aged(&young, PICTURE_KEPT / 2);
        let there = || [&shown, &left, &young].map(|f| f.exists());
        let open = || {
            crate::chats::Chats::open(room.place.clone(), Arc::new(|_| {}));
        };

        // A chat the app cannot read may still show them all.
        let text = std::fs::read(&room.file).unwrap();
        std::fs::write(&room.file, "{ half").unwrap();
        open();
        assert_eq!(there(), [true, true, true]);
        std::fs::write(&room.file, text).unwrap();
        open();
        assert_eq!(there(), [true, false, true]);
        // A revert leaves the turn's image behind.
        room.revert(1).unwrap();
        assert_eq!(there(), [false, false, true]);
        let _ = std::fs::remove_dir_all(folder.parent().unwrap());
    }

    #[test]
    fn a_file_a_command_wrote_is_a_row_under_the_last_words_and_opens_by_it() {
        let script = "read said; touch deck.pdf; echo \"{\\\"file\\\":\\\"$PWD/deck.pdf\\\",\\\"pages\\\":2}\" >> \"$DESIGN_HUB_MADE\"; echo \"$$\"; echo 'result leaf-1'";
        let (room, folder, _told) = room("made", script);
        for turn in 1..=2 {
            room.send("export it", &[], None, None, Selection::default())
                .unwrap();
            wait(&room);
            let rows = kinds(&room.chat()).split_off(4 * (turn - 1));
            assert!(rows[1].starts_with("text"), "{rows:?}");
            assert_eq!(rows[0], "user");
            assert_eq!(rows[2..], ["files:deck.pdf", "result:true"], "its own");
        }
        let id = room.chat().items[2].id.clone();
        assert!(room.file(&id, 0).unwrap().ends_with("project/deck.pdf"));
        assert!(room.file(&id, 1).is_err());
        // The second turn wrote it again: both cards show the file as it is now.
        let cards: Vec<ItemKind> = [2, 6].map(|n| room.chat().items[n].kind.clone()).into();
        assert_eq!(cards[0], cards[1]);
        std::fs::remove_file(folder.join("deck.pdf")).unwrap();
        // A link in its place opens nothing of another kind.
        std::fs::write(folder.join("run.command"), "echo").unwrap();
        std::os::unix::fs::symlink(folder.join("run.command"), folder.join("deck.pdf")).unwrap();
        assert!(room.file(&id, 0).is_err());
        std::fs::remove_file(folder.join("deck.pdf")).unwrap();
        assert!(room.file(&id, 0).unwrap_err().contains("no longer"));
        let _ = std::fs::remove_dir_all(folder.parent().unwrap());
    }

    #[test]
    fn one_turn_at_a_time_and_a_stop_ends_it() {
        let (room, folder, _told) = room("stop", "sleep 30 & wait");
        room.send("wait", &[], None, None, Selection::default())
            .unwrap();
        assert!(room.running());
        assert!(
            room.send("another", &[], None, None, Selection::default())
                .is_err()
        );
        assert!(room.revert(1).is_err());
        room.stop();
        wait(&room);
        assert_eq!(kinds(&room.chat()), ["user", "stopped"]);
        assert!(
            room.send("", &[], None, None, Selection::default())
                .is_err(),
            "an empty turn is not sent"
        );
        let _ = std::fs::remove_dir_all(folder.parent().unwrap());
    }

    #[test]
    fn a_turn_keeps_its_images_beside_the_chat() {
        let (room, folder, _told) = room("images", "read said; echo 'result leaf'");
        let png = base64::engine::general_purpose::STANDARD.encode([0x89, b'P', b'N', b'G']);
        let image = Image {
            name: "Brand: \"guide\".png".into(),
            media_type: "image/png".into(),
            data: png,
        };
        room.send(
            "look",
            std::slice::from_ref(&image),
            None,
            None,
            Selection::default(),
        )
        .unwrap();
        wait(&room);
        let kept = match &room.chat().items[0].kind {
            ItemKind::User { images, .. } => images.clone(),
            other => panic!("{other:?}"),
        };
        assert_eq!(kept.len(), 1);
        assert!(kept[0].ends_with("-0-Brand- -guide-.png"), "{kept:?}");
        assert_eq!(std::fs::read(&kept[0]).unwrap(), [0x89, b'P', b'N', b'G']);
        let bad = Image {
            name: "Brand: \"guide\".png".into(),
            media_type: "image/svg+xml".into(),
            data: String::new(),
        };
        assert!(
            room.send("x", &[bad], None, None, Selection::default())
                .is_err()
        );
        assert!(!room.running(), "a refused turn leaves the room free");
        let _ = std::fs::remove_dir_all(folder.parent().unwrap());
    }
}
