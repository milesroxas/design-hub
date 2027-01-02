//! The app's own MCP server: what lives in the app's window and nowhere else. `canvas` says
//! what is on screen, `selection` what the person picked, `screenshot` pictures an artboard and
//! `focus` shows a prototype or an element. Everything else the agent does through the
//! `design-hub` CLI and the project's skills, as in a terminal: a tool that repeats a command
//! drifts from it. The chats of no project have a server too, with other tools (`studio.rs`).
//!
//! It listens on `127.0.0.1` only, on a port of its own, and answers only a request that
//! carries the chat's token. The agent gets both in a file only this person reads
//! (`--mcp-config`), never in its arguments.

use std::io::Read;
use std::path::Path;
use std::sync::Arc;

use base64::Engine;
use serde::Serialize;
use serde_json::{Value, json};

use crate::agent::rules::MCP_NAME;
use crate::items::Picture;
use crate::project::{Shot, Taken};

/// The MCP protocol versions this server speaks, newest first.
const PROTOCOLS: &[&str] = &["2025-06-18", "2025-03-26", "2024-11-05"];
/// The most of a request's body read.
const BODY_MOST: u64 = 256 * 1024;

/// What the agent may ask the window to show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Focus {
    /// A path on the project's hub: `/sample-list/?v=2`.
    pub path: String,
    /// The element to bring into view, by the line that wrote it: `prototypes/a/index.tsx:42`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

/// The app's window, as the server reads and steers it.
pub trait Screen: Send + Sync {
    /// What is on screen now.
    fn canvas(&self) -> Value;
    /// The elements the person selected, each whole.
    fn selection(&self) -> Value;
    /// A picture of a prototype.
    fn shoot(&self, shot: &Shot) -> Result<Taken, String>;
    /// Keep a picture with the chat, for the person to open. None when it could not be kept:
    /// the agent still has it.
    fn keep(&self, shot: &Shot, taken: &Taken) -> Option<Picture>;
    /// The project's prototypes, by slug.
    fn prototypes(&self) -> Vec<String>;
    /// Show `focus`. The words answer the agent.
    fn show(&self, focus: Focus) -> Result<String, String>;
}

/// What a server offers: a project's window ([`Screen`]), or the chats of no project
/// ([`crate::studio::Loose`]).
pub trait Tools: Send + Sync {
    /// What the agent knows before its first step.
    fn instructions(&self) -> String;
    /// The tools, as `tools/list` answers them.
    fn tools(&self) -> Value;
    /// A `tools/call` answered.
    fn call(&self, params: &Value) -> Result<Value, (i64, String)>;
}

impl<T: Screen> Tools for T {
    fn instructions(&self) -> String {
        INSTRUCTIONS.into()
    }
    fn tools(&self) -> Value {
        tools()
    }
    fn call(&self, params: &Value) -> Result<Value, (i64, String)> {
        call(params, self)
    }
}

/// A project window's tools.
fn tools() -> Value {
    let prototype = json!({"type": "string", "description": "The prototype's slug (the folder under prototypes/)."});
    let variant =
        json!({"type": "integer", "minimum": 1, "description": "The variant, counted from 1."});
    let concept = json!({"type": "string", "description": "A concept of the prototype, by its name: a working copy on the canvas."});
    json!([
        {
            "name": "canvas",
            "description": "What the person has on screen in the Design Hub app: the project, the hub's address, and each artboard with its prototype, variant, address, viewport and dial values. An artboard with a `concept` shows a working copy of the prototype, and `folder` is where its files are. `active` marks the one they work on. Read it before you act on \"this\", \"here\" or \"the one I am looking at\".",
            "inputSchema": {"type": "object", "properties": {}, "additionalProperties": false},
            "annotations": {"readOnlyHint": true}
        },
        {
            "name": "selection",
            "description": "The elements the person selected on the canvas, each whole: the file and line that wrote it (`src`) and those around it (`chain`), the project's CSS rules that match it with their file and line (`rules`), what each style is and where it comes from (`rows`), its words, its box, and its artboard. Read it when a message names a selection and the short note is not enough.",
            "inputSchema": {"type": "object", "properties": {}, "additionalProperties": false},
            "annotations": {"readOnlyHint": true}
        },
        {
            "name": "screenshot",
            "description": "A picture of a prototype as a person sees it, to check your own work or because they ask for one. The person gets it as a card in the chat that opens the full picture, so use this tool and not the project's `screenshot` command when they ask. With no arguments, the artboard the person works on, at its size, variant and dial values. Name a prototype, a variant or a size to see another.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prototype": prototype,
                    "variant": variant,
                    "concept": concept,
                    "width": {"type": "integer", "minimum": 200, "maximum": 4000, "description": "The viewport's width in px."},
                    "height": {"type": "integer", "minimum": 200, "maximum": 4000, "description": "The viewport's height in px."},
                    "full": {"type": "boolean", "description": "The whole page, not the viewport alone."}
                },
                "additionalProperties": false
            },
            "annotations": {"readOnlyHint": true}
        },
        {
            "name": "focus",
            "description": "Show a prototype in the app's window, so the person sees what you changed. Give its slug, a variant number to show that variant, `concept` to show a concept on the canvas, and `source` to bring one element into view. With no prototype, shows the project's page, which lists them all.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prototype": prototype,
                    "variant": variant,
                    "concept": concept,
                    "source": {"type": "string", "description": "The line that wrote the element, from the project's root: prototypes/sample-list/index.tsx:42."}
                },
                "additionalProperties": false
            }
        }
    ])
}

fn variant_of(args: &Value) -> Result<Option<i64>, String> {
    match &args["variant"] {
        Value::Null => Ok(None),
        v => match v.as_i64().filter(|n| (1..=99).contains(n)) {
            Some(n) => Ok(Some(n)),
            None => Err("variant is a number from 1".into()),
        },
    }
}

fn concept_of(args: &Value) -> Result<Option<&str>, String> {
    let Some(name) = args["concept"].as_str().filter(|c| !c.is_empty()) else {
        return Ok(None);
    };
    let plain = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-';
    match name.bytes().all(plain) {
        true => Ok(Some(name)),
        false => Err("concept is a concept's name, such as lead-story".into()),
    }
}

fn known<'a>(slug: &'a str, prototypes: &[String]) -> Result<&'a str, String> {
    match prototypes.iter().any(|p| p == slug) {
        true => Ok(slug),
        false => Err(format!(
            "No prototype {slug:?} in this project. It has: {}.",
            prototypes.join(", ")
        )),
    }
}

/// The path a `focus` call names, checked against the project's prototypes.
pub fn focus_of(args: &Value, prototypes: &[String]) -> Result<Focus, String> {
    let variant = variant_of(args)?;
    let source = args["source"].as_str().filter(|s| !s.is_empty());
    let concept = concept_of(args)?;
    let Some(slug) = args["prototype"].as_str().filter(|s| !s.is_empty()) else {
        if concept.is_some() {
            return Err("A concept needs its prototype.".into());
        }
        return match (variant, source) {
            (None, None) => Ok(Focus {
                path: "/".into(),
                source: None,
            }),
            (Some(_), _) => Err("A variant needs its prototype.".into()),
            (_, Some(_)) => Err("A source needs its prototype.".into()),
        };
    };
    let slug = known(slug, prototypes)?;
    Ok(Focus {
        path: match (variant, concept) {
            (Some(v), Some(c)) => format!("/{slug}/?v={v}&concept={c}"),
            (Some(v), None) => format!("/{slug}/?v={v}"),
            (None, Some(c)) => format!("/{slug}/?concept={c}"),
            (None, None) => format!("/{slug}/"),
        },
        source: source.map(str::to_string),
    })
}

/// The picture a `screenshot` call asks for: what it names, and the rest from the artboard that
/// shows it, the one the person works on first.
pub fn shot_of(args: &Value, canvas: &Value, prototypes: &[String]) -> Result<Shot, String> {
    let variant = variant_of(args)?;
    let concept = concept_of(args)?;
    let named = args["prototype"].as_str().filter(|s| !s.is_empty());
    let boards = canvas["artboards"].as_array().cloned().unwrap_or_default();
    let fits = |b: &&Value| {
        b["prototype"].is_string()
            && named.is_none_or(|n| b["prototype"] == n)
            && variant.is_none_or(|v| b["variant"] == v)
            // Named, a prototype is itself and not one of its concepts.
            && ((named.is_none() && concept.is_none()) || b["concept"].as_str() == concept)
    };
    let board = boards
        .iter()
        .filter(fits)
        .find(|b| b["active"] == true)
        .or_else(|| boards.iter().find(fits))
        .cloned()
        .unwrap_or_default();
    let slug = named
        .or(board["prototype"].as_str())
        .ok_or("No prototype is on screen. Name one.")?;
    let slug = known(slug, prototypes)?.to_string();
    let side = |name: &str, usual: i64| {
        let asked = args[name].as_i64().or(board["viewport"][name].as_i64());
        asked.unwrap_or(usual).clamp(200, 4000)
    };
    let path = board["address"]
        .as_str()
        .and_then(|a| a.strip_prefix(&format!("/{slug}/")))
        .map(str::to_string)
        .or_else(|| concept.map(|c| format!("?concept={c}")))
        .unwrap_or_default();
    let variant = variant.or(board["variant"].as_i64());
    let named = variant.map(|v| {
        let name = usize::try_from(v - 1)
            .ok()
            .and_then(|n| board["variants"][n].as_str());
        match name.filter(|n| !n.is_empty()) {
            Some(name) => name.to_string(),
            None => format!("Variant {v}"),
        }
    });
    Ok(Shot {
        variant,
        named,
        path,
        width: side("width", 1280),
        height: side("height", 800),
        full: args["full"] == true,
        dials: board["moved"].clone(),
        prototype: slug,
    })
}

pub(crate) fn text_result(text: String, is_error: bool) -> Value {
    json!({"content": [{"type": "text", "text": text}], "isError": is_error})
}

pub(crate) fn unknown_tool(params: &Value) -> (i64, String) {
    let name = params["name"].as_str().unwrap_or("");
    (-32602, format!("Unknown tool: {name}"))
}

fn call(params: &Value, screen: &dyn Screen) -> Result<Value, (i64, String)> {
    let args = &params["arguments"];
    match params["name"].as_str() {
        Some("canvas") => {
            let canvas = serde_json::to_string_pretty(&screen.canvas()).unwrap_or_default();
            Ok(text_result(canvas, false))
        }
        Some("focus") => Ok(
            match focus_of(args, &screen.prototypes()).and_then(|f| screen.show(f)) {
                Ok(said) => text_result(said, false),
                Err(why) => text_result(why, true),
            },
        ),
        Some("selection") => {
            let picked = screen.selection();
            let none = picked.as_array().is_none_or(|p| p.is_empty());
            Ok(text_result(
                match none {
                    true => "Nothing is selected.".into(),
                    false => serde_json::to_string_pretty(&picked).unwrap_or_default(),
                },
                false,
            ))
        }
        Some("screenshot") => Ok(
            match shot_of(args, &screen.canvas(), &screen.prototypes())
                .and_then(|shot| Ok((screen.shoot(&shot)?, shot)))
            {
                Ok((taken, shot)) => pictured(&taken, screen.keep(&shot, &taken)),
                Err(why) => text_result(why, true),
            },
        ),
        _ => Err(unknown_tool(params)),
    }
}

/// What the agent knows before its first step. The files' part is here and not only in the
/// command's answer, which an agent may cut short. An older project's command answers no `shown`:
/// its files have no cards, so their paths are what the person needs.
const INSTRUCTIONS: &str = "The Design Hub app's window. `canvas` says what the person is looking at, `selection` what they picked, `screenshot` pictures it and `focus` shows them a prototype or an element. Everything else is the design-hub CLI and the project's skills. When the person wants to explore, compare or try directions, make a concept for each with `pnpm design-hub concept <prototype> --title \"<a few words>\"`: a working copy that shows on the canvas beside the prototype. Change files only in the folder it answers, never in `prototypes/` or `kit/`, then show them with `focus`. When an artboard or what the person selected has a `concept`, a change goes in that concept's folder. Only the person puts a concept in the prototype's place, or asks you to. Read the whole answer of `pnpm export`, never through `tail`, `head` or `grep`: when it has `shown`, the person gets each PNG and PDF as a card under your last answer, and a click opens it, so say what you made and that the cards below open it, and give no file name, folder or path.";

/// What the agent is told of a picture the person has: it has no path to give them.
const SHOWN: &str = "The person sees this picture in the chat as a card, and a click opens it. Do not give them a file path to it.";

/// A `screenshot` call's answer: the picture, what taking it said, and the card the chat shows
/// for it (`picture`, which [`picture_in`] reads back).
fn pictured(taken: &Taken, kept: Option<Picture>) -> Value {
    let mut said = taken.said.clone();
    if let (Some(said), Some(kept)) = (said.as_object_mut(), kept) {
        said.insert("picture".into(), json!(kept));
        said.insert("shown".into(), SHOWN.into());
    }
    json!({"content": [
        {"type": "image", "mimeType": "image/png", "data": base64::engine::general_purpose::STANDARD.encode(&taken.png)},
        {"type": "text", "text": serde_json::to_string_pretty(&said).unwrap_or_default()},
    ], "isError": false})
}

/// The picture a `screenshot` answer carries, from its content as the agent repeats it.
pub fn picture_in(content: &Value) -> Option<Picture> {
    content.as_array()?.iter().find_map(|block| {
        let mut said: Value = serde_json::from_str(block["text"].as_str()?).ok()?;
        serde_json::from_value(said["picture"].take()).ok()
    })
}

/// One JSON-RPC message answered: none for a notification.
pub fn answer(message: &Value, offers: &dyn Tools) -> Option<Value> {
    let id = message.get("id").filter(|i| !i.is_null())?.clone();
    let result = match message["method"].as_str().unwrap_or("") {
        "initialize" => {
            let asked = message["params"]["protocolVersion"].as_str().unwrap_or("");
            let version = PROTOCOLS
                .iter()
                .find(|p| **p == asked)
                .unwrap_or(&PROTOCOLS[0]);
            Ok(json!({
                "protocolVersion": version,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": MCP_NAME, "version": env!("CARGO_PKG_VERSION")},
                "instructions": offers.instructions(),
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({"tools": offers.tools()})),
        "tools/call" => offers.call(&message["params"]),
        other => Err((-32601, format!("Method not found: {other}"))),
    };
    Some(match result {
        Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
        Err((code, message)) => {
            json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
        }
    })
}

/// Whether two strings are the same, in time that does not depend on where they differ.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

/// A token no one can guess: 32 bytes as hex.
pub fn new_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the system gives random bytes");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// A running server: its port and the token a request must carry.
pub struct Server {
    pub port: u16,
    pub token: String,
    http: Arc<tiny_http::Server>,
}

impl Server {
    /// Start it on a port of its own.
    pub fn start(offers: Arc<dyn Tools>) -> Result<Server, String> {
        let http = tiny_http::Server::http("127.0.0.1:0")
            .map_err(|e| format!("The app's MCP server did not start: {e}"))?;
        let port = http
            .server_addr()
            .to_ip()
            .map(|a| a.port())
            .ok_or("The app's MCP server has no port.")?;
        let http = Arc::new(http);
        let token = new_token();
        let (listening, expected) = (http.clone(), token.clone());
        std::thread::spawn(move || {
            for request in listening.incoming_requests() {
                serve(request, &expected, offers.as_ref());
            }
        });
        Ok(Server { port, token, http })
    }

    /// The `--mcp-config` file's text: this server, with its token in a header.
    pub fn config(&self) -> String {
        json!({"mcpServers": {MCP_NAME: {
            "type": "http",
            "url": format!("http://127.0.0.1:{}/mcp", self.port),
            "headers": {"Authorization": format!("Bearer {}", self.token)},
        }}})
        .to_string()
    }

    /// Write the config where only this person reads it.
    pub fn write_config(&self, dir: &Path, name: &str) -> std::io::Result<std::path::PathBuf> {
        crate::agent::turn::private_file(dir, name, &self.config())
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.http.unblock();
    }
}

fn respond(request: tiny_http::Request, status: u16, body: Option<Value>) {
    let text = body.map(|b| b.to_string()).unwrap_or_default();
    let mut response = tiny_http::Response::from_string(text).with_status_code(status);
    if let Ok(h) = tiny_http::Header::from_bytes("Content-Type", "application/json") {
        response.add_header(h);
    }
    let _ = request.respond(response);
}

/// One request: refused unless it is a POST to `/mcp` with the token, then answered.
fn serve(mut request: tiny_http::Request, token: &str, offers: &dyn Tools) {
    let carried = request
        .headers()
        .iter()
        .find(|h| h.field.equiv("Authorization"))
        .map(|h| h.value.as_str().to_string())
        .unwrap_or_default();
    let ok = carried
        .strip_prefix("Bearer ")
        .is_some_and(|t| same(t, token));
    // A web page a browser loaded could reach this port: it never has the token, and one that
    // says where it came from is no agent.
    let from_a_page = request.headers().iter().any(|h| h.field.equiv("Origin"));
    if !ok || from_a_page {
        return respond(request, 401, Some(json!({"error": "unauthorized"})));
    }
    if request.url().split('?').next() != Some("/mcp") {
        return respond(request, 404, None);
    }
    if *request.method() != tiny_http::Method::Post {
        return respond(request, 405, None);
    }
    let mut body = String::new();
    if request
        .as_reader()
        .take(BODY_MOST)
        .read_to_string(&mut body)
        .is_err()
    {
        return respond(request, 400, None);
    }
    let Ok(message) = serde_json::from_str::<Value>(&body) else {
        let error = json!({"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": "Parse error"}});
        return respond(request, 400, Some(error));
    };
    match answer(&message, offers) {
        Some(reply) => respond(request, 200, Some(reply)),
        None => respond(request, 202, None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[derive(Default)]
    struct Fake {
        shown: Mutex<Vec<String>>,
    }

    impl Screen for Fake {
        fn canvas(&self) -> Value {
            json!({"artboards": [{"prototype": "sample-list", "variant": 2}]})
        }
        fn selection(&self) -> Value {
            json!([])
        }
        fn shoot(&self, shot: &Shot) -> Result<Taken, String> {
            Ok(Taken {
                png: b"png".to_vec(),
                said: json!({"ok": true, "width": shot.width, "height": shot.height}),
            })
        }
        fn keep(&self, shot: &Shot, taken: &Taken) -> Option<Picture> {
            // Only one of the two prototypes' pictures can be kept.
            (shot.prototype == "sample-page").then(|| Picture {
                file: "sample-page.png".into(),
                title: "Sample page".into(),
                variant: shot.named.clone(),
                width: shot.width,
                height: taken.said["height"].as_i64().unwrap_or_default(),
                full: shot.full,
                page: None,
            })
        }
        fn prototypes(&self) -> Vec<String> {
            vec!["sample-list".into(), "sample-page".into()]
        }
        fn show(&self, focus: Focus) -> Result<String, String> {
            self.shown.lock().unwrap().push(focus.path.clone());
            Ok(format!("Showing {}", focus.path))
        }
    }

    fn rpc(method: &str, params: Value) -> Value {
        json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
    }

    #[test]
    fn it_offers_what_the_window_holds_and_nothing_else() {
        let fake = Fake::default();
        let init = answer(
            &rpc("initialize", json!({"protocolVersion": "2025-03-26"})),
            &fake,
        )
        .unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(init["result"]["serverInfo"]["name"], "design-hub");
        let unknown = answer(
            &rpc("initialize", json!({"protocolVersion": "1999-01-01"})),
            &fake,
        )
        .unwrap();
        assert_eq!(unknown["result"]["protocolVersion"], PROTOCOLS[0]);
        let list = answer(&rpc("tools/list", json!({})), &fake).unwrap();
        let names: Vec<&str> = list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["name"].as_str())
            .collect();
        assert_eq!(names, ["canvas", "selection", "screenshot", "focus"]);
        assert!(
            answer(
                &json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
                &fake
            )
            .is_none()
        );
        assert_eq!(
            answer(&rpc("resources/list", json!({})), &fake).unwrap()["error"]["code"],
            -32601
        );
    }

    #[test]
    fn canvas_says_what_is_on_screen_and_focus_shows_a_prototype() {
        let fake = Fake::default();
        let canvas = answer(
            &rpc("tools/call", json!({"name": "canvas", "arguments": {}})),
            &fake,
        )
        .unwrap();
        let text = canvas["result"]["content"][0]["text"].as_str().unwrap();
        assert!(text.contains("sample-list"), "{text}");
        let shown = answer(
            &rpc(
                "tools/call",
                json!({"name": "focus", "arguments": {"prototype": "sample-page", "variant": 3}}),
            ),
            &fake,
        )
        .unwrap();
        assert_eq!(shown["result"]["isError"], false);
        assert_eq!(*fake.shown.lock().unwrap(), ["/sample-page/?v=3"]);
        let missing = answer(
            &rpc(
                "tools/call",
                json!({"name": "focus", "arguments": {"prototype": "../etc"}}),
            ),
            &fake,
        )
        .unwrap();
        assert_eq!(missing["result"]["isError"], true);
        assert_eq!(
            fake.shown.lock().unwrap().len(),
            1,
            "a prototype that is not there is never shown"
        );
        assert_eq!(
            answer(&rpc("tools/call", json!({"name": "comments"})), &fake).unwrap()["error"]["code"],
            -32602
        );
    }

    #[test]
    fn focus_takes_a_slug_of_the_project_and_a_variant_from_one() {
        let protos = vec!["sample-list".to_string()];
        assert_eq!(
            focus_of(&json!({}), &protos),
            Ok(Focus {
                path: "/".into(),
                source: None
            })
        );
        assert_eq!(
            focus_of(&json!({"prototype": "sample-list"}), &protos),
            Ok(Focus {
                path: "/sample-list/".into(),
                source: None
            })
        );
        assert!(focus_of(&json!({"prototype": "sample-list", "variant": 0}), &protos).is_err());
        assert!(
            focus_of(
                &json!({"prototype": "sample-list", "variant": "2"}),
                &protos
            )
            .is_err()
        );
        assert!(focus_of(&json!({"variant": 2}), &protos).is_err());
        assert!(focus_of(&json!({"prototype": "//evil.example"}), &protos).is_err());
        let concept = |name: &str| {
            focus_of(
                &json!({"prototype": "sample-list", "concept": name}),
                &protos,
            )
        };
        assert_eq!(
            concept("quiet").unwrap().path,
            "/sample-list/?concept=quiet"
        );
        assert!(concept("a&v=2").is_err());
        assert!(focus_of(&json!({"concept": "quiet"}), &protos).is_err());
    }

    #[test]
    fn a_picture_is_of_the_artboard_the_person_works_on_unless_another_is_named() {
        let protos = vec!["sample-list".to_string(), "sample-page".to_string()];
        let canvas = json!({"artboards": [
            {"prototype": "sample-list", "variant": 1, "address": "/sample-list/?v=1", "viewport": {"width": 1280, "height": 800}},
            {"prototype": "sample-list", "variant": 2, "address": "/sample-list/?v=2#/a", "viewport": {"width": 390, "height": 844}, "active": true, "variants": ["Rows", "Cards"], "moved": {"Space": {"gap": 4}}},
        ]});
        let here = shot_of(&json!({}), &canvas, &protos).unwrap();
        assert_eq!((here.variant, here.width, here.height), (Some(2), 390, 844));
        assert_eq!(here.path, "?v=2#/a");
        assert_eq!(here.named.as_deref(), Some("Cards"));
        assert_eq!(here.dials, json!({"Space": {"gap": 4}}));
        let first = shot_of(&json!({"variant": 1, "width": 700}), &canvas, &protos).unwrap();
        assert_eq!(
            (first.variant, first.width, first.height),
            (Some(1), 700, 800)
        );
        assert_eq!(first.dials, Value::Null);
        assert_eq!(first.named.as_deref(), Some("Variant 1"));
        // One that is on no artboard still has its picture.
        let other = shot_of(
            &json!({"prototype": "sample-page", "full": true}),
            &canvas,
            &protos,
        )
        .unwrap();
        assert_eq!(
            (other.variant, other.path.as_str(), other.width),
            (None, "", 1280)
        );
        assert!(other.full);
        assert!(shot_of(&json!({}), &json!({"artboards": []}), &protos).is_err());
        // A concept is the one in front; named, the prototype is itself.
        let quiet = json!({"artboards": [
            {"prototype": "sample-list", "variant": 1, "concept": "quiet", "address": "/sample-list/?v=1&concept=quiet", "active": true},
            {"prototype": "sample-list", "variant": 1, "address": "/sample-list/?v=1"},
        ]});
        let path = |args: Value| shot_of(&args, &quiet, &protos).unwrap().path;
        assert_eq!(path(json!({})), "?v=1&concept=quiet");
        assert_eq!(path(json!({"prototype": "sample-list"})), "?v=1");
        assert_eq!(
            path(json!({"prototype": "sample-list", "concept": "loud"})),
            "?concept=loud"
        );
        assert!(shot_of(&json!({"prototype": "--out=x"}), &canvas, &protos).is_err());
    }

    #[test]
    fn a_picture_answers_as_an_image_and_an_empty_selection_says_so() {
        let fake = Fake::default();
        let ask = |name: &str, args: Value| {
            let params = json!({"name": name, "arguments": args});
            answer(&rpc("tools/call", params), &fake).unwrap()["result"].clone()
        };
        let shot = ask(
            "screenshot",
            json!({"prototype": "sample-page", "width": 390}),
        );
        assert_eq!(shot["content"][0]["type"], "image");
        assert_eq!(shot["content"][0]["data"], "cG5n");
        // What the agent repeats of it is the card the chat shows, and names no folder.
        let card = picture_in(&shot["content"]).unwrap();
        assert_eq!((card.file.as_str(), card.width), ("sample-page.png", 390));
        let text = shot["content"][1]["text"].as_str().unwrap();
        assert!(text.contains(SHOWN), "{text}");
        // One that could not be kept is still a picture to the agent, and claims no card.
        let loose = ask("screenshot", json!({"prototype": "sample-list"}));
        assert_eq!(loose["content"][0]["type"], "image");
        assert_eq!(picture_in(&loose["content"]), None);
        let text = loose["content"][1]["text"].as_str().unwrap();
        assert!(!text.contains(SHOWN), "{text}");
        assert_eq!(picture_in(&json!("no blocks")), None);
        let none = ask("selection", json!({}));
        assert_eq!(none["content"][0]["text"], "Nothing is selected.");
    }

    fn post(port: u16, token: Option<&str>, origin: Option<&str>, body: &str) -> (u16, String) {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .build()
            .into();
        let mut request = agent
            .post(format!("http://127.0.0.1:{port}/mcp"))
            .header("Content-Type", "application/json");
        if let Some(t) = token {
            request = request.header("Authorization", format!("Bearer {t}"));
        }
        if let Some(o) = origin {
            request = request.header("Origin", o);
        }
        let mut response = request.send(body).unwrap();
        (
            response.status().as_u16(),
            response.body_mut().read_to_string().unwrap_or_default(),
        )
    }

    #[test]
    fn the_server_answers_only_the_chats_token() {
        let server = Server::start(Arc::new(Fake::default())).unwrap();
        let list = rpc("tools/list", json!({})).to_string();
        assert_eq!(post(server.port, None, None, &list).0, 401);
        assert_eq!(post(server.port, Some("wrong"), None, &list).0, 401);
        assert_eq!(
            post(
                server.port,
                Some(&server.token),
                Some("https://evil.example"),
                &list
            )
            .0,
            401
        );
        let (status, body) = post(server.port, Some(&server.token), None, &list);
        assert_eq!(status, 200);
        assert!(body.contains("\"canvas\""), "{body}");
        assert_eq!(
            post(
                server.port,
                Some(&server.token),
                None,
                r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#
            )
            .0,
            202
        );
        assert_eq!(
            post(server.port, Some(&server.token), None, "not json").0,
            400
        );
        let config: Value = serde_json::from_str(&server.config()).unwrap();
        assert_eq!(config["mcpServers"]["design-hub"]["type"], "http");
        assert!(
            config["mcpServers"]["design-hub"]["headers"]["Authorization"]
                .as_str()
                .unwrap()
                .ends_with(&server.token)
        );
        assert_eq!(server.token.len(), 64);
    }
}
