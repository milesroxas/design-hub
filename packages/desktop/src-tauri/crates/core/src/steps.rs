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

/// How long one step may take: a studio installs its packages, builds and deploys.
const WITHIN: Duration = Duration::from_secs(1200);

/// How many seconds a sign-in page has to be approved.
const SIGN_IN_WAIT: &str = "300";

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
    /// This Mac signed in to Vercel, which holds the studio's site. Not signed in, it answers a
    /// page to approve that in; with `wait`, it waits for the yes.
    SignIn { wait: bool },
    /// A client added to the studio, its first person's sign-in link on the clipboard.
    Client {
        client: String,
        name: String,
        person: String,
        host: String,
    },
    /// A client whose address was not proven yet, with the name and address it was added with.
    Finish { client: String, person: String },
    /// The studio's own space, set up, or finished.
    Internal,
    /// The studio's site on the newest Design Hub.
    Update,
    /// Email sign-in. The key is named by its file, which only the command reads; none when the
    /// studio's folder has one from before.
    Email {
        from: String,
        test: String,
        key: Option<String>,
    },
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
            Step::SignIn { wait } => {
                let mut args = vec!["signin".to_string()];
                args.extend(wait.then(|| flag("wait", SIGN_IN_WAIT)));
                return args;
            }
            Step::Client {
                client,
                name,
                person,
                host,
            } => (
                &["client", "add"],
                vec![
                    flag("name", name),
                    flag("person", person),
                    flag("host", host),
                    "--copy".into(),
                    "--".into(),
                    client.clone(),
                ],
            ),
            Step::Finish { client, person } => (
                &["client", "add"],
                vec![
                    flag("person", person),
                    "--copy".into(),
                    "--".into(),
                    client.clone(),
                ],
            ),
            Step::Internal => (&["client", "add", "internal"], vec![]),
            Step::Update => (
                &["studio", "deploy"],
                vec!["--latest".into(), "--copy".into()],
            ),
            Step::Email { from, test, key } => {
                let mut rest = vec![flag("from", from), flag("test", test)];
                rest.extend(key.iter().map(|k| flag("resend-key-file", k)));
                (&["studio", "email"], rest)
            }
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
    /// DNS records the person adds at their provider first.
    pub records: Vec<String>,
}

/// The page a sign-in waits on, for the person's own browser: Vercel's, and no other.
pub fn sign_in_page<'a>(step: &Step, answer: &'a Value) -> Option<&'a str> {
    let url = answer["url"].as_str()?;
    let asks = matches!(step, Step::SignIn { wait: false });
    (asks && url.starts_with("https://vercel.com/")).then_some(url)
}

fn stopped(error: impl Into<String>) -> Stopped {
    Stopped {
        error: error.into(),
        fix: None,
        records: vec![],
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
        records: records(&said),
    }))
}

/// The DNS records a stop names: one, or several.
fn records(said: &Value) -> Vec<String> {
    let all = said["records"].as_array().into_iter().flatten();
    all.chain([&said["record"]])
        .filter_map(|r| r.as_str().map(str::to_string))
        .collect()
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
        assert_eq!(
            args(serde_json::json!({"step": "sign-in", "wait": true})),
            "signin --wait=300"
        );
        assert_eq!(
            args(
                serde_json::json!({"step": "client", "client": "acme", "name": "Acme", "person": "Jo", "host": "atlas"})
            ),
            "client add --studio=studio.north.test --name=Acme --person=Jo --host=atlas --copy -- acme"
        );
        assert_eq!(
            args(serde_json::json!({"step": "finish", "client": "acme", "person": "Jo"})),
            "client add --studio=studio.north.test --person=Jo --copy -- acme"
        );
        assert_eq!(
            args(serde_json::json!({"step": "internal"})),
            "client add internal --studio=studio.north.test"
        );
        assert_eq!(
            args(serde_json::json!({"step": "update"})),
            "studio deploy --studio=studio.north.test --latest --copy"
        );
        assert_eq!(
            args(
                serde_json::json!({"step": "email", "from": "North <signin@mail.north.test>", "test": "jo@north.test", "key": "/a b/key.txt"})
            ),
            "studio email --studio=studio.north.test --from=North <signin@mail.north.test> --test=jo@north.test --resend-key-file=/a b/key.txt"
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
                fix: Some("Do this.".into()),
                records: vec![],
            }))
        );
        let dns = answer(r#"{"ok":false,"error":"No.","record":"CNAME a b"}"#);
        assert_eq!(dns.unwrap().unwrap_err().records, ["CNAME a b"]);
        assert_eq!(answer("npm error 404"), None);
        assert_eq!(answer("[]"), None);
    }

    #[test]
    fn only_vercels_page_opens_and_only_when_asked_for() {
        let page = |wait, url| {
            let answer = serde_json::json!({"signedIn": false, "url": url});
            sign_in_page(&Step::SignIn { wait }, &answer).is_some()
        };
        assert!(page(false, "https://vercel.com/oauth/device?user_code=A"));
        assert!(!page(true, "https://vercel.com/oauth/device?user_code=A"));
        assert!(!page(false, "https://vercel.com.evil.test/"));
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
