//! Guards against source that would overflow the stack.
//!
//! oxc's parser, visitors and printer recurse once per syntax level. A stack overflow aborts the process and can't be
//! caught, so `check` measures nesting first with a flat token scan, and `on_deep_stack` runs oxc with ample room.
use crate::{Diagnostic, Severity};
use std::sync::mpsc;

/// Deepest accepted nesting, in the units counted by [`check`]. Hand-written code stays below 100, bundles below 1,000.
pub const MAX_DEPTH: u32 = 4_000;
/// Backstop, should the scan ever count too little: the stack grows with the source, because each level costs at least
/// one byte of source. Only address space is reserved; pages are committed when used. The test `stack_fits_any_source`
/// checks that this is at least twice what the costliest syntax needs.
const STACK_PER_BYTE: usize = if cfg!(debug_assertions) { 32 << 10 } else { 8 << 10 };
const STACK_MIN: usize = if cfg!(debug_assertions) { 256 << 20 } else { 64 << 20 };
/// Sources up to this size may be compiled even when the scan can't settle on a depth, relying on the backstop alone.
const TRUST_STACK_BELOW: usize = 32 << 10;

fn stack_size(source_len: usize) -> usize { source_len.saturating_mul(STACK_PER_BYTE).max(STACK_MIN) }

/// Runs `job`, which parses `source_len` bytes, on a thread with a large enough stack. `exists` stays on the calling
/// thread, so it need not be `Sync`. A panic inside `job` becomes an Err with its message.
pub fn on_deep_stack<T: Send>(source_len: usize, exists: &dyn Fn(&str) -> bool, job: impl FnOnce(&dyn Fn(&str) -> bool) -> T + Send) -> Result<T, String> {
    on_stack(stack_size(source_len), exists, job)
}
fn on_stack<T: Send>(stack: usize, exists: &dyn Fn(&str) -> bool, job: impl FnOnce(&dyn Fn(&str) -> bool) -> T + Send) -> Result<T, String> {
    let (ask, questions) = mpsc::channel::<String>();
    let (reply, answers) = mpsc::channel::<bool>();
    std::thread::scope(|scope| {
        let worker = std::thread::Builder::new().name("script-compiler".into()).stack_size(stack)
            .spawn_scoped(scope, move || job(&|path: &str| ask.send(path.into()).is_ok() && answers.recv().unwrap_or(false)))
            .map_err(|e| format!("could not start the compiler thread: {e}"))?;
        // Ends when the worker drops `ask`, by finishing or by panicking.
        for path in questions { if reply.send(exists(&path)).is_err() { break; } }
        worker.join().map_err(|panic| {
            let text = panic.downcast_ref::<String>().map(String::as_str).or_else(|| panic.downcast_ref::<&str>().copied());
            text.unwrap_or("unknown error").to_string()
        })
    })
}

/// What came before the current token.
#[derive(Clone, Copy, PartialEq)]
enum Previous {
    Start, Semicolon, Operator, Dot,
    /// A value just ended: name, literal, `)`, `]`.
    Operand,
    /// The `)` of `if (...)` and friends; a statement follows.
    Header,
    /// `}`
    Brace,
    /// `if`, `for`, `while`, `with`: the next `(` is a header.
    Control,
    /// `else`, `do`, `try`, `finally`: a statement follows, still nested in the current one.
    Body,
}
/// What a `/` after the current token is.
#[derive(Clone, Copy, PartialEq)]
enum Slash {
    Regex, Divide,
    /// Depends on context the scan doesn't track, such as whether `as` is a variable here. Both are followed.
    Either,
}
#[derive(Clone, Copy, PartialEq)]
enum Kind { Paren { header: bool, word: bool, after_async: bool }, Bracket, Brace, Template }
#[derive(Clone)]
struct Level {
    kind: Kind,
    /// Operators since the last point where the parser returned to this level's list of items.
    chain: u32,
    /// Statements nested without braces: `if (a) if (b)`, `else if`.
    control: u32,
    /// Open `<` in TypeScript, where `,` does not end the nesting.
    angles: u32,
}
impl Level { fn new(kind: Kind) -> Self { Self { kind, chain: 0, control: 0, angles: 0 } } }

const OPERATORS: [&str; 34] = [
    ">>>=", "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=",
    "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "**", "<<", ">>", "::",
];
/// Words that take an operand on their right.
const PREFIX: [&str; 22] = [
    "typeof", "void", "delete", "new", "await", "yield", "async", "return", "throw", "function", "class", "keyof", "readonly", "unique",
    "infer", "abstract", "asserts", "default", "export", "const", "let", "var",
];
/// Words between two operands.
const INFIX: [&str; 8] = ["in", "of", "instanceof", "as", "satisfies", "extends", "implements", "is"];

/// Reserved words that can't end a value, so a `/` after them starts a regular expression.
const BEFORE_REGEX: [&str; 13] = ["typeof", "void", "delete", "new", "return", "throw", "case", "do", "else", "in", "instanceof", "default", "extends"];
/// oxc tries an unfinished `async (` both as a call and as an arrow function, so its time doubles with each one that is
/// open inside another: 15 take 20 ms, 24 take 10 s. Real code stays far below.
const MAX_ASYNC_CALLS: u32 = 14;
/// Readings followed at once before giving up on an exact answer.
const MAX_READINGS: usize = 16;

#[derive(Debug, PartialEq)]
pub enum Problem { TooDeep(usize), Unclear(usize), AsyncCalls(usize) }

/// Rejects nesting beyond MAX_DEPTH, with the byte offset of the token where it is passed. Never recurses.
///
/// Counts at least one unit per level of syntax. Text is only skipped (strings, comments, regular expressions) where
/// its kind is certain; where a `/` could be a division or a regular expression both readings are followed.
pub fn check(source: &str, typescript: bool) -> Result<(), Problem> {
    match measure(source, typescript, MAX_DEPTH) {
        Err(Problem::Unclear(_)) if source.len() <= TRUST_STACK_BELOW => Ok(()),
        result => result.map(|_| ()),
    }
}

/// One way of reading the source so far.
#[derive(Clone)]
struct Reading {
    i: usize,
    outer: Vec<Level>,
    level: Level,
    /// Depth of everything in `outer`, plus one per open level.
    base: u32,
    previous: Previous,
    slash: Slash,
    /// A line break since the last token.
    newline: bool,
    /// The last token was `:`.
    colon: bool,
    /// The last token was `async`.
    after_async: bool,
    /// Open `async (`.
    async_calls: u32,
    /// The parser gives up here: a closing bracket that doesn't match, or a string without an end.
    broken: bool,
}

fn measure(source: &str, typescript: bool, limit: u32) -> Result<u32, Problem> {
    let mut readings = vec![Reading {
        // A hashbang line.
        i: if source.starts_with("#!") { source.find(['\n', '\r', '\u{2028}', '\u{2029}']).unwrap_or(source.len()) } else { 0 },
        outer: vec![], level: Level::new(Kind::Brace), base: 0, previous: Previous::Start, slash: Slash::Regex, newline: false, colon: false, after_async: false, async_calls: 0, broken: false,
    }];
    let mut deepest = 0;
    while !readings.is_empty() {
        // Advance the reading that is furthest behind, so that readings can meet again.
        let at = if readings.len() == 1 { 0 } else { (0..readings.len()).min_by_key(|&r| readings[r].i).expect("not empty") };
        let reading = &mut readings[at];
        let depth = reading.base + reading.level.chain + reading.level.control;
        deepest = deepest.max(depth);
        if depth > limit { return Err(Problem::TooDeep(reading.i.min(source.len()))); }
        if reading.async_calls > MAX_ASYNC_CALLS { return Err(Problem::AsyncCalls(reading.i.min(source.len()))); }
        if reading.i >= source.len() { readings.swap_remove(at); continue; }
        let fork = reading.step(source, typescript);
        if fork.is_none() && readings.len() == 1 { continue; }
        // With a single reading left there is nothing to choose, so carry on and count the rest.
        if readings[at].broken { if readings.len() > 1 { readings.swap_remove(at); continue; } readings[at].broken = false; }
        if let Some(fork) = fork { readings.push(fork); }
        let mut r = 0;
        while r < readings.len() {
            if r != at && readings[r].same_place(&readings[at]) {
                let other = readings[r].clone();
                readings[at].take_larger(&other);
                readings.swap_remove(r);
                break;
            }
            r += 1;
        }
        if readings.len() > MAX_READINGS { return Err(Problem::Unclear(readings.iter().map(|r| r.i).min().unwrap_or(0))); }
    }
    Ok(deepest)
}

impl Reading {
    fn same_place(&self, other: &Self) -> bool {
        self.i == other.i && self.previous == other.previous && self.slash == other.slash && self.newline == other.newline
            && self.level.kind == other.level.kind && self.outer.len() == other.outer.len()
            && self.outer.iter().zip(&other.outer).all(|(a, b)| a.kind == b.kind)
    }
    fn take_larger(&mut self, other: &Self) {
        for (a, b) in self.outer.iter_mut().chain([&mut self.level]).zip(other.outer.iter().chain([&other.level])) {
            a.chain = a.chain.max(b.chain);
            a.control = a.control.max(b.control);
            a.angles = a.angles.max(b.angles);
        }
        self.base = self.outer.iter().map(|l| 1 + l.chain + l.control).sum();
    }
    fn open(&mut self, kind: Kind) {
        self.base += 1 + self.level.chain + self.level.control;
        self.outer.push(std::mem::replace(&mut self.level, Level::new(kind)));
        self.previous = Previous::Start;
        self.slash = Slash::Regex;
    }
    /// Returns the closed kind.
    fn close(&mut self) -> Kind {
        let closed = self.level.kind;
        if let Some(level) = self.outer.pop() {
            if matches!(closed, Kind::Paren { after_async: true, .. }) { self.async_calls -= 1; }
            self.level = level;
            self.base -= 1 + self.level.chain + self.level.control;
        }
        closed
    }

    /// Reads one token or piece of white space. Returns the other reading if there are two.
    fn step(&mut self, source: &str, typescript: bool) -> Option<Self> {
        let b = source.as_bytes();
        let at = |i: usize| b.get(i).copied().unwrap_or(0);
        let i = self.i;
        let c = at(i);

        if self.level.kind == Kind::Template {
            match c {
                b'\\' => self.i += 2,
                b'`' => { self.i += 1; self.close(); self.previous = Previous::Operand; self.slash = Slash::Divide; self.newline = false; }
                b'$' if at(i + 1) == b'{' => { self.i += 2; self.open(Kind::Brace); self.newline = false; }
                _ => self.i += 1,
            }
            return None;
        }

        if c.is_ascii_whitespace() || c == 0x0b { self.newline |= c == b'\n' || c == b'\r'; self.i += 1; return None; }
        if c >= 0x80 {
            if let Some(space) = space_at(source, i) { self.newline |= is_line_separator(space); self.i += space.len_utf8(); return None; }
        }
        if c == b'/' && at(i + 1) == b'/' {
            while self.i < b.len() && !ends_line(b, self.i) { self.i += 1; }
            return None;
        }
        if c == b'/' && at(i + 1) == b'*' {
            self.i += 2;
            while self.i < b.len() && !(at(self.i) == b'*' && at(self.i + 1) == b'/') { self.newline |= ends_line(b, self.i); self.i += 1; }
            self.i += 2;
            return None;
        }
        let after_async = std::mem::take(&mut self.after_async);
        if c == b'/' && self.slash != Slash::Divide {
            let mut regex = self.clone();
            regex.i = end_of_regex(b, i);
            regex.previous = Previous::Operand;
            regex.slash = Slash::Divide;
            regex.newline = false;
            // Also when it certainly is a regular expression but isn't closed on this line.
            if self.slash == Slash::Regex && at(regex.i - 1) == b'/' && regex.i > i + 1 { *self = regex; return None; }
            self.operator(b, typescript);
            return Some(regex);
        }

        let word = &source[i..if c.is_ascii_digit() { i } else { end_of_word(source, i) }];
        let is_name = self.previous == Previous::Dot || (!word.is_empty() && word != "default" && source[i + word.len()..].trim_start().starts_with(':'));
        let infix = !is_name && INFIX.contains(&word) && self.previous != Previous::Start && self.previous != Previous::Semicolon;
        let continues_statement = !is_name && matches!(word, "else" | "while" | "catch" | "finally");
        // oxc still sees keywords through escapes (`typ\\u{65}of`), so such a word could be any of them.
        let escaped = word.contains('\\');
        let starts_value = !infix && !escaped && (!word.is_empty() || matches!(c, b'"' | b'\'' | b'@' | b'~') || c.is_ascii_digit() || (c == b'!' && at(i + 1) != b'='));
        // A value directly after a value: a new statement or class member. The same without a line break happens
        // only after a header or block, or with contextual keywords, which must not end the count.
        let boundary = match self.previous {
            Previous::Semicolon => true,
            Previous::Operand => starts_value && self.newline,
            Previous::Header => starts_value || c == b'{',
            // `{}!` can also be a non-null assertion on an object.
            Previous::Brace => (starts_value && (c != b'!' || self.newline)) || c == b'{',
            _ => false,
        };
        if boundary {
            self.level.chain = 0;
            self.level.angles = 0;
            if self.previous != Previous::Header && !continues_statement { self.level.control = 0; }
        }

        if !word.is_empty() {
            self.i += word.len();
            self.newline = false;
            self.after_async = (word == "async" && !is_name) || escaped;
            let colon = std::mem::take(&mut self.colon);
            let special = PREFIX.contains(&word) || INFIX.contains(&word) || BEFORE_REGEX.contains(&word) || escaped
                || matches!(word, "if" | "for" | "while" | "with" | "try" | "finally");
            self.slash = match special {
                true if BEFORE_REGEX.contains(&word) && self.previous != Previous::Dot => Slash::Regex,
                true => Slash::Either,
                false => Slash::Divide,
            };
            self.previous = match word {
                _ if escaped && self.previous != Previous::Dot => { self.level.chain += 1; Previous::Operator }
                _ if is_name => Previous::Operand,
                "if" | "for" | "while" | "with" => { self.level.control += 1; Previous::Control }
                "do" => { self.level.control += 1; Previous::Body }
                "else" | "try" | "finally" => Previous::Body,
                // `case 1: case 2:` is a flat list.
                "case" => { if colon { self.level.chain = 0; } self.level.chain += 1; Previous::Operator }
                _ if infix || PREFIX.contains(&word) => { self.level.chain += 1; Previous::Operator }
                _ => Previous::Operand,
            };
            return None;
        }
        self.colon = c == b':';
        match c {
            b'"' | b'\'' => {
                self.i += 1;
                while self.i < b.len() && at(self.i) != c && !matches!(at(self.i), b'\n' | b'\r') {
                    self.i += match (at(self.i), at(self.i + 1), at(self.i + 2)) { (b'\\', b'\r', b'\n') => 3, (b'\\', ..) => 2, _ => 1 };
                }
                self.broken = at(self.i) != c;
                self.i += 1;
                self.previous = Previous::Operand;
                self.slash = Slash::Divide;
            }
            b'`' => {
                self.i += 1;
                self.level.chain += 1;
                self.open(Kind::Template);
            }
            b'0'..=b'9' => {
                while at(self.i).is_ascii_alphanumeric() || at(self.i) == b'_' { self.i += 1; }
                if at(self.i) == b'.' && at(self.i + 1).is_ascii_digit() {
                    self.i += 1;
                    while at(self.i).is_ascii_alphanumeric() || at(self.i) == b'_' { self.i += 1; }
                }
                self.previous = Previous::Operand;
                self.slash = Slash::Divide;
            }
            b'(' | b'[' | b'{' => {
                self.i += 1;
                if c == b'(' && after_async { self.async_calls += 1; }
                self.open(match c {
                    // `for await (...)` is a header too, and `a.if(...)` is not.
                    b'(' => Kind::Paren { header: self.previous == Previous::Control, word: self.slash == Slash::Either, after_async },
                    b'[' => Kind::Bracket,
                    _ => Kind::Brace,
                });
            }
            b')' | b']' | b'}' => {
                self.i += 1;
                let matches = !self.outer.is_empty() && match self.level.kind { Kind::Paren { .. } => c == b')', Kind::Bracket => c == b']', Kind::Brace => c == b'}', Kind::Template => false };
                if !matches { self.broken = true; self.newline = false; self.slash = Slash::Either; return None; }
                let closed = self.close();
                (self.previous, self.slash) = match closed {
                    // `${...}`: the template goes on.
                    _ if self.level.kind == Kind::Template => return None,
                    Kind::Paren { header: true, .. } => (Previous::Header, Slash::Either),
                    Kind::Brace => (Previous::Brace, Slash::Either),
                    Kind::Paren { word: true, .. } => { self.level.chain += 1; (Previous::Operand, Slash::Either) }
                    _ => { self.level.chain += 1; (Previous::Operand, Slash::Divide) }
                };
            }
            b';' => { self.i += 1; self.level.chain = 0; self.level.angles = 0; self.previous = Previous::Semicolon; self.slash = Slash::Regex; }
            b',' => { self.i += 1; self.level.chain = self.level.angles; self.previous = Previous::Operator; self.slash = Slash::Regex; }
            _ => self.operator(b, typescript),
        }
        self.newline = false;
        None
    }

    fn operator(&mut self, b: &[u8], typescript: bool) {
        let rest = &b[self.i..];
        let length = OPERATORS.iter().find(|o| rest.starts_with(o.as_bytes())).map_or(1, |o| o.len());
        let token = &rest[..length];
        self.i += length;
        self.level.chain += 1;
        self.slash = match token {
            b"." | b"?." | b">" | b">>" | b">>>" => Slash::Either,
            // `a! / b`, `a++ / b`
            b"!" | b"++" | b"--" if self.slash != Slash::Regex => Slash::Either,
            _ => Slash::Regex,
        };
        self.previous = match token {
            b"." | b"?." => Previous::Dot,
            b"!" | b"++" | b"--" if self.previous == Previous::Operand && !self.newline => Previous::Operand,
            b"<" if typescript => { self.level.angles += 1; Previous::Operator }
            b">" | b">>" | b">>>" if self.level.angles > 0 => { self.level.angles = self.level.angles.saturating_sub(length as u32); Previous::Operand }
            _ => Previous::Operator,
        };
        self.newline = false;
    }
}

fn is_word(c: u8) -> bool { c.is_ascii_alphanumeric() || matches!(c, b'_' | b'$' | b'\\' | b'#') || c >= 0x80 }
/// Escapes are read exactly as oxc does, including how it recovers from invalid ones.
fn end_of_word(source: &str, mut i: usize) -> usize {
    let b = source.as_bytes();
    while i < b.len() && is_word(b[i]) {
        if b[i] >= 0x80 && space_at(source, i).is_some() { break; }
        if b[i] != b'\\' { i += 1; continue; }
        i += 1;
        if b.get(i) == Some(&b'u') {
            i += 1;
            if b.get(i) == Some(&b'{') {
                i += 1;
                while b.get(i).is_some_and(u8::is_ascii_hexdigit) { i += 1; }
                if b.get(i) == Some(&b'}') { i += 1; }
            }
        } else {
            i += source[i..].chars().next().map_or(0, char::len_utf8);
        }
    }
    i
}
fn is_line_separator(c: char) -> bool { matches!(c, '\u{2028}' | '\u{2029}') }
/// Non-ASCII white space starting at byte `i`. None inside a character.
fn space_at(source: &str, i: usize) -> Option<char> {
    let c = source.get(i..)?.chars().next()?;
    (c.is_whitespace() || matches!(c, '\u{200b}' | '\u{feff}')).then_some(c)
}
fn ends_line(b: &[u8], i: usize) -> bool {
    matches!(b[i], b'\n' | b'\r') || (b[i] == 0xe2 && b.get(i + 1) == Some(&0x80) && matches!(b.get(i + 2), Some(0xa8 | 0xa9)))
}
/// `i` is at the opening slash. Ends after the closing one, or at the end of the line.
fn end_of_regex(b: &[u8], mut i: usize) -> usize {
    i += 1;
    let mut class = false;
    while i < b.len() && !ends_line(b, i) {
        match b[i] {
            b'/' if !class => return i + 1,
            b'\\' if i + 1 < b.len() && !ends_line(b, i + 1) => i += 1,
            b'[' => class = true,
            b']' => class = false,
            _ => {}
        }
        i += 1;
    }
    i
}

pub fn diagnostic(path: &str, problem: &Problem, line: u32, column: u32) -> Diagnostic {
    let message = match problem {
        Problem::TooDeep(_) => format!("This code is nested too deeply (more than {MAX_DEPTH} levels). Split the expression into smaller parts"),
        Problem::AsyncCalls(_) => format!("More than {MAX_ASYNC_CALLS} \"async (\" are open inside each other here. Close them or split the expression"),
        Problem::Unclear(_) => "Too many \"/\" here could be either a division or a regular expression. Add parentheses or split the file".into(),
    };
    Diagnostic {
        path: path.into(), line, column, end_line: None, end_column: None, severity: Severity::Error, source: "script".into(), message,
    }
}

#[cfg(test)]
#[path = "nesting_tests.rs"]
mod tests;
