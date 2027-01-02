//! The chat's item model: a turn holds items, each updated in place while it streams. One
//! model whatever agent runs the turn, so the window and the chat's file never learn an
//! agent's own format.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Where an approval stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Ask {
    Waiting,
    Approved,
    Declined,
}

/// A picture the agent took of a prototype, which the chat shows as a card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Picture {
    /// The PNG: its name in the chat's own folder as the agent's answer carries it, its whole
    /// path once the chat holds it.
    pub file: String,
    /// The prototype's title.
    pub title: String,
    /// The variant's name, when the prototype has more than one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
    pub width: i64,
    pub height: i64,
    /// The whole page, not one window of it.
    pub full: bool,
    /// The height of a page too tall for the picture.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<i64>,
}

/// A PNG or PDF a command of the turn wrote for the person, which the chat shows as a card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MadeFile {
    /// Its whole path, where the command wrote it.
    pub file: String,
    pub name: String,
    /// A small picture of it, kept with the chat.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub face: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pages: Option<i64>,
}

/// A tool's answer.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToolResult {
    pub ok: bool,
    pub output: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub picture: Option<Box<Picture>>,
}

/// What an item is.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum ItemKind {
    /// The person's turn: their words, the images and PDFs they attached (files beside the chat), and
    /// the model and effort it ran on: what they picked, until the agent names them.
    User {
        text: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        images: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        effort: Option<String>,
        /// What they had selected on the canvas, as its chips named it.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        selected: Vec<String>,
    },
    /// The person changed values by hand and kept them: each change as a line, and the files
    /// it wrote.
    Edited {
        changes: Vec<String>,
        files: Vec<String>,
    },
    /// A piece of the agent's answer.
    Text { text: String },
    /// A piece of the agent's thinking.
    Thinking { text: String },
    /// A tool call: its name, one line a person reads, its input (cut), its answer once it
    /// ran, and the approval it waits on or got.
    Tool {
        name: String,
        summary: String,
        input: Value,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        result: Option<ToolResult>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ask: Option<Ask>,
        /// What the person allows when they always allow a step that waits. Empty: it asks
        /// every time.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        always: Vec<String>,
    },
    /// The files the turn's commands wrote.
    Files { files: Vec<MadeFile> },
    /// The turn ended: whether it went well, how long it took and what it cost.
    Result {
        ok: bool,
        duration_ms: i64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cost_usd_micros: Option<i64>,
    },
    /// The person stopped the turn.
    Stopped,
    /// The turn could not run, or failed outside the agent.
    Error { message: String },
    /// The person reverted the files to before the turn `before`: that turn and every later
    /// one are gone from the chat. (Not `turn`: an item's own turn has that name.)
    Reverted { before: i64 },
}

/// One row of a chat.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    /// The turn it belongs to, counted from 1.
    pub turn: i64,
    /// When it began, in ms since the epoch.
    pub at: i64,
    /// Still being written.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub streaming: bool,
    /// Happened in Claude Code in a terminal, outside the app.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub local: bool,
    #[serde(flatten)]
    pub kind: ItemKind,
}

/// What a running turn says, a step at a time: the agent's adapter makes these, and the chat
/// applies them ([`crate::chat::Chat::apply`]).
#[derive(Debug, Clone, PartialEq)]
pub enum Event {
    /// The agent's session for this chat, to resume next turn.
    Session(String),
    /// The model and effort the turn runs on, as far as the agent named them.
    Runs {
        model: Option<String>,
        effort: Option<String>,
    },
    /// A new item that streams.
    Open {
        id: String,
        kind: ItemKind,
    },
    /// More text for a streaming text or thinking item.
    Delta {
        id: String,
        text: String,
    },
    /// An item's whole content: it is made if it is not there, and it no longer streams.
    Set {
        id: String,
        kind: ItemKind,
    },
    /// A tool's answer, by the tool's id.
    Answered {
        id: String,
        result: ToolResult,
    },
    /// The turn's commands wrote these files.
    Made(Vec<MadeFile>),
    /// A tool waits on the person, or they answered. `answers` is what they said to each of the
    /// agent's questions, when it asked some.
    Asked {
        id: String,
        ask: Ask,
        answers: Option<Value>,
    },
    /// The turn ended as the agent says: the session's last line (`leaf`) marks what the app
    /// holds of it.
    Result {
        ok: bool,
        duration_ms: i64,
        cost_usd_micros: Option<i64>,
        leaf: Option<String>,
    },
    Stopped,
    Error(String),
}

/// What changed in a chat, for the window: a whole item, more text for one, or one that is
/// gone.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "change", rename_all = "kebab-case")]
pub enum Change {
    Item { item: Item },
    Delta { id: String, text: String },
    Gone { id: String },
}

/// Now, in ms since the epoch.
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
