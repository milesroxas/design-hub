//! Claude Code's stream-json, a line at a time, as a chat's events. Copied from Surface's
//! runner (`Parser`, the summaries and the control protocol in `connect/turn.rs`) and made to
//! stream: `--include-partial-messages` adds `stream_event` lines, so text and thinking show
//! as they are written and each whole `assistant` line then settles what was streamed.
//!
//! Only the fields named here are read; a line it does not know is skipped, so a new Claude
//! Code that says more still works. A `result` without the fields a turn needs says the
//! version is not supported, rather than guess.

use std::collections::{HashMap, VecDeque};

use serde_json::Value;

use super::rules::{MCP_NAME, QUESTION};
use crate::items::{Ask, Event, ItemKind, ToolResult};
use crate::mcp::picture_in;

/// The most of an assistant's text kept in one item.
pub const TEXT_MOST: usize = 64 * 1024;
/// The most of a tool's output, or of its input as JSON, kept in one item.
pub const TOOL_MOST: usize = 8 * 1024;
/// The most of a file change kept whole, so the chat shows its diff.
pub const EDIT_MOST: usize = 48 * 1024;

/// The person's turn as the one user message stream-json takes on stdin: their text, then each
/// image or PDF as base64 with its media type.
pub fn user_message(text: &str, images: &[(String, String)]) -> String {
    let mut content = vec![serde_json::json!({"type": "text", "text": text})];
    for (media_type, data) in images {
        let kind = match media_type == "application/pdf" {
            true => "document",
            false => "image",
        };
        content.push(serde_json::json!({
            "type": kind,
            "source": {"type": "base64", "media_type": media_type, "data": data},
        }));
    }
    serde_json::json!({"type": "user", "message": {"role": "user", "content": content}}).to_string()
}

/// At most `most` bytes of `text`, cut at a character's edge, with a line saying how much was
/// left out.
pub fn cut(text: &str, most: usize) -> String {
    if text.len() <= most {
        return text.to_string();
    }
    let mut end = most;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    let left = text.len() - end;
    format!(
        "{}\n[cut: {} more KiB not kept]",
        &text[..end],
        left.div_ceil(1024)
    )
}

/// A tool's input as the chat keeps it. A file change is kept whole up to [`EDIT_MOST`], since
/// its input is its diff, and so are questions, since the answers name them word for word;
/// anything else at most [`TOOL_MOST`] as JSON: long strings in it are
/// cut first, and an input still too long becomes its JSON text, cut.
pub fn cut_input(name: &str, input: &Value) -> Value {
    let size = |v: &Value| serde_json::to_string(v).map(|s| s.len()).unwrap_or(0);
    let most = match name {
        "Edit" | "MultiEdit" | "Write" | QUESTION => EDIT_MOST,
        _ => TOOL_MOST,
    };
    if size(input) <= most {
        return input.clone();
    }
    fn shorten(v: &Value) -> Value {
        match v {
            Value::String(s) => Value::String(cut(s, 1024)),
            Value::Array(a) => Value::Array(a.iter().map(shorten).collect()),
            Value::Object(o) => {
                Value::Object(o.iter().map(|(k, v)| (k.clone(), shorten(v))).collect())
            }
            v => v.clone(),
        }
    }
    let short = shorten(input);
    if size(&short) <= most {
        return short;
    }
    Value::String(cut(&short.to_string(), most))
}

/// The one line a person reads for a tool call: `Edited src/app.ts`, `Ran pnpm check`. Paths
/// inside `cwd` are shown from it.
pub fn summary(name: &str, input: &Value, cwd: &str) -> String {
    let s = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or("");
    let path = |k: &str| {
        let p = s(k);
        let rel = p
            .strip_prefix(cwd)
            .map(|r| r.trim_start_matches('/'))
            .filter(|r| !r.is_empty() && !cwd.is_empty());
        rel.unwrap_or(p).to_string()
    };
    let line = |t: &str| {
        let first = t.lines().next().unwrap_or("").trim();
        let mut short: String = first.chars().take(80).collect();
        if short.len() < first.len() || t.trim().lines().count() > 1 {
            short.push('…');
        }
        short
    };
    let text = match name {
        "Edit" | "MultiEdit" => format!("Edited {}", path("file_path")),
        "Write" => format!("Wrote {}", path("file_path")),
        "Read" => format!("Read {}", path("file_path")),
        "NotebookEdit" => format!("Edited {}", path("notebook_path")),
        "Bash" => format!("Ran {}", line(s("command"))),
        "Glob" => format!("Looked for files {}", s("pattern")),
        "Grep" => format!("Searched for {}", line(s("pattern"))),
        "WebFetch" => format!("Fetched {}", s("url")),
        "WebSearch" => format!("Searched the web for {}", line(s("query"))),
        "Task" | "Agent" => format!("Started an agent: {}", line(s("description"))),
        "Skill" => format!("Used the {} skill", s("skill")),
        "TodoWrite" => "Updated the to-do list".into(),
        QUESTION => match input["questions"].as_array().map_or(0, Vec::len) {
            0 | 1 => "Asked you a question".into(),
            n => format!("Asked you {n} questions"),
        },
        n => match n.strip_prefix("mcp__").and_then(|r| r.split_once("__")) {
            Some((MCP_NAME, "canvas")) => "Looked at what is on screen".into(),
            Some((MCP_NAME, "selection")) => "Looked at what is selected".into(),
            Some((MCP_NAME, "screenshot")) => "Took a picture of the prototype".into(),
            Some((MCP_NAME, "focus")) => format!("Showed {}", focus_target(input)),
            Some((MCP_NAME, "projects")) => "Looked at your projects".into(),
            Some((MCP_NAME, "switch_project")) => {
                let folder = std::path::Path::new(s("folder")).file_name();
                let name = folder.map_or("a project".into(), |n| n.to_string_lossy());
                format!("Chose {name}")
            }
            Some((server, tool)) => format!("Used {server}'s {tool}"),
            None => format!("Used {n}"),
        },
    };
    text.trim_end().to_string()
}

/// What a `focus` call shows, as a person reads it.
fn focus_target(input: &Value) -> String {
    let s = |k: &str| {
        input
            .get(k)
            .and_then(Value::as_str)
            .filter(|v| !v.is_empty())
    };
    match (s("prototype"), input.get("variant").and_then(Value::as_i64)) {
        (Some(p), Some(v)) => format!("{p}, variant {v}"),
        (Some(p), None) => p.to_string(),
        (None, _) => "the hub".into(),
    }
}

/// The same line for a step that waits on the person: `Run git push origin main`.
pub fn ask_summary(name: &str, input: &Value, cwd: &str) -> String {
    let done = summary(name, input, cwd);
    let (verb, rest) = done.split_once(' ').unwrap_or((done.as_str(), ""));
    let now = match verb {
        "Ran" => "Run",
        "Edited" => "Edit",
        "Wrote" => "Write",
        "Looked" => "Look",
        "Searched" => "Search",
        "Fetched" => "Fetch",
        "Started" => "Start",
        "Updated" => "Update",
        "Used" => "Use",
        "Showed" => "Show",
        v => v,
    };
    format!("{now} {rest}").trim_end().to_string()
}

/// What Claude Code asks this program on stdout, in the stream-json control protocol
/// (`--permission-prompt-tool stdio`).
#[derive(Debug, Clone, PartialEq)]
pub enum Request {
    /// May this tool run? Answered with [`allow`] or [`deny`]. `id` is its tool use id.
    Tool {
        request: String,
        id: String,
        name: String,
        input: Value,
        /// The path it asks for, when the step may not touch it.
        blocked: Option<String>,
    },
    /// Anything else, which this program does not take: answered with [`refuse`].
    Other { request: String, subtype: String },
}

/// The control request a line of stdout carries, if it is one.
pub fn request(line: &str) -> Option<Request> {
    let v: Value = serde_json::from_str(line.trim()).ok()?;
    if v["type"] != "control_request" {
        return None;
    }
    let request = v["request_id"].as_str()?.to_string();
    let r = &v["request"];
    let subtype = r["subtype"].as_str().unwrap_or("").to_string();
    Some(match subtype.as_str() {
        "can_use_tool" => Request::Tool {
            request,
            id: r["tool_use_id"].as_str().unwrap_or("").to_string(),
            name: r["tool_name"].as_str().unwrap_or("").to_string(),
            input: r.get("input").cloned().unwrap_or(Value::Null),
            blocked: r["blocked_path"].as_str().map(String::from),
        },
        _ => Request::Other { request, subtype },
    })
}

fn respond(request: &str, response: Value) -> String {
    serde_json::json!({
        "type": "control_response",
        "response": {"subtype": "success", "request_id": request, "response": response},
    })
    .to_string()
}

/// The answer that lets a tool run, with its input as it asked.
pub fn allow(request: &str, input: &Value) -> String {
    respond(
        request,
        serde_json::json!({"behavior": "allow", "updatedInput": input}),
    )
}

/// The answer that refuses a tool, with the words Claude Code is told.
pub fn deny(request: &str, message: &str) -> String {
    respond(
        request,
        serde_json::json!({"behavior": "deny", "message": message}),
    )
}

/// The answer to a request this program does not take.
pub fn refuse(request: &str, why: &str) -> String {
    serde_json::json!({
        "type": "control_response",
        "response": {"subtype": "error", "request_id": request, "error": why},
    })
    .to_string()
}

/// The id of [`ask_runs`], which its answer carries.
const RUNS: &str = "runs";

/// A control request of this program's to Claude Code.
pub fn control(id: &str, request: Value) -> String {
    serde_json::json!({"type": "control_request", "request_id": id, "request": request}).to_string()
}

/// Asks which model and effort the turn runs on: a pick of "default" does not say, and only this
/// answer names the effort.
pub fn ask_runs() -> String {
    control(RUNS, serde_json::json!({"subtype": "get_settings"}))
}

/// The model and effort a line names, if it names either. `<synthetic>` is Claude Code's own
/// words, from no model.
fn runs(model: &Value, effort: &Value) -> Vec<Event> {
    let named = |v: &Value| {
        v.as_str()
            .filter(|s| !s.is_empty() && !s.starts_with('<'))
            .map(str::to_string)
    };
    let (model, effort) = (named(model), named(effort));
    match model.is_some() || effort.is_some() {
        true => vec![Event::Runs { model, effort }],
        false => vec![],
    }
}

/// What Claude Code is told of a declined step.
pub const DECLINED: &str = "The person declined this step";
/// The same for questions they passed over.
pub const SKIPPED: &str = "The person skipped these questions";

/// Turns Claude Code's stream-json, a line at a time, into a chat's events.
#[derive(Debug, Default)]
pub struct Parser {
    /// The folder the turn runs in, to show paths from it.
    pub cwd: String,
    /// Whether the `result` came.
    pub ended: bool,
    /// The uuid of the last `assistant` or `user` line: the same line's in the session file,
    /// which the `result` names as its leaf.
    pub leaf: Option<String>,
    /// Claude Code's version, from its `init` line.
    version: Option<String>,
    /// Streamed text and thinking not yet settled by its whole message: by message id, the
    /// items in the order they opened, each with whether it is thinking.
    open: HashMap<String, VecDeque<(String, bool)>>,
    /// Items made from whole messages that never streamed, so each gets an id of its own.
    made: usize,
}

impl Parser {
    pub fn new(cwd: &str) -> Self {
        Parser {
            cwd: cwd.to_string(),
            ..Parser::default()
        }
    }

    /// The events one line makes: none for a line it does not know.
    pub fn line(&mut self, line: &str) -> Vec<Event> {
        let Ok(v) = serde_json::from_str::<Value>(line.trim()) else {
            return vec![];
        };
        // A helper's lines are its own conversation: only its tool call and answer show.
        if !v["parent_tool_use_id"].is_null() {
            return vec![];
        }
        if matches!(v["type"].as_str(), Some("assistant" | "user"))
            && let Some(u) = v["uuid"].as_str()
        {
            self.leaf = Some(u.to_string());
        }
        match v["type"].as_str() {
            Some("system") if v["subtype"] == "init" => self.init(&v),
            Some("control_response") if v["response"]["request_id"] == RUNS => {
                let applied = &v["response"]["response"]["applied"];
                runs(&applied["model"], &applied["effort"])
            }
            Some("stream_event") => self.stream(&v),
            Some("assistant") => {
                let mut out = runs(&v["message"]["model"], &v["perTurnEffort"]);
                out.extend(self.assistant(&v["message"]));
                out
            }
            Some("user") => tool_results(&v["message"]["content"]),
            Some("result") => self.result(&v),
            _ => vec![],
        }
    }

    fn init(&mut self, v: &Value) -> Vec<Event> {
        self.version = v["claude_code_version"].as_str().map(str::to_string);
        let session = v["session_id"]
            .as_str()
            .map(|s| Event::Session(s.to_string()));
        session
            .into_iter()
            .chain(runs(&v["model"], &Value::Null))
            .collect()
    }

    /// A partial message: a block opens, or more of its text arrives.
    fn stream(&mut self, v: &Value) -> Vec<Event> {
        let Some(message) = v["api_message_id"].as_str() else {
            return vec![];
        };
        let e = &v["event"];
        let id = format!("{message}:{}", e["index"].as_i64().unwrap_or(0));
        match e["type"].as_str() {
            Some("content_block_start") => {
                let thinking = match e["content_block"]["type"].as_str() {
                    Some("text") => false,
                    Some("thinking") => true,
                    _ => return vec![],
                };
                self.open
                    .entry(message.to_string())
                    .or_default()
                    .push_back((id.clone(), thinking));
                let kind = match thinking {
                    true => ItemKind::Thinking {
                        text: String::new(),
                    },
                    false => ItemKind::Text {
                        text: String::new(),
                    },
                };
                vec![Event::Open { id, kind }]
            }
            Some("content_block_delta") => {
                let d = &e["delta"];
                let text = match d["type"].as_str() {
                    Some("text_delta") => d["text"].as_str(),
                    Some("thinking_delta") => d["thinking"].as_str(),
                    _ => None,
                };
                match text {
                    Some(t) if !t.is_empty() && self.streams(message, &id) => vec![Event::Delta {
                        id,
                        text: t.to_string(),
                    }],
                    _ => vec![],
                }
            }
            _ => vec![],
        }
    }

    fn streams(&self, message: &str, id: &str) -> bool {
        self.open
            .get(message)
            .is_some_and(|q| q.iter().any(|(i, _)| i == id))
    }

    /// The item a whole text or thinking block settles: the one that streamed it, else a new
    /// one.
    fn settled(&mut self, message: &str, thinking: bool) -> String {
        let streamed = self.open.get_mut(message).and_then(|q| {
            let at = q.iter().position(|(_, t)| *t == thinking)?;
            q.remove(at).map(|(id, _)| id)
        });
        streamed.unwrap_or_else(|| {
            self.made += 1;
            format!("{message}:whole-{}", self.made)
        })
    }

    /// A whole message, or the one block of it Claude Code prints at a time.
    fn assistant(&mut self, message: &Value) -> Vec<Event> {
        let mid = message["id"].as_str().unwrap_or("message").to_string();
        let blocks = message["content"].as_array().cloned().unwrap_or_default();
        let mut out = Vec::new();
        for b in blocks {
            match b["type"].as_str() {
                Some("text") => {
                    let text = b["text"].as_str().unwrap_or("");
                    let id = self.settled(&mid, false);
                    out.push(Event::Set {
                        id,
                        kind: ItemKind::Text {
                            text: cut(text, TEXT_MOST),
                        },
                    });
                }
                Some("thinking") => {
                    let text = b["thinking"].as_str().unwrap_or("");
                    let id = self.settled(&mid, true);
                    out.push(Event::Set {
                        id,
                        kind: ItemKind::Thinking {
                            text: cut(text, TEXT_MOST),
                        },
                    });
                }
                Some("tool_use") => {
                    let name = b["name"].as_str().unwrap_or("").to_string();
                    let input = b.get("input").cloned().unwrap_or(Value::Null);
                    out.push(Event::Set {
                        id: b["id"].as_str().unwrap_or("").to_string(),
                        kind: ItemKind::Tool {
                            summary: summary(&name, &input, &self.cwd),
                            input: cut_input(&name, &input),
                            name,
                            result: None,
                            ask: None,
                            always: vec![],
                        },
                    });
                }
                _ => {}
            }
        }
        out
    }

    fn result(&mut self, v: &Value) -> Vec<Event> {
        self.ended = true;
        // The fields a turn cannot do without: a Claude Code that names them otherwise is one
        // this app does not know yet.
        let (Some(session), Some(duration_ms)) =
            (v["session_id"].as_str(), v["duration_ms"].as_i64())
        else {
            let version = self.version.as_deref().unwrap_or("this version");
            return vec![Event::Error(format!(
                "Claude Code {version} is not supported yet: update the Design Hub app."
            ))];
        };
        vec![
            Event::Session(session.to_string()),
            Event::Result {
                ok: !v["is_error"].as_bool().unwrap_or(false),
                duration_ms,
                cost_usd_micros: v["total_cost_usd"]
                    .as_f64()
                    .map(|c| (c * 1_000_000.0).round() as i64),
                leaf: self.leaf.clone(),
            },
        ]
    }

    /// A step that asks: the tool it is, made if its message has not come yet, then waiting.
    /// `always` is what the person allows when they always allow it ([`super::rules::always`]).
    pub fn asked(&self, id: &str, name: &str, input: &Value, always: Vec<String>) -> Vec<Event> {
        vec![Event::Set {
            id: id.to_string(),
            kind: ItemKind::Tool {
                name: name.to_string(),
                summary: ask_summary(name, input, &self.cwd),
                input: cut_input(name, input),
                result: None,
                ask: Some(Ask::Waiting),
                always,
            },
        }]
    }
}

/// The answers a `user` line carries, one per tool.
fn tool_results(content: &Value) -> Vec<Event> {
    content
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter(|b| b["type"] == "tool_result")
        .map(|b| Event::Answered {
            id: b["tool_use_id"].as_str().unwrap_or("").to_string(),
            result: ToolResult {
                ok: !b["is_error"].as_bool().unwrap_or(false),
                output: cut(&result_text(&b["content"]), TOOL_MOST),
                picture: picture_in(&b["content"]).map(Box::new),
            },
        })
        .collect()
}

/// A tool result's text: a string, or the text blocks of a list (an image says so).
pub fn result_text(c: &Value) -> String {
    match c {
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .map(|b| match b["type"].as_str() {
                Some("text") => b["text"].as_str().unwrap_or("").to_string(),
                Some(other) => format!("[{other}]"),
                None => String::new(),
            })
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Null => String::new(),
        v => v.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A real turn (`claude -p --include-partial-messages`, Claude Code 2.1.348, haiku) that
    /// read a file, edited it, asked before `git push` and was declined; its paths moved to
    /// /work/rec, its hook lines and usage left out.
    const TURN: &str = include_str!("../fixtures/stream-turn.jsonl");

    fn events() -> Vec<Event> {
        let mut p = Parser::new("/work/rec");
        let mut all = Vec::new();
        for line in TURN.lines() {
            match request(line) {
                Some(Request::Tool {
                    id, name, input, ..
                }) => all.extend(p.asked(&id, &name, &input, vec![])),
                Some(Request::Other { .. }) => {}
                None => all.extend(p.line(line)),
            }
        }
        assert!(p.ended);
        all
    }

    #[test]
    fn a_recorded_turn_reads_as_items() {
        let all = events();
        assert_eq!(
            all.first(),
            Some(&Event::Session(
                "422e7164-640f-40b7-82d6-549317480be2".into()
            ))
        );
        let tools: Vec<(String, Option<Ask>)> = all
            .iter()
            .filter_map(|e| match e {
                Event::Set {
                    kind: ItemKind::Tool { summary, ask, .. },
                    ..
                } => Some((summary.clone(), *ask)),
                _ => None,
            })
            .collect();
        assert_eq!(
            tools,
            [
                ("Read notes.txt".to_string(), None),
                ("Edited notes.txt".to_string(), None),
                ("Ran git push origin main".to_string(), None),
                ("Run git push origin main".to_string(), Some(Ask::Waiting)),
            ]
        );
        let answers: Vec<bool> = all
            .iter()
            .filter_map(|e| match e {
                Event::Answered { result, .. } => Some(result.ok),
                _ => None,
            })
            .collect();
        assert_eq!(answers, [true, true, false]);
        assert!(matches!(
            all.last(),
            Some(Event::Result {
                ok: true,
                duration_ms: 2579,
                cost_usd_micros: Some(8385),
                leaf: Some(_),
            })
        ));
    }

    #[test]
    fn streamed_text_is_settled_by_its_whole_message() {
        let all = events();
        let opened = all
            .iter()
            .find_map(|e| match e {
                Event::Open {
                    id,
                    kind: ItemKind::Text { .. },
                } => Some(id.clone()),
                _ => None,
            })
            .expect("the answer streamed");
        let streamed: String = all
            .iter()
            .filter_map(|e| match e {
                Event::Delta { id, text } if *id == opened => Some(text.as_str()),
                _ => None,
            })
            .collect();
        let whole = "Added `world` to notes.txt; `git push origin main` was denied.";
        assert_eq!(streamed, whole);
        assert!(all.contains(&Event::Set {
            id: opened,
            kind: ItemKind::Text { text: whole.into() },
        }));
    }

    #[test]
    fn a_whole_message_that_never_streamed_makes_its_own_items() {
        let mut p = Parser::new("/w");
        let line = r#"{"type":"assistant","uuid":"u1","message":{"id":"m1","content":[
            {"type":"thinking","thinking":"hm"},{"type":"text","text":"one"},{"type":"text","text":"two"}]}}"#
            .replace('\n', "");
        let got = p.line(&line);
        let ids: Vec<&str> = got
            .iter()
            .map(|e| match e {
                Event::Set { id, .. } => id.as_str(),
                _ => "",
            })
            .collect();
        assert_eq!(ids, ["m1:whole-1", "m1:whole-2", "m1:whole-3"]);
        assert_eq!(p.leaf.as_deref(), Some("u1"));
    }

    #[test]
    fn a_helpers_lines_and_unknown_lines_say_nothing() {
        let mut p = Parser::new("/w");
        assert!(
            p.line(r#"{"type":"assistant","parent_tool_use_id":"t1","message":{"id":"m","content":[{"type":"text","text":"inside"}]}}"#)
                .is_empty()
        );
        assert!(p.line(r#"{"type":"rate_limit_event"}"#).is_empty());
        assert!(p.line("not json").is_empty());
        assert_eq!(p.leaf, None);
    }

    #[test]
    fn a_turn_names_its_model_and_effort() {
        let runs = |model: Option<&str>, effort: Option<&str>| Event::Runs {
            model: model.map(str::to_string),
            effort: effort.map(str::to_string),
        };
        let mut p = Parser::new("/w");
        assert_eq!(
            p.line(
                r#"{"type":"system","subtype":"init","session_id":"s","model":"claude-opus-5-6"}"#
            ),
            [
                Event::Session("s".into()),
                runs(Some("claude-opus-5-6"), None)
            ]
        );
        assert_eq!(
            p.line(r#"{"type":"control_response","response":{"subtype":"success","request_id":"runs","response":{"applied":{"model":"claude-opus-5-6","effort":"medium"}}}}"#),
            [runs(Some("claude-opus-5-6"), Some("medium"))]
        );
        // A Claude Code that does not know the question, and its own words from no model.
        assert!(
            p.line(r#"{"type":"control_response","response":{"subtype":"error","request_id":"runs","error":"unknown"}}"#)
                .is_empty()
        );
        assert!(
            p.line(
                r#"{"type":"assistant","message":{"id":"m","model":"<synthetic>","content":[]}}"#
            )
            .is_empty()
        );
        // A line of a session file, as what came from a terminal is read.
        assert_eq!(
            p.line(r#"{"type":"assistant","perTurnEffort":"high","message":{"id":"m","model":"claude-sonnet-5-6","content":[]}}"#),
            [runs(Some("claude-sonnet-5-6"), Some("high"))]
        );
    }

    #[test]
    fn a_result_without_its_fields_says_the_version_is_not_supported() {
        let mut p = Parser::new("/w");
        p.line(
            r#"{"type":"system","subtype":"init","session_id":"s","claude_code_version":"9.0.0"}"#,
        );
        let got = p.line(r#"{"type":"result","ok":true}"#);
        assert_eq!(
            got,
            [Event::Error(
                "Claude Code 9.0.0 is not supported yet: update the Design Hub app.".into()
            )]
        );
        assert!(p.ended);
    }

    #[test]
    fn summaries_read_as_a_person_would_say_them() {
        let j = |s: &str| serde_json::from_str::<Value>(s).unwrap();
        assert_eq!(
            summary("Edit", &j(r#"{"file_path":"/w/kit/Card.css"}"#), "/w"),
            "Edited kit/Card.css"
        );
        assert_eq!(
            summary("Bash", &j(r#"{"command":"pnpm check\npnpm test"}"#), "/w"),
            "Ran pnpm check…"
        );
        assert_eq!(
            summary("mcp__design-hub__canvas", &j("{}"), "/w"),
            "Looked at what is on screen"
        );
        assert_eq!(
            summary(
                "mcp__design-hub__focus",
                &j(r#"{"prototype":"sample-list","variant":2}"#),
                "/w"
            ),
            "Showed sample-list, variant 2"
        );
        assert_eq!(
            summary(
                "mcp__design-hub__switch_project",
                &j(r#"{"folder":"/p/acme-site"}"#),
                "/w"
            ),
            "Chose acme-site"
        );
        assert_eq!(
            summary("mcp__surface__show", &j("{}"), "/w"),
            "Used surface's show"
        );
        assert_eq!(
            ask_summary("Bash", &j(r#"{"command":"git push"}"#), "/w"),
            "Run git push"
        );
        assert_eq!(
            summary("Skill", &j(r#"{"skill":"miles-prototype"}"#), "/w"),
            "Used the miles-prototype skill"
        );
    }

    #[test]
    fn a_file_change_is_kept_whole_and_other_input_is_cut() {
        let long = "x".repeat(20 * 1024);
        let edit =
            serde_json::json!({"file_path": "/w/a.css", "old_string": long, "new_string": "y"});
        assert_eq!(cut_input("Edit", &edit), edit);
        let bash = serde_json::json!({"command": long});
        let kept = cut_input("Bash", &bash);
        assert!(kept["command"].as_str().unwrap().contains("[cut:"));
    }

    #[test]
    fn a_turn_carries_its_images_and_pdfs() {
        let m: Value = serde_json::from_str(&user_message(
            "look",
            &[
                ("image/png".into(), "AAAA".into()),
                ("application/pdf".into(), "BBBB".into()),
            ],
        ))
        .unwrap();
        assert_eq!(m["message"]["content"][0]["text"], "look");
        assert_eq!(
            m["message"]["content"][1]["source"]["media_type"],
            "image/png"
        );
        assert_eq!(m["message"]["content"][1]["type"], "image");
        assert_eq!(m["message"]["content"][1]["source"]["data"], "AAAA");
        assert_eq!(m["message"]["content"][2]["type"], "document");
    }

    #[test]
    fn control_requests_and_their_answers() {
        let r = request(
            r#"{"type":"control_request","request_id":"r1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"git push"},"tool_use_id":"t1"}}"#,
        );
        assert_eq!(
            r,
            Some(Request::Tool {
                request: "r1".into(),
                id: "t1".into(),
                name: "Bash".into(),
                input: serde_json::json!({"command": "git push"}),
                blocked: None,
            })
        );
        let a: Value =
            serde_json::from_str(&allow("r1", &serde_json::json!({"command": "git push"})))
                .unwrap();
        assert_eq!(a["response"]["response"]["behavior"], "allow");
        assert_eq!(
            a["response"]["response"]["updatedInput"]["command"],
            "git push"
        );
        let d: Value = serde_json::from_str(&deny("r1", DECLINED)).unwrap();
        assert_eq!(d["response"]["response"]["message"], DECLINED);
        let x: Value = serde_json::from_str(&refuse("r2", "no")).unwrap();
        assert_eq!(x["response"]["subtype"], "error");
        assert!(request(r#"{"type":"assistant"}"#).is_none());
    }
}
