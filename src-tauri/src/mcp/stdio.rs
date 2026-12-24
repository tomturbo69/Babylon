//! `babylonunity-studio --mcp-stdio`: the MCP server that Claude Desktop and `claude mcp add` start as a subprocess.
//!
//! It opens no window. It answers the protocol itself and hands tool calls to the running editor over HTTP, reading
//! the port and token from `mcp.json` at each call, so the user never copies a token and may start the editor later.
use super::config::{self, Config};
use super::protocol::{self, Runner, MODERN};
use super::{server, tools};
use serde_json::{json, Value};
use std::future::Future;
use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const NOT_RUNNING: &str = "BabylonUnity Studio is not reachable. Ask the user to start the editor, open a project and switch on Help > Connect Claude (MCP), then try again.";

struct Forward {
    config: Result<PathBuf, String>,
    client: reqwest::Client,
}

impl Forward {
    async fn send(&self, tool: &'static tools::Tool, arguments: Value) -> Result<Value, String> {
        let file = self.config.as_ref().map_err(Clone::clone)?;
        let Some(Config { enabled: true, port, token }) = config::load(file) else {
            return Err(NOT_RUNNING.into());
        };
        let request = json!({
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": {
                "name": tool.name, "arguments": arguments,
                "_meta": {
                    "io.modelcontextprotocol/protocolVersion": MODERN,
                    "io.modelcontextprotocol/clientCapabilities": {},
                    "io.modelcontextprotocol/clientInfo": { "name": "babylonunity-studio-stdio", "version": env!("CARGO_PKG_VERSION") },
                },
            },
        });
        let response = self
            .client
            .post(server::url(port))
            .bearer_auth(token)
            .header("Accept", "application/json, text/event-stream")
            .header("MCP-Protocol-Version", MODERN)
            .header("Mcp-Method", "tools/call")
            .header("Mcp-Name", tool.name)
            .json(&request)
            .send()
            .await
            .map_err(|e| if e.is_timeout() { "The editor took too long to answer.".to_string() } else { NOT_RUNNING.to_string() })?;
        let status = response.status();
        let answer: Value = response.json().await.map_err(|_| format!("Port {port} answered, but not as BabylonUnity Studio (HTTP {status}). Another program may be using the port; choose another one in Help > Connect Claude (MCP)."))?;
        match (answer.get("result"), answer["error"]["message"].as_str()) {
            (Some(result), _) if result.get("content").is_some() => Ok(result.clone()),
            (_, Some(message)) => Err(format!("The editor refused the call: {message}")),
            _ => Err(format!("The editor sent an unexpected answer (HTTP {status}).")),
        }
    }
}
impl Runner for Forward {
    fn call<'a>(&'a self, tool: &'static tools::Tool, arguments: Value) -> Pin<Box<dyn Future<Output = Value> + Send + 'a>> {
        Box::pin(async move {
            match self.send(tool, arguments).await {
                // Only the content matters; the outer reply gets this era's own fields.
                Ok(result) => json!({ "content": result["content"], "isError": result["isError"] == true }),
                Err(message) => tools::text_result(&message, true),
            }
        })
    }
}

/// Runs until standard input closes. Standard output carries protocol messages and nothing else.
pub fn run() {
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread().enable_all().build() else { return };
    // Builds take a while; everything else answers within the editor's own minute.
    let client = reqwest::Client::builder().no_proxy().connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(900)).build();
    let Ok(client) = client else { return };
    let forward = Arc::new(Forward { config: config::path().map_err(|e| e.message), client });
    let (lines, mut incoming) = tokio::sync::mpsc::unbounded_channel::<String>();
    // Reading blocks, so it has a thread of its own; the channel closes at end of input.
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            if lines.send(line).is_err() {
                break;
            }
        }
    });
    let out = Arc::new(Mutex::new(std::io::stdout()));
    runtime.block_on(async move {
        let mut calls = tokio::task::JoinSet::new();
        while let Some(line) = incoming.recv().await {
            if line.trim().is_empty() {
                continue;
            }
            let (forward, out) = (forward.clone(), out.clone());
            // Each message is answered on its own, so a slow build does not hold up the others.
            calls.spawn(async move {
                let reply = match serde_json::from_str::<Value>(&line) {
                    Ok(message) => protocol::handle(message, None, &*forward).await,
                    Err(e) => protocol::parse_error(e),
                };
                if let Some(body) = reply.body {
                    let mut out = out.lock().unwrap_or_else(|e| e.into_inner());
                    // One message per line; `to_string` never writes a line break.
                    let _ = writeln!(out, "{body}").and_then(|()| out.flush());
                }
            });
        }
        // Input has closed: finish what is running, then leave.
        while calls.join_next().await.is_some() {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::protocol::tests::Echo;

    /// The proxy's request passes every check of the real server, and the tool's result comes back.
    #[test]
    fn calls_reach_a_running_editor() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("mcp.json");
        let token = "c0".repeat(32);
        let (port, _server) = (0..20)
            .find_map(|_| {
                let port = std::net::TcpListener::bind("127.0.0.1:0").ok()?.local_addr().ok()?.port();
                server::Server::start(port, &token, Arc::new(Echo)).ok().map(|server| (port, server))
            })
            .expect("a free port");
        config::save(&file, &Config { enabled: true, port, token: token.clone() }).unwrap();
        let forward = Forward { config: Ok(file.clone()), client: reqwest::Client::builder().no_proxy().build().unwrap() };
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let tool = tools::find("get_entities").unwrap();

        let result = runtime.block_on(forward.call(tool, json!({ "ids": ["a"] })));
        assert_eq!(result["isError"], false, "{result}");
        let echoed: Value = serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(echoed, json!({ "tool": "get_entities", "arguments": { "ids": ["a"] } }));
        assert!(result.get("resultType").is_none() && result.get("_meta").is_none(), "the outer reply adds its own era's fields");

        // A token that the editor has replaced since: the file is read again at each call, so only a stale file fails.
        config::save(&file, &Config { enabled: true, port, token: "d1".repeat(32) }).unwrap();
        let refused = runtime.block_on(forward.call(tool, json!({ "ids": ["a"] })));
        assert!(refused["isError"] == true && refused["content"][0]["text"].as_str().unwrap().contains("refused the call"), "{refused}");
    }
}
