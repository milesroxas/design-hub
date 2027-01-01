//! What this Mac's Claude Code is: installed or not, signed in or not and how, the models it
//! offers and the slash commands it has in a project. Copied from Surface's
//! `connect/claude.rs`. Never the account's email or organization: only the keys named here
//! are read.

use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::Stdio;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::stream::control;
use crate::env::Env;

/// How long one `claude` call may take before it counts as not answering.
const WAIT: Duration = Duration::from_secs(20);

/// Claude Code on this Mac.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct ClaudeState {
    pub installed: bool,
    pub version: Option<String>,
    pub signed_in: bool,
    /// How it is signed in: `claude.ai` for a plan, `api-key` and the like for a key.
    pub auth: Option<String>,
}

/// A model Claude Code offers, as its `/model` menu shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Model {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    /// The model this runs now, by its full id: `default` and `opus` name none.
    pub runs: Option<String>,
    pub efforts: Vec<String>,
    /// The effort it runs at when the person picks none.
    pub effort: Option<String>,
    pub default: bool,
}

/// A slash command or skill the project's Claude Code has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SlashCommand {
    pub name: String,
    pub description: String,
    pub hint: String,
}

/// What Claude Code offers in a project.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Offers {
    pub models: Vec<Model>,
    pub commands: Vec<SlashCommand>,
}

/// Claude Code's state, from `claude --version` and `claude auth status --json`.
pub fn state(env: &Env) -> ClaudeState {
    let version = output(env, &["--version"]);
    let status = version
        .as_ref()
        .and_then(|_| output(env, &["auth", "status", "--json"]));
    read_state(version.as_deref(), status.as_deref())
}

/// The state from what the two commands printed: no version output means it is not installed.
pub fn read_state(version: Option<&str>, status: Option<&str>) -> ClaudeState {
    let auth = status.and_then(auth_status);
    ClaudeState {
        installed: version.is_some(),
        version: version.and_then(parse_version),
        signed_in: auth.as_ref().is_some_and(|a| a.0),
        auth: auth.and_then(|a| a.1),
    }
}

/// `2.1.3` from `2.1.3 (Claude Code)`.
pub fn parse_version(out: &str) -> Option<String> {
    out.split_whitespace()
        .find(|w| w.starts_with(|c: char| c.is_ascii_digit()))
        .map(|w| w.trim_end_matches(',').to_string())
}

/// The only keys read from `claude auth status`.
#[derive(Deserialize)]
struct AuthStatus {
    #[serde(rename = "loggedIn", default)]
    logged_in: bool,
    #[serde(rename = "authMethod", default)]
    auth_method: Option<String>,
}

/// Whether it is signed in, and how. None when it printed no JSON.
pub fn auth_status(out: &str) -> Option<(bool, Option<String>)> {
    let s: AuthStatus = serde_json::from_str(out.trim()).ok()?;
    // A way of signing in is a short word; anything like an address is never kept.
    let how = s.auth_method.filter(|m| {
        s.logged_in
            && !m.is_empty()
            && m != "none"
            && m.len() <= 40
            && !m.contains('@')
            && !m.contains(char::is_whitespace)
    });
    Some((s.logged_in, how))
}

/// What Claude Code offers in `folder`: its answer to the `initialize` control request of a
/// print-mode session that never takes a turn. Run in the project's folder, so the commands
/// are the project's own skills too. Each model is then set in that session, which alone tells
/// the effort it runs at by itself.
pub fn offers(env: &Env, folder: &Path) -> Option<Offers> {
    converse(env, folder, |ask| {
        let said = ask(json!({"subtype": "initialize"}))?;
        let mut models = model_list(&said["models"]);
        for m in models.iter_mut().filter(|m| !m.efforts.is_empty()) {
            m.effort = ask(json!({"subtype": "set_model", "model": m.id}))
                .and_then(|_| ask(json!({"subtype": "get_settings"})))
                .and_then(|s| s["applied"]["effort"].as_str().map(str::to_string));
        }
        Some(Offers {
            models,
            commands: command_list(&said["commands"]),
        })
    })
}

/// The models in the answer: each one it offers, older ones it keeps under "more" left out.
pub fn model_list(models: &Value) -> Vec<Model> {
    let words = |v: &Value| -> Vec<String> {
        v.as_array()
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default()
    };
    models
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter(|m| !m["overflow"].as_bool().unwrap_or(false))
        .filter_map(|m| {
            let id = m["value"].as_str()?.to_string();
            let efforts = match m["supportsEffort"].as_bool().unwrap_or(false) {
                true => words(&m["supportedEffortLevels"]),
                false => vec![],
            };
            Some(Model {
                name: m["displayName"].as_str().unwrap_or(&id).to_string(),
                description: m["description"]
                    .as_str()
                    .filter(|d| !d.is_empty())
                    .map(str::to_string),
                efforts,
                runs: m["resolvedModel"].as_str().map(str::to_string),
                effort: None,
                default: id == "default",
                id,
            })
        })
        .collect()
}

/// The slash commands in the answer, each with a description short enough for a menu row.
pub fn command_list(commands: &Value) -> Vec<SlashCommand> {
    commands
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|c| {
            let name = c["name"].as_str().filter(|n| !n.is_empty())?.to_string();
            let description: String = c["description"]
                .as_str()
                .unwrap_or("")
                .chars()
                .take(240)
                .collect();
            Some(SlashCommand {
                name,
                description,
                hint: c["argumentHint"].as_str().unwrap_or("").to_string(),
            })
        })
        .collect()
}

/// Start a print-mode `claude` in `folder`, let `talk` ask it control requests one after the
/// other, then end it. An ask it refuses, or does not answer in time, is none.
fn converse<T>(
    env: &Env,
    folder: &Path,
    talk: impl FnOnce(&mut dyn FnMut(Value) -> Option<Value>) -> Option<T>,
) -> Option<T> {
    let mut child = env
        .command("claude")
        .args([
            "-p",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--strict-mcp-config",
        ])
        .current_dir(folder)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let out = child.stdout.take()?;
    let (tx, rx) = mpsc::channel::<Value>();
    std::thread::spawn(move || {
        for line in BufReader::new(out).lines() {
            let Ok(line) = line else { break };
            if let Ok(v) = serde_json::from_str::<Value>(line.trim())
                && tx.send(v).is_err()
            {
                break;
            }
        }
    });
    // Its stdin stays open until the talk is over: it may end at the end of its input before it
    // says anything.
    let mut stdin = child.stdin.take()?;
    let started = Instant::now();
    let mut asked = 0;
    let found = talk(&mut |request| {
        asked += 1;
        let id = format!("ask-{asked}");
        writeln!(stdin, "{}", control(&id, request)).ok()?;
        stdin.flush().ok()?;
        loop {
            let v = rx
                .recv_timeout(WAIT.saturating_sub(started.elapsed()))
                .ok()?;
            let answer = &v["response"];
            if v["type"] == "control_response" && answer["request_id"] == id.as_str() {
                return (answer["subtype"] == "success").then(|| answer["response"].clone());
            }
        }
    });
    drop(stdin);
    let _ = child.kill();
    let _ = child.wait();
    found
}

/// `claude`'s stdout for `args`, when it runs and answers in time. A failed exit still answers
/// what it printed, since `claude auth status` may exit 1 when signed out.
fn output(env: &Env, args: &[&str]) -> Option<String> {
    let mut child = env
        .command("claude")
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut out = child.stdout.take()?;
    let read = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = out.read_to_string(&mut s);
        s
    });
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < WAIT => std::thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    read.join().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SIGNED_IN: &str = r#"{"loggedIn": true, "authMethod": "claude.ai",
        "apiProvider": "firstParty", "email": "ana@example.com", "orgName": "Ana's Org",
        "subscriptionType": "max"}"#;

    #[test]
    fn reads_the_version() {
        assert_eq!(
            parse_version("2.1.348 (Claude Code)\n").as_deref(),
            Some("2.1.348")
        );
        assert_eq!(parse_version(""), None);
    }

    #[test]
    fn reads_whether_it_is_signed_in_and_never_the_email() {
        assert_eq!(
            auth_status(SIGNED_IN),
            Some((true, Some("claude.ai".into())))
        );
        assert_eq!(
            auth_status(r#"{"loggedIn": false, "authMethod": "none"}"#),
            Some((false, None))
        );
        assert_eq!(
            auth_status(r#"{"loggedIn": true, "authMethod": "ana@example.com"}"#),
            Some((true, None))
        );
        assert_eq!(auth_status("Not logged in"), None);
        let s = read_state(Some("2.1.348 (Claude Code)"), Some(SIGNED_IN));
        let sent = serde_json::to_string(&s).unwrap();
        assert!(!sent.contains("ana@") && !sent.contains("Org"), "{sent}");
        assert!(s.installed && s.signed_in);
        assert_eq!(s.auth.as_deref(), Some("claude.ai"));
    }

    #[test]
    fn not_installed_is_not_signed_in() {
        let s = read_state(None, None);
        assert!(!s.installed && !s.signed_in);
        let s = read_state(Some("2.0.0"), Some("garbled"));
        assert!(s.installed && !s.signed_in);
    }

    #[test]
    fn reads_the_models_and_leaves_out_the_older_ones() {
        let said = json!([
            {"value": "default", "displayName": "Default (recommended)", "description": "Opus",
             "resolvedModel": "claude-opus-5-6", "supportsEffort": true, "supportedEffortLevels": ["low", "high"]},
            {"value": "claude-haiku-4-5", "displayName": "Haiku 4.5", "overflow": true},
            {"value": "haiku", "displayName": "Haiku 5.5", "description": ""},
            {"displayName": "No value"}
        ]);
        let models = model_list(&said);
        let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, ["default", "haiku"]);
        assert!(models[0].default && !models[1].default);
        assert_eq!(models[0].efforts, ["low", "high"]);
        assert_eq!(models[0].runs.as_deref(), Some("claude-opus-5-6"));
        assert_eq!(models[1].runs, None);
        assert_eq!(models[1].description, None);
        assert!(model_list(&json!(null)).is_empty());
    }

    #[test]
    fn reads_the_slash_commands() {
        let said = json!([
            {"name": "miles-prototype", "description": "Build a prototype", "argumentHint": "<name>"},
            {"name": "", "description": "nameless"},
            {"name": "compact"}
        ]);
        let got = command_list(&said);
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].hint, "<name>");
        assert_eq!(got[1].description, "");
    }

    /// Asks this Mac's own Claude Code: `cargo test -p design-hub-desktop-core -- --ignored offers_`.
    #[test]
    #[ignore = "runs this computer's claude"]
    fn offers_of_this_macs_claude() {
        let env = Env::read();
        let s = state(&env);
        eprintln!("{s:?}");
        let o = offers(&env, &std::env::temp_dir()).expect("claude answered initialize");
        eprintln!("{} models, {} commands", o.models.len(), o.commands.len());
        assert!(o.models.iter().any(|m| m.default));
        for m in o.models.iter().filter(|m| !m.efforts.is_empty()) {
            assert!(m.runs.is_some() && m.effort.is_some(), "{m:?}");
        }
    }
}
