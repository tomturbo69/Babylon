//! `*.pbr.glsl` surface-shader compiler. Format: docs/ARCHITECTURE.md, "Surface shaders".
//!
//! Only the structure is checked here (annotations, function extraction, names). GLSL semantics are checked by
//! the GPU driver, so every emitted block keeps its source lines and columns for error mapping.
use crate::{Diagnostic, Severity};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::LazyLock;

macro_rules! re {
    ($name:ident, $pattern:literal) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pattern).expect("valid regex"));
    };
}
re!(ANNOTATION, r"^//\s*@(\w+)[ \t]*(.*?)\s*$");
re!(UNIFORM, r#"^(\w+)\s+([^\s=\["]+)(?:\s*=\s*([^\["]*?))?(?:\s*\[([^\]]*)\])?(?:\s*"([^"]*)")?$"#);
re!(TEXTURE, r#"^([^\s"]+)(?:\s*"([^"]*)")?$"#);
re!(IDENT, r"[A-Za-z_][0-9A-Za-z_]*");
re!(ENTRY, r"\b(\w+)\s+(vertex|surface|main)\s*\(([^)]*)\)\s*(\{|;)?");
re!(PARAM, r"^\s*inout\s+(\w+)\s+(\w+)\s*$");
re!(FUNCTION, r"\b(?:void|bool|int|uint|float|[biu]?vec[234]|mat[234](?:x[234])?|[A-Z]\w*)\s+(\w+)\s*\([^)]*\)\s*\{");
re!(DEFINE, r"(?m)^[ \t]*#[ \t]*define[ \t]+(\w+)");
re!(VERSION, r"(?m)^[ \t]*#[ \t]*version\b");

const GLSL_RESERVED: &str = "attribute const uniform varying layout centroid flat smooth break continue do for while switch case default \
if else in out inout float int void bool true false invariant discard return struct lowp mediump highp precision uint buffer shared \
coherent volatile restrict readonly writeonly noperspective patch sample subroutine common partition active asm class union enum typedef \
template this resource goto inline noinline public static extern external interface long short double half fixed unsigned superp input \
output filter namespace using sampler2D sampler3D samplerCube sampler2DShadow samplerCubeShadow sampler2DArray sampler2DArrayShadow \
isampler2D isampler3D isamplerCube isampler2DArray usampler2D usampler3D usamplerCube usampler2DArray \
vec2 vec3 vec4 bvec2 bvec3 bvec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 mat2 mat3 mat4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4";
const GLSL_BUILTINS: &str = "radians degrees sin cos tan asin acos atan sinh cosh tanh asinh acosh atanh pow exp log exp2 log2 sqrt \
inversesqrt abs sign floor trunc round roundEven ceil fract mod modf min max clamp mix step smoothstep isnan isinf length distance dot \
cross normalize faceforward reflect refract matrixCompMult outerProduct transpose determinant inverse lessThan lessThanEqual greaterThan \
greaterThanEqual equal notEqual any all not textureSize texture textureProj textureLod textureOffset texelFetch textureGrad dFdx dFdy \
fwidth texture2D textureCube";
/// Names the runtime adds around user code.
const STUDIO_NAMES: &str = "time vertex surface main Vertex Surface";

/// Generated from Babylon's PBR shader sources: globals, `--`, then functions and macros.
static BABYLON_GLOBALS: LazyLock<HashSet<&str>> = LazyLock::new(|| babylon_section(0));
static BABYLON_FUNCTIONS: LazyLock<HashSet<&str>> = LazyLock::new(|| babylon_section(1));
fn babylon_section(index: usize) -> HashSet<&'static str> {
    let text = include_str!("babylon_names.txt");
    // '#' starts the header line.
    text.split("--").nth(index).unwrap_or("").lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')).collect()
}

struct Reporter<'a> { path: &'a str, source: &'a str, list: Vec<Diagnostic> }
impl Reporter<'_> {
    fn line_column(&self, offset: usize) -> (u32, u32) {
        let before = &self.source[..offset.min(self.source.len())];
        let start = before.rfind('\n').map_or(0, |i| i + 1);
        (line_of(self.source, offset), before[start..].encode_utf16().count() as u32 + 1)
    }
    fn add(&mut self, severity: Severity, start: usize, end: usize, message: impl Into<String>) {
        let ((line, column), (end_line, end_column)) = (self.line_column(start), self.line_column(end.max(start)));
        self.list.push(Diagnostic {
            path: self.path.into(), line, column, end_line: Some(end_line), end_column: Some(end_column),
            severity, message: message.into(), source: "shader".into(),
        });
    }
    fn error(&mut self, start: usize, end: usize, message: impl Into<String>) { self.add(Severity::Error, start, end, message) }
    fn warning(&mut self, start: usize, end: usize, message: impl Into<String>) { self.add(Severity::Warning, start, end, message) }
    fn failed(&self) -> bool { self.list.iter().any(|d| d.severity == Severity::Error) }
}

fn line_of(source: &str, offset: usize) -> u32 {
    source.as_bytes()[..offset.min(source.len())].iter().filter(|b| **b == b'\n').count() as u32 + 1
}

/// Overwrites a range with spaces, keeping newlines so offsets and lines stay valid.
fn blank(bytes: &mut [u8]) {
    for b in bytes { if *b != b'\n' { *b = b' ' } }
}
fn into_text(bytes: Vec<u8>) -> String { String::from_utf8(bytes).expect("whole comments or ASCII ranges were blanked") }

/// Blanks comments. Returns the text and the byte ranges of the line comments.
fn strip_comments(report: &mut Reporter) -> (String, Vec<(usize, usize)>) {
    let source = report.source;
    let (bytes, mut out, mut comments, mut i) = (source.as_bytes(), source.as_bytes().to_vec(), Vec::new(), 0);
    while i < bytes.len() {
        if bytes[i..].starts_with(b"//") {
            let end = source[i..].find('\n').map_or(bytes.len(), |n| i + n);
            blank(&mut out[i..end]);
            comments.push((i, end));
            i = end;
        } else if bytes[i..].starts_with(b"/*") {
            let end = match source[i + 2..].find("*/") {
                Some(n) => i + 2 + n + 2,
                None => { report.error(i, i + 2, "Unterminated block comment"); bytes.len() }
            };
            blank(&mut out[i..end]);
            i = end;
        } else { i += 1 }
    }
    (into_text(out), comments)
}

/// Blanks preprocessor lines (with `\` continuations), so braces inside macros don't count.
fn strip_directives(code: &str) -> String {
    let (mut out, mut offset, mut continued) = (code.as_bytes().to_vec(), 0, false);
    for line in code.split_inclusive('\n') {
        if continued || line.trim_start().starts_with('#') {
            blank(&mut out[offset..offset + line.len()]);
            continued = line.trim_end().ends_with('\\');
        }
        offset += line.len();
    }
    into_text(out)
}

/// Offsets of matching braces as (open, close). Reports unbalanced ones.
fn match_braces(code: &str, report: &mut Reporter) -> Vec<(usize, usize)> {
    let (mut stack, mut pairs) = (Vec::new(), Vec::new());
    for (i, b) in code.bytes().enumerate() {
        match b {
            b'{' => stack.push(i),
            b'}' => match stack.pop() {
                Some(open) => pairs.push((open, i)),
                None => report.error(i, i + 1, "Unmatched '}'"),
            },
            _ => {}
        }
    }
    for open in stack { report.error(open, open + 1, "'{' is never closed") }
    pairs
}

fn check_name(name: &str, taken: &mut HashSet<String>) -> Result<(), String> {
    let is = |list: &str| list.split_whitespace().any(|w| w == name);
    if IDENT.find(name).is_none_or(|m| m.len() != name.len()) { return Err(format!("'{name}' is not a valid GLSL identifier")) }
    if is(GLSL_RESERVED) || name.starts_with("gl_") || name.contains("__") { return Err(format!("'{name}' is reserved by GLSL")) }
    if is(GLSL_BUILTINS) { return Err(format!("'{name}' would hide the built-in GLSL function '{name}'")) }
    if is(STUDIO_NAMES) || name.to_ascii_lowercase().starts_with("studio") { return Err(format!("'{name}' is reserved by the engine")) }
    if BABYLON_GLOBALS.contains(name) || BABYLON_FUNCTIONS.contains(name) {
        return Err(format!("'{name}' is already used by the PBR shader; choose another name"));
    }
    if !taken.insert(name.into()) { return Err(format!("'{name}' is declared more than once")) }
    Ok(())
}

fn number(text: &str) -> Result<f64, String> {
    let text = text.trim();
    let digits = text.strip_suffix(['f', 'F']).unwrap_or(text);
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit() || b"+-.eE".contains(&b)) { return Err(format!("'{text}' is not a number")) }
    digits.parse::<f64>().ok().filter(|n| n.is_finite()).ok_or_else(|| format!("'{text}' is not a number"))
}
fn integer(text: &str) -> Result<i32, String> { text.trim().parse().map_err(|_| format!("'{}' is not an integer", text.trim())) }

fn hex_color(text: &str) -> Result<String, String> {
    let bad = || format!("'{text}' is not a colour; use #rrggbb");
    let hex = text.strip_prefix('#').filter(|h| h.bytes().all(|b| b.is_ascii_hexdigit())).ok_or_else(bad)?;
    match hex.len() {
        3 => Ok(format!("#{}", hex.chars().flat_map(|c| [c, c]).collect::<String>().to_ascii_lowercase())),
        6 => Ok(format!("#{}", hex.to_ascii_lowercase())),
        _ => Err(bad()),
    }
}

fn vector(text: &str, size: usize) -> Result<Vec<f64>, String> {
    let kind = format!("vec{size}");
    let inner = text.strip_prefix(kind.as_str()).unwrap_or(text).trim();
    let inner = match inner.strip_prefix('(') {
        Some(rest) => rest.strip_suffix(')').ok_or("missing ')'")?,
        None => inner,
    };
    let values = inner.split(',').map(number).collect::<Result<Vec<_>, _>>()?;
    match values.len() {
        1 => Ok(vec![values[0]; size]),
        n if n == size => Ok(values),
        n => Err(format!("{kind} needs {size} numbers, got {n}")),
    }
}

/// Default value as JSON.
fn default_value(kind: &str, text: Option<&str>) -> Result<Value, String> {
    let vec_size = |k: &str| k[3..].parse::<usize>().unwrap_or(3);
    Ok(match (kind, text) {
        ("float", t) => json!(t.map_or(Ok(0.0), number)?),
        ("int", t) => json!(t.map_or(Ok(0), integer)?),
        ("bool", None | Some("false")) => json!(false),
        ("bool", Some("true")) => json!(true),
        ("bool", Some(t)) => return Err(format!("'{t}' is not a bool; use true or false")),
        ("color", t) => json!(t.map_or(Ok("#ffffff".into()), hex_color)?),
        (k, None) => json!(vec![0.0; vec_size(k)]),
        (k, Some(t)) => json!(vector(t, vec_size(k))?),
    })
}

fn parse_uniform(text: &str, taken: &mut HashSet<String>) -> Result<(Value, Option<String>), String> {
    let caps = UNIFORM.captures(text).ok_or("Expected: @uniform <type> <name> = <default> [min, max] \"Label\"")?;
    let (kind, name) = (&caps[1], &caps[2]);
    if !["float", "int", "bool", "vec2", "vec3", "vec4", "color"].contains(&kind) {
        return Err(format!("Unknown uniform type '{kind}'; use float, int, bool, vec2, vec3, vec4 or color"));
    }
    check_name(name, taken)?;
    let default = default_value(kind, caps.get(3).map(|m| m.as_str().trim())).map_err(|e| format!("Bad default for '{name}': {e}"))?;
    let mut uniform = json!({ "name": name, "type": kind, "label": caps.get(5).map_or(name, |m| m.as_str()), "default": default });
    let mut warning = None;
    if let Some(range) = caps.get(4) {
        if kind == "bool" || kind == "color" { return Err(format!("A {kind} uniform can't have a range")) }
        let bounds = range.as_str().split(',').map(number).collect::<Result<Vec<_>, _>>().map_err(|e| format!("Bad range for '{name}': {e}"))?;
        let [min, max] = bounds[..] else { return Err(format!("Bad range for '{name}': expected [min, max]")) };
        if min >= max { return Err(format!("Bad range for '{name}': min must be below max")) }
        let outside = |v: &Value| v.as_f64().is_some_and(|n| n < min || n > max);
        if outside(&default) || default.as_array().is_some_and(|a| a.iter().any(outside)) {
            warning = Some(format!("The default of '{name}' is outside its range"));
        }
        uniform["min"] = json!(min);
        uniform["max"] = json!(max);
    }
    Ok((uniform, warning))
}

#[derive(Default)]
struct Block { text: String, line: u32 }

/// Drops blank lines around the text (adjusting the line) and trailing spaces.
fn block(text: &str, line: u32) -> Block {
    let lines: Vec<&str> = text.split('\n').map(str::trim_end).collect();
    let Some(first) = lines.iter().position(|l| !l.is_empty()) else { return Block { text: String::new(), line } };
    let last = lines.iter().rposition(|l| !l.is_empty()).unwrap_or(first);
    Block { text: lines[first..=last].join("\n"), line: line + first as u32 }
}

/// Renames the user's parameter to the one the runtime wrapper declares.
fn rename_parameter(body: &str, from: &str, to: &str) -> Result<String, String> {
    if from == to { return Ok(body.into()) }
    let (mut out, mut last) = (String::with_capacity(body.len()), 0);
    for m in IDENT.find_iter(body) {
        let before = body[..m.start()].trim_end();
        if before.ends_with('.') || body[..m.start()].ends_with(|c: char| c.is_ascii_digit()) { continue }
        if m.as_str() == to { return Err(format!("'{to}' is already used here; name the parameter '{to}' or rename the variable")) }
        if m.as_str() == from {
            out.push_str(&body[last..m.start()]);
            out.push_str(to);
            last = m.end();
        }
    }
    out.push_str(&body[last..]);
    Ok(out)
}

pub fn compile(path: &str, source: &str) -> (Option<Value>, Vec<Diagnostic>) {
    let source = source.replace("\r\n", "\n");
    let mut report = Reporter { path, source: &source, list: Vec::new() };
    let (code, comments) = strip_comments(&mut report);
    let plain = strip_directives(&code);

    // Annotations
    let stem = path.rsplit('/').next().unwrap_or(path);
    let mut name = stem.strip_suffix(".pbr.glsl").unwrap_or(stem).to_string();
    let (mut named, mut taken, mut uniforms, mut textures) = (false, HashSet::new(), Vec::new(), Vec::new());
    for (start, end) in comments {
        let Some(caps) = ANNOTATION.captures(&source[start..end]) else { continue };
        let text = &caps[2];
        match &caps[1] {
            "name" if text.is_empty() => report.error(start, end, "@name needs a value"),
            "name" => {
                if named { report.warning(start, end, "@name is given more than once; the last one is used") }
                named = true;
                name = text.into();
            }
            "uniform" => match parse_uniform(text, &mut taken) {
                Ok((uniform, warning)) => {
                    uniforms.push(uniform);
                    if let Some(w) = warning { report.warning(start, end, w) }
                }
                Err(e) => report.error(start, end, e),
            },
            "texture" => match TEXTURE.captures(text) {
                Some(t) => match check_name(&t[1], &mut taken) {
                    Ok(()) => textures.push(json!({ "name": &t[1], "label": t.get(2).map_or(&t[1], |m| m.as_str()) })),
                    Err(e) => report.error(start, end, e),
                },
                None => report.error(start, end, "Expected: @texture <name> \"Label\""),
            },
            other => report.warning(start, end, format!("Unknown annotation '@{other}'; expected @name, @uniform or @texture")),
        }
    }

    // Things the PBR integration can't accept
    for m in VERSION.find_iter(&code) { report.error(m.start(), m.end(), "#version is set by the engine; remove it") }
    for m in IDENT.find_iter(&code) {
        match m.as_str() {
            "gl_FragColor" | "gl_FragData" | "glFragColor" | "gl_FragDepth" => report.error(m.start(), m.end(), format!("'{}' can't be written here; change the fields of Surface instead", m.as_str())),
            "gl_Position" => report.error(m.start(), m.end(), "'gl_Position' can't be written here; change v.position in vertex() instead"),
            "uniform" => report.error(m.start(), m.end(), "Declare uniforms with '// @uniform' or '// @texture' so the engine can bind them"),
            "varying" | "attribute" => report.error(m.start(), m.end(), format!("'{}' declarations aren't supported in surface shaders", m.as_str())),
            _ => {}
        }
    }

    // Entry points
    let pairs = match_braces(&plain, &mut report);
    let top_level = |at: usize| !pairs.iter().any(|(open, close)| *open < at && at < *close);
    let mut definitions = code.clone().into_bytes();
    let (mut vertex, mut surface) = (None::<Block>, None::<Block>);
    let mut mentioned = false;
    for caps in ENTRY.captures_iter(&plain) {
        let whole = caps.get(0).expect("group 0");
        if !top_level(whole.start()) { continue }
        let (entry, span) = (&caps[2], caps.get(2).expect("name").range());
        if entry == "main" { report.error(span.start, span.end, "main() is provided by the engine; write vertex() and/or surface()"); continue }
        mentioned = true;
        let (type_name, to, slot) = if entry == "vertex" { ("Vertex", "v", &mut vertex) } else { ("Surface", "s", &mut surface) };
        let param = PARAM.captures(&caps[3]).filter(|p| &p[1] == type_name && &caps[1] == "void");
        let brace = caps.get(4).filter(|b| b.as_str() == "{");
        let (Some(param), Some(brace)) = (param, brace) else {
            report.error(whole.start(), span.end, format!("Expected: void {entry}(inout {type_name} {to}) {{ ... }}"));
            continue;
        };
        let Some((open, close)) = pairs.iter().copied().find(|(open, _)| *open == brace.start()) else { continue };
        if slot.is_some() { report.error(span.start, span.end, format!("{entry}() is defined more than once")); continue }
        match rename_parameter(&code[open + 1..close], &param[2], to) {
            Ok(body) => *slot = Some(block(&body, line_of(&source, open))),
            Err(e) => report.error(span.start, span.end, e),
        }
        blank(&mut definitions[whole.start()..=close]);
    }
    if !mentioned && !report.failed() {
        report.error(0, 0, "Define void surface(inout Surface s) and/or void vertex(inout Vertex v)");
    }

    // Helper names. Overloads are legal GLSL, so clashes with Babylon functions are only warnings.
    for (caps, macro_name) in FUNCTION.captures_iter(&plain).map(|c| (c, false)).chain(DEFINE.captures_iter(&code).map(|c| (c, true))) {
        let m = caps.get(1).expect("name");
        if !macro_name && !top_level(m.start()) { continue }
        if taken.contains(m.as_str()) {
            report.error(m.start(), m.end(), format!("'{}' is already declared as a uniform or texture", m.as_str()));
        } else if BABYLON_FUNCTIONS.contains(m.as_str()) || BABYLON_GLOBALS.contains(m.as_str()) {
            report.warning(m.start(), m.end(), format!("'{}' also exists in the PBR shader; rename it to avoid a clash", m.as_str()));
        }
    }

    report.list.sort_by_key(|d| (d.line, d.column));
    if report.failed() { return (None, report.list) }

    let uses_time = IDENT.find_iter(&code).any(|m| m.as_str() == "time" && !code[..m.start()].trim_end().ends_with('.'));
    let definitions = block(&into_text(definitions), 1);
    let absent = || Block { text: String::new(), line: 1 };
    let (vertex, surface) = (vertex.unwrap_or_else(absent), surface.unwrap_or_else(absent));
    let shader = json!({
        "name": name, "uniforms": uniforms, "textures": textures,
        "definitions": definitions.text, "vertex": vertex.text, "surface": surface.text,
        "lines": { "definitions": definitions.line, "vertex": vertex.line, "surface": surface.line },
        "usesTime": uses_time,
    });
    (Some(shader), report.list)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOLOGRAM: &str = r##"// @name Hologram
// @uniform float scanDensity = 40.0 [0, 200] "Scan density"
// @uniform color tint = #22D3EE "Tint"
// @texture noiseMap "Noise"
float helper(float x) { return x * x; }
void vertex(inout Vertex v) { v.position += v.normal * sin(time) * 0.02; }

void surface(inout Surface s) {
  // a } in a comment
  s.albedo *= tint; /* { */
  if (s.alpha > 0.5) { s.emissive += tint * helper(s.uv.x); }
}
"##;
    const TAIL: &str = "\nvoid surface(inout Surface s) { s.alpha = 1.0; }";

    fn ok(source: &str) -> Value {
        let (shader, diagnostics) = compile("Assets/Shaders/Test.pbr.glsl", source);
        shader.unwrap_or_else(|| panic!("{diagnostics:?}"))
    }
    fn errors(source: &str) -> Vec<(u32, String)> {
        let (shader, diagnostics) = compile("a.pbr.glsl", source);
        assert!(shader.is_none(), "expected failure");
        diagnostics.into_iter().filter(|d| d.severity == Severity::Error).map(|d| (d.line, d.message)).collect()
    }
    fn assert_error(source: &str, line: u32, text: &str) {
        let list = errors(source);
        assert!(list.iter().any(|(l, m)| *l == line && m.contains(text)), "{text:?} at {line} not in {list:?}");
    }
    fn uniform(declaration: &str) -> Value { ok(&format!("// @uniform {declaration}{TAIL}"))["uniforms"][0].clone() }

    #[test]
    fn compiles_the_documented_example() {
        let (shader, diagnostics) = compile("Assets/Shaders/Holo.pbr.glsl", HOLOGRAM);
        assert!(diagnostics.is_empty(), "{diagnostics:?}");
        let s = shader.unwrap();
        assert_eq!(s["name"], "Hologram");
        assert_eq!(s["uniforms"][0], json!({"name":"scanDensity","type":"float","label":"Scan density","default":40.0,"min":0.0,"max":200.0}));
        assert_eq!(s["uniforms"][1], json!({"name":"tint","type":"color","label":"Tint","default":"#22d3ee"}));
        assert_eq!(s["textures"], json!([{"name":"noiseMap","label":"Noise"}]));
        assert_eq!(s["definitions"], "float helper(float x) { return x * x; }");
        assert_eq!(s["vertex"], " v.position += v.normal * sin(time) * 0.02;");
        assert_eq!(s["lines"], json!({"definitions":5,"vertex":6,"surface":10}));
        assert_eq!(s["usesTime"], true);
    }

    #[test]
    fn every_block_line_maps_to_its_source_line() {
        let source = "\r\n#define SQ(x) { x }\r\nfloat a() { return 1.0; }\r\nvoid surface(inout Surface s)\r\n{\r\n\r\n  s.alpha = 0.5;\r\n  s.metallic = a();\r\n}\r\nfloat b() { return 2.0; }\r\n";
        let shader = ok(source);
        let lines: Vec<&str> = source.split("\r\n").collect();
        for key in ["definitions", "surface"] {
            let first = shader["lines"][key].as_u64().unwrap() as usize;
            for (i, text) in shader[key].as_str().unwrap().split('\n').enumerate() {
                if !text.is_empty() { assert_eq!(lines[first - 1 + i], text, "{key} line {i}") }
            }
        }
        assert_eq!(shader["lines"], json!({"definitions":2,"vertex":1,"surface":7}));
        assert!(shader["definitions"].as_str().unwrap().ends_with("float b() { return 2.0; }"));
    }

    #[test]
    fn parses_every_uniform_type() {
        for (declaration, expected) in [
            ("float a", json!(0.0)), ("float a = -.5f", json!(-0.5)), ("int a = 3 [0, 8]", json!(3)), ("bool a = true", json!(true)),
            ("bool a", json!(false)), ("vec2 a = (1, 2)", json!([1.0, 2.0])), ("vec3 a = vec3(1.0)", json!([1.0, 1.0, 1.0])),
            ("vec4 a = 1, 2, 3, 4 \"L\"", json!([1.0, 2.0, 3.0, 4.0])), ("vec3 a", json!([0.0, 0.0, 0.0])),
            ("color a = #F0a", json!("#ff00aa")), ("color a", json!("#ffffff")), ("float a=1e-3", json!(0.001)),
        ] {
            let u = uniform(declaration);
            assert_eq!((&u["default"], u["name"].as_str()), (&expected, Some("a")), "{declaration}");
        }
        assert_eq!(uniform("float a")["label"], "a");
    }

    #[test]
    fn rejects_bad_uniforms() {
        for (declaration, text) in [
            ("float a = red", "not a number"), ("float a = nan", "not a number"), ("int a = 1.5", "not an integer"), ("bool a = 1", "not a bool"),
            ("color a = red", "not a colour"), ("color a = #12345", "not a colour"), ("vec3 a = (1, 2)", "needs 3 numbers"), ("mat4 a", "Unknown uniform type"),
            ("float", "Expected: @uniform"), ("float a = 1 [2, 1]", "min must be below max"), ("float a = 1 [2]", "expected [min, max]"),
            ("bool a = true [0, 1]", "can't have a range"), ("float 9a", "not a valid"), ("float é", "not a valid"), ("float time", "reserved by the engine"),
            ("float studioX", "reserved by the engine"), ("float vec3", "reserved by GLSL"), ("float gl_x", "reserved by GLSL"), ("float mix", "built-in"),
            ("float viewProjection", "already used by the PBR"), ("float vAlbedoColor", "already used by the PBR"),
        ] { assert_error(&format!("\n// @uniform {declaration}{TAIL}"), 2, text) }
    }

    #[test]
    fn rejects_duplicates_across_uniforms_textures_and_helpers() {
        assert_error(&format!("// @uniform float a\n// @texture a{TAIL}"), 2, "more than once");
        assert_error(&format!("// @uniform float a\nfloat a() {{ return 1.0; }}{TAIL}"), 2, "already declared");
        assert_error("void surface(inout Surface s) {}\nvoid surface(inout Surface s) {}", 2, "defined more than once");
    }

    #[test]
    fn warnings_do_not_block() {
        let (shader, list) = compile("a.pbr.glsl", &format!("// @unifrom float a\n// @uniform float b = 5 [0, 1]\nfloat dither(float x) {{ return x; }}{TAIL}"));
        assert!(shader.is_some());
        assert_eq!(list.iter().map(|d| (d.line, d.severity.clone())).collect::<Vec<_>>(), [(1, Severity::Warning), (2, Severity::Warning), (3, Severity::Warning)]);
    }

    #[test]
    fn rejects_bad_structure() {
        assert_error("float x() { return 1.0; }", 1, "Define void surface");
        assert_error("", 1, "Define void surface");
        assert_error("\nvoid surface(Surface s) {}", 2, "Expected: void surface(inout Surface s)");
        assert_error("vec4 surface(inout Surface s) {}", 1, "Expected: void surface");
        assert_error("void vertex(inout Surface s) {}", 1, "Expected: void vertex(inout Vertex v)");
        assert_error("void surface(inout Surface s);", 1, "Expected");
        assert_error("void surface(inout Surface s) {\n if (true) {\n}", 1, "never closed");
        assert_error(&format!("{TAIL}\n}}"), 3, "Unmatched '}'");
        assert_error(&format!("{TAIL}\n/* x"), 3, "Unterminated");
    }

    #[test]
    fn rejects_forbidden_code_but_not_in_comments() {
        assert_error(&format!("#version 300 es{TAIL}"), 1, "#version");
        assert_error(&format!("void main() {{}}{TAIL}"), 1, "main() is provided");
        assert_error("void surface(inout Surface s) {\n  gl_FragColor = vec4(1.0);\n}", 2, "gl_FragColor");
        assert_error("void vertex(inout Vertex v) { gl_Position = vec4(1.0); }", 1, "gl_Position");
        assert_error(&format!("uniform float k;{TAIL}"), 1, "// @uniform");
        ok(&format!("// #version gl_FragColor uniform }}\n/*\n// @uniform nope\n}} */{TAIL}"));
    }

    #[test]
    fn renames_the_parameter() {
        let shader = ok("void surface(inout Surface o) { o.albedo = foo.o + o.uv.xyx * 1.0; }");
        assert_eq!(shader["surface"], " s.albedo = foo.o + s.uv.xyx * 1.0;");
        assert_error("void surface(inout Surface o) { float s = 1.0; o.alpha = s; }", 1, "'s' is already used");
    }

    #[test]
    fn detects_time_only_as_a_global() {
        assert_eq!(ok("void surface(inout Surface s) { s.alpha = foo.time; } // time")["usesTime"], false);
        assert_eq!(ok(&format!("#define T time{TAIL}"))["usesTime"], true);
    }

    #[test]
    fn empty_body_and_columns_with_unicode() {
        let shader = ok("void surface(inout Surface s) {}");
        assert_eq!((&shader["surface"], &shader["name"]), (&json!(""), &json!("Test")));
        let (_, list) = compile("a.pbr.glsl", "/* é😀 */ void main() {}");
        assert_eq!(list[0].column, 16);
    }

    #[test]
    fn babylon_name_list_is_loaded_without_its_header() {
        assert!(BABYLON_GLOBALS.contains("viewProjection") && BABYLON_FUNCTIONS.contains("computeFallOff"));
        assert!(BABYLON_GLOBALS.iter().chain(BABYLON_FUNCTIONS.iter()).all(|n| IDENT.find(n).is_some_and(|m| m.len() == n.len())));
    }

    #[test]
    fn never_panics_on_truncated_input() {
        for (i, _) in HOLOGRAM.char_indices() { compile("a.pbr.glsl", &HOLOGRAM[..i]); compile("a.pbr.glsl", &HOLOGRAM[i..]); }
    }
}
