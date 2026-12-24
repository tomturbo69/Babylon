//! `babylonunity-studio --mcp-stdio` as an MCP client starts it: a subprocess with piped standard streams.
//! No editor runs here; the settings file is a temporary one, so the user's own is never touched.
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::time::{Duration, Instant};

struct Proxy {
    child: Child,
    stdin: Option<ChildStdin>,
    stdout: BufReader<ChildStdout>,
}
impl Proxy {
    fn start(config: &std::path::Path) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_babylonunity-studio"))
            .arg("--mcp-stdio")
            .env("STUDIO_MCP_CONFIG", config)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let (stdin, stdout) = (child.stdin.take(), BufReader::new(child.stdout.take().unwrap()));
        Self { child, stdin, stdout }
    }
    fn send(&mut self, message: &Value) {
        writeln!(self.stdin.as_mut().unwrap(), "{message}").unwrap();
    }
    fn read(&mut self) -> Value {
        let mut line = String::new();
        self.stdout.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap_or_else(|e| panic!("stdout must carry JSON messages only, got {line:?}: {e}"))
    }
    fn ask(&mut self, message: Value) -> Value {
        self.send(&message);
        self.read()
    }
    /// Closes standard input and returns what else was written before the process ended.
    fn finish(mut self) -> String {
        drop(self.stdin.take());
        let started = Instant::now();
        while self.child.try_wait().unwrap().is_none() {
            assert!(started.elapsed() < Duration::from_secs(10), "the process must end when its input closes");
            std::thread::sleep(Duration::from_millis(20));
        }
        let mut rest = String::new();
        self.stdout.read_to_string(&mut rest).unwrap();
        rest
    }
}
impl Drop for Proxy {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
}
fn text(result: &Value) -> &str {
    result["result"]["content"][0]["text"].as_str().unwrap_or_default()
}

#[test]
fn answers_the_protocol_without_an_editor() {
    let dir = tempfile::tempdir().unwrap();
    let config = dir.path().join("mcp.json");
    let mut proxy = Proxy::start(&config);

    let hello = proxy.ask(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "test", "version": "1" } } }));
    assert_eq!((&hello["id"], hello["result"]["protocolVersion"].as_str()), (&json!(1), Some("2025-06-18")));
    assert!(hello["result"]["instructions"].as_str().unwrap().contains("get_editor_state"));
    // Notifications get no answer: the next line on stdout belongs to the ping.
    proxy.send(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
    assert_eq!(proxy.ask(json!({ "jsonrpc": "2.0", "id": 2, "method": "ping" })), json!({ "jsonrpc": "2.0", "id": 2, "result": {} }));

    let tools = proxy.ask(json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/list" }));
    let names: Vec<&str> = tools["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(names.len(), 28);
    assert!(names.contains(&"create_entity") && names.contains(&"build_game"));

    // No settings file at all: the editor has never run.
    let lost = proxy.ask(json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": { "name": "get_editor_state", "arguments": {} } }));
    assert_eq!(lost["result"]["isError"], true, "{lost}");
    assert!(text(&lost).contains("Connect Claude"), "{lost}");
    assert!(!config.exists(), "the proxy never writes the settings");

    // Switched off.
    let token = "ab".repeat(32);
    let port = free_port();
    std::fs::write(&config, json!({ "enabled": false, "port": port, "token": token }).to_string()).unwrap();
    let off = proxy.ask(json!({ "jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": { "name": "undo" } }));
    assert!(off["result"]["isError"] == true && text(&off).contains("not reachable"), "{off}");

    // Switched on, but nothing listens on the port.
    std::fs::write(&config, json!({ "enabled": true, "port": port, "token": token }).to_string()).unwrap();
    let down = proxy.ask(json!({ "jsonrpc": "2.0", "id": "six", "method": "tools/call", "params": { "name": "list_files", "arguments": {} } }));
    assert_eq!((&down["id"], &down["result"]["isError"]), (&json!("six"), &json!(true)), "{down}");
    assert!(text(&down).contains("start the editor"), "{down}");

    // Something else owns the port.
    let other = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let other_port = other.local_addr().unwrap().port();
    let impostor = std::thread::spawn(move || {
        if let Ok((mut stream, _)) = other.accept() {
            let mut buffer = [0u8; 4096];
            let _ = stream.read(&mut buffer);
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello");
        }
    });
    std::fs::write(&config, json!({ "enabled": true, "port": other_port, "token": token }).to_string()).unwrap();
    let wrong = proxy.ask(json!({ "jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": { "name": "undo" } }));
    assert!(wrong["result"]["isError"] == true && text(&wrong).contains("not as BabylonUnity Studio"), "{wrong}");
    impostor.join().unwrap();

    // Protocol faults are JSON-RPC errors.
    let unknown = proxy.ask(json!({ "jsonrpc": "2.0", "id": 8, "method": "tools/call", "params": { "name": "format_disk" } }));
    assert_eq!(unknown["error"]["code"], -32602);
    assert_eq!(proxy.ask(json!({ "jsonrpc": "2.0", "id": 9, "method": "resources/list" }))["error"]["code"], -32601);
    writeln!(proxy.stdin.as_mut().unwrap(), "this is not json").unwrap();
    assert_eq!(proxy.read()["error"]["code"], -32700);
    writeln!(proxy.stdin.as_mut().unwrap()).unwrap(); // a blank line is ignored

    assert_eq!(proxy.finish(), "", "nothing but the answers was written");
}

#[test]
fn answers_a_modern_client() {
    let dir = tempfile::tempdir().unwrap();
    let mut proxy = Proxy::start(&dir.path().join("mcp.json"));
    let meta = json!({ "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} });

    let found = proxy.ask(json!({ "jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": { "_meta": meta } }));
    assert_eq!(found["result"]["supportedVersions"], json!(["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]));
    assert_eq!(found["result"]["resultType"], "complete");
    let tools = proxy.ask(json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": { "_meta": meta } }));
    assert_eq!(tools["result"]["tools"].as_array().unwrap().len(), 28);
    let call = proxy.ask(json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "save_all", "arguments": {}, "_meta": meta } }));
    assert_eq!((&call["result"]["isError"], &call["result"]["resultType"]), (&json!(true), &json!("complete")), "{call}");
    // A version from the future is refused with the list of known ones, so the client can fall back.
    let future = proxy.ask(json!({ "jsonrpc": "2.0", "id": 4, "method": "server/discover", "params": { "_meta": { "io.modelcontextprotocol/protocolVersion": "2031-01-01", "io.modelcontextprotocol/clientCapabilities": {} } } }));
    assert_eq!((&future["error"]["code"], &future["error"]["data"]["supported"][0]), (&json!(-32022), &json!("2026-07-28")));
    assert_eq!(proxy.finish(), "");
}

#[test]
fn a_relative_settings_path_is_refused_not_guessed() {
    let mut proxy = Proxy::start(std::path::Path::new("relative/mcp.json"));
    let answer = proxy.ask(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "undo" } }));
    assert!(answer["result"]["isError"] == true && text(&answer).contains("STUDIO_MCP_CONFIG"), "{answer}");
    assert_eq!(proxy.finish(), "");
}
