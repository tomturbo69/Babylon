//! The MCP endpoint of the running editor: Streamable HTTP on the loopback interface, one JSON answer per POST.
use super::protocol::{self, HttpMeta, Reply, Runner};
use crate::error::{AppError, AppResult};
use bytes::Bytes;
use http_body_util::{BodyExt, Full, LengthLimitError, Limited};
use hyper::header::{self, HeaderName, HeaderValue};
use hyper::{body::Incoming, http::request::Parts, service::service_fn, Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde_json::{json, Value};
use std::convert::Infallible;
use std::sync::{mpsc, Arc};
use std::time::Duration;
use tokio::sync::oneshot;
use tokio::task::JoinSet;

pub const ENDPOINT: &str = "/mcp";
pub const MAX_BODY: usize = 16 * 1024 * 1024;

pub fn url(port: u16) -> String {
    format!("http://127.0.0.1:{port}{ENDPOINT}")
}

pub struct Server {
    stop: Option<oneshot::Sender<()>>,
    stopped: mpsc::Receiver<()>,
}
impl Drop for Server {
    /// Returns once the port is closed and live connections are cut.
    fn drop(&mut self) {
        drop(self.stop.take());
        let _ = self.stopped.recv_timeout(Duration::from_secs(2));
    }
}

struct Shared {
    port: u16,
    token: String,
    runner: Arc<dyn Runner>,
}

impl Server {
    pub fn start(port: u16, token: &str, runner: Arc<dyn Runner>) -> AppResult<Self> {
        let listener = std::net::TcpListener::bind(("127.0.0.1", port)).map_err(|e| match e.kind() {
            std::io::ErrorKind::AddrInUse => AppError::new("io", format!("Port {port} is already in use, perhaps by another BabylonUnity Studio. Choose another port.")),
            _ => AppError::new("io", format!("Could not open port {port}: {e}")),
        })?;
        listener.set_nonblocking(true)?;
        let shared = Arc::new(Shared { port, token: token.to_string(), runner });
        let (stop, stop_signal) = oneshot::channel();
        let (done, stopped) = mpsc::channel();
        tauri::async_runtime::spawn(async move {
            if let Ok(listener) = tokio::net::TcpListener::from_std(listener) {
                run(listener, shared, stop_signal).await;
            }
            let _ = done.send(());
        });
        Ok(Self { stop: Some(stop), stopped })
    }
}

async fn run(listener: tokio::net::TcpListener, shared: Arc<Shared>, mut stop: oneshot::Receiver<()>) {
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            _ = &mut stop => break,
            Some(_) = connections.join_next() => {}
            accepted = listener.accept() => match accepted {
                Ok((stream, _)) => {
                    let shared = shared.clone();
                    connections.spawn(async move {
                        let service = service_fn(move |request| {
                            let shared = shared.clone();
                            async move { Ok::<_, Infallible>(answer(request, &shared).await) }
                        });
                        // The timer drops clients that connect and never finish sending a request.
                        let _ = hyper::server::conn::http1::Builder::new()
                            .timer(TokioTimer::new())
                            .header_read_timeout(Duration::from_secs(30))
                            .serve_connection(TokioIo::new(stream), service)
                            .await;
                    });
                }
                // Out of handles or similar: wait instead of spinning.
                Err(_) => tokio::time::sleep(Duration::from_millis(50)).await,
            },
        }
    }
    drop(listener);
    // Cuts calls that are still running; their clients see the connection close.
    connections.shutdown().await;
}

fn respond(status: StatusCode, body: Option<&Value>) -> Response<Full<Bytes>> {
    let mut response = Response::new(Full::new(body.map(|b| Bytes::from(b.to_string())).unwrap_or_default()));
    *response.status_mut() = status;
    if body.is_some() {
        response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
    }
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}
/// A refusal that says why, for whoever reads the client's log. Not a JSON-RPC reply to any request.
fn refuse(status: StatusCode, message: &str) -> Response<Full<Bytes>> {
    respond(status, Some(&json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32600, "message": message } })))
}

/// Compares without stopping at the first difference, so timing does not reveal how much of a guess was right.
fn same_secret(given: &[u8], expected: &[u8]) -> bool {
    given.len() == expected.len() && given.iter().zip(expected).fold(0u8, |diff, (a, b)| diff | (a ^ b)) == 0
}

/// Closing a connection with unread data resets it, and the client may lose the refusal it was just sent. So what is
/// left of a small body is read and thrown away, but a stranger gets neither much time nor much traffic out of it.
async fn discard(body: Incoming) {
    let _ = tokio::time::timeout(Duration::from_secs(1), Limited::new(body, 64 * 1024).collect()).await;
}

async fn answer(request: Request<Incoming>, shared: &Shared) -> Response<Full<Bytes>> {
    let (head, body) = request.into_parts();
    if let Some(refusal) = refusal(&head, shared) {
        discard(body).await;
        return refusal;
    }
    let field = |name: &'static str| head.headers.get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
    let meta = HttpMeta { version: field("mcp-protocol-version"), method: field("mcp-method"), name: field("mcp-name") };
    let body = match Limited::new(body, MAX_BODY).collect().await {
        Ok(body) => body.to_bytes(),
        Err(e) if e.downcast_ref::<LengthLimitError>().is_some() => return too_large(),
        Err(_) => return refuse(StatusCode::BAD_REQUEST, "The request body could not be read."),
    };
    let Reply { status, body } = match serde_json::from_slice::<Value>(&body) {
        Ok(message) => protocol::handle(message, Some(&meta), &*shared.runner).await,
        Err(e) => protocol::parse_error(e),
    };
    respond(StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR), body.as_ref())
}

fn too_large() -> Response<Full<Bytes>> {
    refuse(StatusCode::PAYLOAD_TOO_LARGE, "The message is larger than 16 MB.")
}

/// Why a request is turned away, if its head alone says so.
fn refusal(request: &Parts, shared: &Shared) -> Option<Response<Full<Bytes>>> {
    let field = |name: HeaderName| request.headers.get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
    let local = |value: &str, prefix: &str| [format!("{prefix}127.0.0.1:{}", shared.port), format!("{prefix}localhost:{}", shared.port)].iter().any(|allowed| allowed == value);
    // Both checks stop web pages: one that rebinds its own host name to this address, and one that posts across origins.
    if !field(header::HOST).is_some_and(|host| local(&host, "")) {
        return Some(refuse(StatusCode::FORBIDDEN, "This server only answers to its loopback address."));
    }
    if request.headers.contains_key(header::ORIGIN) && !field(header::ORIGIN).is_some_and(|origin| local(&origin, "http://")) {
        return Some(refuse(StatusCode::FORBIDDEN, "Requests from web pages are not accepted."));
    }
    let presented = field(header::AUTHORIZATION).and_then(|v| v.strip_prefix("Bearer ").map(|t| t.trim().to_string()));
    if !presented.is_some_and(|token| same_secret(token.as_bytes(), shared.token.as_bytes())) {
        let mut response = refuse(StatusCode::UNAUTHORIZED, "Missing or wrong token. Copy the current setup from Help > Connect Claude (MCP) in the editor.");
        response.headers_mut().insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
        return Some(response);
    }
    if request.uri.path() != ENDPOINT {
        return Some(refuse(StatusCode::NOT_FOUND, "The MCP endpoint is /mcp."));
    }
    if request.method != Method::POST {
        // No stream is offered for GET, and there are no sessions to DELETE.
        let mut response = refuse(StatusCode::METHOD_NOT_ALLOWED, "Send JSON-RPC messages with POST.");
        response.headers_mut().insert(header::ALLOW, HeaderValue::from_static("POST"));
        return Some(response);
    }
    if !field(header::CONTENT_TYPE).is_some_and(|t| t.split(';').next().is_some_and(|t| t.trim().eq_ignore_ascii_case("application/json"))) {
        return Some(refuse(StatusCode::UNSUPPORTED_MEDIA_TYPE, "Content-Type must be application/json."));
    }
    if field(header::CONTENT_LENGTH).and_then(|l| l.parse::<usize>().ok()).is_some_and(|l| l > MAX_BODY) {
        return Some(too_large());
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::protocol::tests::{modern, Echo};
    use std::io::{Read, Write};
    use std::net::TcpStream;

    const TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn free_port() -> u16 {
        std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
    }
    struct Running {
        _server: Server,
        port: u16,
    }
    fn start() -> Running {
        // Another test may take the port between finding and using it.
        (0..20).find_map(|_| {
            let port = free_port();
            Server::start(port, TOKEN, Arc::new(Echo)).ok().map(|server| Running { _server: server, port })
        })
        .expect("a free port")
    }
    /// Status, lower-cased headers, body.
    fn raw(port: u16, head: &str, body: &[u8]) -> (u16, String, String) {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        stream.write_all(head.as_bytes()).unwrap();
        // The server may answer and hang up before a large body has been sent.
        let _ = stream.write_all(body);
        let mut out = vec![];
        let _ = stream.read_to_end(&mut out);
        let text = String::from_utf8_lossy(&out).into_owned();
        let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
        (head.split(' ').nth(1).and_then(|s| s.parse().ok()).unwrap_or(0), head.to_lowercase(), body.to_string())
    }
    fn post_with(port: u16, extra: &str, body: &str) -> (u16, String, Value) {
        let head = format!("POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\n{extra}\r\n", body.len());
        let (status, headers, text) = raw(port, &head, body.as_bytes());
        (status, headers, serde_json::from_str(&text).unwrap_or(Value::Null))
    }
    fn post(port: u16, body: &Value) -> (u16, Value) {
        let (status, _, answer) = post_with(port, &format!("Authorization: Bearer {TOKEN}\r\n"), &body.to_string());
        (status, answer)
    }

    #[test]
    fn a_legacy_client_can_list_and_call() {
        let server = start();
        let (status, answer) = post(server.port, &json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "t", "version": "1" } } }));
        assert_eq!((status, answer["result"]["protocolVersion"].as_str()), (200, Some("2025-06-18")));
        let (status, _, body) = post_with(server.port, &format!("Authorization: Bearer {TOKEN}\r\nMCP-Protocol-Version: 2025-06-18\r\n"), r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);
        assert_eq!((status, body), (202, Value::Null));
        let (_, answer) = post(server.port, &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }));
        assert!(answer["result"]["tools"].as_array().unwrap().iter().any(|t| t["name"] == "screenshot"));
        let (status, answer) = post(server.port, &json!({ "jsonrpc": "2.0", "id": "c", "method": "tools/call", "params": { "name": "get_scene", "arguments": { "detail": "full" } } }));
        assert_eq!((status, &answer["id"], answer["result"]["isError"].as_bool()), (200, &json!("c"), Some(false)));
        assert!(answer["result"]["content"][0]["text"].as_str().unwrap().contains("\"detail\":\"full\""));
        let (status, answer) = post(server.port, &json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "rm_rf" } }));
        assert_eq!((status, &answer["error"]["code"]), (200, &json!(-32602)));
        let (status, answer) = post(server.port, &json!({ "jsonrpc": "2.0", "id": 4, "method": "prompts/list" }));
        assert_eq!((status, &answer["error"]["code"]), (200, &json!(-32601)));
    }
    #[test]
    fn a_modern_client_needs_matching_headers() {
        let server = start();
        let send = |extra: &str, message: Value| {
            let (status, headers, answer) = post_with(server.port, &format!("Authorization: Bearer {TOKEN}\r\n{extra}"), &message.to_string());
            assert!(headers.contains("content-type: application/json"), "{headers}");
            (status, answer)
        };
        let (status, answer) = send("MCP-Protocol-Version: 2026-07-28\r\nMcp-Method: server/discover\r\n", modern(1, "server/discover", json!({})));
        assert_eq!((status, answer["result"]["supportedVersions"][0].as_str()), (200, Some("2026-07-28")));
        // Header names are case-insensitive.
        let (status, answer) = send("mcp-protocol-version: 2026-07-28\r\nMCP-METHOD: tools/call\r\nmcp-name: undo\r\n", modern(2, "tools/call", json!({ "name": "undo", "arguments": {} })));
        assert_eq!((status, answer["result"]["resultType"].as_str()), (200, Some("complete")));
        let (status, answer) = send("MCP-Protocol-Version: 2026-07-28\r\nMcp-Method: tools/call\r\nMcp-Name: redo\r\n", modern(3, "tools/call", json!({ "name": "undo" })));
        assert_eq!((status, &answer["error"]["code"]), (400, &json!(-32020)));
        let (status, answer) = send("", modern(4, "tools/list", json!({})));
        assert_eq!((status, &answer["error"]["code"]), (400, &json!(-32020)));
        let (status, answer) = send("MCP-Protocol-Version: 2026-07-28\r\nMcp-Method: ping\r\n", modern(5, "ping", json!({})));
        assert_eq!((status, &answer["error"]["code"]), (404, &json!(-32601)));
        let (status, answer) = send("MCP-Protocol-Version: 2031-01-01\r\nMcp-Method: tools/list\r\n", json!({ "jsonrpc": "2.0", "id": 6, "method": "tools/list" }));
        assert_eq!((status, &answer["error"]["code"]), (400, &json!(-32022)));
    }
    #[test]
    fn strangers_are_turned_away() {
        let server = start();
        let port = server.port;
        let ping = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
        let status = |extra: &str| post_with(port, extra, ping).0;
        let good = format!("Authorization: Bearer {TOKEN}\r\n");
        assert_eq!(status(&good), 200);
        // No token, a wrong one, one of another length, another scheme.
        assert_eq!(status(""), 401);
        assert_eq!(status(&format!("Authorization: Bearer {}\r\n", TOKEN.replace('0', "1"))), 401);
        assert_eq!(status(&format!("Authorization: Bearer {}\r\n", &TOKEN[..63])), 401);
        assert_eq!(status(&format!("Authorization: Bearer {TOKEN}0\r\n")), 401);
        assert_eq!(status(&format!("Authorization: Basic {TOKEN}\r\n")), 401);
        assert!(post_with(port, "", ping).1.contains("www-authenticate: bearer"));
        // A web page, even one that somehow knows the token.
        for origin in ["https://evil.example", "http://evil.example", "null", &format!("http://127.0.0.1:{}", port.wrapping_add(1)), "http://127.0.0.1", &format!("https://127.0.0.1:{port}"), ""] {
            assert_eq!(status(&format!("{good}Origin: {origin}\r\n")), 403, "{origin}");
        }
        assert_eq!(status(&format!("{good}Origin: http://127.0.0.1:{port}\r\n")), 200);
        assert_eq!(status(&format!("{good}Origin: http://localhost:{port}\r\n")), 200);
        // A host name that was rebound to this address.
        for host in ["evil.example", &format!("evil.example:{port}"), "127.0.0.1", &format!("127.0.0.1:{}", port.wrapping_add(1))] {
            let head = format!("POST /mcp HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\nContent-Type: application/json\r\n{good}Content-Length: {}\r\n\r\n", ping.len());
            assert_eq!(raw(port, &head, ping.as_bytes()).0, 403, "{host}");
        }
        let head = format!("POST /mcp HTTP/1.1\r\nHost: localhost:{port}\r\nConnection: close\r\nContent-Type: application/json\r\n{good}Content-Length: {}\r\n\r\n", ping.len());
        assert_eq!(raw(port, &head, ping.as_bytes()).0, 200);
    }
    #[test]
    fn a_refusal_arrives_even_if_the_body_comes_late() {
        let server = start();
        let port = server.port;
        for _ in 0..20 {
            let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
            stream.write_all(format!("POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\nContent-Length: 2\r\n\r\n").as_bytes()).unwrap();
            std::thread::sleep(Duration::from_millis(20));
            let _ = stream.write_all(b"{}");
            std::thread::sleep(Duration::from_millis(5));
            let mut out = vec![];
            let _ = stream.read_to_end(&mut out);
            assert!(out.starts_with(b"HTTP/1.1 401"), "{}", String::from_utf8_lossy(&out));
        }
    }
    #[test]
    fn only_json_posts_to_the_endpoint() {
        let server = start();
        let port = server.port;
        let auth = format!("Host: 127.0.0.1:{port}\r\nConnection: close\r\nAuthorization: Bearer {TOKEN}\r\n");
        for method in ["GET", "DELETE", "PUT", "OPTIONS"] {
            let (status, headers, _) = raw(port, &format!("{method} /mcp HTTP/1.1\r\n{auth}\r\n"), b"");
            assert_eq!(status, 405, "{method}");
            assert!(headers.contains("allow: post") && !headers.contains("access-control"), "{headers}");
        }
        for path in ["/", "/mcp/", "/sse", "/mcp/../x"] {
            assert_eq!(raw(port, &format!("POST {path} HTTP/1.1\r\n{auth}Content-Type: application/json\r\nContent-Length: 2\r\n\r\n"), b"{}").0, 404, "{path}");
        }
        assert_eq!(raw(port, &format!("POST /mcp?x=1 HTTP/1.1\r\n{auth}Content-Type: application/json; charset=utf-8\r\nContent-Length: 2\r\n\r\n"), b"{}").0, 400);
        // A form post is what a web page can send without asking first.
        for kind in ["Content-Type: text/plain\r\n", "Content-Type: application/x-www-form-urlencoded\r\n", ""] {
            assert_eq!(raw(port, &format!("POST /mcp HTTP/1.1\r\n{auth}{kind}Content-Length: 2\r\n\r\n"), b"{}").0, 415, "{kind}");
        }
        let (status, _, answer) = post_with(port, &format!("Authorization: Bearer {TOKEN}\r\n"), "{ not json");
        assert_eq!((status, &answer["error"]["code"], &answer["id"]), (400, &json!(-32700), &Value::Null));
        let (status, _, answer) = post_with(port, &format!("Authorization: Bearer {TOKEN}\r\n"), r#"[{"jsonrpc":"2.0","id":1,"method":"ping"}]"#);
        assert_eq!((status, &answer["error"]["code"]), (400, &json!(-32600)));
    }
    #[test]
    fn oversized_bodies_are_refused() {
        let server = start();
        let port = server.port;
        let head = |length: &str| format!("POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\nContent-Type: application/json\r\nAuthorization: Bearer {TOKEN}\r\n{length}\r\n");
        // Announced: refused before anything is read.
        assert_eq!(raw(port, &head(&format!("Content-Length: {}\r\n", MAX_BODY + 1)), b"").0, 413);
        // Not announced: refused once the limit is passed.
        let mut chunked = Vec::new();
        let piece = vec![b' '; 1024 * 1024];
        for _ in 0..17 {
            chunked.extend_from_slice(format!("{:x}\r\n", piece.len()).as_bytes());
            chunked.extend_from_slice(&piece);
            chunked.extend_from_slice(b"\r\n");
        }
        chunked.extend_from_slice(b"0\r\n\r\n");
        assert_eq!(raw(port, &head("Transfer-Encoding: chunked\r\n"), &chunked).0, 413);
        // Just under the limit is read in full.
        let big = format!(r#"{{"jsonrpc":"2.0","id":1,"method":"ping","params":{{"pad":"{}"}}}}"#, "x".repeat(MAX_BODY - 200)).into_bytes();
        assert!(big.len() > MAX_BODY - 200 && big.len() <= MAX_BODY);
        let (status, _, answer) = raw(port, &head(&format!("Content-Length: {}\r\n", big.len())), &big);
        assert_eq!((status, answer.as_str()), (200, r#"{"jsonrpc":"2.0","id":1,"result":{}}"#));
    }
    #[test]
    fn a_busy_port_is_an_error_and_stopping_frees_it() {
        let server = start();
        let port = server.port;
        let error = Server::start(port, TOKEN, Arc::new(Echo)).err().expect("the port is taken");
        assert!(error.message.contains(&format!("Port {port} is already in use")), "{}", error.message);
        drop(server);
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err(), "closed");
        let _again = Server::start(port, TOKEN, Arc::new(Echo)).unwrap();
        assert_eq!(post(port, &json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" })).0, 200);
        assert_eq!(url(port), format!("http://127.0.0.1:{port}/mcp"));
    }
}
