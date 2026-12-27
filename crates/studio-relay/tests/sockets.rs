//! Real connections to a real relay on this computer.
use std::net::Ipv4Addr;
use std::time::{Duration, Instant};

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use studio_relay::{Limits, Options, Origins, Relay};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::{Error, Message};
use tokio_tungstenite::{client_async, WebSocketStream};

struct Client(WebSocketStream<TcpStream>);
impl Client {
    async fn open(relay: &Relay, origin: Option<&str>) -> Result<Client, Error> {
        let mut request = format!("ws://{}/", relay.address()).into_client_request().unwrap();
        if let Some(o) = origin { request.headers_mut().insert("origin", o.parse().unwrap()); }
        Ok(Client(client_async(request, TcpStream::connect(relay.address()).await.unwrap()).await?.0))
    }
    async fn join(relay: &Relay, create: bool) -> (Client, Value) {
        let mut c = Client::open(relay, None).await.unwrap();
        c.say(json!({ "t": "join", "v": 1, "app": "g", "room": "r", "create": create })).await;
        let welcome = c.next().await;
        assert_eq!(welcome["t"], "welcome");
        (c, welcome)
    }
    async fn say(&mut self, m: Value) { self.0.send(Message::text(m.to_string())).await.unwrap() }
    async fn next(&mut self) -> Value {
        match tokio::time::timeout(Duration::from_secs(10), self.0.next()).await.expect("an answer") {
            Some(Ok(Message::Text(t))) => serde_json::from_str(&t).unwrap(),
            Some(Ok(Message::Binary(b))) => json!(b.to_vec()),
            Some(Ok(Message::Close(f))) => { let f = f.unwrap(); json!([u16::from(f.code), f.reason.as_str()]) }
            other => json!(format!("{other:?}")),
        }
    }
}
fn relay(o: Options) -> Relay { Relay::start(o).unwrap() }

#[tokio::test]
async fn a_game() {
    let relay = relay(Options::default());
    let ((mut a, _), (mut b, welcome)) = (Client::join(&relay, true).await, Client::join(&relay, false).await);
    assert_eq!((&welcome["id"], &welcome["peers"]), (&json!(2), &json!([1])));
    assert_eq!(a.next().await, json!({ "t": "peer", "id": 2 }));
    a.0.send(Message::binary(vec![0, 0, 1, 42])).await.unwrap();
    assert_eq!(b.next().await, json!([1, 0, 1, 42]));
    b.0.send(Message::binary(vec![1, 0, 0])).await.unwrap();
    assert_eq!(a.next().await, json!([2, 0, 0]));
    assert_eq!(relay.stats(), (1, 2));
    // Without a goodbye.
    drop(a);
    assert_eq!(b.next().await["message"], "The host has left");
    assert_eq!(b.next().await, json!([4000, "closed"]));
}

/// The reason arrives even when the message is far beyond what the relay is willing to read.
#[tokio::test]
async fn too_big() {
    let relay = relay(Options::default());
    for size in [256 * 1024 + 1, 5 << 20] {
        let mut c = Client::open(&relay, None).await.unwrap();
        let _ = c.0.send(Message::binary(vec![0; size])).await;
        assert_eq!(c.next().await["code"], "too-big", "{size}");
        assert_eq!(c.next().await, json!([4000, "too-big"]));
    }
}

#[tokio::test]
async fn somebody_who_does_not_read() {
    let relay = relay(Options { limits: Limits { stuck: 1 << 20, rate: 1e9, burst: 1e9, ..Limits::default() }, ..Options::default() });
    let ((mut a, _), (b, _)) = (Client::join(&relay, true).await, Client::join(&relay, false).await);
    a.next().await;
    let start = Instant::now();
    // First what the system takes in, then the limit.
    while relay.stats().1 == 2 && start.elapsed() < Duration::from_secs(20) { a.0.send(Message::binary(vec![0; 200_000])).await.unwrap() }
    assert_eq!(a.next().await, json!({ "t": "left", "id": 2 }));
    drop(b);
}

#[tokio::test]
async fn silence() {
    let relay = relay(Options { silence: Duration::from_millis(400), ..Options::default() });
    let (mut a, mut b) = (Client::open(&relay, None).await.unwrap(), Client::open(&relay, None).await.unwrap());
    for i in 0..8 { b.say(json!({ "t": "ping", "n": i })).await; assert_eq!(b.next().await["n"], i); tokio::time::sleep(Duration::from_millis(100)).await }
    assert_eq!(a.next().await["code"], "timeout");
}

#[tokio::test]
async fn origins() {
    let relay = relay(Options { origins: Origins::Local, ..Options::default() });
    assert!(Client::open(&relay, None).await.is_ok());
    assert!(Client::open(&relay, Some("http://game.localhost")).await.is_ok());
    let Err(Error::Http(refusal)) = Client::open(&relay, Some("https://example.com")).await else { panic!("let in") };
    assert_eq!(refusal.status(), 403);
}

#[tokio::test]
async fn nonsense_instead_of_a_handshake() {
    let relay = relay(Options::default());
    let mut s = TcpStream::connect(relay.address()).await.unwrap();
    s.write_all(b"GET / HTTP/1.1\r\nHost: x\r\n\r\n").await.unwrap();
    let _ = tokio::time::timeout(Duration::from_secs(5), s.read_to_end(&mut Vec::new())).await.expect("hung up");
    assert!(Client::open(&relay, None).await.is_ok());
}

#[tokio::test]
async fn ports() {
    let first = relay(Options::default());
    let port = first.port();
    let same = Options { port, ..Options::default() };
    assert!(Relay::start(same.clone()).is_err());
    let second = relay(Options { any_port: true, ..same.clone() });
    assert!(second.port() != port && second.address().ip() == Ipv4Addr::LOCALHOST);
    // Everyone is told when it stops, and the port can be used again at once, also after there were connections.
    let (mut a, _) = Client::join(&first, true).await;
    let told = tokio::spawn(async move { (a.next().await["code"].clone(), a.next().await) });
    let start = Instant::now();
    tokio::task::spawn_blocking(move || first.stop()).await.unwrap();
    assert!(start.elapsed() < Duration::from_secs(1));
    assert_eq!(told.await.unwrap(), (json!("closed"), json!([4000, "closed"])));
    let again = relay(same);
    assert_eq!(again.port(), port);
    assert!(Client::open(&again, None).await.is_ok());
}

#[test]
fn all_addresses_are_those_of_both_kinds() {
    // A computer without IPv6 has nothing to show here.
    let Ok(relay) = Relay::start(Options { bind: std::net::Ipv6Addr::UNSPECIFIED.into(), port: 0, ..Options::default() }) else { return };
    assert!(std::net::TcpStream::connect(("127.0.0.1", relay.port())).is_ok());
}
