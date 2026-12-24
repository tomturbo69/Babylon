//! Loopback-only static server for trying out a web build in a real browser.
//! Every connection is its own task, so a client that stops reading holds up nobody else.
use crate::error::{AppError, AppResult};
use crate::http::{accepts, decode_path, mime, parse_range, Range};
use bytes::{Bytes, BytesMut};
use http_body::{Body, Frame, SizeHint};
use hyper::header::{self, HeaderName, HeaderValue};
use hyper::{body::Incoming, service::service_fn, Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::convert::Infallible;
use std::fs::File;
use std::io::{self, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{mpsc, Arc};
use std::task::{ready, Context, Poll};
use std::time::Duration;
use tokio::io::AsyncRead;
use tokio::sync::oneshot;
use tokio::task::JoinSet;

const CHUNK: usize = 64 * 1024;

pub struct Preview {
    pub url: String,
    stop: Option<oneshot::Sender<()>>,
    stopped: mpsc::Receiver<()>,
}
impl Drop for Preview {
    /// Returns once the port is closed and live connections are cut.
    fn drop(&mut self) {
        drop(self.stop.take());
        let _ = self.stopped.recv_timeout(Duration::from_secs(2));
    }
}

impl Preview {
    pub fn start(dir: &Path) -> AppResult<Self> {
        let root: Arc<Path> = dir.canonicalize()?.into();
        if !root.join("index.html").is_file() {
            return Err(AppError::input("This folder is not a web build (it has no index.html)."));
        }
        let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        let (stop, stop_signal) = oneshot::channel();
        let (done, stopped) = mpsc::channel();
        tauri::async_runtime::spawn(async move {
            if let Ok(listener) = tokio::net::TcpListener::from_std(listener) {
                run(listener, root, port, stop_signal).await;
            }
            let _ = done.send(());
        });
        Ok(Self { url: format!("http://127.0.0.1:{port}/"), stop: Some(stop), stopped })
    }
}

async fn run(listener: tokio::net::TcpListener, root: Arc<Path>, port: u16, mut stop: oneshot::Receiver<()>) {
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            _ = &mut stop => break,
            Some(_) = connections.join_next() => {}
            accepted = listener.accept() => match accepted {
                Ok((stream, _)) => {
                    let root = root.clone();
                    connections.spawn(async move {
                        let service = service_fn(move |request| {
                            let root = root.clone();
                            async move { Ok::<_, Infallible>(answer(request, root, port).await) }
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
    connections.shutdown().await;
}

/// Streams `remaining` bytes of a file, reading only as fast as the client accepts them.
#[derive(Default)]
struct FileBody {
    file: Option<tokio::fs::File>,
    remaining: u64,
    buffer: BytesMut,
}
impl Body for FileBody {
    type Data = Bytes;
    type Error = io::Error;

    fn poll_frame(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<io::Result<Frame<Bytes>>>> {
        let this = &mut *self;
        let Some(file) = this.file.as_mut().filter(|_| this.remaining > 0) else { return Poll::Ready(None) };
        this.buffer.resize(this.remaining.min(CHUNK as u64) as usize, 0);
        let mut read = tokio::io::ReadBuf::new(&mut this.buffer);
        ready!(Pin::new(file).poll_read(cx, &mut read))?;
        let count = read.filled().len();
        if count == 0 {
            // Shrunk by a rebuild after its length was announced: abort rather than send a short body.
            return Poll::Ready(Some(Err(io::ErrorKind::UnexpectedEof.into())));
        }
        this.remaining -= count as u64;
        Poll::Ready(Some(Ok(Frame::data(this.buffer.split_to(count).freeze()))))
    }
    fn is_end_stream(&self) -> bool {
        self.remaining == 0
    }
    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.remaining)
    }
}

fn empty(status: StatusCode) -> Response<FileBody> {
    let mut response = Response::new(FileBody::default());
    *response.status_mut() = status;
    response
}

/// The file for a URL path, if it is really inside `root`.
fn locate(root: &Path, url_path: &str) -> Option<(PathBuf, String)> {
    let mut path = decode_path(url_path)?;
    if root.join(&path).is_dir() {
        path = if path.is_empty() { "index.html".into() } else { format!("{path}/index.html") };
    }
    let file = root.join(&path).canonicalize().ok()?;
    (file.starts_with(root) && file.is_file()).then_some((file, path))
}

async fn answer(request: Request<Incoming>, root: Arc<Path>, port: u16) -> Response<FileBody> {
    let field = |name: HeaderName| request.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
    // Blocks DNS rebinding: another site cannot read this server through its own host name.
    if !field(header::HOST).is_some_and(|h| h == format!("127.0.0.1:{port}") || h == format!("localhost:{port}")) {
        return empty(StatusCode::FORBIDDEN);
    }
    if !matches!(*request.method(), Method::GET | Method::HEAD) {
        return empty(StatusCode::METHOD_NOT_ALLOWED);
    }
    let (path, range, accept) = (request.uri().path().to_string(), field(header::RANGE), field(header::ACCEPT_ENCODING));
    match tokio::task::spawn_blocking(move || open(&root, &path, range.as_deref(), accept.as_deref())).await {
        Ok(Ok(response)) => response,
        _ => empty(StatusCode::INTERNAL_SERVER_ERROR),
    }
}

fn open(root: &Path, url_path: &str, range: Option<&str>, accept: Option<&str>) -> io::Result<Response<FileBody>> {
    let Some((path, name)) = locate(root, url_path) else { return Ok(empty(StatusCode::NOT_FOUND)) };
    let value = |text: String| HeaderValue::try_from(text).map_err(io::Error::other);
    let mut response = empty(StatusCode::OK);
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, value(mime(&name))?);
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert(header::VARY, HeaderValue::from_static("Accept-Encoding"));

    if range.is_none() {
        for (encoding, suffix) in [("br", ".br"), ("gzip", ".gz")] {
            let mut packed = path.clone().into_os_string();
            packed.push(suffix);
            let packed = Path::new(&packed);
            if accepts(accept, encoding) && packed.is_file() {
                headers.insert(header::CONTENT_ENCODING, HeaderValue::from_static(encoding));
                let file = File::open(packed)?;
                let remaining = file.metadata()?.len();
                *response.body_mut() = FileBody { file: Some(file.into()), remaining, ..Default::default() };
                return Ok(response);
            }
        }
    }
    let mut file = File::open(&path)?;
    let len = file.metadata()?.len();
    headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    let (status, remaining) = match parse_range(range, len) {
        Range::Full => (StatusCode::OK, len),
        Range::Part(first, last) => {
            headers.insert(header::CONTENT_RANGE, value(format!("bytes {first}-{last}/{len}"))?);
            file.seek(SeekFrom::Start(first))?;
            (StatusCode::PARTIAL_CONTENT, last - first + 1)
        }
        Range::Unsatisfiable => {
            headers.insert(header::CONTENT_RANGE, value(format!("bytes */{len}"))?);
            (StatusCode::RANGE_NOT_SATISFIABLE, 0)
        }
    };
    *response.status_mut() = status;
    *response.body_mut() = FileBody { file: Some(file.into()), remaining, ..Default::default() };
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::time::Instant;

    fn host(url: &str) -> &str {
        url.trim_start_matches("http://").trim_end_matches('/')
    }
    fn send(url: &str, request: &str, extra: &str) -> TcpStream {
        let mut stream = TcpStream::connect(host(url)).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        write!(stream, "{request} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n{extra}\r\n", host(url)).unwrap();
        stream
    }
    fn fetch(url: &str, path: &str, extra: &str) -> String {
        let mut out = vec![];
        send(url, &format!("GET {path}"), extra).read_to_end(&mut out).unwrap();
        String::from_utf8_lossy(&out).to_lowercase()
    }
    /// A build with a file far larger than any socket buffer.
    fn big_build() -> (tempfile::TempDir, Vec<u8>) {
        let dir = tempfile::tempdir().unwrap();
        let big: Vec<u8> = (0..48 * 1024 * 1024u32).map(|i| (i % 251) as u8).collect();
        std::fs::write(dir.path().join("index.html"), "<h1>hi</h1>").unwrap();
        std::fs::write(dir.path().join("big.bin"), &big).unwrap();
        (dir, big)
    }
    /// Clients that have received the start of the big file and then stop reading.
    fn stall(url: &str, count: usize) -> Vec<TcpStream> {
        (0..count)
            .map(|_| {
                let mut s = send(url, "GET /big.bin", "");
                s.read_exact(&mut [0; 16]).unwrap();
                s
            })
            .collect()
    }

    #[test]
    fn stalled_clients_do_not_block_others() {
        let (dir, big) = big_build();
        let preview = Preview::start(dir.path()).unwrap();
        let _stalled = stall(&preview.url, 40);
        let started = Instant::now();
        assert!(fetch(&preview.url, "/", "").contains("<h1>hi</h1>"));
        assert!(started.elapsed() < Duration::from_secs(2), "{:?}", started.elapsed());
        let mut all = vec![];
        send(&preview.url, "GET /big.bin", "").read_to_end(&mut all).unwrap();
        assert!(all.ends_with(&big) && all.len() < big.len() + 1024, "large file arrives intact");
    }
    #[test]
    fn stop_closes_the_port_and_live_connections() {
        let (dir, big) = big_build();
        let preview = Preview::start(dir.path()).unwrap();
        let url = preview.url.clone();
        let stalled = stall(&url, 6);
        let started = Instant::now();
        drop(preview);
        assert!(started.elapsed() < Duration::from_secs(1), "{:?}", started.elapsed());
        let refused = TcpStream::connect_timeout(&host(&url).parse().unwrap(), Duration::from_secs(5));
        assert!(refused.is_err(), "port still open");
        for mut s in stalled {
            // Buffered bytes may still arrive, then the connection ends well short of the file.
            let mut rest = vec![];
            match s.read_to_end(&mut rest) {
                Ok(_) => {}
                Err(e) => assert!(!matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut), "still connected"),
            }
            assert!(rest.len() < big.len());
        }
    }
    #[test]
    fn head_and_other_methods() {
        let (dir, big) = big_build();
        let preview = Preview::start(dir.path()).unwrap();
        let ask = |request: &str| {
            let mut out = String::new();
            send(&preview.url, request, "").read_to_string(&mut out).unwrap();
            out.to_lowercase()
        };
        let head = ask("HEAD /big.bin");
        assert!(head.contains(&format!("content-length: {}", big.len())) && head.ends_with("\r\n\r\n"), "{head}");
        assert!(ask("POST /").contains("405"));
    }
    #[test]
    fn serves_a_build_and_nothing_else() {
        let outer = tempfile::tempdir().unwrap();
        std::fs::write(outer.path().join("secret.txt"), "secret").unwrap();
        let dir = outer.path().join("web");
        std::fs::create_dir(&dir).unwrap();
        assert!(Preview::start(&dir).is_err());
        std::fs::write(dir.join("index.html"), "<h1>hi</h1>").unwrap();
        std::fs::write(dir.join("a.js"), "0123456789").unwrap();
        std::fs::write(dir.join("a.js.br"), "packed").unwrap();
        let preview = Preview::start(&dir).unwrap();
        let get = |path: &str, extra: &str| fetch(&preview.url, path, extra);
        assert!(get("/", "").contains("<h1>hi</h1>"));
        let plain = get("/a.js?v=1", "");
        assert!(plain.contains("text/javascript") && plain.ends_with("0123456789"), "{plain}");
        let packed = get("/a.js", "Accept-Encoding: gzip, br\r\n");
        assert!(packed.contains("content-encoding: br") && packed.ends_with("packed"), "{packed}");
        let part = get("/a.js", "Range: bytes=2-4\r\n");
        assert!(part.contains("206") && part.ends_with("234"), "{part}");
        assert!(get("/%2e%2e/secret.txt", "").contains("404"));
        assert!(get("/../secret.txt", "").contains("404"));
        let mut stream = TcpStream::connect(preview.url.trim_start_matches("http://").trim_end_matches('/')).unwrap();
        write!(stream, "GET / HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n").unwrap();
        let mut out = String::new();
        stream.read_to_string(&mut out).unwrap();
        assert!(out.contains("403"));
    }
}
