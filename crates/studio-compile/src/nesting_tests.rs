use super::*;
use crate::{compile_script, script_info, ScriptOptions};

/// (name, code with n levels of one construct). All are valid TypeScript.
fn shapes(n: usize) -> Vec<(&'static str, String)> {
    let r = |s: &str| s.repeat(n);
    let wrap = |open: &str, mid: &str, close: &str| format!("export const s = {}{mid}{};\n", r(open), r(close));
    vec![
        ("array", wrap("[", "1", "]")),
        ("paren", wrap("(", "1", ")")),
        ("object", wrap("{a:", "1", "}")),
        ("call args", wrap("f(", "1", ")")),
        ("blocks", format!("{}{}\n", r("{"), r("}"))),
        ("functions", wrap("function(){return ", "1", "}")),
        ("named functions", wrap("1+function g(){return ", "1", "}")),
        ("function sum", format!("export const s = 1{};\n", r(" + function g(){}"))),
        ("classes", wrap("class{x=", "1", "}")),
        ("heritage", format!("export const s = {}Object{};\n", r("class extends "), r("{}"))),
        ("arrow blocks", wrap("()=>{return ", "1", "}")),
        ("method chain", format!("export const s = o{};\n", r(".a()"))),
        ("method chain on lines", format!("export const s = o{};\n", r("\n  .a()"))),
        ("member chain", format!("export const s = o{};\n", r(".a"))),
        ("keyword members", format!("export const s = o{};\n", r(".if"))),
        ("number member chain", format!("export const s = 1.{};\n", r(".a"))),
        ("optional chain", format!("export const s = o{};\n", r("?.a"))),
        ("index chain", format!("export const s = o{};\n", r("[0]"))),
        ("string sum", format!("export const s = \"a\"{};\n", r(" + \"a\""))),
        ("logic", format!("export const s = a{};\n", r(" && a || a"))),
        ("power", format!("export const s = 2{};\n", r(" ** 2"))),
        ("instanceof", format!("export const s = a{};\n", r(" instanceof a"))),
        ("ternary", format!("export const s = {}1;\n", r("a ? 1 : "))),
        ("ternary middle", format!("export const s = {}1{};\n", r("a ? "), r(" : 1"))),
        ("assignment", format!("let a; {}1;\n", r("a = "))),
        ("not", wrap("!", "a", "")),
        ("tilde", wrap("~", "a", "")),
        ("minus", wrap("- ", "a", "")),
        ("typeof", wrap("typeof ", "a", "")),
        ("await", wrap("await ", "a", "")),
        ("new", format!("export const s = {}A{};\n", r("new "), r("()"))),
        ("arrows", wrap("a => ", "1", "")),
        ("async arrows", wrap("async a => ", "1", "")),
        ("comma arrows", wrap("a => (1, ", "1", ")")),
        ("else if", format!("{}{{}}\n", r("if(x){}else "))),
        ("else if, commas", format!("{};\n", r("if(x)a,b;else ") + "a")),
        ("else if on lines", format!("{}a\n", r("if (x)\n  a\nelse "))),
        ("nested if", format!("{};\n", r("if(x)"))),
        ("nested do", format!("{};{}\n", r("do "), r("while(x);"))),
        ("nested for", format!("{};\n", r("for(;;)"))),
        ("labels", format!("{};\n", (0..n).map(|i| format!("l{i}:")).collect::<String>())),
        ("templates", wrap("`${", "1", "}`")),
        ("tagged templates", format!("export const s = o{};\n", r("`a`"))),
        ("regex between", format!("export const s = a{};\n", r(" + /[/\"]`{/.b"))),
        ("regex after header", format!("if (a) /`/.a; export const s = {}1{};\n", r("["), r("]"))),
        ("regex after block", format!("{{}} /`/.a; export const s = {}1{};\n", r("["), r("]"))),
        ("as", format!("export const s = a{};\n", r(" as any"))),
        ("non-null", format!("export const s = a{};\n", r("!"))),
        ("generics", format!("export type S = {}1{};\n", r("A<"), r(">"))),
        ("generics with commas", format!("export type S = {}1{};\n", r("A<1, "), r(">"))),
        ("comparison pairs", format!("export const s = a{};\n", r(" < a > (a)"))),
        ("conditional types", format!("export type S<T> = {}1;\n", r("T extends 1 ? 1 : "))),
        ("keyof", format!("export type S = {}1;\n", r("keyof "))),
        ("array types", format!("export type S = 1{};\n", r("[]"))),
        ("function types", format!("export type S = {}1;\n", r("(a: 1) => "))),
        ("predicate types", format!("export type S = {}1;\n", r("(a: 1) => a is "))),
        ("constructor types", format!("export type S = {}1;\n", r("abstract new () => "))),
        ("comments between", format!("export const s = {}1{};\n", r("[/* ] */ // ]\n"), r("]"))),
    ]
}
fn compile(source: &str, minify: bool) -> Result<crate::CompiledScript, Vec<Diagnostic>> {
    compile_script("a.ts", source, &|_| false, ScriptOptions { minify, source_map: true })
}
/// Like tokio's and rayon's workers.
fn on_small_stack(job: impl FnOnce() + Send + 'static) { std::thread::Builder::new().stack_size(2 << 20).spawn(job).unwrap().join().unwrap(); }

#[test]
fn deep_code_is_rejected_with_a_position() {
    on_small_stack(|| {
        for n in [5_000, 20_000] {
            for (name, source) in shapes(n) {
                let found = compile(&source, false).expect_err(name);
                assert!(found[0].message.contains("nested too deeply"), "{name}: {found:?}");
                assert!(found[0].line > 1 || found[0].column > 1, "{name}: {found:?}");
                assert!(script_info("a.ts", &source).is_err(), "{name}");
            }
        }
        assert!(compile(&"[".repeat(1_000_000), false).is_err());
    });
}

fn assert_too_deep(name: &str, source: &str) {
    for ts in [false, true] { assert!(matches!(measure(source, ts, MAX_DEPTH), Err(Problem::TooDeep(_))), "{name}"); }
    let found = script_info("a.ts", source).expect_err(name);
    assert!(found[0].message.contains("nested too deeply"), "{name}: {found:?}");
}

/// Ways to make a scanner skip code that the parser reads. 3 million levels overflow any fixed-size stack.
#[test]
fn hiding_places_are_searched() {
    on_small_stack(|| {
        // The scan stops at the limit, so only the plain form needs the full 3 million; the rest would just cost time.
        for start in ["", "// x\u{2028}", "let is = 1; is / "] { assert_too_deep(start, &format!("{start}let y = {};", "(".repeat(3_000_000)).replace("is / let y =", "let y = is /")); }
        let deep = format!("{}1{}", "(".repeat(20_000), ")".repeat(20_000));
        let mut cases = vec![];
        for end in ["\u{2028}", "\u{2029}", "\r", "\n"] { cases.push(format!("// x{end}let y = {deep};")); }
        for word in ["is", "as", "of", "async", "satisfies", "asserts", "keyof", "readonly", "unique", "infer", "abstract", "let", "implements", "yield", "await", "a.return", "a?.typeof", "a.in"] {
            cases.push(format!("let is = 1, as = 1; let y = {word} / {deep};"));
            cases.push(format!("let y = a + {word}\n/ {deep} / 2;"));
        }
        for start in [
            "a.if(x) / ", "a.while(x) / ", "x = {} / ", "x = function(){} / ", "x = class {} / ", "a! / ", "a++ / ", "a-- / ", "1. / ", "1./ ", "a > (b) / ", "a\u{a0}/ ",
            "'\\\r\n' + ", "typeof\u{a0}a / ", "/[/]`/.a + ", "if (a) /`/.a; x = ", "for await (a of b) /`/.a; x = ", "return\u{feff}/`/.a + ", "{}\n/`/.a + ", "a\n++\n/`/.a + ",
            "/* \u{2028} */ ", "`${1}` / ", "`${`}`}` / ", "a?.5:1 / ", "x = /\\// + ", "#!`\n", "\u{feff}", "\u{ff}/ ",
        ] { cases.push(format!("{start}{deep};")); }
        for source in &cases { assert_too_deep(&source.chars().take(60).collect::<String>(), source); }
    });
}

#[test]
fn both_readings_of_a_slash_meet_again() {
    for source in ["if (a) /[(]/.test(b);\n", "x = is / 2;\n", "{}\n/['\"(]/.test(b);\n", "x = a.b! / 2 + a++ / 3;\n", "y = {} / 1;\n"] {
        let depth = measure(&source.repeat(5_000), true, u32::MAX);
        assert!(depth.as_ref().is_ok_and(|d| *d < 20), "{source}: {depth:?}");
    }
}

#[derive(Default)]
struct TreeDepth { now: u32, max: u32 }
impl<'a> oxc::ast_visit::Visit<'a> for TreeDepth {
    fn enter_node(&mut self, _: oxc::ast::AstKind<'a>) { self.now += 1; self.max = self.max.max(self.now); }
    fn leave_node(&mut self, _: oxc::ast::AstKind<'a>) { self.now -= 1; }
}

/// Readings are dropped where they stop making sense. That is only safe if oxc doesn't read on from there.
#[test]
fn the_parser_stops_where_readings_are_dropped() {
    use oxc::{allocator::Allocator, ast_visit::Visit, parser::Parser, span::SourceType};
    let bad = ["'a\n", "\"a\n", "'a\r", "'a", ")", "]", "}"];
    let opened = ["(", "[", "x = {a: ", "f(a, ", "x = [a, ", "class A { x = ", "x = `${a", "if (a", "function f(a", "function f() { ", "x = (a", "type A = [1", "let {a", "let [a", "for (;;", "switch (a) { case 1: ", "import {a", "@a(", "a?.[1", "x = a as B<1", ""];
    for open in opened {
        for token in bad {
            if (token == ")" && open.contains('(') && !open.contains(['{', '['])) || (token == "]" && open.contains('[')) || (token == "}" && open.contains('{')) { continue; }
            for kind in [SourceType::ts(), SourceType::mjs()] {
                for tail in [" + ", ";", "\n", ")", "}", "}}", "]"] {
                    let allocator = Allocator::default();
                    let source = format!("{open}{token}{tail}{}1", "[".repeat(50));
                    let full = format!("{source}{}", "]".repeat(50));
                    let mut depth = TreeDepth::default();
                    depth.visit_program(&Parser::new(&allocator, &full, kind).parse().program);
                    assert!(depth.max < 50, "{source:?}");
                }
            }
        }
    }
}

/// The backstop: without the scan, no syntax needs more than half of the stack that its size reserves.
#[test]
fn stack_fits_any_source() {
    for (name, source) in shapes(if cfg!(debug_assertions) { 1_500 } else { 6_000 }) {
        let stack = source.len() * STACK_PER_BYTE / 2;
        for minify in [false, true] {
            // Quadratic in the minifier; its recursion is the same as for "else if".
            if minify && matches!(name, "nested if" | "nested for" | "nested do") { continue; }
            eprintln!("{name} minify={minify}");
            on_stack(stack, &|_| false, |exists| { let _ = crate::script::compile("a.ts", &source, exists, ScriptOptions { minify, source_map: false }); }).unwrap();
        }
    }
}

/// Repeats random fragments and compares the scan with the depth of oxc's tree. Set NESTING_FUZZ_SECONDS to run longer.
#[test]
fn scan_agrees_with_the_parser_on_random_code() {
    use oxc::{allocator::Allocator, ast_visit::Visit, parser::Parser, span::SourceType};
    const PIECES: [&str; 100] = [
        "(", ")", "[", "]", "{", "}", "`", "${", "/", "/", "/", "/", "*", "+", "-", "!", "~", "++", "--", "=", "=>", "=>", "?", ":", "?.", ".", ".", ",", ";", "<", ">", ">>", "&&", "??", "|", "...", "@", "#a",
        " ", "\n", "\r\n", "\u{2028}", "\u{a0}", "\u{feff}", "//", "/*", "*/", "\\", "'", "\"", "'s'", "1", "1.", ".5", "0x1", "2n", "a", "b", "é", "T",
        "is ", "as ", "of ", "in ", "async ", "await ", "yield ", "typeof ", "new ", "void ", "return ", "if(a)", "else ", "for(;;)", "while(a)", "do ", "case ", "default:", "class ", "extends ", "function ", "f(){", "let ",
        "keyof ", "infer ", "abstract ", "satisfies ", "asserts ", "/[/`]/", "/a/g", "(a)", "()", "{}", "[]", "a:", "\n/", " / ", "instanceof ", "static ", "get ",
    ];
    let seconds = std::env::var("NESTING_FUZZ_SECONDS").ok().and_then(|s| s.parse().ok()).unwrap_or(2.0);
    let seed = std::env::var("NESTING_FUZZ_SEED").ok().and_then(|s| s.parse().ok()).unwrap_or(0x9e37_79b9_7f4a_7c15u64);
    // A hang would otherwise only show as a test that never ends.
    let current = std::sync::Arc::new(std::sync::Mutex::new((std::time::Instant::now(), String::new(), false)));
    let watched = current.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(1));
        let now = watched.lock().unwrap();
        if now.2 { return; }
        if now.0.elapsed().as_secs() >= 20 { eprintln!("hangs in {}", now.1); std::process::exit(1); }
    });
    let failure = on_stack(1 << 30, &|_| false, |_| {
        let mut state = seed;
        let mut random = |n: usize| { state ^= state << 13; state ^= state >> 7; state ^= state << 17; (state >> 11) as usize % n };
        let (start, mut runs, mut parsed_runs) = (std::time::Instant::now(), 0u32, 0u32);
        while start.elapsed().as_secs_f64() < seconds {
            let mut fragment = |max: usize| { let n = random(max + 1); (0..n).map(|_| PIECES[random(PIECES.len())]).collect::<String>() };
            let (lead, open, middle, close) = (fragment(4), fragment(6), fragment(3), fragment(4));
            let source = format!("{lead}{}{middle}{}", open.repeat(60), close.repeat(60));
            for ts in [true, false] {
                runs += 1;
                let step = |name: &str| *current.lock().unwrap() = (std::time::Instant::now(), format!("{name}, ts={ts}: {lead:?} {open:?}*60 {middle:?} {close:?}*60"), false);
                step("scan");
                let scanned = measure(&source, ts, u32::MAX);
                // The parser would take minutes; `unfinished_async_calls_are_refused` covers these.
                if matches!(scanned, Err(Problem::AsyncCalls(_))) { continue; }
                step("parser");
                let allocator = Allocator::default();
                let parsed = Parser::new(&allocator, &source, if ts { SourceType::ts() } else { SourceType::mjs() }).parse();
                if parsed.fatal_error { continue; }
                parsed_runs += 1;
                let mut depth = TreeDepth::default();
                depth.visit_program(&parsed.program);
                match scanned {
                    // A level of syntax is at most a handful of tree nodes.
                    Ok(scanned) if depth.max > scanned * 6 + 60 => return Some(format!("ts={ts} tree={} scan={scanned}: {lead:?} {open:?}*60 {middle:?} {close:?}*60", depth.max)),
                    _ => {}
                }
            }
        }
        eprintln!("{runs} runs, {parsed_runs} parsed");
        None
    }).unwrap();
    current.lock().unwrap().2 = true;
    assert_eq!(failure, None);
}

/// The scan must count every construct at least once per level, or it could be bypassed.
#[test]
fn every_shape_is_counted() {
    for (name, source) in shapes(1_000) {
        let depth = measure(&source, true, u32::MAX).unwrap();
        assert!((1_000..=5_100).contains(&depth), "{name}: {depth}");
    }
}

/// Everything the scan lets through must fit the stack, for every shape and through the minifier.
#[test]
fn accepted_code_compiles() {
    on_small_stack(|| {
        for (name, source) in shapes(50) {
            for minify in [false, true] { compile(&source, minify).unwrap_or_else(|e| panic!("{name}: {e:?}")); }
        }
        // The deepest version of each shape that passes the scan.
        for (name, unit) in shapes(1_000).iter().map(|(name, source)| (*name, measure(source, true, u32::MAX).unwrap())) {
            let n = (MAX_DEPTH as usize - 20) * 1_000 / unit as usize;
            let source = shapes(n).into_iter().find(|s| s.0 == name).unwrap().1;
            assert!(check(&source, true).is_ok(), "{name}");
            // Some shapes hit oxc's own limits; the point is that nothing overflows.
            for minify in [false, true] { let _ = compile(&source, minify); }
        }
    });
}

#[test]
fn long_flat_code_is_shallow() {
    let n = 20_000;
    let flat = [
        ("statements", "a.b(c + 1);\n".repeat(n)),
        ("no semicolons", "a.b(c + 1)\nlet x = y ? 1 : 2\nif (a) b\nfor (const i of j) { k() }\n".repeat(n)),
        ("one line", "a.b(c+1);if(a)b;for(;;){break}".repeat(n)),
        ("array", format!("x = [{}]", "1.5, -2, 'a', b.c, ".repeat(n))),
        ("object", format!("x = {{{}}}", "a: 1, if: 2, b: c => c.d, get e() { return 1 }, ".repeat(n))),
        ("sequence", format!("{}0;", "a = b && c, d ? e() : f, ".repeat(n))),
        ("class", format!("class A {{ {} }}", "m() { return 1 } x = 1\n y: number = 2\n static z: Map<string, number>\n".repeat(n))),
        ("switch", format!("switch (a) {{ {} }}", "case 1: case 2: b(); break; case 3: { c } ".repeat(n))),
        ("functions", "function f(a) { return a }\nasync function g() {}\nclass B extends C {}\n".repeat(n)),
        ("whiles", "while (a) { b }\ndo { c } while (d)\n".repeat(200)),
    ];
    for (name, source) in flat {
        let depth = measure(&source, true, u32::MAX).unwrap();
        assert!(depth < 1_000, "{name}: {depth}");
    }
}

#[test]
fn position_is_where_the_limit_is_passed() {
    let found = compile(&format!("const é = '😀';\nconst b = {}", "[".repeat(9_000)), false).unwrap_err();
    assert_eq!(found[0].line, 2);
    assert!((3_990..=4_020).contains(&found[0].column), "{found:?}");
}

#[test]
fn scan_survives_broken_input() {
    for source in ["", "`", "`${", "`${`", "}", ")]}", "/", "/[", "'", "\"\\", "/*", "//", "é`", "a<b>>>>c", "\\", "...", "}`${}`}", "`\\", "😀 / 😀"] {
        for ts in [false, true] { assert!(measure(source, ts, u32::MAX).is_ok(), "{source}"); }
        let _ = compile(source, false);
    }
}

#[test]
fn panics_become_messages() {
    assert_eq!(on_deep_stack(0, &|_| false, |_| -> u8 { panic!("boom {}", 1) }), Err("boom 1".into()));
    assert_eq!(on_deep_stack(0, &|p| p == "a", |exists| (exists("a"), exists("b"))), Ok((true, false)));
}

#[test]
fn deep_shaders_do_not_overflow() {
    on_small_stack(|| {
        for (open, close) in [("(", ")"), ("{", "}"), ("if(true){", "}"), ("-", ""), ("a+", "")] {
            let source = format!("void surface(inout Surface s) {{ {}1.0{}; }}", open.repeat(20_000), close.repeat(20_000));
            assert!(crate::compile_shader("a.pbr.glsl", &source).0.is_some());
        }
    });
}

/// `NESTING_CORPUS=dir cargo test --release -p studio-compile -- --ignored real_files --nocapture`
#[test]
#[ignore = "needs a folder of scripts"]
fn real_files() {
    let mut folders = vec![std::path::PathBuf::from(std::env::var("NESTING_CORPUS").expect("NESTING_CORPUS"))];
    let (mut files, mut bytes, mut deepest, mut refused) = (0, 0, (0, String::new()), vec![]);
    let mut time = std::time::Duration::ZERO;
    while let Some(folder) = folders.pop() {
        for entry in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
            let (path, Ok(kind)) = (entry.path(), entry.file_type()) else { continue };
            if kind.is_dir() { folders.push(path); continue; }
            let name = path.display().to_string();
            if !kind.is_file() || ![".js", ".mjs", ".ts"].iter().any(|e| name.ends_with(e)) { continue; }
            let Ok(source) = std::fs::read_to_string(&path) else { continue };
            files += 1;
            bytes += source.len();
            let start = std::time::Instant::now();
            let result = measure(&source, name.ends_with(".ts"), MAX_DEPTH);
            if start.elapsed().as_millis() > 1_000 { println!("slow: {name} {} KB {:?}", source.len() >> 10, start.elapsed()); }
            time += start.elapsed();
            match result { Ok(d) if d > deepest.0 => deepest = (d, name), Err(e) => refused.push((name, source.len(), e)), _ => {} }
        }
    }
    println!("{files} files, {} MB in {time:?}, deepest {deepest:?}, refused {}: {refused:#?}", bytes >> 20, refused.len());
}

/// Bypasses the scan, so only the backstop protects. Uses several GB of memory.
#[test]
#[ignore = "needs a lot of memory; set NESTING_LEVELS"]
fn backstop_alone() {
    let n = std::env::var("NESTING_LEVELS").unwrap().parse().unwrap();
    let source = format!("let y = {}1{};", "(".repeat(n), ")".repeat(n));
    let result = on_deep_stack(source.len(), &|_| false, |exists| crate::script::compile("a.ts", &source, exists, ScriptOptions::default()).is_ok());
    println!("{n} levels, {} GB reserved: {result:?}", stack_size(source.len()) >> 30);
}

/// oxc's time doubles per level here, so these must never reach it. Found by `scan_agrees_with_the_parser_on_random_code`.
#[test]
fn unfinished_async_calls_are_refused() {
    for open in ["async (", "async(a, ", "[async (", "{ a: async (", "a ? async (", "async (x = ", "async /* */\n(", "\\u0061sync ("] {
        let start = std::time::Instant::now();
        let found = script_info("a.ts", &format!("x = {}await =>", open.repeat(40))).expect_err(open);
        assert!(found[0].message.contains("async"), "{open}: {found:?}");
        assert!(start.elapsed().as_secs() < 5, "{open}");
    }
    // As deep as hand-written code gets, finished or not, and names that only look like it.
    for source in [format!("x = {}1{};", "async (a = ".repeat(8), ") => 1".repeat(8)), format!("x = {}await =>", "async (".repeat(8)), format!("x = {}1{};", "a.async(".repeat(40), ")".repeat(40)), "f(async () => { await 1; });\n".repeat(200)] {
        let start = std::time::Instant::now();
        if let Err(found) = script_info("a.ts", &source) { assert!(!found[0].message.contains("are open inside"), "{found:?}"); }
        assert!(start.elapsed().as_secs() < 5);
    }
}
