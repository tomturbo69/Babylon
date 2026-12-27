//! The relay on real sockets: one thread that serves all connections.
use std::io;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::pin::pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use socket2::{Domain, Protocol, Socket as RawSocket, Type};
use tokio::io::AsyncReadExt;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot};
use tokio::time::{sleep, timeout};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::protocol::{frame::coding::CloseCode, CloseFrame, WebSocketConfig};
use tokio_tungstenite::tungstenite::{Error, Message};
use tokio_tungstenite::{accept_hdr_async_with_config, WebSocketStream};

use crate::rooms::{Out, Rooms, Socket};
use crate::{Limits, Origins};

/// How long a connection may take to introduce itself.
const HANDSHAKE: Duration = Duration::from_secs(10);
/// How long to wait until the other side has read why it is being disconnected.
const FAREWELL: Duration = Duration::from_secs(2);
/// Connections that say nothing for this long are dropped. Clients send a ping every 8 seconds.
const SILENCE: Duration = Duration::from_secs(30);

#[derive(Clone, Debug)]
pub struct Options {
    /// Default: only this computer.
    pub bind: IpAddr,
    /// 0 = any free one.
    pub port: u16,
    /// Take a free port when the wanted one is in use, instead of failing.
    pub any_port: bool,
    pub origins: Origins,
    pub limits: Limits,
    pub silence: Duration,
}
impl Default for Options {
    fn default() -> Self { Self { bind: Ipv4Addr::LOCALHOST.into(), port: 0, any_port: false, origins: Origins::Any, limits: Limits::default(), silence: SILENCE } }
}

/// A running relay. Ends with `stop()` or when dropped.
pub struct Relay { address: SocketAddr, shared: Arc<Shared>, stop: Option<oneshot::Sender<()>>, thread: Option<std::thread::JoinHandle<()>> }
impl Relay {
    pub fn start(options: Options) -> io::Result<Relay> {
        let listener = match listen(options.bind, options.port) {
            // Windows says "permission denied" for ports that another program or the system has reserved.
            Err(e) if options.any_port && matches!(e.kind(), io::ErrorKind::AddrInUse | io::ErrorKind::PermissionDenied) => listen(options.bind, 0)?,
            other => other?,
        };
        let address = listener.local_addr()?;
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
        let listener = { let _inside = runtime.enter(); TcpListener::from_std(listener)? };
        let shared = Arc::new(Shared { rooms: Mutex::new(Rooms::new(options.limits.clone())), start: Instant::now(), options });
        let (stop, stopped) = oneshot::channel();
        let thread = std::thread::Builder::new().name("relay".into()).spawn({ let shared = shared.clone(); move || runtime.block_on(serve(listener, shared, stopped)) })?;
        Ok(Relay { address, shared, stop: Some(stop), thread: Some(thread) })
    }
    pub fn address(&self) -> SocketAddr { self.address }
    pub fn port(&self) -> u16 { self.address.port() }
    /// Open rooms and connections.
    pub fn stats(&self) -> (usize, usize) { self.shared.rooms().stats() }
    /// Tells everyone and waits a moment until they have heard it. The port is free afterwards.
    pub fn stop(self) {}
}
impl Drop for Relay {
    fn drop(&mut self) {
        if let Some(stop) = self.stop.take() { let _ = stop.send(()); }
        if let Some(thread) = self.thread.take() { let _ = thread.join(); }
    }
}

struct Shared { rooms: Mutex<Rooms>, start: Instant, options: Options }
impl Shared {
    fn rooms(&self) -> MutexGuard<'_, Rooms> { self.rooms.lock().unwrap_or_else(|e| e.into_inner()) }
    fn now(&self) -> f64 { self.start.elapsed().as_secs_f64() * 1000.0 }
}

fn listen(bind: IpAddr, port: u16) -> io::Result<std::net::TcpListener> {
    let socket = RawSocket::new(if bind.is_ipv4() { Domain::IPV4 } else { Domain::IPV6 }, Type::STREAM, Some(Protocol::TCP))?;
    // Otherwise Windows lets two programs share a port when one of them listens on all addresses and the other on 127.0.0.1.
    #[cfg(windows)]
    socket.set_exclusive_address(true)?;
    // A port that was just closed can be opened again at once.
    #[cfg(not(windows))]
    socket.set_reuse_address(true)?;
    // All addresses means those of both kinds. Windows leaves out the older ones otherwise, and with them the way of the game to its own server.
    if bind.is_ipv6() && bind.is_unspecified() { socket.set_only_v6(false)? }
    socket.set_nonblocking(true)?;
    socket.bind(&SocketAddr::new(bind, port).into())?;
    socket.listen(256)?;
    Ok(socket.into())
}

async fn serve(listener: TcpListener, shared: Arc<Shared>, mut stopped: oneshot::Receiver<()>) {
    let mut connections = tokio::task::JoinSet::new();
    let mut sweep = tokio::time::interval((shared.options.silence / 6).max(Duration::from_millis(10)));
    loop {
        tokio::select! {
            _ = &mut stopped => break,
            _ = sweep.tick() => shared.rooms().sweep(shared.now(), shared.options.silence.as_secs_f64() * 1000.0),
            Some(_) = connections.join_next() => {}
            accepted = listener.accept() => match accepted {
                Ok((stream, _)) => { connections.spawn(connection(stream, shared.clone())); }
                // Out of handles, for instance. Trying again at once would only keep the processor busy.
                Err(_) => sleep(Duration::from_millis(50)).await,
            },
        }
    }
    drop(listener);
    shared.rooms().close_all();
    let _ = timeout(FAREWELL / 4, async { while connections.join_next().await.is_some() {} }).await;
}

type Ws = WebSocketStream<TcpStream>;

async fn connection(stream: TcpStream, shared: Arc<Shared>) {
    let _ = stream.set_nodelay(true);
    let most = shared.options.limits.message;
    // Somewhat more than allowed is read, so that whoever sends too much can be told. A UTF-16 unit takes at most three bytes.
    let config = WebSocketConfig::default().max_message_size(Some(most * 3 + 1024)).max_frame_size(Some(most * 3 + 1024));
    let origins = &shared.options.origins;
    #[allow(clippy::result_large_err)]
    let check = |request: &Request, response: Response| {
        // A name that is no text is none that we know.
        let origin = request.headers().get("origin").map(|o| o.to_str().unwrap_or("?"));
        if origins.allow(origin) { return Ok(response) }
        let mut refusal = ErrorResponse::new(Some("This game server does not accept connections from this website".into()));
        *refusal.status_mut() = tokio_tungstenite::tungstenite::http::StatusCode::FORBIDDEN;
        Err(refusal)
    };
    let Ok(Ok(ws)) = timeout(HANDSHAKE, accept_hdr_async_with_config(stream, check, Some(config))).await else { return };

    let (queue, messages) = mpsc::unbounded_channel();
    let socket = Socket { queue, waiting: Arc::default(), dropped: Arc::default() };
    let (waiting, dropped, now) = (socket.waiting.clone(), socket.dropped.clone(), shared.now());
    let id = shared.rooms().connect(socket, now);
    let _gone = Gone(&shared, id);
    let (sink, mut stream) = ws.split();
    let mut writing = pin!(write(sink, messages, waiting));
    let (sink, unread) = {
        let mut reading = pin!(read(&mut stream, &shared, id));
        tokio::select! {
            // Disconnected by the relay: what still arrives is thrown away until the other side has understood. Closing with unread data
            // would make the system discard the farewell as well.
            sink = &mut writing => (sink, timeout(FAREWELL, reading).await.unwrap_or(false)),
            unread = &mut reading => (if unread { timeout(FAREWELL, writing).await.ok().flatten() } else { None }, unread),
            // Too slow to even take the farewell.
            _ = async { dropped.notified().await; sleep(FAREWELL).await } => (None, false),
        }
    };
    // The rest of a message that is too big to be understood.
    if let (Some(sink), true) = (sink, unread) {
        let Ok(mut ws) = stream.reunite(sink) else { return };
        let mut rest = vec![0; 64 * 1024];
        let _ = timeout(FAREWELL, async { while ws.get_mut().read(&mut rest).await.is_ok_and(|n| n > 0) {} }).await;
    }
}

/// Reports the end of a connection however it comes.
struct Gone<'a>(&'a Shared, u64);
impl Drop for Gone<'_> { fn drop(&mut self) { self.0.rooms().closed(self.1) } }

/// Until the connection ends. True if it can go on but with a message that nobody will read.
async fn read(stream: &mut SplitStream<Ws>, shared: &Shared, id: u64) -> bool {
    while let Some(message) = stream.next().await {
        match message {
            Ok(Message::Text(t)) => { let now = shared.now(); shared.rooms().text(id, &t, now) }
            Ok(Message::Binary(b)) => { let now = shared.now(); shared.rooms().binary(id, b, now) }
            Ok(_) => {}
            Err(Error::Capacity(_)) => { shared.rooms().too_big(id); return true }
            Err(_) => return false,
        }
    }
    false
}

/// Sends what is queued until the relay closes the connection, and gives the way out back then. None if it broke.
async fn write(mut sink: SplitSink<Ws, Message>, mut messages: mpsc::UnboundedReceiver<Out>, waiting: Arc<AtomicUsize>) -> Option<SplitSink<Ws, Message>> {
    loop {
        // Everything that is there goes out together.
        let (mut next, mut size, mut last) = (Some(messages.recv().await?), 0, false);
        while let Some(out) = next.take() {
            size += out.size();
            sink.feed(match out {
                Out::Text(t) => Message::Text(t.into()),
                Out::Binary(b) => Message::Binary(b),
                Out::Close(why) => { last = true; Message::Close(Some(CloseFrame { code: CloseCode::Library(4000), reason: why.into() })) }
            }).await.ok()?;
            if !last && size < 64 * 1024 { next = messages.try_recv().ok() }
        }
        sink.flush().await.ok()?;
        waiting.fetch_sub(size, Ordering::Relaxed);
        if last { return Some(sink) }
    }
}
