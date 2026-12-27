use super::*;
use serde_json::{json, Value};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

struct End { id: u64, queue: UnboundedReceiver<Out>, waiting: Arc<AtomicUsize> }
impl End {
    /// What has arrived since the last time: JSON, bytes as a list, or the reason of the end.
    fn got(&mut self) -> Vec<Value> {
        std::iter::from_fn(|| self.queue.try_recv().ok()).map(|o| {
            self.waiting.fetch_sub(o.size(), Ordering::Relaxed);
            match o { Out::Text(t) => serde_json::from_str(&t).unwrap(), Out::Binary(b) => json!(b.to_vec()), Out::Close(why) => json!(format!("closed {why}")) }
        }).collect()
    }
    fn why(&mut self) -> String { self.got().iter().find(|m| m["t"] == "error").map(|m| m["code"].as_str().unwrap().to_owned()).unwrap_or_default() }
}
fn end(r: &mut Rooms) -> End {
    let (queue, rx) = unbounded_channel();
    let waiting: Arc<AtomicUsize> = Arc::default();
    End { id: r.connect(Socket { queue, waiting: waiting.clone(), dropped: Arc::default() }, 0.0), queue: rx, waiting }
}
fn say(r: &mut Rooms, e: &End, m: Value) { r.text(e.id, &m.to_string(), 0.0) }
fn join(r: &mut Rooms, more: Value) -> End {
    let e = end(r);
    let mut m = json!({ "t": "join", "v": 1, "app": "g", "room": "a", "create": false });
    m.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    say(r, &e, m);
    e
}
fn relay() -> Rooms { Rooms::new(Limits::default()) }
fn bytes(b: &[u8]) -> Bytes { Bytes::copy_from_slice(b) }

#[test]
fn star() {
    let mut r = relay();
    let mut a = join(&mut r, json!({ "create": true, "max": 3, "meta": { "map": "x" } }));
    assert_eq!(a.got(), [json!({ "t": "welcome", "v": 1, "id": 1, "room": "A", "host": 1, "mesh": false, "max": 3, "peers": [], "meta": { "map": "x" } })]);
    let (mut b, mut c) = (join(&mut r, json!({})), join(&mut r, json!({ "room": " A " })));
    assert_eq!(b.got()[1], json!({ "t": "peer", "id": 3 }));
    assert_eq!(c.got()[0]["peers"], json!([1, 2]));
    a.got();
    assert_eq!(join(&mut r, json!({})).why(), "full");
    r.binary(a.id, bytes(&[0, 0, 0, 9]), 0.0);
    r.binary(b.id, bytes(&[0, 0, 0, 8]), 0.0); // not to everyone
    r.binary(b.id, bytes(&[3, 0, 0, 7]), 0.0); // not to each other
    r.binary(b.id, bytes(&[1, 0, 1, 6]), 0.0);
    r.binary(b.id, bytes(&[1, 0]), 0.0);
    r.binary(a.id, bytes(&[1, 0, 0]), 0.0); // not to oneself
    assert_eq!([a.got(), b.got(), c.got()], [vec![json!([2, 0, 1, 6])], vec![json!([1, 0, 0, 9])], vec![json!([1, 0, 0, 9])]]);
    // Signals are for rooms of equals, kicking is for the host.
    say(&mut r, &b, json!({ "t": "signal", "to": 1, "data": 1 }));
    say(&mut r, &b, json!({ "t": "kick", "id": 3 }));
    assert!(a.got().is_empty() && c.got().is_empty());
    say(&mut r, &a, json!({ "t": "kick", "id": 1 }));
    say(&mut r, &a, json!({ "t": "kick", "id": 2 }));
    assert_eq!(b.got(), [json!({ "t": "error", "code": "kicked", "message": "Removed by the host" }), json!("closed kicked")]);
    assert_eq!([a.got(), c.got()], [[json!({ "t": "left", "id": 2 })], [json!({ "t": "left", "id": 2 })]]);
    r.closed(a.id);
    assert_eq!(c.got(), [json!({ "t": "error", "code": "closed", "message": "The host has left" }), json!("closed closed")]);
    assert_eq!(r.stats(), (0, 0));
}

#[test]
fn mesh() {
    let mut r = relay();
    let mut a = join(&mut r, json!({ "create": true, "mesh": true, "room": "" }));
    let code = a.got()[0]["room"].as_str().unwrap().to_owned();
    assert!(code.len() == 6 && code.bytes().all(|c| LETTERS.contains(&c)));
    // Without a name: the only room there is.
    let (mut b, mut c) = (join(&mut r, json!({ "room": "" })), join(&mut r, json!({ "room": code.to_lowercase() })));
    b.got();
    c.got();
    r.binary(b.id, bytes(&[0, 0, 0, 1]), 0.0);
    r.binary(b.id, bytes(&[3, 0, 0, 2]), 0.0);
    say(&mut r, &b, json!({ "t": "signal", "to": 3, "data": { "sdp": [1] } }));
    assert_eq!(c.got(), [json!([2, 0, 0, 1]), json!([2, 0, 0, 2]), json!({ "t": "signal", "from": 2, "data": { "sdp": [1] } })]);
    b.got();
    r.closed(a.id);
    assert_eq!(b.got(), [json!({ "t": "left", "id": 1 }), json!({ "t": "host", "id": 2 })]);
    say(&mut r, &b, json!({ "t": "kick", "id": 3, "reason": " bad  " }));
    assert_eq!(c.got()[2], json!({ "t": "error", "code": "kicked", "message": "bad" }));
    r.closed(b.id);
    assert_eq!(r.stats(), (0, 0));
}

#[test]
fn refusals() {
    let mut r = Rooms::new(Limits { rooms: 2, ..Limits::default() });
    for v in [json!(2), json!("1"), json!(true), json!(null)] { assert_eq!(join(&mut r, json!({ "create": true, "v": v })).why(), "version") }
    assert_eq!(join(&mut r, json!({})).why(), "no-room");
    let a = join(&mut r, json!({ "create": true, "password": "p" }));
    assert_eq!(join(&mut r, json!({ "create": true })).why(), "taken");
    assert_eq!(join(&mut r, json!({ "password": "q" })).why(), "password");
    assert_eq!(join(&mut r, json!({ "password": "p" })).why(), "");
    assert_eq!(join(&mut r, json!({ "app": "other" })).why(), "no-room");
    let _b = join(&mut r, json!({ "create": true, "room": "b" }));
    assert_eq!(join(&mut r, json!({ "create": true, "room": "c" })).why(), "full");
    assert_eq!(join(&mut r, json!({ "room": "" })).why(), "no-room");
    say(&mut r, &a, json!({ "t": "update", "open": false }));
    assert_eq!(join(&mut r, json!({ "password": "p" })).why(), "closed");
    for bad in ["", "x", "1", "null", "\"a\"", "{\"t\":", "[1"] { let mut e = end(&mut r); r.text(e.id, bad, 0.0); assert_eq!(e.why(), "invalid", "{bad}") }
    for idle in ["[1]", "{}", "{\"t\":5}", "{\"t\":\"new\"}"] { let mut e = end(&mut r); r.text(e.id, idle, 0.0); assert!(e.got().is_empty(), "{idle}") }
}

#[test]
fn listing() {
    let mut r = relay();
    let a = join(&mut r, json!({ "create": true, "password": "p", "meta": { "z": 1, "a": 2 } }));
    let _hidden = join(&mut r, json!({ "create": true, "room": "b", "listed": false }));
    let _other = join(&mut r, json!({ "create": true, "app": "other" }));
    let mut e = end(&mut r);
    let mut list = |r: &mut Rooms| { say(r, &e, json!({ "t": "list", "app": "g" })); e.got().remove(0) };
    assert_eq!(list(&mut r), json!({ "t": "rooms", "rooms": [{ "room": "A", "players": 1, "max": 8, "meta": { "z": 1, "a": 2 }, "locked": true }] }));
    say(&mut r, &a, json!({ "t": "update", "meta": { "n": 3 } }));
    assert_eq!(list(&mut r)["rooms"][0]["meta"], json!({ "n": 3 }));
    say(&mut r, &a, json!({ "t": "update", "meta": { "n": "x".repeat(2048) } }));
    assert_eq!(list(&mut r)["rooms"][0]["meta"], json!({}));
    say(&mut r, &a, json!({ "t": "update", "listed": false }));
    assert_eq!(list(&mut r)["rooms"], json!([]));
}

#[test]
fn numbers_and_texts_as_in_javascript() {
    let mut r = relay();
    for (max, is) in [(json!(0), 8), (json!(-3), 1), (json!(2.9), 2), (json!("5"), 5), (json!("x"), 8), (json!(null), 8), (json!(1000), 64), (json!(0.5), 8)] {
        let mut a = join(&mut r, json!({ "create": true, "max": max }));
        assert_eq!(a.got()[0]["max"], is, "{max}");
        r.closed(a.id);
    }
    // 31 letters and an emoji of two units: the emoji does not fit.
    let mut a = join(&mut r, json!({ "create": true, "room": format!("\u{feff} {}\u{1f600}", "x".repeat(31)) }));
    assert_eq!(a.got()[0]["room"], "X".repeat(31));
    // A name that JavaScript has cut in the middle of an emoji is passed on as it is.
    let b = end(&mut r);
    r.text(b.id, r#"{"t":"join","v":1,"app":"g","room":"cut","create":true,"meta": { "name": "a b \" \ud83d" }}"#, 0.0);
    let mut c = end(&mut r);
    say(&mut r, &c, json!({ "t": "list", "app": "g" }));
    let Out::Text(rooms) = c.queue.try_recv().unwrap() else { panic!() };
    assert!(rooms.contains(r#""meta":{"name":"a b \" \ud83d"}"#), "{rooms}");
    r.text(c.id, r#"{"t":"ping","n":1.50}"#, 0.0);
    r.text(c.id, r#"{"t":"ping"}"#, 0.0);
    assert_eq!([c.queue.try_recv().unwrap(), c.queue.try_recv().unwrap()], [Out::Text(r#"{"t":"pong","n":1.50}"#.into()), Out::Text(r#"{"t":"pong"}"#.into())]);
}

#[test]
fn limits() {
    let mut r = relay();
    let mut a = join(&mut r, json!({ "create": true }));
    let mut b = join(&mut r, json!({}));
    a.got();
    b.got();
    let frame = |to: u8, channel: u8, len: usize| { let mut v = vec![0; len]; v[0] = to; v[2] = channel; Bytes::from(v) };
    // Slow: unreliable ones are left out, reliable ones wait, then it is over.
    b.waiting.store(64 * 1024, Ordering::Relaxed);
    r.binary(a.id, frame(2, 1, 4), 0.0);
    assert!(b.got().is_empty());
    r.binary(a.id, frame(2, 0, 4), 0.0);
    assert_eq!(b.got().len(), 1);
    b.waiting.store((8 << 20) + 1, Ordering::Relaxed);
    r.binary(a.id, frame(2, 1, 4), 0.0);
    assert_eq!(b.why(), "too-slow");
    assert_eq!(a.got(), [json!({ "t": "left", "id": 2 })]);
    // Somebody who asks but never reads.
    let mut c = end(&mut r);
    c.waiting.store((8 << 20) + 1, Ordering::Relaxed);
    say(&mut r, &c, json!({ "t": "ping" }));
    assert_eq!(c.why(), "too-slow");
    // 4 MiB at once, then 1 MiB per second. The first message was the one that joined.
    let big = frame(0, 0, 256 * 1024);
    for _ in 0..15 { r.binary(a.id, big.clone(), 0.0) }
    r.binary(a.id, big.clone(), 250.0);
    assert!(a.got().is_empty());
    r.binary(a.id, big.clone(), 250.0);
    assert_eq!(a.why(), "too-much");
    let mut d = end(&mut r);
    r.binary(d.id, frame(0, 0, 256 * 1024 + 1), 0.0);
    assert_eq!(d.why(), "too-big");
    // Texts count in UTF-16 units.
    let mut e = end(&mut r);
    r.text(e.id, &format!("{{\"t\":\"x\",\"a\":\"{}\"}}", "\u{20ac}".repeat(256 * 1024 - 16)), 0.0);
    assert!(e.got().is_empty());
    r.sweep(30000.0, 30000.0);
    assert!(e.got().is_empty());
    r.sweep(30001.0, 30000.0);
    assert_eq!(e.why(), "timeout");
    assert_eq!(r.stats(), (0, 0));
}

/// Losing one member shows that others are gone as well.
#[test]
fn several_leave_at_once() {
    let mut r = relay();
    let mut all: Vec<End> = (0..5).map(|i| join(&mut r, json!({ "create": i == 0, "mesh": true }))).collect();
    all[4].got();
    for e in &all[1..4] { e.waiting.store(9 << 20, Ordering::Relaxed) }
    r.closed(all[0].id);
    assert_eq!(all[4].got().last(), Some(&json!({ "t": "host", "id": 5 })));
    assert_eq!(r.stats(), (1, 1));
}

#[test]
fn tiny_messages_count_for_everyone_they_go_to() {
    let mut r = Rooms::new(Limits { burst: 100_000.0, ..Limits::default() });
    let _host = join(&mut r, json!({ "create": true, "mesh": true, "max": 30 }));
    let mut others: Vec<End> = (0..29).map(|_| join(&mut r, json!({}))).collect();
    others[28].got();
    for _ in 0..1000 { r.binary(others[0].id, bytes(&[0, 0, 1]), 0.0) }
    assert_eq!(others[0].why(), "too-much");
    let passed = others[28].got().iter().filter(|m| m.is_array()).count();
    assert!((20..60).contains(&passed), "{passed}");
}

#[test]
fn numbers_are_given_out_again() {
    let mut r = relay();
    let _host = join(&mut r, json!({ "create": true }));
    let _stays = join(&mut r, json!({}));
    let mut last = json!(0);
    for i in 0..33_000 {
        let mut g = join(&mut r, json!({}));
        last = g.got()[0]["id"].clone();
        if i == 0 { assert_eq!(last, 3) }
        r.closed(g.id);
    }
    assert_eq!(last, 33_002 - 0x7fff + 2);
    assert_eq!(r.stats(), (1, 2));
}

#[test]
fn no_ghost_of_somebody_who_enters_too_slowly() {
    let mut r = Rooms::new(Limits { stuck: 1000, ..Limits::default() });
    let mut host = join(&mut r, json!({ "create": true }));
    host.got();
    let mut g = end(&mut r);
    g.waiting.fetch_add(1001, Ordering::Relaxed);
    say(&mut r, &g, json!({ "t": "join", "v": 1, "app": "g", "room": "a" }));
    say(&mut r, &g, json!({ "t": "ping" }));
    assert_eq!(g.why(), "too-slow");
    assert_eq!(host.got(), [json!({ "t": "peer", "id": 2 }), json!({ "t": "left", "id": 2 })]);
}
