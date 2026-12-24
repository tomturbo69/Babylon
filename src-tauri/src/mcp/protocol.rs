//! Model Context Protocol messages (JSON-RPC 2.0), shared by the HTTP server and `--mcp-stdio`.
//!
//! Both eras of the protocol are answered, chosen per message as the specification asks of a "dual-era" server:
//! - modern (2026-07-28): no handshake; every request carries its version in `params._meta`, and `server/discover`
//!   describes the server;
//! - legacy (2025-11-25 and earlier): `initialize` first, then the same `tools/*` methods.
//!
//! Nothing here keeps state between messages, so neither era needs sessions.
use super::tools;
use serde_json::{json, Map, Value};
use std::future::Future;
use std::pin::Pin;

pub const MODERN: &str = "2026-07-28";
/// Newest first.
pub const LEGACY: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const VERSION_KEY: &str = "io.modelcontextprotocol/protocolVersion";
const CAPABILITIES_KEY: &str = "io.modelcontextprotocol/clientCapabilities";
const SERVER_KEY: &str = "io.modelcontextprotocol/serverInfo";

const PARSE_ERROR: i32 = -32700;
const INVALID_REQUEST: i32 = -32600;
const METHOD_NOT_FOUND: i32 = -32601;
const INVALID_PARAMS: i32 = -32602;
const HEADER_MISMATCH: i32 = -32020;
const UNSUPPORTED_VERSION: i32 = -32022;

pub const INSTRUCTIONS: &str = "Drives a running BabylonUnity Studio, a 3D game editor built on Babylon.js. \
Start with get_editor_state, then get_scene. A game is a project folder of scenes (*.scene.json), TypeScript scripts, \
surface shaders (*.pbr.glsl), materials, prefabs and other assets under Assets/; paths are relative to the project \
folder and use '/'. A scene is a flat list of entities, each with a parent, a transform and components. Units are \
metres, +Y is up, +Z is forward, rotations are Euler angles in degrees, colours are '#rrggbb'. Read \
get_scripting_reference before writing a script. Scene changes appear at once and can be undone, but nothing is \
written to disk until save_all. To check your work, look at it with screenshot, run it with set_play_state, and \
read get_console and check_project.";

/// Runs a tool that is known to exist and returns its `CallToolResult`.
pub trait Runner: Send + Sync {
    fn call<'a>(&'a self, tool: &'static tools::Tool, arguments: Value) -> Pin<Box<dyn Future<Output = Value> + Send + 'a>>;
}

/// The headers that mirror the message on Streamable HTTP.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct HttpMeta {
    pub version: Option<String>,
    pub method: Option<String>,
    pub name: Option<String>,
}

/// `status` is for HTTP; stdio writes `body` when there is one.
#[derive(Debug, PartialEq)]
pub struct Reply {
    pub status: u16,
    pub body: Option<Value>,
}

fn supported() -> Vec<&'static str> {
    std::iter::once(MODERN).chain(LEGACY).collect()
}
fn server_info() -> Value {
    json!({ "name": "babylonunity-studio", "title": "BabylonUnity Studio", "version": env!("CARGO_PKG_VERSION") })
}
fn failure(status: u16, id: Value, code: i32, message: impl Into<String>, data: Option<Value>) -> Reply {
    let mut error = json!({ "code": code, "message": message.into() });
    if let Some(data) = data {
        error["data"] = data;
    }
    Reply { status, body: Some(json!({ "jsonrpc": "2.0", "id": id, "error": error })) }
}
pub fn parse_error(detail: impl std::fmt::Display) -> Reply {
    failure(400, Value::Null, PARSE_ERROR, format!("Parse error: {detail}"), None)
}

/// `=?base64?…?=` carries header values that are not plain ASCII.
fn decode_header(value: &str) -> Option<String> {
    use base64::Engine;
    match value.strip_prefix("=?base64?").and_then(|rest| rest.strip_suffix("?=")) {
        Some(encoded) => String::from_utf8(base64::engine::general_purpose::STANDARD.decode(encoded).ok()?).ok(),
        None => Some(value.to_string()),
    }
}

/// Answers one message. `http` is None on stdio, where there are no headers to check.
pub async fn handle(message: Value, http: Option<&HttpMeta>, runner: &dyn Runner) -> Reply {
    let Value::Object(message) = message else {
        // Batches existed only in 2025-03-26.
        let what = if message.is_array() { "Batches are not supported; send one message per request." } else { "Expected a JSON-RPC message object." };
        return failure(400, Value::Null, INVALID_REQUEST, what, None);
    };
    let id = message.get("id").cloned().filter(|id| !id.is_null());
    let Some(method) = message.get("method").and_then(Value::as_str) else {
        // A response to a request that this server never made: nothing to do with it.
        return if id.is_some() && (message.contains_key("result") || message.contains_key("error")) {
            Reply { status: 202, body: None }
        } else {
            failure(400, id.unwrap_or(Value::Null), INVALID_REQUEST, "The message has no method.", None)
        };
    };
    if message.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
        return failure(400, id.unwrap_or(Value::Null), INVALID_REQUEST, "Expected \"jsonrpc\": \"2.0\".", None);
    }
    let Some(id) = id else {
        // Notifications (initialized, cancelled, …) need no action: no state is kept and calls are short.
        return Reply { status: 202, body: None };
    };
    if !(id.is_string() || id.is_number()) {
        return failure(400, Value::Null, INVALID_REQUEST, "The id must be a string or a number.", None);
    }
    let empty = Map::new();
    let params = match message.get("params") {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(params)) => params,
        Some(_) => return failure(400, id, INVALID_PARAMS, "params must be an object.", None),
    };
    let meta = params.get("_meta").and_then(Value::as_object);
    let declared = meta.and_then(|m| m.get(VERSION_KEY));
    // A request that announces the modern version in either place is held to the modern rules.
    let modern = declared.is_some() || method == "server/discover" || http.is_some_and(|h| h.version.as_deref() == Some(MODERN));

    if modern {
        let Some(version) = declared.and_then(Value::as_str) else {
            return failure(400, id, INVALID_PARAMS, format!("params._meta[\"{VERSION_KEY}\"] is required and must be a string."), None);
        };
        if let Some(http) = http {
            let name = if method == "tools/call" { Some(params.get("name").and_then(Value::as_str).unwrap_or_default()) } else { None };
            if let Err(problem) = check_headers(http, version, method, name) {
                return failure(400, id, HEADER_MISMATCH, format!("Header mismatch: {problem}"), None);
            }
        }
        if version != MODERN {
            return failure(400, id, UNSUPPORTED_VERSION, "Unsupported protocol version", Some(json!({ "supported": supported(), "requested": version })));
        }
        if !meta.is_some_and(|m| m.get(CAPABILITIES_KEY).is_some_and(Value::is_object)) {
            return failure(400, id, INVALID_PARAMS, format!("params._meta[\"{CAPABILITIES_KEY}\"] is required and must be an object."), None);
        }
    } else if let Some(version) = http.and_then(|h| h.version.as_deref()) {
        if !LEGACY.contains(&version) {
            return failure(400, id, UNSUPPORTED_VERSION, "Unsupported protocol version", Some(json!({ "supported": supported(), "requested": version })));
        }
    }

    let result = match method {
        "server/discover" => json!({ "supportedVersions": supported(), "capabilities": { "tools": {} }, "instructions": INSTRUCTIONS, "ttlMs": 300_000, "cacheScope": "public" }),
        "initialize" if !modern => {
            let asked = params.get("protocolVersion").and_then(Value::as_str).unwrap_or_default();
            // A version this server does not know gets the newest one it speaks; the client decides whether to go on.
            let version = LEGACY.iter().find(|v| **v == asked).unwrap_or(&LEGACY[0]);
            json!({ "protocolVersion": version, "capabilities": { "tools": { "listChanged": false } }, "serverInfo": server_info(), "instructions": INSTRUCTIONS })
        }
        "initialize" => {
            let message = format!("This request uses protocol version {MODERN}, which has no initialize handshake. Supported versions: {}.", supported().join(", "));
            return failure(if http.is_some() { 404 } else { 200 }, id, METHOD_NOT_FOUND, message, None);
        }
        "ping" if !modern => json!({}),
        "tools/list" if modern => json!({ "tools": tools::list(), "ttlMs": 300_000, "cacheScope": "public" }),
        "tools/list" => json!({ "tools": tools::list() }),
        "tools/call" => {
            let Some(name) = params.get("name").and_then(Value::as_str) else {
                return failure(200, id, INVALID_PARAMS, "params.name is required and must be a string.", None);
            };
            let Some(tool) = tools::find(name) else {
                return failure(200, id, INVALID_PARAMS, format!("Unknown tool: {name}"), None);
            };
            let arguments = match params.get("arguments") {
                None | Some(Value::Null) => json!({}),
                Some(arguments @ Value::Object(_)) => arguments.clone(),
                Some(_) => return failure(200, id, INVALID_PARAMS, "params.arguments must be an object.", None),
            };
            runner.call(tool, arguments).await
        }
        // The modern HTTP binding wants 404 here, which also tells its clients that this is not an old SSE server.
        _ => return failure(if modern && http.is_some() { 404 } else { 200 }, id, METHOD_NOT_FOUND, format!("Method not found: {method}"), None),
    };
    let mut result = result;
    if modern {
        result["resultType"] = json!("complete");
        result["_meta"] = json!({ SERVER_KEY: server_info() });
    }
    Reply { status: 200, body: Some(json!({ "jsonrpc": "2.0", "id": id, "result": result })) }
}

fn check_headers(http: &HttpMeta, version: &str, method: &str, name: Option<&str>) -> Result<(), String> {
    match http.version.as_deref() {
        None => return Err("the MCP-Protocol-Version header is missing".into()),
        Some(header) if header != version => return Err(format!("MCP-Protocol-Version header value '{header}' does not match body value '{version}'")),
        Some(_) => {}
    }
    match http.method.as_deref() {
        None => return Err("the Mcp-Method header is missing".into()),
        Some(header) if header != method => return Err(format!("Mcp-Method header value '{header}' does not match body value '{method}'")),
        Some(_) => {}
    }
    if let Some(name) = name {
        match http.name.as_deref().map(decode_header) {
            None => return Err("the Mcp-Name header is missing".into()),
            Some(None) => return Err("the Mcp-Name header is not valid Base64".into()),
            Some(Some(header)) if header != name => return Err(format!("Mcp-Name header value '{header}' does not match body value '{name}'")),
            Some(Some(_)) => {}
        }
    }
    Ok(())
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// Answers every tool with its name and arguments.
    pub struct Echo;
    impl Runner for Echo {
        fn call<'a>(&'a self, tool: &'static tools::Tool, arguments: Value) -> Pin<Box<dyn Future<Output = Value> + Send + 'a>> {
            Box::pin(async move { tools::text_result(&json!({ "tool": tool.name, "arguments": arguments }).to_string(), false) })
        }
    }
    fn ask(message: Value, http: Option<&HttpMeta>) -> Reply {
        tokio::runtime::Builder::new_current_thread().build().unwrap().block_on(handle(message, http, &Echo))
    }
    fn body(reply: &Reply) -> &Value {
        reply.body.as_ref().expect("a body")
    }
    pub fn modern(id: u32, method: &str, mut params: Value) -> Value {
        params["_meta"] = json!({ VERSION_KEY: MODERN, CAPABILITIES_KEY: {}, "io.modelcontextprotocol/clientInfo": { "name": "test", "version": "1" } });
        json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })
    }
    fn headers(method: &str, name: Option<&str>) -> HttpMeta {
        HttpMeta { version: Some(MODERN.into()), method: Some(method.into()), name: name.map(Into::into) }
    }

    #[test]
    fn legacy_handshake_negotiates_the_version() {
        for (asked, answered) in [("2025-11-25", "2025-11-25"), ("2025-06-18", "2025-06-18"), ("2025-03-26", "2025-03-26"), ("2024-11-05", "2024-11-05"), ("1999-01-01", "2025-11-25"), (MODERN, "2025-11-25")] {
            let reply = ask(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": asked, "capabilities": {}, "clientInfo": { "name": "t", "version": "1" } } }), None);
            let result = &body(&reply)["result"];
            assert_eq!((reply.status, result["protocolVersion"].as_str()), (200, Some(answered)), "{asked}");
            assert!(result["capabilities"]["tools"].is_object() && result["serverInfo"]["name"].is_string() && result["instructions"].is_string());
            assert!(result.get("resultType").is_none(), "legacy results keep their shape");
        }
    }
    #[test]
    fn legacy_methods() {
        assert_eq!(body(&ask(json!({ "jsonrpc": "2.0", "id": "a", "method": "ping" }), None)), &json!({ "jsonrpc": "2.0", "id": "a", "result": {} }));
        let listed = ask(json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} }), Some(&HttpMeta { version: Some("2025-06-18".into()), ..HttpMeta::default() }));
        assert!(body(&listed)["result"]["tools"].as_array().unwrap().len() > 20);
        let called = ask(json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "read_file", "arguments": { "path": "a" } } }), None);
        let echoed = |reply: &Reply| serde_json::from_str::<Value>(body(reply)["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(echoed(&called), json!({ "tool": "read_file", "arguments": { "path": "a" } }));
        assert_eq!(body(&called)["result"]["isError"], false);
        // Without arguments the tool gets an empty object.
        let bare = ask(json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": { "name": "undo" } }), None);
        assert_eq!(echoed(&bare), json!({ "tool": "undo", "arguments": {} }));
    }
    #[test]
    fn notifications_and_stray_responses_get_no_body() {
        for message in [
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
            json!({ "jsonrpc": "2.0", "method": "notifications/cancelled", "params": { "requestId": 1 } }),
            json!({ "jsonrpc": "2.0", "id": null, "method": "anything" }),
            json!({ "jsonrpc": "2.0", "id": 9, "result": {} }),
        ] {
            assert_eq!(ask(message.clone(), None), Reply { status: 202, body: None }, "{message}");
        }
    }
    #[test]
    fn protocol_faults_are_json_rpc_errors() {
        let code = |message: Value, http: Option<&HttpMeta>| {
            let reply = ask(message, http);
            (reply.status, body(&reply)["error"]["code"].as_i64().unwrap(), body(&reply)["id"].clone())
        };
        assert_eq!(code(json!([{ "jsonrpc": "2.0", "id": 1, "method": "ping" }]), None), (400, -32600, Value::Null));
        assert_eq!(code(json!("hello"), None), (400, -32600, Value::Null));
        assert_eq!(code(json!({ "jsonrpc": "2.0", "id": 1 }), None), (400, -32600, json!(1)));
        assert_eq!(code(json!({ "jsonrpc": "1.0", "id": 1, "method": "ping" }), None), (400, -32600, json!(1)));
        assert_eq!(code(json!({ "jsonrpc": "2.0", "id": {}, "method": "ping" }), None), (400, -32600, Value::Null));
        assert_eq!(code(json!({ "jsonrpc": "2.0", "id": 1, "method": "ping", "params": [] }), None), (400, -32602, json!(1)));
        assert_eq!(code(json!({ "jsonrpc": "2.0", "id": 1, "method": "resources/list" }), None), (200, -32601, json!(1)));
        assert_eq!(code(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "format_disk" } }), None), (200, -32602, json!(1)));
        assert_eq!(code(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {} }), None), (200, -32602, json!(1)));
        assert_eq!(code(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "undo", "arguments": [] } }), None), (200, -32602, json!(1)));
        assert_eq!(code(json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" }), Some(&HttpMeta { version: Some("1999-01-01".into()), ..HttpMeta::default() })), (400, -32022, json!(1)));
        assert_eq!(parse_error("x").status, 400);
    }
    #[test]
    fn modern_requests_need_no_handshake() {
        let discovered = ask(modern(1, "server/discover", json!({})), Some(&headers("server/discover", None)));
        let result = &body(&discovered)["result"];
        assert_eq!(discovered.status, 200);
        assert_eq!(result["supportedVersions"][0], MODERN);
        assert_eq!((result["resultType"].as_str(), result["cacheScope"].as_str()), (Some("complete"), Some("public")));
        assert!(result["ttlMs"].is_number() && result["capabilities"]["tools"].is_object() && result["_meta"][SERVER_KEY]["name"].is_string());

        let listed = ask(modern(2, "tools/list", json!({})), Some(&headers("tools/list", None)));
        let result = &body(&listed)["result"];
        assert!(result["tools"].as_array().unwrap().len() > 20 && result["ttlMs"].is_number() && result["resultType"] == "complete");

        for http in [Some(headers("tools/call", Some("undo"))), Some(headers("tools/call", Some("=?base64?dW5kbw==?="))), None] {
            let called = ask(modern(3, "tools/call", json!({ "name": "undo", "arguments": {} })), http.as_ref());
            let result = &body(&called)["result"];
            assert_eq!((called.status, result["resultType"].as_str(), result["isError"].as_bool()), (200, Some("complete"), Some(false)));
            assert!(result["_meta"][SERVER_KEY].is_object());
        }
    }
    #[test]
    fn modern_requests_are_validated() {
        let code = |message: Value, http: Option<HttpMeta>| {
            let reply = ask(message, http.as_ref());
            (reply.status, body(&reply)["error"]["code"].as_i64().unwrap())
        };
        let call = || modern(1, "tools/call", json!({ "name": "undo" }));
        // Headers must repeat the body.
        assert_eq!(code(call(), Some(HttpMeta { version: None, ..headers("tools/call", Some("undo")) })), (400, -32020));
        assert_eq!(code(call(), Some(HttpMeta { version: Some("2025-11-25".into()), ..headers("tools/call", Some("undo")) })), (400, -32020));
        assert_eq!(code(call(), Some(headers("tools/list", Some("undo")))), (400, -32020));
        assert_eq!(code(call(), Some(HttpMeta { method: None, ..headers("tools/call", Some("undo")) })), (400, -32020));
        assert_eq!(code(call(), Some(headers("tools/call", Some("redo")))), (400, -32020));
        assert_eq!(code(call(), Some(headers("tools/call", None))), (400, -32020));
        assert_eq!(code(call(), Some(headers("tools/call", Some("=?base64?!!!?=")))), (400, -32020));
        // A modern header without the body field, and the reverse.
        assert_eq!(code(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }), Some(headers("tools/list", None))), (400, -32602));
        assert_eq!(code(json!({ "jsonrpc": "2.0", "id": 1, "method": "server/discover" }), None), (400, -32602));
        // Versions and required fields.
        let mut old = call();
        old["params"]["_meta"][VERSION_KEY] = json!("2031-01-01");
        let reply = ask(old.clone(), None);
        assert_eq!((reply.status, &body(&reply)["error"]["code"], &body(&reply)["error"]["data"]["requested"]), (400, &json!(-32022), &json!("2031-01-01")));
        assert_eq!(body(&reply)["error"]["data"]["supported"].as_array().unwrap().len(), 5);
        let mut bare = call();
        bare["params"]["_meta"].as_object_mut().unwrap().remove(CAPABILITIES_KEY);
        assert_eq!(code(bare, None), (400, -32602));
        // Methods of the other era.
        assert_eq!(code(modern(1, "ping", json!({})), Some(headers("ping", None))), (404, -32601));
        assert_eq!(code(modern(1, "initialize", json!({})), Some(headers("initialize", None))), (404, -32601));
        assert_eq!(code(modern(1, "ping", json!({})), None), (200, -32601));
        assert_eq!(code(modern(1, "tools/call", json!({ "name": "nope" })), Some(headers("tools/call", Some("nope")))), (200, -32602));
    }
}
