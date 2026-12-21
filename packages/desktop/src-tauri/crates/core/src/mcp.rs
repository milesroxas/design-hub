//! The app's own MCP server: what lives in the app's window and nowhere else. `canvas` says
//! what is on screen, `focus` shows a prototype. Everything else the agent does through the
//! `design-hub` CLI and the project's skills, as in a terminal: a tool that repeats a command
//! drifts from it.
//!
//! It listens on `127.0.0.1` only, on a port of its own, and answers only a request that
//! carries the chat's token. The agent gets both in a file only this person reads
//! (`--mcp-config`), never in its arguments.

use std::io::Read;
use std::path::Path;
use std::sync::Arc;

use serde_json::{Value, json};

use crate::agent::rules::MCP_NAME;

/// The MCP protocol versions this server speaks, newest first.
const PROTOCOLS: &[&str] = &["2025-06-18", "2025-03-26", "2024-11-05"];
/// The most of a request's body read.
const BODY_MOST: u64 = 256 * 1024;

/// What the agent may ask the window to show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Focus {
    /// A path on the project's hub: `/sample-list/?v=2`.
    pub path: String,
}

/// The app's window, as the server reads and steers it.
pub trait Screen: Send + Sync {
    /// What is on screen now.
    fn canvas(&self) -> Value;
    /// The project's prototypes, by slug.
    fn prototypes(&self) -> Vec<String>;
    /// Show `focus`. The words answer the agent.
    fn show(&self, focus: Focus) -> Result<String, String>;
}

/// The tools, as `tools/list` answers them.
fn tools() -> Value {
    json!([
        {
            "name": "canvas",
            "description": "What the person has on screen in the Design Hub app: the project, the hub's address, and each artboard with its prototype, variant, address and viewport. Read it before you act on \"this\", \"here\" or \"the one I am looking at\".",
            "inputSchema": {"type": "object", "properties": {}, "additionalProperties": false},
            "annotations": {"readOnlyHint": true}
        },
        {
            "name": "focus",
            "description": "Show a prototype in the app's window, so the person sees what you changed. Give its slug (the folder under prototypes/), and a variant number to show that variant. With no prototype, shows the hub's index.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prototype": {"type": "string", "description": "The prototype's slug."},
                    "variant": {"type": "integer", "minimum": 1, "description": "The variant to show, counted from 1."}
                },
                "additionalProperties": false
            }
        }
    ])
}

/// The path a `focus` call names, checked against the project's prototypes.
pub fn focus_of(args: &Value, prototypes: &[String]) -> Result<Focus, String> {
    let variant = match &args["variant"] {
        Value::Null => None,
        v => Some(
            v.as_i64()
                .filter(|n| (1..=99).contains(n))
                .ok_or("variant is a number from 1")?,
        ),
    };
    let Some(slug) = args["prototype"].as_str().filter(|s| !s.is_empty()) else {
        return match variant {
            None => Ok(Focus { path: "/".into() }),
            Some(_) => Err("A variant needs its prototype.".into()),
        };
    };
    if !prototypes.iter().any(|p| p == slug) {
        return Err(format!(
            "No prototype {slug:?} in this project. It has: {}.",
            prototypes.join(", ")
        ));
    }
    Ok(Focus {
        path: match variant {
            Some(v) => format!("/{slug}/?v={v}"),
            None => format!("/{slug}/"),
        },
    })
}

fn text_result(text: String, is_error: bool) -> Value {
    json!({"content": [{"type": "text", "text": text}], "isError": is_error})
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
        other => Err((-32602, format!("Unknown tool: {}", other.unwrap_or("")))),
    }
}

/// One JSON-RPC message answered: none for a notification.
pub fn answer(message: &Value, screen: &dyn Screen) -> Option<Value> {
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
                "instructions": "The Design Hub app's window. `canvas` says what the person is looking at; `focus` shows them a prototype. Everything else is the design-hub CLI and the project's skills.",
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({"tools": tools()})),
        "tools/call" => call(&message["params"], screen),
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
    pub fn start(screen: Arc<dyn Screen>) -> Result<Server, String> {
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
                serve(request, &expected, screen.as_ref());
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
fn serve(mut request: tiny_http::Request, token: &str, screen: &dyn Screen) {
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
    match answer(&message, screen) {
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
    fn it_offers_canvas_and_focus_and_nothing_else() {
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
        assert_eq!(names, ["canvas", "focus"]);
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
            answer(&rpc("tools/call", json!({"name": "selection"})), &fake).unwrap()["error"]["code"],
            -32602
        );
    }

    #[test]
    fn focus_takes_a_slug_of_the_project_and_a_variant_from_one() {
        let protos = vec!["sample-list".to_string()];
        assert_eq!(
            focus_of(&json!({}), &protos),
            Ok(Focus { path: "/".into() })
        );
        assert_eq!(
            focus_of(&json!({"prototype": "sample-list"}), &protos),
            Ok(Focus {
                path: "/sample-list/".into()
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
