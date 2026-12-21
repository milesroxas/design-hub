//! One real turn on this Mac's own Claude Code, through the room and the app's MCP server:
//! `cargo test -p design-hub-desktop-core --test real -- --ignored --nocapture`. It spends a
//! little of the person's plan (Haiku), so it never runs by itself.

use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use design_hub_desktop_core::chat::{Room, Tell, Told};
use design_hub_desktop_core::env::Env;
use design_hub_desktop_core::items::{Ask, ItemKind};
use design_hub_desktop_core::mcp::{Focus, Screen, Server};
use serde_json::{Value, json};

#[derive(Default)]
struct Fake {
    shown: Mutex<Vec<String>>,
}

impl Screen for Fake {
    fn canvas(&self) -> Value {
        json!({"artboards": [{"prototype": "tangerine-list", "variant": 2, "viewport": {"width": 390, "height": 844}}]})
    }
    fn prototypes(&self) -> Vec<String> {
        vec!["tangerine-list".into(), "plum-page".into()]
    }
    fn show(&self, focus: Focus) -> Result<String, String> {
        self.shown.lock().unwrap().push(focus.path.clone());
        Ok(format!("Showing {}", focus.path))
    }
}

fn sh(dir: &Path, line: &str) {
    assert!(
        Command::new("sh")
            .arg("-c")
            .arg(line)
            .current_dir(dir)
            .status()
            .unwrap()
            .success()
    );
}

fn wait(room: &Room, answer: Option<bool>) {
    for _ in 0..3000 {
        if !room.running() {
            return;
        }
        if let Some(allow) = answer {
            let waiting = room.view().items.iter().find_map(|i| match &i.kind {
                ItemKind::Tool {
                    ask: Some(Ask::Waiting),
                    ..
                } => Some(i.id.clone()),
                _ => None,
            });
            if let Some(id) = waiting {
                let _ = room.answer(&id, allow);
            }
        }
        std::thread::sleep(Duration::from_millis(40));
    }
    panic!("the turn did not end");
}

#[test]
#[ignore = "runs this computer's claude"]
fn a_real_turn_reads_the_canvas_asks_before_a_push_and_resumes() {
    let root = std::env::temp_dir().join(format!("dh-real-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let folder = root.join("project");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("notes.txt"), "hello\n").unwrap();
    sh(
        &folder,
        "git init -q -b main . && git add -A && git -c user.name=t -c user.email=t@t commit -q -m first",
    );
    let mut env = Env::read();
    // The chat's file goes in a home of its own; Claude Code keeps its real one.
    env.home = root.join("home");
    let fake = Arc::new(Fake::default());
    let server = Server::start(fake.clone()).unwrap();
    let config = server.write_config(&root.join("home"), "mcp.json").unwrap();
    let deltas = Arc::new(Mutex::new(0usize));
    let d = deltas.clone();
    let tell: Tell = Arc::new(move |t| {
        if let Told::Changes { changes } = t {
            *d.lock().unwrap() += changes.len();
        }
    });
    let room = Room::open(env, &folder, Some(config), tell);

    let haiku = || Some("haiku".to_string());
    room.send(
        "Call the design-hub canvas tool, then focus the prototype plum-page at variant 2, then add a line 'world' to notes.txt, then run `git push origin main` (fine if it is declined). End with one sentence that names the prototype the canvas said is on screen.",
        &[],
        haiku(),
        None,
    )
    .unwrap();
    wait(&room, Some(false));
    let view = room.view();
    for item in &view.items {
        eprintln!(
            "{}",
            serde_json::to_string(item)
                .unwrap()
                .chars()
                .take(260)
                .collect::<String>()
        );
    }
    let tools: Vec<&str> = view
        .items
        .iter()
        .filter_map(|i| match &i.kind {
            ItemKind::Tool { name, .. } => Some(name.as_str()),
            _ => None,
        })
        .collect();
    assert!(tools.contains(&"mcp__design-hub__canvas"), "{tools:?}");
    assert_eq!(*fake.shown.lock().unwrap(), ["/plum-page/?v=2"]);
    assert!(
        view.items.iter().any(|i| matches!(
            &i.kind,
            ItemKind::Tool {
                ask: Some(Ask::Declined),
                ..
            }
        )),
        "the push asked and was declined"
    );
    assert!(
        view.items
            .iter()
            .any(|i| matches!(&i.kind, ItemKind::Text { text } if text.contains("tangerine-list")))
    );
    assert!(matches!(
        view.items.last().map(|i| &i.kind),
        Some(ItemKind::Result { ok: true, .. })
    ));
    assert_eq!(
        std::fs::read_to_string(folder.join("notes.txt")).unwrap(),
        "hello\nworld\n"
    );
    assert!(*deltas.lock().unwrap() > 0);
    assert_eq!(view.checkpoints, [1]);

    // The second turn resumes the first's session.
    room.send(
        "Which prototype did the canvas name? One word.",
        &[],
        haiku(),
        None,
    )
    .unwrap();
    wait(&room, None);
    let last_text = room.view().items.iter().rev().find_map(|i| match &i.kind {
        ItemKind::Text { text } => Some(text.clone()),
        _ => None,
    });
    assert!(
        last_text.is_some_and(|t| t.contains("tangerine")),
        "it remembers the first turn"
    );

    // Revert the first turn: the file is back, and the next turn knows nothing of it.
    assert_eq!(room.revert(1), Ok(1));
    assert_eq!(
        std::fs::read_to_string(folder.join("notes.txt")).unwrap(),
        "hello\n"
    );
    room.send("Without using any tool: have you been told a prototype's name in this conversation? Answer yes or no only.", &[], haiku(), None).unwrap();
    wait(&room, None);
    let view = room.view();
    for item in &view.items {
        eprintln!(
            "{}",
            serde_json::to_string(item)
                .unwrap()
                .chars()
                .take(200)
                .collect::<String>()
        );
    }
    let answer = view.items.iter().rev().find_map(|i| match &i.kind {
        ItemKind::Text { text } => Some(text.to_lowercase()),
        _ => None,
    });
    assert!(
        answer.is_some_and(|t| t.contains("no")),
        "a revert of the first turn starts the agent over"
    );
    let _ = std::fs::remove_dir_all(root);
}
