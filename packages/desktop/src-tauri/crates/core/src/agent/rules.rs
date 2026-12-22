//! What a turn may do without asking, and what asks the person first. Copied from Surface's
//! runner (`crates/cli/src/connect/turn.rs`) and given Design Hub's own steps; the two lists
//! may drift, and neither depends on the other.
//!
//! The rules are Claude Code permission rules, so Claude Code decides what matches.
//! `Bash(x:*)` matches a command that is `x`, or starts with `x` and a space; `*` in the middle
//! matches any words.

/// The name the app's MCP server has in a turn: its tools are `mcp__design-hub__<tool>`.
pub const MCP_NAME: &str = "design-hub";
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
pub const ASKED: &[&str] = &[
    // Shipping: a push in any form, a merge, deploys and releases.
    "Bash(git push:*)",
    "Bash(git * push)",
    "Bash(git * push *)",
    "Bash(gh pr merge:*)",
    "Bash(vercel deploy:*)",
    "Bash(vercel --prod:*)",
    "Bash(npx vercel deploy:*)",
    "Bash(npx vercel --prod:*)",
    "Bash(npm publish:*)",
    "Bash(pnpm publish:*)",
    // Design Hub's own: a share reaches the client, and a studio command makes or deploys a
    // site. Each way a project runs its CLI.
    "Bash(design-hub share:*)",
    "Bash(pnpm share:*)",
    "Bash(pnpm run share:*)",
    "Bash(pnpm exec design-hub share:*)",
    "Bash(pnpm design-hub share:*)",
    "Bash(npx design-hub share:*)",
    "Bash(npm run share:*)",
    "Bash(design-hub studio:*)",
    "Bash(pnpm studio:*)",
    "Bash(pnpm run studio:*)",
    "Bash(pnpm exec design-hub studio:*)",
    "Bash(pnpm design-hub studio:*)",
    "Bash(npx design-hub studio:*)",
    "Bash(npm run studio:*)",
    // Deleting. `git clean` deletes nothing without `-f`, so all of it asks.
    "Bash(rm -r:*)",
    "Bash(rm -rf:*)",
    "Bash(rm -fr:*)",
    "Bash(rm -R:*)",
    "Bash(rm -Rf:*)",
    "Bash(git branch -D:*)",
    "Bash(git reset --hard:*)",
    "Bash(git clean:*)",
];

/// Whether one command, its words joined by one space, matches a `Bash(...)` rule of
/// [`ASKED`], read as Claude Code reads it. For tests and for an agent that does not read the
/// rules itself.
pub fn asks_command(cmd: &str) -> bool {
    ASKED
        .iter()
        .filter_map(|r| r.strip_prefix("Bash(")?.strip_suffix(')'))
        .any(|rule| rule_matches(rule, cmd))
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
            "pnpm exec design-hub share",
            "design-hub studio create --name x",
            "rm -rf dist",
            "rm -r prototypes/old",
            "git reset --hard HEAD~1",
            "git clean -fd",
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
        ] {
            assert!(!asks_command(cmd), "{cmd} runs");
        }
    }

    #[test]
    fn every_rule_is_one_claude_code_reads() {
        for rule in ASKED {
            let inner = rule.strip_prefix("Bash(").and_then(|r| r.strip_suffix(')'));
            assert!(inner.is_some_and(|r| !r.is_empty()), "{rule}");
        }
        assert!(ALLOWED.contains(&format!("mcp__{MCP_NAME}__*").as_str()));
        assert_eq!(SCREENSHOT, format!("mcp__{MCP_NAME}__screenshot"));
    }
}
