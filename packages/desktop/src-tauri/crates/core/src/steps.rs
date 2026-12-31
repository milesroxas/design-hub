//! What a studio page's button asks for, done by the app itself with no Claude: the same
//! `design-hub` commands Claude is given for it (`core/asks.ts` in the package), one at a time.
//! Each command checks every name again, carries on from what a run before it made, and answers
//! one JSON object. The window asks the person before the first one that makes anything.

use std::io::Read;
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::agent::turn::{own_group, signal, tail};
use crate::env::Env;
use crate::studio;

/// How long one step may take: a new project installs its packages.
const WITHIN: Duration = Duration::from_secs(600);

/// One command, by what it does. The window names a step and its parts, never a command.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "step", rename_all = "kebab-case")]
pub enum Step {
    /// The project onto this Mac, or up to date.
    Work { client: String, project: String },
    /// A project made in the studio, with its repo, by its name or by a request for it.
    New {
        client: String,
        name: Option<String>,
        request: Option<String>,
    },
    /// The folder of a project just made.
    Setup {
        client: String,
        project: String,
        tracks: Vec<String>,
        into: Option<String>,
    },
    /// The GitHub access the studio waits for.
    Access,
}

impl Step {
    /// Its arguments. Each value is in one piece with its flag, so none can read as a flag.
    fn args(&self, host: &str) -> Vec<String> {
        let flag = |name: &str, value: &str| format!("--{name}={value}");
        let (command, mut rest): (&[&str], Vec<String>) = match self {
            Step::Work { client, project } => (
                &["work"],
                vec![flag("client", client), flag("project", project)],
            ),
            Step::New {
                client,
                name,
                request,
            } => {
                let mut rest = vec![flag("client", client)];
                rest.extend(name.iter().map(|n| flag("name", n)));
                rest.extend(request.iter().map(|r| flag("request", r)));
                (&["project", "new"], rest)
            }
            Step::Setup {
                client,
                project,
                tracks,
                into,
            } => {
                let mut rest = vec![flag("client", client), flag("project", project)];
                rest.extend(tracks.iter().map(|t| flag("track", t)));
                rest.extend(into.iter().map(|i| flag("into", i)));
                (&["project", "setup"], rest)
            }
            Step::Access => (&["github", "run"], vec![]),
        };
        let mut args: Vec<String> = command.iter().map(|c| c.to_string()).collect();
        args.push(flag("studio", host));
        args.append(&mut rest);
        args
    }
}

/// Why a step stopped: what happened, and what to do about it, written for Claude.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Stopped {
    pub error: String,
    pub fix: Option<String>,
}

fn stopped(error: impl Into<String>) -> Stopped {
    Stopped {
        error: error.into(),
        fix: None,
    }
}

/// Run one step at the studio `host`, and answer what its command did.
pub fn run(env: &Env, host: &str, step: &Step) -> Result<Value, Stopped> {
    if !studio::knows(&env.home, host) {
        return Err(stopped(format!("This Mac has not joined {host} yet.")));
    }
    if env.find("npx").is_none() {
        return Err(stopped(
            "Node is not installed on this Mac. Install the current LTS from nodejs.org, then try again.",
        ));
    }
    let mut cmd = env.command("npx");
    // In the app's own folder: npx would run a project's own older copy in its folder.
    cmd.current_dir(studio::folder(&env.home).map_err(stopped)?)
        .args(["-y", "@milesroxas/design-hub@latest"])
        .args(step.args(host))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = own_group(&mut cmd)
        .spawn()
        .map_err(|e| stopped(format!("The app could not run Design Hub: {e}")))?;
    let out = child.stdout.take().map(|mut out| {
        std::thread::spawn(move || {
            let mut all = String::new();
            let _ = out.read_to_string(&mut all);
            all
        })
    });
    let err = child.stderr.take().map(tail);
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < WITHIN => {
                std::thread::sleep(Duration::from_millis(100))
            }
            _ => {
                signal(child.id(), "KILL");
                let _ = child.wait();
                return Err(stopped("It took too long, so the app stopped it."));
            }
        }
    }
    let said = out.and_then(|h| h.join().ok()).unwrap_or_default();
    answer(&said).unwrap_or_else(|| {
        let err = err.and_then(|h| h.join().ok()).unwrap_or_default();
        Err(stopped(format!(
            "Design Hub did not start. Check this Mac is online.\n{}",
            err.join("\n")
        )))
    })
}

/// The one JSON object a command prints (`scripts/lib/cli.ts` in the package), or none.
fn answer(said: &str) -> Option<Result<Value, Stopped>> {
    let said: Value = serde_json::from_str(said.trim()).ok()?;
    if said["ok"].as_bool()? {
        return Some(Ok(said));
    }
    let text = |key: &str| said[key].as_str().map(str::to_string);
    Some(Err(Stopped {
        error: text("error").unwrap_or_else(|| "It stopped and did not say why.".into()),
        fix: text("fix"),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(step: Value) -> String {
        let step: Step = serde_json::from_value(step).unwrap();
        step.args("studio.north.test").join(" ")
    }

    #[test]
    fn each_step_is_the_command_claude_is_given() {
        assert_eq!(
            args(serde_json::json!({"step": "work", "client": "acme", "project": "site"})),
            "work --studio=studio.north.test --client=acme --project=site"
        );
        assert_eq!(
            args(
                serde_json::json!({"step": "new", "client": "acme", "name": "--repo x", "request": null})
            ),
            "project new --studio=studio.north.test --client=acme --name=--repo x"
        );
        assert_eq!(
            args(
                serde_json::json!({"step": "setup", "client": "acme", "project": "site", "tracks": ["product", "brand"], "into": "/a b"})
            ),
            "project setup --studio=studio.north.test --client=acme --project=site --track=product --track=brand --into=/a b"
        );
        assert_eq!(
            args(serde_json::json!({"step": "access"})),
            "github run --studio=studio.north.test"
        );
    }

    #[test]
    fn an_answer_is_what_was_done_or_why_it_stopped() {
        let done = answer("{\n  \"ok\": true,\n  \"folder\": \"/a\"\n}\n");
        assert_eq!(done.unwrap().unwrap()["folder"], "/a");
        assert_eq!(
            answer(r#"{"ok":false,"error":"No.","code":"x","fix":"Do this."}"#),
            Some(Err(Stopped {
                error: "No.".into(),
                fix: Some("Do this.".into())
            }))
        );
        assert_eq!(answer("npm error 404"), None);
        assert_eq!(answer("[]"), None);
    }

    #[test]
    fn a_studio_this_mac_does_not_know_runs_nothing() {
        let env = Env {
            path: "/nowhere".into(),
            home: std::env::temp_dir().join("dh-steps-none"),
        };
        let why = run(&env, "studio.other.test", &Step::Access).unwrap_err();
        assert!(why.error.contains("has not joined"), "{}", why.error);
    }
}
