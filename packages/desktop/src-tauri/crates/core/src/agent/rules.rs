//! What a turn may do without asking, and what asks the person first. Copied from Surface's
//! runner (`crates/cli/src/connect/turn.rs`) and given Design Hub's own steps; the two lists
//! may drift, and neither depends on the other.
//!
//! The rules are Claude Code permission rules, so Claude Code decides what matches.
//! `Bash(x:*)` matches a command that is `x`, or starts with `x` and a space; `*` in the middle
//! matches any words.

use std::path::Path;

use serde_json::Value;

use super::shell::{self, Deletes};

/// The name the app's MCP server has in a turn: its tools are `mcp__design-hub__<tool>`.
pub const MCP_NAME: &str = "design-hub";
/// The tool Claude Code asks the person questions with, each with a few options to pick from.
pub const QUESTION: &str = "AskUserQuestion";
/// The tool whose answer the chat shows as a picture.
pub const SCREENSHOT: &str = "mcp__design-hub__screenshot";

/// The tools Claude Code may use without asking: everything in the folder but the steps in
/// [`ASKED`].
pub const ALLOWED: &[&str] = &[
    "Bash",
    "Read",
    "Edit",
    "Write",
    "NotebookEdit",
    "Glob",
    "Grep",
    "WebFetch",
    "WebSearch",
    "Task",
    "Agent",
    "Skill",
    "TodoWrite",
    "mcp__design-hub__*",
];

/// The steps a turn asks the person before: shipping, sharing and deleting. A rule that is
/// wrong either way is a line here, with a test.
///
/// Each is under the kind of step it is, which is what the person allows for good
/// ([`always`]).
pub const ASKED: &[(&str, &[&str])] = &[
    // Shipping: a push in any form, a merge, deploys and releases.
    (
        "push",
        &["Bash(git push:*)", "Bash(git * push)", "Bash(git * push *)"],
    ),
    ("merge", &["Bash(gh pr merge:*)"]),
    (
        "online",
        &[
            "Bash(vercel deploy:*)",
            "Bash(vercel --prod:*)",
            "Bash(npx vercel deploy:*)",
            "Bash(npx vercel --prod:*)",
            "Bash(npm publish:*)",
            "Bash(pnpm publish:*)",
            // Design Hub's own: a studio command makes or deploys a site, and a share reaches the
            // client. Each way a project runs its CLI, and the same by its package name, as the studio
            // page's requests run it. Claude Code reads a `*` in the middle only in a rule that does
            // not end in `:*`.
            "Bash(design-hub studio:*)",
            "Bash(pnpm studio:*)",
            "Bash(pnpm run studio:*)",
            "Bash(pnpm exec design-hub studio:*)",
            "Bash(pnpm design-hub studio:*)",
            "Bash(npx design-hub studio:*)",
            "Bash(npm run studio:*)",
            "Bash(*design-hub@* studio *)",
            "Bash(*@milesroxas/design-hub studio *)",
        ],
    ),
    (
        "share",
        &[
            "Bash(design-hub share:*)",
            "Bash(pnpm share:*)",
            "Bash(pnpm run share:*)",
            "Bash(pnpm exec design-hub share:*)",
            "Bash(pnpm design-hub share:*)",
            "Bash(npx design-hub share:*)",
            "Bash(npm run share:*)",
            "Bash(*design-hub@* share)",
            "Bash(*design-hub@* share *)",
            "Bash(*@milesroxas/design-hub share)",
            "Bash(*@milesroxas/design-hub share *)",
            // Who sees a prototype: for the client, or for anyone with a link.
            "Bash(pnpm audience *--for*)",
            "Bash(pnpm run audience *--for*)",
            "Bash(npm run audience *--for*)",
            "Bash(*design-hub audience *--for*)",
            "Bash(*design-hub@* audience *--for*)",
        ],
    ),
    // The commands that add a client, make a project or change who has access on GitHub.
    (
        "client",
        &["Bash(*design-hub@* client *)", "Bash(*design-hub client *)"],
    ),
    (
        "project",
        &[
            "Bash(*design-hub@* project new *)",
            "Bash(*design-hub project new *)",
            "Bash(*design-hub@* project setup *)",
            "Bash(*design-hub project setup *)",
        ],
    ),
    (
        "access",
        &[
            "Bash(*design-hub@* github run *)",
            "Bash(*design-hub github run *)",
        ],
    ),
    // `git clean` deletes nothing without `-f`, so all of it asks.
    (
        DELETES,
        &[
            "Bash(rm -r:*)",
            "Bash(rm -rf:*)",
            "Bash(rm -fr:*)",
            "Bash(rm -R:*)",
            "Bash(rm -Rf:*)",
            "Bash(git branch -D:*)",
            "Bash(git reset --hard:*)",
            "Bash(git clean:*)",
        ],
    ),
];

/// The kind a step is that deletes only files of the project and temporary ones.
const DELETES: &str = "delete";

/// Every rule of [`ASKED`], as Claude Code takes them.
pub fn asked() -> Vec<&'static str> {
    ASKED
        .iter()
        .flat_map(|(_, rules)| rules.iter().copied())
        .collect()
}

/// Whether one command, its words joined by one space, matches a `Bash(...)` rule of
/// [`ASKED`], read as Claude Code reads it. For tests and for an agent that does not read the
/// rules itself.
pub fn asks_command(cmd: &str) -> bool {
    kinds_of(cmd).next().is_some()
}

/// The kinds of [`ASKED`] one command is.
fn kinds_of(cmd: &str) -> impl Iterator<Item = &'static str> {
    ASKED
        .iter()
        .filter(move |(_, rules)| {
            rules
                .iter()
                .filter_map(|r| r.strip_prefix("Bash(")?.strip_suffix(')'))
                .any(|rule| rule_matches(rule, cmd))
        })
        .map(|(kind, _)| *kind)
}

/// What the person allows when they always allow this step: each a kind of [`ASKED`], or the one
/// tool, file or command it is. A later step runs without asking when all of its own are
/// allowed. Empty: it asks every time, as a question does, and deleting anything but files of
/// the project at `folder` and temporary ones ([`shell::deletes`]).
///
/// `blocked` is the path Claude Code asks for when the step may not touch it. Outside the
/// project that is no matter of the step's kind, so only the same command again is allowed.
pub fn always(name: &str, input: &Value, blocked: Option<&str>, folder: &Path) -> Vec<String> {
    let text = |key: &str| input[key].as_str().unwrap_or("");
    match name {
        QUESTION => vec![],
        "Bash" => {
            let outside = blocked.is_some_and(|p| !shell::within(&folder.join(p), folder));
            always_command(text("command"), outside, folder)
        }
        "Edit" | "Write" => vec![format!("edit:{}", text("file_path"))],
        "NotebookEdit" => vec![format!("edit:{}", text("notebook_path"))],
        "Read" => vec![format!("read:{}", text("file_path"))],
        _ if says_delete(name) || input_deletes(input) => vec![],
        _ => vec![format!("tool:{name}")],
    }
}

fn always_command(command: &str, outside: bool, folder: &Path) -> Vec<String> {
    let Some(steps) = shell::steps(command) else {
        return vec![];
    };
    let deletes = shell::deletes(&steps, folder);
    if deletes == Deletes::Unknown {
        return vec![];
    }
    let mut kinds: Vec<&str> = vec![];
    for step in &steps {
        // `NAME=value git push` is a push.
        let words: Vec<&str> = step
            .iter()
            .map(String::as_str)
            .skip_while(|w| w.contains('=') && !w.starts_with('-'))
            .collect();
        let found: Vec<&str> = kinds_of(&words.join(" "))
            .filter(|kind| *kind != DELETES)
            .collect();
        if !found.is_empty() && words.iter().any(|w| takes_away(w)) {
            return vec![];
        }
        kinds.extend(found);
    }
    if deletes == Deletes::Here {
        kinds.push(DELETES);
    }
    kinds.sort_unstable();
    kinds.dedup();
    if !kinds.is_empty() && !outside {
        return kinds.into_iter().map(String::from).collect();
    }
    match deletes == Deletes::Here || says_delete(command) {
        true => vec![],
        false => vec![format!("command:{}", command.trim())],
    }
}

/// Whether a word of a step that ships or shares makes it take something away: a branch, work
/// that is already there, or a client with all it has.
fn takes_away(word: &str) -> bool {
    let word = word.trim_matches(['"', '\'']);
    let short = word.starts_with('-') && !word.starts_with("--");
    (short && word.contains(['d', 'f']))
        || [
            "--delete",
            "--force",
            "--mirror",
            "--prune",
            "--remove",
            "--replace",
            "+",
            ":",
        ]
        .iter()
        .any(|start| word.starts_with(start))
        || matches!(word, "archive" | "remove" | "delete" | "rm")
}

/// Whether a name or a command has a word for deleting in it.
fn says_delete(text: &str) -> bool {
    let text = text.to_lowercase();
    [
        "delete", "remove", "trash", "destroy", "purge", "erase", "archive", "unlink",
    ]
    .iter()
    .any(|word| text.contains(word))
}

/// Whether a tool is told to delete, as one that does many things is by an action it is given.
/// Only names are read, never what a person would read.
fn input_deletes(input: &Value) -> bool {
    match input {
        Value::String(s) => !s.contains(char::is_whitespace) && says_delete(s),
        Value::Array(all) => all.iter().any(input_deletes),
        Value::Object(all) => all.iter().any(|(k, v)| {
            // `delete: false` deletes nothing.
            (says_delete(k) && v != &Value::Bool(false)) || input_deletes(v)
        }),
        _ => false,
    }
}

/// `x:*` is `x`, or `x` then a space and anything; `*` elsewhere matches anything.
fn rule_matches(rule: &str, cmd: &str) -> bool {
    match rule.strip_suffix(":*") {
        Some(head) => glob(head, cmd) || glob(&format!("{head} *"), cmd),
        None => glob(rule, cmd),
    }
}

/// `*` matches any run of characters, anything else itself.
fn glob(pattern: &str, text: &str) -> bool {
    let t: Vec<char> = text.chars().collect();
    // `at[j]`: the pattern so far matches the first `j` characters of the text.
    let mut at = vec![false; t.len() + 1];
    at[0] = true;
    for c in pattern.chars() {
        let mut next = vec![false; t.len() + 1];
        for j in 0..=t.len() {
            next[j] = match c {
                '*' => at[j] || (j > 0 && next[j - 1]),
                c => j > 0 && at[j - 1] && t[j - 1] == c,
            };
        }
        at = next;
    }
    at[t.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shipping_sharing_and_deleting_ask() {
        for cmd in [
            "git push",
            "git push origin main",
            "git -C . push",
            "git -C . push origin main",
            "gh pr merge 12",
            "vercel --prod",
            "design-hub share",
            "pnpm share --milestone 2",
            "pnpm audience pitch --for client",
            "pnpm exec design-hub audience --for=public pitch",
            "pnpm exec design-hub share",
            "design-hub studio create --name x",
            "rm -rf dist",
            "rm -r prototypes/old",
            "git reset --hard HEAD~1",
            "git clean -fd",
            "npx -y @milesroxas/design-hub@latest share",
            "npx -y @milesroxas/design-hub@latest share --milestone 2",
            "npx @milesroxas/design-hub studio deploy",
            "npx -y @milesroxas/design-hub@latest studio email --name x",
            "npx -y @milesroxas/design-hub@latest client add acme --studio studio.north.test",
            "pnpm dlx @milesroxas/design-hub@0.21.0 client add internal",
            "pnpm exec design-hub client add acme",
            "npx -y @milesroxas/design-hub@latest project new --studio s --client c --name x",
            "design-hub project new --client c",
            "npx -y @milesroxas/design-hub@latest project setup --studio s --client c --project p",
            "npx -y @milesroxas/design-hub@latest github run --studio studio.north.test",
        ] {
            assert!(asks_command(cmd), "{cmd} asks");
        }
    }

    #[test]
    fn everyday_steps_run_without_asking() {
        for cmd in [
            "git status",
            "git commit -m fix",
            "git pushx",
            "pnpm check",
            "pnpm dev",
            "design-hub new --title Card",
            "design-hub export sample-list",
            "rm notes.txt",
            "design-hub shared",
            "pnpm audience pitch",
            "npx -y @milesroxas/design-hub@latest work --studio studio.north.test --client acme --project site",
            "npx -y @milesroxas/design-hub@latest join --studio studio.north.test",
            "design-hub project link --studio studio.north.test --client acme --project site",
            "git -C acme-design-hub commit -m site",
        ] {
            assert!(!asks_command(cmd), "{cmd} runs");
        }
    }

    fn bash(command: &str) -> Vec<String> {
        always(
            "Bash",
            &serde_json::json!({ "command": command }),
            None,
            Path::new("/work/site"),
        )
    }

    #[test]
    fn a_step_is_allowed_for_good_by_its_kind() {
        for (cmd, kinds) in [
            ("git push -u origin main", vec!["push"]),
            (
                "git add -A && git commit -m \"$(cat <<'EOF'\nRemove the old hero, share the rest\n\nCo-Authored-By: C <c@c.test>\nEOF\n)\" && git push",
                vec!["push"],
            ),
            ("GIT_TRACE=1 git push", vec!["push"]),
            ("rm -rf dist", vec!["delete"]),
            ("rm -rf dist && git push", vec!["delete", "push"]),
            ("git push && (rm old.txt)", vec!["delete", "push"]),
            ("git push \\\n  origin main", vec!["push"]),
            ("git push && pnpm share home", vec!["push", "share"]),
            ("gh pr merge 12 --squash", vec!["merge"]),
            ("pnpm studio deploy", vec!["online"]),
            (
                "npx -y @milesroxas/design-hub@latest client add acme --studio s",
                vec!["client"],
            ),
            (
                "npx -y @milesroxas/design-hub@latest project new --studio s",
                vec!["project"],
            ),
            (
                "npx -y @milesroxas/design-hub@latest github run --studio s",
                vec!["access"],
            ),
            (
                "make thing > ~/out.txt",
                vec!["command:make thing > ~/out.txt"],
            ),
        ] {
            assert_eq!(bash(cmd), kinds, "{cmd}");
        }
        let push = serde_json::json!({"command": "git push > /out.txt"});
        assert_eq!(
            always("Bash", &push, Some("/out.txt"), Path::new("/work/site")),
            ["command:git push > /out.txt"]
        );
    }

    #[test]
    fn what_cannot_be_brought_back_is_never_allowed_for_good() {
        for cmd in [
            "rm -rf ~/old",
            "rm -rf ../other && git push",
            "git push && find . -name x -delete",
            "git push origin --delete old",
            "git push -d origin old",
            "git push origin :old",
            "git push --force-with-lease",
            "git push -uf origin main",
            "git push origin +main",
            "git reset --hard HEAD~1 && git push",
            "git branch -D old",
            "pnpm share --replace 1a2b3c",
            "npx -y @milesroxas/design-hub@latest client archive acme --studio s",
            "pnpm studio brand --remove-logo",
            "trash ~/old",
        ] {
            assert!(bash(cmd).is_empty(), "{cmd} asks every time");
        }
    }

    #[test]
    fn a_tool_is_allowed_by_name_and_a_file_by_its_path() {
        let of = |name: &str, input: Value| always(name, &input, None, Path::new("/work/site"));
        let none = serde_json::json!({});
        assert_eq!(
            of("mcp__board__list", none.clone()),
            ["tool:mcp__board__list"]
        );
        assert!(of("mcp__board__delete_item", none.clone()).is_empty());
        let act = |a: &str| serde_json::json!({"actions": [{ a: {"id": 1}}], "note": "delete it"});
        assert_eq!(
            of("mcp__site__pages", act("update_page")),
            ["tool:mcp__site__pages"]
        );
        assert!(of("mcp__site__pages", act("delete_page")).is_empty());
        let file = serde_json::json!({"file_path": "/p/.claude/settings.json"});
        assert_eq!(of("Write", file.clone()), ["edit:/p/.claude/settings.json"]);
        assert_eq!(of("Edit", file), ["edit:/p/.claude/settings.json"]);
        assert!(of(QUESTION, none).is_empty());
    }

    #[test]
    fn every_rule_is_one_claude_code_reads() {
        for rule in asked() {
            let inner = rule.strip_prefix("Bash(").and_then(|r| r.strip_suffix(')'));
            assert!(inner.is_some_and(|r| !r.is_empty()), "{rule}");
        }
        assert!(ALLOWED.contains(&format!("mcp__{MCP_NAME}__*").as_str()));
        assert_eq!(SCREENSHOT, format!("mcp__{MCP_NAME}__screenshot"));
    }
}
