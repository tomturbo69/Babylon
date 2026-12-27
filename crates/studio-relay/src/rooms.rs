//! Rooms and who may say what to whom. Pure logic without sockets, the twin of `packages/runtime/src/net/relay.ts`: change both together.
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use bytes::Bytes;
use serde::Serialize;
use serde_json::value::RawValue;
use tokio::sync::{mpsc::UnboundedSender, Notify};

pub const VERSION: u32 = 1;
const RELIABLE: u8 = 0;
/// What a message costs besides its bytes, and again for everyone it is passed on to: tiny ones make just as much work.
const OVERHEAD: usize = 64;
/// Numbers of members; objects of a game carry them in 15 bits. After the last one the first is given out again.
const MOST_NUMBERS: u32 = 0x7fff;
/// Without 0, O, 1, I and L, which people mix up when they read a code aloud.
const LETTERS: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";

#[derive(Clone, Debug)]
pub struct Limits {
    /// Length of one message: bytes, or UTF-16 units of a text as JavaScript counts them.
    pub message: usize,
    pub rooms: usize,
    /// Members of one room.
    pub members: usize,
    /// Bytes per second a member may send on average, and at once.
    pub rate: f64,
    pub burst: f64,
    /// Bytes waiting for a member above which unreliable messages to them are dropped, and above which they are disconnected.
    pub slow: usize,
    pub stuck: usize,
}
impl Default for Limits {
    fn default() -> Self {
        Self { message: 256 * 1024, rooms: 1000, members: 64, rate: (1 << 20) as f64, burst: (4 << 20) as f64, slow: 64 * 1024, stuck: 8 << 20 }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Out { Text(String), Binary(Bytes), Close(&'static str) }
impl Out {
    pub fn size(&self) -> usize { OVERHEAD + match self { Out::Text(t) => t.len(), Out::Binary(b) => b.len(), Out::Close(_) => 0 } }
}

/// The way to one connection. Whoever takes messages out of the queue subtracts their size from `waiting` once they are sent.
#[derive(Clone)]
pub(crate) struct Socket { pub queue: UnboundedSender<Out>, pub waiting: Arc<AtomicUsize>, /** Told when the relay ends the connection. */ pub dropped: Arc<Notify> }
impl Socket {
    fn waiting(&self) -> usize { self.waiting.load(Ordering::Relaxed) }
    fn put(&self, out: Out) {
        self.waiting.fetch_add(out.size(), Ordering::Relaxed);
        // Fails only when the connection is gone, which it reports itself.
        let _ = self.queue.send(out);
    }
}

struct Member { socket: Socket, /** Number of the room and in the room. */ place: Option<(u64, u32)>, tokens: f64, seen: f64 }
struct Room { code: String, app: String, host: u32, members: BTreeMap<u32, u64>, next: u32, max: usize, mesh: bool, open: bool, listed: bool, password: String, meta: Box<RawValue>, /** The host only decides and does not play. */ dedicated: bool }

#[derive(Serialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum Tell<'a> {
    Pong { #[serde(skip_serializing_if = "Option::is_none")] n: Option<&'a RawValue> },
    Rooms { rooms: Vec<Info<'a>> },
    Welcome { v: u32, id: u32, room: &'a str, host: u32, mesh: bool, max: usize, peers: Vec<u32>, meta: &'a RawValue },
    Peer { id: u32 },
    Left { id: u32 },
    Host { id: u32 },
    Signal { from: u32, #[serde(skip_serializing_if = "Option::is_none")] data: Option<&'a RawValue> },
    Error { code: &'a str, message: &'a str },
}
#[derive(Serialize)]
struct Info<'a> { room: &'a str, players: usize, max: usize, meta: &'a RawValue, locked: bool }

type Query<'a> = HashMap<String, &'a RawValue>;

pub(crate) struct Rooms {
    limits: Limits,
    /// In the order they were opened.
    rooms: BTreeMap<u64, Room>,
    names: HashMap<(String, String), u64>,
    members: HashMap<u64, Member>,
    next: u64,
}

/// Times are milliseconds of any steady clock.
impl Rooms {
    pub fn new(limits: Limits) -> Self { Self { limits, rooms: BTreeMap::new(), names: HashMap::new(), members: HashMap::new(), next: 0 } }

    pub fn stats(&self) -> (usize, usize) { (self.rooms.len(), self.members.len()) }

    pub fn connect(&mut self, socket: Socket, now: f64) -> u64 {
        self.next += 1;
        self.members.insert(self.next, Member { socket, place: None, tokens: self.limits.burst, seen: now });
        self.next
    }
    /// The connection has ended by itself.
    pub fn closed(&mut self, m: u64) { self.remove(m); }
    /// Drops connections that have been silent for so many milliseconds.
    pub fn sweep(&mut self, now: f64, silence: f64) {
        let silent: Vec<u64> = self.members.iter().filter(|(_, m)| now - m.seen > silence).map(|(id, _)| *id).collect();
        for m in silent { self.drop(m, "timeout", "No sign of life") }
    }
    pub fn close_all(&mut self) {
        let all: Vec<u64> = self.members.keys().copied().collect();
        for m in all { self.drop(m, "closed", "The server was closed") }
    }

    pub fn text(&mut self, m: u64, data: &str, now: f64) {
        if !self.admit(m, length(data), now) { return }
        match serde_json::from_str::<Query>(data) {
            Ok(q) => self.control(m, &q),
            // A list is JSON too, it just says nothing.
            Err(_) if data.trim_start().starts_with('[') && serde_json::from_str::<&RawValue>(data).is_ok() => {}
            Err(_) => self.drop(m, "invalid", "Not a message of this protocol"),
        }
    }
    pub fn binary(&mut self, m: u64, data: Bytes, now: f64) { if self.admit(m, data.len(), now) { self.forward(m, data) } }
    /// A message so big that it was not even read.
    pub fn too_big(&mut self, m: u64) { self.drop(m, "too-big", "The message is too big") }

    fn admit(&mut self, id: u64, size: usize, now: f64) -> bool {
        let Self { limits, members, rooms, .. } = self;
        let Some(m) = members.get_mut(&id) else { return false };
        // A host talks to everyone in turn, and may say as much to each as others may to one.
        let share = m.place.and_then(|(r, me)| rooms.get(&r).filter(|r| r.host == me)).map_or(1.0, |r| r.members.len() as f64);
        m.tokens = (limits.burst * share).min(m.tokens + (now - m.seen) / 1000.0 * limits.rate * share) - (size + OVERHEAD) as f64;
        m.seen = now;
        if size > limits.message { self.too_big(id); return false }
        if m.tokens < 0.0 { self.drop(id, "too-much", "Too many messages"); return false }
        true
    }

    /// `[u16 to][u8 channel][…]` becomes `[u16 from][u8 channel][…]`. 0 = everyone else in the room.
    fn forward(&mut self, m: u64, data: Bytes) {
        let Some((room, me)) = self.place(m) else { return };
        if data.len() < 3 { return }
        let (to, reliable) = (u32::from(u16::from_le_bytes([data[0], data[1]])), data[2] == RELIABLE);
        let targets: Vec<u64> = if to == 0 {
            // Only the host talks to everyone in a room with a server.
            if room.mesh || me == room.host { room.members.values().copied().filter(|o| *o != m).collect() } else { return }
        } else {
            room.members.get(&to).copied().filter(|o| *o != m && (room.mesh || me == room.host || to == room.host)).into_iter().collect()
        };
        if targets.is_empty() { return }
        if to == 0 {
            let Some(member) = self.members.get_mut(&m) else { return };
            member.tokens -= (OVERHEAD * targets.len()) as f64;
            if member.tokens < 0.0 { return self.drop(m, "too-much", "Too many messages") }
        }
        let mut out = bytes::BytesMut::from(data);
        out[..2].copy_from_slice(&(me as u16).to_le_bytes());
        let out = out.freeze();
        for o in targets {
            let Some(other) = self.members.get(&o) else { continue };
            let waiting = other.socket.waiting();
            if waiting > self.limits.stuck { self.too_slow(o) } else if reliable || waiting < self.limits.slow { other.socket.put(Out::Binary(out.clone())) }
        }
    }
    fn place(&self, m: u64) -> Option<(&Room, u32)> { let (room, id) = self.members.get(&m)?.place?; Some((self.rooms.get(&room)?, id)) }
    fn too_slow(&mut self, m: u64) { self.drop(m, "too-slow", "The connection is too slow") }

    /// Answers count as well: somebody who asks and never reads must not fill the memory.
    fn tell(&mut self, m: u64, message: &Tell) { self.answer(m, json(message)) }
    fn answer(&mut self, m: u64, out: Out) {
        let Some(member) = self.members.get(&m) else { return };
        if member.socket.waiting() > self.limits.stuck { self.too_slow(m) } else { member.socket.put(out) }
    }

    fn control(&mut self, m: u64, q: &Query) {
        let here = self.place(m).map(|(room, me)| (me, room.host == me, room.mesh));
        // The member with this number in the same room.
        let member = |key: &str| {
            let n = number(q.get(key).copied());
            if n.fract() != 0.0 || !(1.0..=65535.0).contains(&n) { return None }
            self.place(m)?.0.members.get(&(n as u32)).copied()
        };
        match text(q, "t", usize::MAX).as_str() {
            "ping" => self.tell(m, &Tell::Pong { n: q.get("n").copied() }),
            "list" => {
                let out = self.list(&text(q, "app", 64));
                // A short question with a long answer: the answer is on the account of whoever asks.
                if let (Some(member), Out::Text(t)) = (self.members.get_mut(&m), &out) { member.tokens -= t.encode_utf16().count() as f64 }
                self.answer(m, out)
            }
            "join" if here.is_none() => self.join(m, q),
            "signal" => if let Some((me, _, true)) = here { if let Some(to) = member("to") { self.tell(to, &Tell::Signal { from: me, data: q.get("data").copied() }) } },
            "update" => if let Some((_, true, _)) = here {
                let Some(room) = self.members.get(&m).and_then(|m| m.place).and_then(|p| self.rooms.get_mut(&p.0)) else { return };
                if let Some(open) = flag(q, "open") { room.open = open }
                if let Some(listed) = flag(q, "listed") { room.listed = listed }
                if let Some(v) = q.get("meta") { room.meta = meta(Some(v)) }
            },
            "kick" => if let Some((_, true, _)) = here {
                if let Some(other) = member("id").filter(|o| *o != m) {
                    let reason = text(q, "reason", 200);
                    self.drop(other, "kicked", if reason.is_empty() { "Removed by the host" } else { &reason });
                }
            },
            _ => {} // A newer version may say more; what is not understood is passed over.
        }
    }

    fn list(&self, app: &str) -> Out {
        json(&Tell::Rooms { rooms: self.rooms.values().filter(|r| r.app == app && r.listed && r.open).take(200)
            .map(|r| Info { room: &r.code, players: r.members.len() - usize::from(r.dedicated), max: r.max - usize::from(r.dedicated), meta: &r.meta, locked: !r.password.is_empty() }).collect() })
    }

    fn join(&mut self, m: u64, q: &Query) {
        if q.get("v").and_then(|v| v.get().parse::<f64>().ok()) != Some(f64::from(VERSION)) { return self.drop(m, "version", "The server speaks another version of the protocol") }
        let (app, wanted) = (text(q, "app", 64), text(q, "room", 32).to_uppercase());
        let mut found = self.names.get(&(app.clone(), wanted.clone())).copied();
        if flag(q, "create") == Some(true) {
            if found.is_some() { return self.drop(m, "taken", "There is already a room with this name") }
            if self.rooms.len() >= self.limits.rooms { return self.drop(m, "full", "The server has no more rooms") }
            let mut code = wanted;
            while code.is_empty() || self.names.contains_key(&(app.clone(), code.clone())) { code = random_code() }
            let max = number(q.get("max").copied()).floor();
            let max = if max.is_nan() || max == 0.0 { 8.0 } else { max };
            self.next += 1;
            self.names.insert((app.clone(), code.clone()), self.next);
            self.rooms.insert(self.next, Room {
                code, app, host: 0, members: BTreeMap::new(), next: 1, max: (max.max(1.0) as usize).min(self.limits.members).min(MOST_NUMBERS as usize), mesh: flag(q, "mesh") == Some(true),
                open: true, listed: flag(q, "listed") != Some(false), password: text(q, "password", 64), meta: meta(q.get("meta").copied()), dedicated: flag(q, "dedicated") == Some(true),
            });
            found = Some(self.next);
        } else {
            // Without a name, the only room there is: a server for one game.
            if wanted.is_empty() {
                let mut all = self.rooms.iter().filter(|(_, r)| r.app == app).map(|(id, _)| *id);
                found = match (all.next(), all.next()) { (Some(only), None) => Some(only), _ => None };
            }
            let Some(room) = found.and_then(|r| self.rooms.get(&r)) else { return self.drop(m, "no-room", if wanted.is_empty() { "Which room?" } else { "There is no room with this name" }) };
            if !room.password.is_empty() && room.password != text(q, "password", 64) { return self.drop(m, "password", "The password is wrong") }
            if !room.open { return self.drop(m, "closed", "The room is closed") }
            if room.members.len() >= room.max { return self.drop(m, "full", "The room is full") }
        }
        let Some(number) = found else { return };
        let (Some(room), Some(member)) = (self.rooms.get_mut(&number), self.members.get_mut(&m)) else { return };
        // The one that has been free for longest, so that nobody is taken for somebody who has just left.
        while room.members.contains_key(&room.next) { room.next = room.next % MOST_NUMBERS + 1 }
        let id = room.next;
        room.next = id % MOST_NUMBERS + 1;
        member.place = Some((number, id));
        let (peers, others): (Vec<u32>, Vec<u64>) = room.members.iter().map(|(id, m)| (*id, *m)).unzip();
        room.members.insert(id, m);
        if room.host == 0 { room.host = id }
        member.socket.put(json(&Tell::Welcome { v: VERSION, id, room: &room.code, host: room.host, mesh: room.mesh, max: room.max, peers, meta: &room.meta }));
        for o in others { self.tell(o, &Tell::Peer { id }) }
    }

    fn drop(&mut self, m: u64, code: &'static str, message: &str) {
        let Some(member) = self.members.get(&m) else { return };
        let socket = member.socket.clone();
        socket.put(json(&Tell::Error { code, message }));
        self.remove(m);
        socket.put(Out::Close(code));
        socket.dropped.notify_one();
    }
    fn remove(&mut self, m: u64) {
        let Some((number, id)) = self.members.remove(&m).and_then(|m| m.place) else { return };
        let Some(room) = self.rooms.get_mut(&number) else { return };
        room.members.remove(&id);
        if room.host == id && !room.mesh {
            // Without its server the game is over.
            let Some(room) = self.forget(number) else { return };
            for o in room.members.into_values() {
                if let Some(o) = self.members.get_mut(&o) { o.place = None }
                self.drop(o, "closed", "The host has left");
            }
            return;
        }
        // Telling somebody may show that they are too slow and end their stay as well, so everything is looked up anew.
        let others: Vec<u64> = room.members.values().copied().collect();
        for o in others { self.tell(o, &Tell::Left { id }) }
        let Some(room) = self.rooms.get_mut(&number) else { return };
        let Some(first) = room.members.keys().next().copied() else { self.forget(number); return };
        if room.host != id { return }
        room.host = first;
        room.dedicated = false;
        let others: Vec<u64> = room.members.values().copied().collect();
        for o in others { if let Some(host) = self.rooms.get(&number).map(|r| r.host) { self.tell(o, &Tell::Host { id: host }) } }
    }
    fn forget(&mut self, number: u64) -> Option<Room> {
        let room = self.rooms.remove(&number)?;
        self.names.remove(&(room.app.clone(), room.code.clone()));
        Some(room)
    }
}

fn json(message: &Tell) -> Out { Out::Text(serde_json::to_string(message).unwrap_or_default()) }
fn random_code() -> String {
    let mut random = [0; 6];
    getrandom::fill(&mut random).expect("the system has random numbers");
    random.iter().map(|b| LETTERS[*b as usize % LETTERS.len()] as char).collect()
}

// JavaScript's idea of texts and numbers, so that both servers accept and cut the same.
fn length(s: &str) -> usize { if s.is_ascii() { s.len() } else { s.encode_utf16().count() } }
fn text(q: &Query, key: &str, most: usize) -> String {
    let Some(s) = q.get(key).and_then(|v| serde_json::from_str::<String>(v.get()).ok()) else { return String::new() };
    let s = s.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}');
    let mut room = most;
    s.chars().take_while(|c| { let fits = c.len_utf16() <= room; room = if fits { room - c.len_utf16() } else { 0 }; fits }).collect()
}
fn flag(q: &Query, key: &str) -> Option<bool> { match q.get(key)?.get() { "true" => Some(true), "false" => Some(false), _ => None } }
fn number(v: Option<&RawValue>) -> f64 {
    match v.map(RawValue::get) {
        None => f64::NAN,
        Some("null" | "false") => 0.0,
        Some("true") => 1.0,
        Some(s) if s.starts_with('"') => serde_json::from_str::<String>(s).ok().map_or(f64::NAN, |s| match s.trim() { "" => 0.0, s => s.parse().unwrap_or(f64::NAN) }),
        Some(s) => s.parse().unwrap_or(f64::NAN),
    }
}
/// Kept as it was written, without decoding: a name cut in the middle of an emoji is no valid text for Rust.
fn meta(v: Option<&RawValue>) -> Box<RawValue> {
    let compact = v.map(|v| compact(v.get())).filter(|s| s.starts_with('{') && length(s) <= 2048);
    compact.and_then(|s| RawValue::from_string(s).ok()).unwrap_or_else(|| RawValue::from_string("{}".into()).expect("valid JSON"))
}
/// JSON without the spaces between its parts.
fn compact(json: &str) -> String {
    let (mut inside, mut escaped) = (false, false);
    json.chars().filter(|c| {
        if !inside { inside = *c == '"'; return !c.is_ascii_whitespace() }
        if escaped { escaped = false } else if *c == '\\' { escaped = true } else if *c == '"' { inside = false }
        true
    }).collect()
}

#[cfg(test)]
#[path = "rooms_tests.rs"]
mod tests;
