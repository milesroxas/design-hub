//! What only the real programs prove. Each test is ignored, and never runs by itself.
//!
//! One real turn on this Mac's own Claude Code, through the room and the app's MCP server:
//! `cargo test -p design-hub-desktop-core --test real -- --ignored --nocapture`. It spends a
//! little of the person's plan (Haiku).
//!
//! And a picture and a change kept by hand, on a real project's dev server: name a throwaway project (`pnpm
//! template`) in `DESIGN_HUB_PROJECT`.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use design_hub_desktop_core::chat::{Place, Room, Tell, Told, keep_picture};
use design_hub_desktop_core::env::Env;
use design_hub_desktop_core::items::{Ask, ItemKind, Picture};
use design_hub_desktop_core::mcp::{Focus, Screen, Server};
use design_hub_desktop_core::project::{self, Shot, Taken};
use design_hub_desktop_core::studio::{self, Loose, Switch};
use serde_json::{Value, json};

#[derive(Default)]
struct Fake {
    shown: Mutex<Vec<String>>,
}

impl Screen for Fake {
    fn selection(&self) -> serde_json::Value {
        serde_json::json!([])
    }
    fn shoot(&self, _: &Shot) -> Result<Taken, String> {
        Err("No picture here.".into())
    }
    fn keep(&self, _: &Shot, _: &Taken) -> Option<Picture> {
        None
    }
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

fn room_in(env: Env, folder: &Path, config: Option<PathBuf>, tell: Tell) -> Arc<Room> {
    Room::open(
        Place::new(env, folder, config),
        &project::project_id(folder),
        tell,
    )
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
                let _ = room.answer(&id, allow, false, None);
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
    let room = room_in(env, &folder, Some(config), tell);

    let haiku = || Some("haiku".to_string());
    room.send(
        "Call the design-hub canvas tool, then focus the prototype plum-page at variant 2, then add a line 'world' to notes.txt, then run `git push origin main` (fine if it is declined). End with one sentence that names the prototype the canvas said is on screen.",
        &[],
        haiku(),
        None, Default::default()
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
        Default::default(),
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
    room.send("Without using any tool: have you been told a prototype's name in this conversation? Answer yes or no only.", &[], haiku(), None, Default::default()).unwrap();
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

#[test]
#[ignore = "runs this computer's claude"]
fn a_real_chat_of_no_project_moves_to_the_one_the_work_is_in() {
    let root = std::env::temp_dir().join(format!("dh-loose-{}", std::process::id()));
    let home = root.join("home");
    for name in ["site", "shop"] {
        let project = root.join("clients/acme").join(name);
        std::fs::create_dir_all(project.join("prototypes/landing")).unwrap();
        let package = r#"{"dependencies":{"@milesroxas/design-hub":"1"}}"#;
        std::fs::write(project.join("package.json"), package).unwrap();
        let page = format!("<h1>The {name} title</h1>\n");
        std::fs::write(project.join("prototypes/landing/index.tsx"), page).unwrap();
        project::remember(&home, &project, 1).unwrap();
    }
    let moved: Arc<Mutex<Vec<Switch>>> = Arc::default();
    let to = moved.clone();
    let loose = Loose::new(&home, move |s| {
        to.lock().unwrap().push(s);
        Ok(())
    });
    let server = Server::start(Arc::new(loose)).unwrap();
    let config = server.write_config(&home, "mcp.json").unwrap();
    let mut env = Env::read();
    env.home = home.clone();
    let room = room_in(
        env,
        &studio::folder(&home).unwrap(),
        Some(config),
        Arc::new(|_| {}),
    );
    let say = |text: &str| {
        let haiku = Some("haiku".to_string());
        room.send(text, &[], haiku, None, Default::default())
            .unwrap();
        wait(&room, Some(false));
    };
    say("What does the title on the Acme shop's landing page say?");
    assert!(moved.lock().unwrap().is_empty(), "a question needs no move");
    say("Change the title on the Acme site's landing page to Hello.");
    for item in &room.view().items {
        eprintln!("{}", serde_json::to_string(item).unwrap());
    }
    let moved = moved.lock().unwrap();
    assert_eq!(moved.len(), 1);
    assert!(moved[0].folder.ends_with("clients/acme/site"));
    assert!(moved[0].message.as_ref().unwrap().contains("Hello"));
    let page = root.join("clients/acme/site/prototypes/landing/index.tsx");
    assert!(
        std::fs::read_to_string(page)
            .unwrap()
            .contains("The site title")
    );
    let _ = std::fs::remove_dir_all(root);
}

/// The window with a real project's sample list in it.
struct Shown {
    env: Env,
    home: PathBuf,
    folder: PathBuf,
}

impl Screen for Shown {
    fn selection(&self) -> Value {
        json!([])
    }
    fn shoot(&self, shot: &Shot) -> Result<Taken, String> {
        project::screenshot(&self.env, &self.folder, shot)
    }
    fn keep(&self, shot: &Shot, taken: &Taken) -> Option<Picture> {
        keep_picture(&self.home, &self.folder, "Sample list", shot, taken).ok()
    }
    fn canvas(&self) -> Value {
        json!({"artboards": [{"prototype": "sample-list", "active": true, "viewport": {"width": 390, "height": 844}}]})
    }
    fn prototypes(&self) -> Vec<String> {
        vec!["sample-list".into()]
    }
    fn show(&self, focus: Focus) -> Result<String, String> {
        Ok(focus.path)
    }
}

/// The project a test runs on, with its dev server.
fn real_project(env: &Env) -> (PathBuf, project::Hub) {
    let Some(folder) = std::env::var_os("DESIGN_HUB_PROJECT").map(PathBuf::from) else {
        panic!("name a throwaway project in DESIGN_HUB_PROJECT");
    };
    let hub = project::open(env, &folder, &|step| eprintln!("{step}")).unwrap();
    (folder, hub)
}

/// One turn on a real project with the window's own screenshot tool, and the home its chat is in.
fn real_turn(name: &str, ask: &str) -> (Arc<Room>, PathBuf) {
    let env = Env::read();
    let (folder, hub) = real_project(&env);
    // The chat's file goes in a home of its own.
    let home = std::env::temp_dir().join(format!("dh-{name}-{}", std::process::id()));
    let mut own = env.clone();
    own.home = home.clone();
    let server = Server::start(Arc::new(Shown {
        env,
        home: home.clone(),
        folder: folder.clone(),
    }))
    .unwrap();
    let config = server.write_config(&home, "mcp.json").unwrap();
    let room = room_in(own, &folder, Some(config), Arc::new(|_| {}));
    let haiku = Some("haiku".to_string());
    room.send(ask, &[], haiku, None, Default::default())
        .unwrap();
    wait(&room, Some(false));
    hub.stop();
    (room, home)
}

/// What Claude said names none of the files the person has as cards.
fn names_no_file(room: &Room) {
    for item in room.view().items {
        if let ItemKind::Text { text } = &item.kind {
            eprintln!("{text}");
            for part in [".png", ".pdf", "/var/", "exports/"] {
                assert!(!text.contains(part), "{part}: {text}");
            }
        }
    }
}

#[test]
#[ignore = "runs this computer's claude on a real project"]
fn a_real_picture_is_a_card_and_the_answer_names_no_path() {
    let ask = "Take a full page screenshot of this prototype for me.";
    let (room, home) = real_turn("shot", ask);
    let id = room
        .view()
        .items
        .iter()
        .find_map(|i| match &i.kind {
            ItemKind::Tool {
                result: Some(r), ..
            } => r.picture.as_ref().map(|_| i.id.clone()),
            _ => None,
        })
        .expect("a step holds the picture");
    let png = std::fs::read(room.file(&id, 0).unwrap()).unwrap();
    assert!(png.starts_with(b"\x89PNG"));
    names_no_file(&room);
    let _ = std::fs::remove_dir_all(home);
}

#[test]
#[ignore = "runs this computer's claude on a real project"]
fn a_real_export_is_cards_and_the_answer_names_no_path() {
    let ask = "Export the sample-social prototype twice for me: as PNG, then as PDF. Then tell me where they are.";
    let (room, home) = real_turn("export", ask);
    let mut kinds = Vec::new();
    for item in room.view().items {
        let ItemKind::Files { files } = &item.kind else {
            continue;
        };
        for (n, file) in files.iter().enumerate() {
            eprintln!("{file:?}");
            assert!(room.file(&item.id, n).unwrap().is_file());
            assert!(Path::new(file.face.as_ref().expect("a small picture")).is_file());
            assert!(file.pages.or(file.width).is_some_and(|n| n > 0));
            kinds.push(file.name.rsplit('.').next().unwrap().to_string());
        }
    }
    kinds.dedup();
    let items = room.view().items;
    let rows = items.len();
    assert!(
        matches!(items[rows - 2].kind, ItemKind::Files { .. }),
        "one group, last"
    );
    assert!(
        matches!(items[rows - 3].kind, ItemKind::Text { .. }),
        "under the answer"
    );
    assert_eq!(
        kinds,
        ["png", "pdf"],
        "each export's files are cards, in order"
    );
    names_no_file(&room);
    let _ = std::fs::remove_dir_all(home);
}

#[test]
#[ignore = "starts a real project's dev server"]
fn a_change_kept_by_hand_lands_in_source_and_reverts() {
    let env = Env::read();
    let (folder, hub) = real_project(&env);
    // The chat's file goes in a home of its own.
    let home = std::env::temp_dir().join(format!("dh-hand-{}", std::process::id()));
    let mut own = env.clone();
    own.home = home.clone();
    let room = room_in(own, &folder, None, Arc::new(|_| {}));

    let css = folder.join("prototypes/sample-list/styles.css");
    let words = folder.join("prototypes/sample-list/fixtures.json");
    let read = |p: &Path| std::fs::read_to_string(p).unwrap();
    let was = (read(&css), read(&words));
    let line = 1 + was
        .0
        .lines()
        .position(|l| l.starts_with(".item-name {"))
        .unwrap();
    let edit = |from: &str| {
        json!([
            {"kind": "css", "file": "prototypes/sample-list/styles.css", "line": line, "column": 1,
             "selector": ".item-name", "prop": "font-weight", "from": from, "to": "700"},
            {"kind": "fixture", "file": "prototypes/sample-list/fixtures.json",
             "path": ["real", 0, "name"], "from": "Spring launch page", "to": "Autumn launch page"},
        ])
    };
    let keep = |from: &str| {
        room.keep(vec!["Weight".into(), "Words".into()], || {
            project::edit(&env.home, hub.port, &edit(from))
        })
    };
    // A source that moved on is refused whole.
    assert!(keep("123").is_err());
    assert_eq!((read(&css), read(&words)), was);

    keep("500").unwrap();
    let changed = |now: &str, then: &str| {
        now.lines().count() == then.lines().count()
            && now
                .lines()
                .zip(then.lines())
                .filter(|(a, b)| a != b)
                .count()
                == 1
    };
    assert!(changed(&read(&css), &was.0), "one line of the CSS changed");
    assert!(
        changed(&read(&words), &was.1),
        "one line of the fixtures changed"
    );

    let shot = Shot {
        prototype: "sample-list".into(),
        variant: None,
        path: String::new(),
        width: 390,
        height: 844,
        full: false,
        dials: Value::Null,
        named: None,
    };
    let taken = project::screenshot(&env, &folder, &shot).unwrap();
    assert!(taken.png.starts_with(b"\x89PNG"), "{}", taken.said);

    let turn = room.view().items.last().unwrap().turn;
    room.revert(turn).unwrap();
    assert_eq!((read(&css), read(&words)), was);
    let _ = std::fs::remove_dir_all(home);
}
