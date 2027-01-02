//! One turn of a chat: the agent started in the project's folder behind one [`Agent`] adapter
//! (Claude Code in stream-json; Codex comes later behind the same trait), what it prints
//! turned into the chat's events, the steps it asks about held until the person answers, and
//! stopping it. Copied from Surface's runner (`connect/turn.rs`) without its relay: the app
//! streams straight to its own window.
//!
//! Its lessons are kept: stdin stays open until the `result`, since the answers to what the
//! turn asks go there; each turn runs in a process group of its own, stopped with SIGTERM and
//! then SIGKILL.

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::Value;

use super::rules::{self, ALLOWED, QUESTION};
use super::stream::{self, Parser, Request};
use crate::allowed;
use crate::env::Env;
use crate::items::{Ask, Event};
use crate::made::MADE_ENV;

/// How many of stderr's last lines an error carries.
const STDERR_LINES: usize = 20;
/// How long a stopped turn has to end after SIGTERM before its group gets SIGKILL.
pub const STOP_GRACE: Duration = Duration::from_secs(3);

/// What one turn runs on.
#[derive(Debug, Clone, Default)]
pub struct Order {
    /// The person's words and the images and PDFs they attached, each its media type and base64.
    pub text: String,
    pub images: Vec<(String, String)>,
    /// The agent's session to resume, from an earlier turn.
    pub session: Option<String>,
    /// After a revert: the session's line to resume at, so the agent forgets what came after.
    pub resume_at: Option<String>,
    /// The model and effort the person picked; none of either is the agent's own default.
    pub model: Option<String>,
    pub effort: Option<String>,
    /// The project's folder.
    pub cwd: PathBuf,
    /// A file naming the app's MCP server for this chat, read by the agent and no one else.
    pub mcp_config: Option<PathBuf>,
    /// The list the turn's commands add the files they write to ([`crate::made`]).
    pub made: Option<PathBuf>,
    /// A Console API key the person keeps in the Keychain. It goes to the agent's environment
    /// and nowhere else.
    pub api_key: Option<String>,
}

/// How a turn tells its chat what happened.
pub type Say = Box<dyn Fn(Event) + Send>;

/// The line an agent is told for the person's answer to one ask: whether it may, and what they
/// said to its questions.
pub type Reply = Box<dyn FnOnce(bool, Option<&Value>) -> String + Send>;

/// A running turn's line to the outside: to stop it, and to answer what it asks.
#[derive(Debug, Default)]
pub struct Control {
    stopped: AtomicBool,
    group: AtomicU32,
    done: AtomicBool,
    asks: Mutex<Asks>,
    /// The person's home and the project, for what they always allow there.
    project: Option<(PathBuf, PathBuf)>,
}

/// The agent's stdin while the turn runs, and its open asks by tool id: what always allowing
/// each would allow, and its reply.
#[derive(Default)]
struct Asks {
    stdin: Option<Box<dyn Write + Send>>,
    open: HashMap<String, (Vec<String>, Reply)>,
}

impl std::fmt::Debug for Asks {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Asks")
            .field("stdin", &self.stdin.is_some())
            .field("open", &self.open.keys().collect::<Vec<_>>())
            .finish()
    }
}

impl Control {
    /// A turn in `folder`, where what the person always allows there does not ask.
    pub fn of(home: &Path, folder: &Path) -> Control {
        Control {
            project: Some((home.to_path_buf(), folder.to_path_buf())),
            ..Control::default()
        }
    }

    /// Whether the person always allows all of a step. Read each time: they may take it back
    /// while the turn runs.
    fn allows(&self, always: &[String]) -> bool {
        self.project
            .as_ref()
            .is_some_and(|(home, folder)| allowed::allows(home, folder, always))
    }

    /// What always allowing an open ask would allow.
    pub fn always(&self, id: &str) -> Vec<String> {
        self.asks
            .lock()
            .ok()
            .and_then(|a| Some(a.open.get(id)?.0.clone()))
            .unwrap_or_default()
    }

    /// The open asks that the person always allows by now.
    pub fn allowed(&self) -> Vec<String> {
        self.asks
            .lock()
            .map(|a| {
                let open = a.open.iter().filter(|(_, (always, _))| self.allows(always));
                open.map(|(id, _)| id.clone()).collect()
            })
            .unwrap_or_default()
    }

    /// Where answers go: the agent's stdin, kept open while the turn runs.
    pub fn speak_to(&self, stdin: Box<dyn Write + Send>) {
        if let Ok(mut a) = self.asks.lock() {
            a.stdin = Some(stdin);
        }
    }

    fn write(a: &mut Asks, line: &str) {
        if let Some(w) = a.stdin.as_mut()
            && (writeln!(w, "{line}").is_err() || w.flush().is_err())
        {
            a.stdin = None;
        }
    }

    /// Tell the agent a line at once.
    pub fn tell(&self, line: &str) {
        if let Ok(mut a) = self.asks.lock() {
            Control::write(&mut a, line);
        }
    }

    /// Hold a step until the person answers.
    pub fn hold(&self, id: &str, always: Vec<String>, reply: Reply) {
        if let Ok(mut a) = self.asks.lock() {
            a.open.insert(id.to_string(), (always, reply));
        }
    }

    /// The person's answer to an open ask. False when no ask of that id is open, as after the
    /// turn ended.
    pub fn answer(&self, id: &str, allow: bool, answers: Option<&Value>) -> bool {
        let Ok(mut a) = self.asks.lock() else {
            return false;
        };
        let Some((_, reply)) = a.open.remove(id) else {
            return false;
        };
        let line = reply(allow, answers);
        Control::write(&mut a, &line);
        true
    }

    /// The asks still waiting on the person.
    pub fn asking(&self) -> Vec<String> {
        self.asks
            .lock()
            .map(|a| a.open.keys().cloned().collect())
            .unwrap_or_default()
    }

    /// The turn has no more to say: close the agent's stdin, which ends it once its result is
    /// out, and forget its asks.
    pub fn hang_up(&self) {
        if let Ok(mut a) = self.asks.lock() {
            a.stdin = None;
            a.open.clear();
        }
    }

    pub fn stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    /// Stop the turn: SIGTERM to its process group, then SIGKILL if it is still there after a
    /// grace.
    pub fn stop(self: &Arc<Self>) {
        self.stopped.store(true, Ordering::SeqCst);
        let group = self.group.load(Ordering::SeqCst);
        if group == 0 {
            return;
        }
        signal(group, "TERM");
        let me = self.clone();
        std::thread::spawn(move || {
            std::thread::sleep(STOP_GRACE);
            if !me.done.load(Ordering::SeqCst) {
                signal(group, "KILL");
            }
        });
    }

    /// The process that runs now: a stop already asked reaches it at once.
    pub fn running(self: &Arc<Self>, pid: u32) {
        self.group.store(pid, Ordering::SeqCst);
        if self.stopped() {
            self.stop();
        }
    }

    pub fn ended(&self) {
        self.done.store(true, Ordering::SeqCst);
        self.group.store(0, Ordering::SeqCst);
    }

    pub fn done(&self) -> bool {
        self.done.load(Ordering::SeqCst)
    }
}

/// Send `sig` to the process group led by `group`.
pub fn signal(group: u32, sig: &str) {
    let _ = Command::new("kill")
        .args([format!("-{sig}"), "--".into(), format!("-{group}")])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// Run `cmd` in a process group of its own, so a stop reaches everything it started.
pub fn own_group(cmd: &mut Command) -> &mut Command {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    cmd
}

/// The last lines a reader printed, kept as it reads.
pub fn tail(r: impl Read + Send + 'static) -> std::thread::JoinHandle<Vec<String>> {
    std::thread::spawn(move || {
        let mut last = VecDeque::new();
        for line in BufReader::new(r).lines().map_while(Result::ok) {
            if last.len() == STDERR_LINES {
                last.pop_front();
            }
            last.push_back(line);
        }
        last.into_iter().collect()
    })
}

/// A coding agent a turn runs behind: how it starts, what it is told first, what each line it
/// prints says and how it hears the person's answers, and when its turn has ended. Stopping is
/// the same for every agent: its process group ([`Control::stop`]).
pub trait Agent: Send {
    /// Its name as a person reads it.
    fn name(&self) -> &'static str;
    /// The program for this turn.
    fn command(&self, env: &Env, order: &Order) -> Command;
    /// What it is told first on stdin, a line each.
    fn open(&mut self, order: &Order) -> Vec<String>;
    /// One line of its stdout: the events it makes. What the agent must be told back goes
    /// through `control`.
    fn line(&mut self, line: &str, control: &Control) -> Vec<Event>;
    /// Whether the turn's last event came: its stdin closes then, which ends it.
    fn ended(&self) -> bool;
}

/// `claude`'s arguments for one turn: print mode, stream-json both ways with partial messages,
/// the permissions (the steps in [`rules::ASKED`] ask this program on stdout), the app's MCP server,
/// the session to resume and the person's pick.
pub fn claude_args(order: &Order) -> Vec<String> {
    let mut a: Vec<String> = [
        "-p",
        "--output-format",
        "stream-json",
        "--input-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--permission-mode",
        "acceptEdits",
        "--permission-prompt-tool",
        "stdio",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    a.push("--allowedTools".into());
    a.push(ALLOWED.join(","));
    a.push("--settings".into());
    a.push(serde_json::json!({"permissions": {"ask": rules::asked()}}).to_string());
    if let Some(file) = &order.mcp_config {
        a.push("--mcp-config".into());
        a.push(file.to_string_lossy().into_owned());
    }
    if let Some(s) = &order.session {
        a.push("--resume".into());
        a.push(s.clone());
        if let Some(at) = &order.resume_at {
            a.push("--resume-session-at".into());
            a.push(at.clone());
        }
    }
    // `default` names no model: Claude Code runs its own.
    if let Some(m) = order.model.as_deref().filter(|m| *m != "default") {
        a.push("--model".into());
        a.push(m.into());
    }
    if let Some(e) = &order.effort {
        a.push("--effort".into());
        a.push(e.clone());
    }
    a
}

/// Claude Code, in print mode with stream-json both ways.
#[derive(Default)]
pub struct ClaudeCode {
    parser: Parser,
}

impl Agent for ClaudeCode {
    fn name(&self) -> &'static str {
        "Claude Code"
    }

    fn command(&self, env: &Env, order: &Order) -> Command {
        let mut cmd = env.command("claude");
        cmd.args(claude_args(order)).current_dir(&order.cwd);
        if let Some(key) = &order.api_key {
            cmd.env("ANTHROPIC_API_KEY", key);
        }
        cmd
    }

    fn open(&mut self, order: &Order) -> Vec<String> {
        self.parser = Parser::new(&order.cwd.to_string_lossy());
        vec![
            stream::user_message(&order.text, &order.images),
            stream::ask_runs(),
        ]
    }

    fn line(&mut self, line: &str, control: &Control) -> Vec<Event> {
        match stream::request(line) {
            Some(r) => take_request(r, &self.parser, control),
            None => self.parser.line(line),
        }
    }

    fn ended(&self) -> bool {
        self.parser.ended
    }
}

/// Take what Claude Code asks: a tool call is held for the person, unless they always allow it;
/// anything else is refused at once.
fn take_request(r: Request, parser: &Parser, control: &Control) -> Vec<Event> {
    match r {
        Request::Tool {
            request,
            id,
            name,
            mut input,
            blocked,
        } => {
            let always = rules::always(&name, &input, blocked.as_deref(), Path::new(&parser.cwd));
            if control.allows(&always) {
                control.tell(&stream::allow(&request, &input));
                return vec![];
            }
            let events = parser.asked(&id, &name, &input, always.clone());
            control.hold(
                &id,
                always,
                Box::new(move |allow, answers| {
                    if !allow {
                        let why = match name == QUESTION {
                            true => stream::SKIPPED,
                            false => stream::DECLINED,
                        };
                        return stream::deny(&request, why);
                    }
                    // Claude Code reads the answers from the tool's own input.
                    if let Some(answers) = answers.filter(|_| name == QUESTION) {
                        input["answers"] = answers.clone();
                    }
                    stream::allow(&request, &input)
                }),
            );
            events
        }
        Request::Other { request, subtype } => {
            control.tell(&stream::refuse(
                &request,
                &format!("the Design Hub app does not take {subtype} requests"),
            ));
            vec![]
        }
    }
}

/// The person's answer to a step, for the agent and for the chat.
pub fn answer(control: &Control, id: &str, allow: bool, answers: Option<Value>) -> Option<Event> {
    control
        .answer(id, allow, answers.as_ref())
        .then(|| Event::Asked {
            id: id.to_string(),
            ask: match allow {
                true => Ask::Approved,
                false => Ask::Declined,
            },
            answers,
        })
}

/// The agent's run of the turn: started in a process group of its own, told the turn, its
/// stdout read a line at a time, and an end it did not say made an error from its stderr.
pub fn run_turn(
    agent: &mut dyn Agent,
    env: &Env,
    order: &Order,
    say: &Say,
    control: &Arc<Control>,
) {
    if control.stopped() {
        say(Event::Stopped);
        return;
    }
    let mut cmd = agent.command(env, order);
    if let Some(made) = &order.made {
        cmd.env(MADE_ENV, made);
    }
    let program = cmd.get_program().to_string_lossy().into_owned();
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child: Child = match own_group(&mut cmd).spawn() {
        Ok(c) => c,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            say(Event::Error(format!(
                "{} is not installed on this Mac (no `{program}` on its PATH).",
                agent.name()
            )));
            return;
        }
        Err(e) => {
            say(Event::Error(format!("{} did not start: {e}", agent.name())));
            return;
        }
    };
    control.running(child.id());
    let first = agent.open(order);
    if let Some(mut stdin) = child.stdin.take() {
        // Stdin stays open for the answers to what the turn asks, and closes after its result,
        // which tells the agent the turn has no more input.
        for line in &first {
            let _ = writeln!(stdin, "{line}");
        }
        let _ = stdin.flush();
        control.speak_to(Box::new(stdin));
    }
    let errs = child.stderr.take().map(tail);
    if let Some(out) = child.stdout.take() {
        for line in BufReader::new(out).lines().map_while(Result::ok) {
            for e in agent.line(&line, control) {
                say(e);
            }
            if agent.ended() {
                control.hang_up();
            }
        }
    }
    control.hang_up();
    let status = child.wait();
    let errs = errs.and_then(|h| h.join().ok()).unwrap_or_default();
    if agent.ended() {
        return;
    }
    if control.stopped() {
        say(Event::Stopped);
        return;
    }
    let how = match status {
        Ok(s) => s.to_string(),
        Err(e) => e.to_string(),
    };
    let mut message = format!("{} ended without a result ({how})", agent.name());
    if !errs.is_empty() {
        message.push_str(":\n");
        message.push_str(&stream::cut(&errs.join("\n"), stream::TOOL_MOST));
    }
    say(Event::Error(message));
}

/// A file in `dir` only this person reads, holding `text`.
pub fn private_file(dir: &Path, name: &str, text: &str) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let file = dir.join(name);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(&file)?.write_all(text.as_bytes())?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;

    /// An agent that is a shell script: what it prints is read as Claude Code's lines.
    struct Script {
        script: String,
        parser: Parser,
    }

    impl Script {
        fn new(script: &str) -> Self {
            Script {
                script: script.to_string(),
                parser: Parser::new("/w"),
            }
        }
    }

    impl Agent for Script {
        fn name(&self) -> &'static str {
            "Script"
        }
        fn command(&self, env: &Env, _: &Order) -> Command {
            let mut cmd = env.command("sh");
            cmd.args(["-c", &self.script]);
            cmd
        }
        fn open(&mut self, order: &Order) -> Vec<String> {
            vec![order.text.clone()]
        }
        fn line(&mut self, line: &str, control: &Control) -> Vec<Event> {
            match stream::request(line) {
                Some(r) => take_request(r, &self.parser, control),
                None => self.parser.line(line),
            }
        }
        fn ended(&self) -> bool {
            self.parser.ended
        }
    }

    fn env() -> Env {
        Env {
            path: std::env::var_os("PATH").unwrap_or_default(),
            home: PathBuf::new(),
        }
    }

    fn run(script: &str, control: &Arc<Control>) -> Vec<Event> {
        let (tx, rx) = channel();
        let say: Say = Box::new(move |e| {
            let _ = tx.send(e);
        });
        run_turn(
            &mut Script::new(script),
            &env(),
            &Order::default(),
            &say,
            control,
        );
        drop(say);
        rx.iter().collect()
    }

    const RESULT: &str = r#"{"type":"result","session_id":"s1","duration_ms":5,"is_error":false}"#;

    #[test]
    fn a_turn_reads_what_the_agent_prints_until_its_result() {
        let script = format!(
            r#"read first; echo '{{"type":"assistant","message":{{"id":"m","content":[{{"type":"text","text":"hi"}}]}}}}'; echo '{RESULT}'"#
        );
        let got = run(&script, &Arc::default());
        assert!(matches!(&got[0], Event::Set { .. }));
        assert!(matches!(
            got.last(),
            Some(Event::Result {
                ok: true,
                duration_ms: 5,
                ..
            })
        ));
    }

    #[test]
    fn a_step_that_asks_waits_for_the_answer_on_stdin() {
        // The script asks, then prints whatever it is answered as its result's session.
        let script = r#"read first
echo '{"type":"control_request","request_id":"r1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"git push"},"tool_use_id":"t1"}}'
read answer
case "$answer" in *'"behavior":"deny"'*) echo '{"type":"result","session_id":"denied","duration_ms":1}';; *) echo '{"type":"result","session_id":"allowed","duration_ms":1}';; esac"#;
        let control: Arc<Control> = Arc::default();
        let c = control.clone();
        let answering = std::thread::spawn(move || {
            for _ in 0..200 {
                if let Some(e) = answer(&c, "t1", false, None) {
                    return Some(e);
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            None
        });
        let got = run(script, &control);
        assert_eq!(
            answering.join().unwrap(),
            Some(Event::Asked {
                id: "t1".into(),
                ask: Ask::Declined,
                answers: None,
            })
        );
        assert!(
            got.iter()
                .any(|e| matches!(e, Event::Set { id, .. } if id == "t1"))
        );
        assert!(got.contains(&Event::Session("denied".into())));
        assert!(
            answer(&control, "t1", true, None).is_none(),
            "an ask is answered once"
        );
    }

    #[test]
    fn a_question_is_told_what_the_person_picked() {
        let control: Arc<Control> = Arc::default();
        let (tx, rx) = channel();
        struct Told(std::sync::mpsc::Sender<u8>);
        impl Write for Told {
            fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
                bytes.iter().for_each(|b| self.0.send(*b).unwrap());
                Ok(bytes.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        control.speak_to(Box::new(Told(tx)));
        let ask = |id: &str| Request::Tool {
            request: "r1".into(),
            id: id.into(),
            name: QUESTION.into(),
            input: serde_json::json!({"questions": [{"question": "Which format?"}]}),
            blocked: None,
        };
        let told = || -> Value {
            let line: Vec<u8> = rx.try_iter().collect();
            serde_json::from_slice::<Value>(&line).unwrap()["response"]["response"].clone()
        };

        let events = take_request(ask("q1"), &Parser::new("/w"), &control);
        assert!(matches!(
            &events[..],
            [Event::Set {
                kind: crate::items::ItemKind::Tool {
                    ask: Some(Ask::Waiting),
                    ..
                },
                ..
            }]
        ));
        assert_eq!(rx.try_iter().count(), 0, "it waits for the person");
        let answers = serde_json::json!({"Which format?": "Rich page"});
        assert!(answer(&control, "q1", true, Some(answers.clone())).is_some());
        let said = told();
        assert_eq!(said["behavior"], "allow");
        assert_eq!(said["updatedInput"]["answers"], answers);
        assert_eq!(
            said["updatedInput"]["questions"][0]["question"],
            "Which format?"
        );

        take_request(ask("q2"), &Parser::new("/w"), &control);
        assert!(answer(&control, "q2", false, None).is_some());
        assert_eq!(told()["message"], stream::SKIPPED);
    }

    #[test]
    fn what_the_person_always_allows_does_not_ask() {
        let home = std::env::temp_dir().join(format!("dh-always-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let folder = Path::new("/w");
        let control = Control::of(&home, folder);
        let ask = |id: &str, command: &str| Request::Tool {
            request: "r1".into(),
            id: id.into(),
            name: "Bash".into(),
            input: serde_json::json!({"command": command}),
            blocked: None,
        };
        let asks = |id: &str, command: &str| {
            !take_request(ask(id, command), &Parser::new("/w"), &control).is_empty()
        };
        assert!(asks("t1", "git push") && asks("t2", "git push origin a") && asks("t3", "rm -r a"));
        allowed::add(&home, folder, &control.always("t1")).unwrap();
        let mut waits = control.allowed();
        waits.sort();
        assert_eq!(waits, ["t1", "t2"], "the one that deletes still waits");
        assert!(!asks("t4", "git push"));
        assert!(asks("t5", "git push && rm -r a"));
        allowed::remove(&home, folder, "push").unwrap();
        assert!(asks("t6", "git push"), "taken back while the turn runs");
        std::fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn a_stopped_turn_says_so_and_its_children_end_with_it() {
        let control: Arc<Control> = Arc::default();
        let c = control.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            c.stop();
        });
        let started = std::time::Instant::now();
        let got = run("sleep 30 & wait", &control);
        assert_eq!(got, [Event::Stopped]);
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn an_agent_that_ends_without_a_result_is_an_error_with_its_stderr() {
        let got = run("echo 'not signed in' >&2; exit 3", &Arc::default());
        let [Event::Error(message)] = &got[..] else {
            panic!("{got:?}");
        };
        assert!(message.contains("ended without a result"), "{message}");
        assert!(message.contains("not signed in"), "{message}");
    }

    #[test]
    fn an_agent_that_is_not_installed_says_so() {
        struct Missing;
        impl Agent for Missing {
            fn name(&self) -> &'static str {
                "Claude Code"
            }
            fn command(&self, env: &Env, _: &Order) -> Command {
                env.command("design-hub-no-such-agent")
            }
            fn open(&mut self, _: &Order) -> Vec<String> {
                vec![]
            }
            fn line(&mut self, _: &str, _: &Control) -> Vec<Event> {
                vec![]
            }
            fn ended(&self) -> bool {
                false
            }
        }
        let (tx, rx) = channel();
        let say: Say = Box::new(move |e| {
            let _ = tx.send(e);
        });
        run_turn(
            &mut Missing,
            &env(),
            &Order::default(),
            &say,
            &Arc::default(),
        );
        drop(say);
        let got: Vec<Event> = rx.iter().collect();
        assert!(matches!(&got[..], [Event::Error(m)] if m.contains("not installed")));
    }

    #[test]
    fn claude_gets_its_permissions_its_session_and_the_pick() {
        let order = Order {
            session: Some("s1".into()),
            model: Some("sonnet".into()),
            effort: Some("high".into()),
            mcp_config: Some(PathBuf::from("/tmp/mcp.json")),
            ..Order::default()
        };
        let args = claude_args(&order);
        let after = |flag: &str| {
            args.iter()
                .position(|a| a == flag)
                .map(|i| args[i + 1].as_str())
        };
        assert_eq!(after("--permission-prompt-tool"), Some("stdio"));
        assert_eq!(after("--permission-mode"), Some("acceptEdits"));
        assert!(
            after("--allowedTools")
                .unwrap()
                .contains("mcp__design-hub__*")
        );
        assert!(after("--settings").unwrap().contains("Bash(git push:*)"));
        assert_eq!(after("--resume"), Some("s1"));
        assert_eq!(after("--model"), Some("sonnet"));
        assert_eq!(after("--effort"), Some("high"));
        assert_eq!(after("--mcp-config"), Some("/tmp/mcp.json"));
        assert!(args.contains(&"--include-partial-messages".to_string()));
        // The default model names none.
        let plain = claude_args(&Order {
            model: Some("default".into()),
            ..Order::default()
        });
        assert!(
            !plain.contains(&"--model".to_string()) && !plain.contains(&"--resume".to_string())
        );
    }

    #[test]
    fn an_api_key_reaches_the_agent_and_nothing_else() {
        let order = Order {
            api_key: Some("sk-test".into()),
            ..Order::default()
        };
        let cmd = ClaudeCode::default().command(&env(), &order);
        let key = cmd
            .get_envs()
            .find(|(k, _)| *k == "ANTHROPIC_API_KEY")
            .and_then(|(_, v)| v);
        assert_eq!(key, Some(std::ffi::OsStr::new("sk-test")));
        assert!(
            !cmd.get_args()
                .any(|a| a.to_string_lossy().contains("sk-test"))
        );
    }

    #[test]
    fn a_private_file_is_read_by_its_owner_only() {
        let dir = std::env::temp_dir().join(format!("dh-private-{}", std::process::id()));
        let file = private_file(&dir, "mcp.json", "{}").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        let _ = std::fs::remove_dir_all(dir);
    }
}
