//! Claude Code's own record of a session, `~/.claude/projects/<folder>/<session>.jsonl`, read
//! as a chat's events: what was typed in Claude Code in a terminal after the app handed the
//! chat over comes into the chat before its next turn. Copied from Surface's
//! `connect/session.rs` and `connect/handoff.rs`.
//!
//! Each `user` and `assistant` line holds a `message` shaped as stream-json's, so the same
//! [`Parser`] that reads a turn reads it. A person's own words are a `user` line whose content
//! is text, not meta, not a helper's, not a compacted summary and not a slash command's echo.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde_json::Value;

use super::stream::{Parser, TEXT_MOST, cut};
use crate::items::Event;

/// Where Claude Code keeps its state: `CLAUDE_CONFIG_DIR` when set, else `~/.claude`.
pub fn claude_home(home: &Path) -> PathBuf {
    match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(d) if !d.is_empty() => PathBuf::from(d),
        _ => home.join(".claude"),
    }
}

/// The folder under `projects` that holds a working folder's sessions: its path with every
/// character but a letter or digit turned into `-`, as Claude Code names it.
pub fn project_dir(folder: &Path) -> String {
    folder
        .to_string_lossy()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

/// A session's file: in the working folder's own project folder first, else in any.
pub fn find(claude: &Path, folder: &Path, session: &str) -> Option<PathBuf> {
    let projects = claude.join("projects");
    let name = format!("{session}.jsonl");
    let own = projects.join(project_dir(folder)).join(&name);
    if own.is_file() {
        return Some(own);
    }
    std::fs::read_dir(&projects)
        .ok()?
        .filter_map(Result::ok)
        .map(|d| d.path().join(&name))
        .find(|p| p.is_file())
}

/// One line of a session: the person's own words, or what the agent did.
#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    pub uuid: Option<String>,
    /// When, in ms since the epoch; 0 when the line does not say.
    pub at: i64,
    /// What the person typed, when the line is theirs.
    pub typed: Option<String>,
    pub events: Vec<Event>,
}

/// Text a person never typed: slash commands' echoes and what they printed, and a stop.
const NOT_TYPED: &[&str] = &[
    "<command-",
    "<local-command-",
    "<bash-",
    "[Request interrupted",
];

/// What a person wrote in a `user` line, if they wrote it.
fn typed(v: &Value) -> Option<String> {
    let skip = |k: &str| v[k].as_bool().unwrap_or(false);
    if skip("isMeta") || skip("isSidechain") || skip("isCompactSummary") {
        return None;
    }
    let text = match &v["message"]["content"] {
        Value::String(s) => s.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter(|b| b["type"] == "text")
            .filter_map(|b| b["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => return None,
    };
    let t = text.trim();
    if t.is_empty() || NOT_TYPED.iter().any(|p| t.starts_with(p)) {
        return None;
    }
    Some(cut(t, TEXT_MOST))
}

/// Read a session's text: every `user` and `assistant` line in order, those with nothing to
/// show too, so a leaf is found wherever it is.
pub fn read(text: &str, cwd: &str) -> Vec<Line> {
    let mut lines = Vec::new();
    let mut parser = Parser::new(cwd);
    for raw in text.lines() {
        let Ok(v) = serde_json::from_str::<Value>(raw.trim()) else {
            continue;
        };
        let kind = v["type"].as_str().unwrap_or("");
        if kind != "user" && kind != "assistant" {
            continue;
        }
        // A helper's lines are its own conversation, not the person's.
        let own = !v["isSidechain"].as_bool().unwrap_or(false);
        lines.push(Line {
            uuid: v["uuid"].as_str().map(str::to_string),
            at: v["timestamp"].as_str().and_then(epoch_ms).unwrap_or(0),
            typed: (own && kind == "user").then(|| typed(&v)).flatten(),
            events: if own { parser.line(raw) } else { vec![] },
        });
    }
    lines
}

/// The lines after the one `leaf` names; none when it is not in the session, as after it was
/// cleared or compacted.
pub fn after<'a>(lines: &'a [Line], leaf: &str) -> Option<&'a [Line]> {
    let i = lines.iter().position(|l| l.uuid.as_deref() == Some(leaf))?;
    Some(&lines[i + 1..])
}

/// The uuid of a session's last line.
pub fn leaf(lines: &[Line]) -> Option<&str> {
    lines.iter().rev().find_map(|l| l.uuid.as_deref())
}

/// What came into `session` since `leaf`, typed in Claude Code outside the app. None when
/// there is no file, or the leaf is no longer in it.
pub fn since(home: &Path, folder: &Path, session: &str, leaf: &str) -> Option<Vec<Line>> {
    let file = find(&claude_home(home), folder, session)?;
    let text = std::fs::read_to_string(file).ok()?;
    let lines = read(&text, &folder.to_string_lossy());
    after(&lines, leaf).map(<[Line]>::to_vec)
}

/// Whether `ps` shows Claude Code open on `session` in a terminal: `claude` with `--resume`
/// or `-r` and the session, and not in print mode, as the app's own turns run.
pub fn open_in(ps: &str, session: &str) -> bool {
    ps.lines().any(|line| {
        let words: Vec<&str> = line.split_whitespace().collect();
        let claude = words
            .first()
            .is_some_and(|w| *w == "claude" || w.ends_with("/claude"));
        let resumes = words
            .windows(2)
            .any(|w| (w[0] == "--resume" || w[0] == "-r") && w[1] == session)
            || words.iter().any(|w| *w == format!("--resume={session}"));
        let print = words.iter().any(|w| *w == "-p" || *w == "--print");
        claude && resumes && !print
    })
}

/// Whether Claude Code has `session` open in a terminal on this Mac now. Two Claude Codes on
/// one session write over each other, so a turn waits until that one is quit.
pub fn open_in_terminal(session: &str) -> bool {
    Command::new("ps")
        .args(["-axo", "args="])
        .stdin(Stdio::null())
        .output()
        .map(|o| open_in(&String::from_utf8_lossy(&o.stdout), session))
        .unwrap_or(false)
}

/// What a turn says when Claude Code has its session open in a terminal.
pub const OPEN_ELSEWHERE: &str = "Claude Code has this chat open in a terminal. Quit it there, then send again: what you typed there comes into the chat.";

/// The shell line that opens the chat in Claude Code: `cd '<folder>' && claude --resume <id>`.
pub fn terminal_line(folder: &Path, session: &str) -> String {
    let quoted = folder.to_string_lossy().replace('\'', r"'\''");
    let session: String = session
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    format!("cd '{quoted}' && claude --resume {session}")
}

/// Open Terminal on the chat's session.
pub fn open_terminal(folder: &Path, session: &str) -> Result<(), String> {
    let line = terminal_line(folder, session)
        .replace('\\', "\\\\")
        .replace('"', "\\\"");
    let script = format!("tell application \"Terminal\"\nactivate\ndo script \"{line}\"\nend tell");
    let out = Command::new("osascript")
        .args(["-e", &script])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Terminal did not open: {e}"))?;
    match out.status.success() {
        true => Ok(()),
        false => Err(format!(
            "Terminal did not open: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        )),
    }
}

/// An RFC 3339 time in UTC (`2026-12-21T02:52:09.809Z`) as ms since the epoch.
pub fn epoch_ms(t: &str) -> Option<i64> {
    let t = t.strip_suffix('Z')?;
    let (date, time) = t.split_once('T')?;
    let mut d = date.splitn(3, '-').map(str::parse::<i64>);
    let (y, m, day) = (d.next()?.ok()?, d.next()?.ok()?, d.next()?.ok()?);
    let (hms, frac) = time.split_once('.').unwrap_or((time, "0"));
    let mut h = hms.splitn(3, ':').map(str::parse::<i64>);
    let (hh, mm, ss) = (h.next()?.ok()?, h.next()?.ok()?, h.next()?.ok()?);
    let ms: i64 = format!("{frac:0<3}").get(..3)?.parse().ok()?;
    // Days from 1970-01-01 to the date (Howard Hinnant's days_from_civil).
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(((days * 24 + hh) * 60 + mm) * 60_000 + ss * 1000 + ms)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::items::ItemKind;

    /// A real session of two turns (Claude Code 2.1.348), its paths moved to /work/rec; between
    /// the turns, lines shaped as interactive Claude Code writes them (a meta caveat, a slash
    /// command's echo and output, a helper's line, an interrupt), which a person never typed.
    const SESSION: &str = include_str!("../fixtures/claude-session.jsonl");

    #[test]
    fn a_recorded_session_reads_as_a_chat() {
        let lines = read(SESSION, "/work/rec");
        assert_eq!(leaf(&lines), Some("641f4133-f3ce-41c6-a80d-d5be8efe4418"));
        let typed: Vec<&str> = lines.iter().filter_map(|l| l.typed.as_deref()).collect();
        assert_eq!(
            typed,
            [
                "Read notes.txt, then add a line world to it. Keep it short.",
                "Say only: done"
            ]
        );
        let tools: Vec<String> = lines
            .iter()
            .flat_map(|l| &l.events)
            .filter_map(|e| match e {
                Event::Set {
                    kind: ItemKind::Tool { summary, .. },
                    ..
                } => Some(summary.clone()),
                _ => None,
            })
            .collect();
        assert_eq!(tools, ["Read notes.txt", "Edited notes.txt"]);
        assert_eq!(lines[0].at, epoch_ms("2026-12-21T02:52:09.809Z").unwrap());
    }

    #[test]
    fn the_lines_after_the_leaf_are_what_came_since() {
        let lines = read(SESSION, "/work/rec");
        let since = after(&lines, "acb1aae6-0d93-4ae3-9d51-51b5580ace49").unwrap();
        let typed: Vec<&str> = since.iter().filter_map(|l| l.typed.as_deref()).collect();
        assert_eq!(typed, ["Say only: done"]);
        assert_eq!(
            after(&lines, "641f4133-f3ce-41c6-a80d-d5be8efe4418").map(<[Line]>::len),
            Some(0)
        );
        assert!(after(&lines, "not-a-line").is_none());
    }

    #[test]
    fn sessions_are_found_by_their_folder() {
        assert_eq!(
            project_dir(Path::new("/private/tmp/a_b c")),
            "-private-tmp-a-b-c"
        );
        let root = std::env::temp_dir().join(format!("dh-sessions-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let mine = root.join("projects").join(project_dir(Path::new("/w/app")));
        let other = root.join("projects").join("-elsewhere");
        std::fs::create_dir_all(&mine).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(mine.join("s1.jsonl"), "").unwrap();
        std::fs::write(other.join("s3.jsonl"), "").unwrap();
        assert_eq!(
            find(&root, Path::new("/w/app"), "s1"),
            Some(mine.join("s1.jsonl"))
        );
        assert_eq!(
            find(&root, Path::new("/w/app"), "s3"),
            Some(other.join("s3.jsonl"))
        );
        assert_eq!(find(&root, Path::new("/w/app"), "nope"), None);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn claude_code_open_in_a_terminal_is_seen_and_the_apps_own_turns_are_not() {
        let ps = "/Users/ana/.local/bin/claude --resume abc-1\n\
                  claude -p --output-format stream-json --resume abc-2\n\
                  node server.js --resume abc-3\n\
                  claude -r abc-4\n\
                  claude --resume=abc-5";
        assert!(open_in(ps, "abc-1"));
        assert!(!open_in(ps, "abc-2"), "print mode is the app's own turn");
        assert!(!open_in(ps, "abc-3"), "not claude");
        assert!(open_in(ps, "abc-4"));
        assert!(open_in(ps, "abc-5"));
        assert!(!open_in(ps, "abc"));
    }

    #[test]
    fn the_terminal_line_quotes_the_folder_and_takes_only_a_session_id() {
        assert_eq!(
            terminal_line(Path::new("/Users/ana/My Project"), "abc-123"),
            "cd '/Users/ana/My Project' && claude --resume abc-123"
        );
        assert_eq!(
            terminal_line(Path::new("/w/it's"), "abc; rm -rf /"),
            r"cd '/w/it'\''s' && claude --resume abcrm-rf"
        );
    }

    #[test]
    fn times_read_as_ms() {
        assert_eq!(epoch_ms("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(
            epoch_ms("2026-12-21T02:52:09.809Z"),
            Some(1_797_821_529_809)
        );
        assert_eq!(epoch_ms("yesterday"), None);
    }
}
