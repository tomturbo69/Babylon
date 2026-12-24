//! Scripts -> browser ES modules, and static analysis of inspector fields.
//!
//! Pipeline: parse -> strip types -> print -> rewrite module requests in the printed text while moving each printed
//! line back to the line it came from. Stack traces therefore show the user's own line numbers without a source map.
use crate::{nesting, CompiledScript, Diagnostic, ScriptOptions, Severity};
use oxc::allocator::Allocator;
use oxc::ast::ast::*;
use oxc::ast_visit::{walk, Visit};
use oxc::codegen::{Codegen, CodegenOptions, CommentOptions};
use oxc::diagnostics::{OxcDiagnostic, Severity as OxcSeverity};
use oxc::mangler::{MangleOptions, MangleOptionsKeepNames};
use oxc::minifier::{CompressOptions, CompressOptionsKeepNames, Minifier, MinifierOptions};
use oxc::parser::Parser;
use oxc::semantic::SemanticBuilder;
use oxc::span::{SourceType, Span};
use oxc::transformer::{TransformOptions, Transformer};
use oxc_sourcemap::{SourceMap, SourceMapBuilder};
use serde_json::{json, Map, Value};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

const RUNTIME: &str = "globalThis.__STUDIO__.runtime";
const BABYLON: &str = "globalThis.__STUDIO__.babylon";
const LEGACY_OPEN: &str = "export default function __legacy(BABYLON){";
const LEGACY_CLOSE: &str = "\nreturn { onStart: typeof onStart === \"function\" ? onStart : null, onUpdate: typeof onUpdate === \"function\" ? onUpdate : null };}\n";

// ---------------------------------------------------------------- positions

/// Maps between byte offsets and lines with UTF-16 columns (what CodeMirror and source maps count).
/// Lookups cost the same however long a line is, which matters for one-line files.
struct Lines<'s> {
    text: &'s str,
    starts: Vec<usize>,
    /// (byte offset, UTF-16 offset) of a character boundary in every STEP bytes.
    marks: Vec<(usize, usize)>,
}
const STEP: usize = 64;
impl<'s> Lines<'s> {
    fn new(text: &'s str) -> Self {
        let starts = std::iter::once(0).chain(text.bytes().enumerate().filter(|(_, b)| *b == b'\n').map(|(i, _)| i + 1)).collect();
        let (mut marks, mut units) = (Vec::with_capacity(text.len() / STEP + 1), 0);
        for (i, c) in text.char_indices() {
            if i >= marks.len() * STEP { marks.push((i, units)); }
            units += c.len_utf16();
        }
        Self { text, starts, marks }
    }
    fn line_of(&self, offset: usize) -> usize { self.starts.partition_point(|&s| s <= offset) - 1 }
    fn units(&self, offset: usize) -> usize {
        let Some(&(byte, units)) = self.marks.partition_point(|m| m.0 <= offset).checked_sub(1).map(|i| &self.marks[i]) else { return 0 };
        units + self.text[byte..offset].encode_utf16().count()
    }
    /// 0-based line and UTF-16 column.
    fn position(&self, offset: usize) -> (u32, u32) {
        let mut offset = offset.min(self.text.len());
        while !self.text.is_char_boundary(offset) { offset -= 1; }
        let line = self.line_of(offset);
        (line as u32, (self.units(offset) - self.units(self.starts[line])) as u32)
    }
    fn offset(&self, line: u32, column: u32) -> usize {
        let Some(&start) = self.starts.get(line as usize) else { return self.text.len() };
        let end = self.starts.get(line as usize + 1).map_or(self.text.len(), |n| n - 1);
        let wanted = self.units(start) + column as usize;
        let Some(&(byte, mut units)) = self.marks.partition_point(|m| m.1 <= wanted).checked_sub(1).map(|i| &self.marks[i]) else { return start };
        for (i, c) in self.text[byte..].char_indices() {
            if units >= wanted { return (byte + i).min(end); }
            units += c.len_utf16();
        }
        end
    }
}

struct Reporter<'s> { path: &'s str, lines: Lines<'s>, found: Vec<Diagnostic> }
impl<'s> Reporter<'s> {
    fn new(path: &'s str, source: &'s str) -> Self { Self { path, lines: Lines::new(source), found: vec![] } }
    fn at(&mut self, start: usize, end: usize, severity: Severity, message: String) {
        let (line, column) = self.lines.position(start);
        let (end_line, end_column) = self.lines.position(end.max(start));
        self.found.push(Diagnostic {
            path: self.path.into(), line: line + 1, column: column + 1, end_line: Some(end_line + 1), end_column: Some(end_column + 1),
            severity, message, source: "script".into(),
        });
    }
    fn error(&mut self, span: Span, message: impl Into<String>) { self.at(span.start as usize, span.end as usize, Severity::Error, message.into()); }
    fn oxc<'d>(&mut self, diagnostics: impl IntoIterator<Item = &'d OxcDiagnostic>) {
        for d in diagnostics {
            let (start, len) = d.labels.first().map_or((0, 0), |l| (l.offset() as usize, l.len() as usize));
            let severity = if d.severity == OxcSeverity::Error { Severity::Error } else { Severity::Warning };
            let message = match &d.help { Some(help) => format!("{} ({help})", d.message), None => d.message.to_string() };
            self.at(start, start + len, severity, message);
        }
    }
    fn failed(&self) -> bool { self.found.iter().any(|d| d.severity == Severity::Error) }
}

fn source_type(path: &str) -> SourceType { if path.ends_with(".ts") { SourceType::ts() } else { SourceType::mjs() } }
fn file_stem(path: &str) -> &str { let name = path.rsplit('/').next().unwrap_or(path); name.rsplit_once('.').map_or(name, |(stem, _)| stem) }

/// Template-era script: plain JS, no module syntax, top-level `onStart`/`onUpdate`.
fn is_legacy(path: &str, program: &Program) -> bool {
    path.ends_with(".js")
        && !program.body.iter().any(Statement::is_module_declaration)
        && program.body.iter().any(|s| {
            let hook = |id: Option<&str>| matches!(id, Some("onStart" | "onUpdate"));
            match s {
                Statement::FunctionDeclaration(f) => hook(f.id.as_ref().map(|i| i.name.as_str())),
                Statement::VariableDeclaration(v) => v.declarations.iter().any(|d| matches!(&d.id, BindingPattern::BindingIdentifier(i) if hook(Some(i.name.as_str())))),
                _ => false,
            }
        })
}

// ---------------------------------------------------------------- module requests

#[derive(Clone, Copy, PartialEq)]
enum Host { Runtime, Babylon }
impl Host {
    fn of(specifier: &str) -> Option<Self> {
        match specifier {
            "@studio/runtime" => Some(Self::Runtime),
            "@babylonjs/core" | "babylonjs" => Some(Self::Babylon),
            s if s.starts_with("@babylonjs/core/") => Some(Self::Babylon),
            _ => None,
        }
    }
    fn global(self) -> &'static str { match self { Self::Runtime => RUNTIME, Self::Babylon => BABYLON } }
}

enum Binding { Namespace(String), Named { imported: String, local: String } }
enum RequestKind { Import(Vec<Binding>), ReExport, Dynamic }
struct Request { kind: RequestKind, whole: Span, specifier: Span, value: String }

/// Collects module requests in visit order. Runs once on the transformed AST (spans point into the user's source)
/// and once on the printed code; both ASTs are the same program, so the n-th request is the same request.
#[derive(Default)]
struct Requests { list: Vec<Request>, templates: Vec<Span> }
impl Requests {
    fn push(&mut self, kind: RequestKind, whole: Span, source: &StringLiteral) {
        self.list.push(Request { kind, whole, specifier: source.span, value: source.value.as_str().unwrap_or_default().into() });
    }
}
fn export_name(name: &ModuleExportName) -> String {
    match name {
        ModuleExportName::IdentifierName(i) => i.name.to_string(),
        ModuleExportName::IdentifierReference(i) => i.name.to_string(),
        ModuleExportName::StringLiteral(s) => s.value.as_str().unwrap_or_default().into(),
    }
}
impl<'a> Visit<'a> for Requests {
    fn visit_import_declaration(&mut self, it: &ImportDeclaration<'a>) {
        if it.import_kind.is_type() { return; }
        let bindings = it.specifiers.iter().flatten().filter_map(|s| Some(match s {
            ImportDeclarationSpecifier::ImportSpecifier(s) => {
                if s.import_kind.is_type() { return None; }
                let (imported, local) = (export_name(&s.imported), s.local.name.to_string());
                if imported == "default" { Binding::Namespace(local) } else { Binding::Named { imported, local } }
            }
            ImportDeclarationSpecifier::ImportDefaultSpecifier(s) => Binding::Namespace(s.local.name.to_string()),
            ImportDeclarationSpecifier::ImportNamespaceSpecifier(s) => Binding::Namespace(s.local.name.to_string()),
        })).collect();
        self.push(RequestKind::Import(bindings), it.span, &it.source);
    }
    fn visit_export_from_declaration(&mut self, it: &ExportFromDeclaration<'a>) {
        if !it.export_kind.is_type() { self.push(RequestKind::ReExport, it.span, &it.source); }
    }
    fn visit_export_all_declaration(&mut self, it: &ExportAllDeclaration<'a>) {
        if !it.export_kind.is_type() { self.push(RequestKind::ReExport, it.span, &it.source); }
    }
    fn visit_import_expression(&mut self, it: &ImportExpression<'a>) {
        if let Expression::StringLiteral(source) = &it.source { self.push(RequestKind::Dynamic, it.span, source); }
        walk::walk_import_expression(self, it);
    }
    fn visit_template_element(&mut self, it: &TemplateElement<'a>) { self.templates.push(it.span); }
}
/// Syntax that parses but cannot be shipped. Checked on the user's own AST.
struct Unsupported(Vec<(Span, &'static str)>);
impl<'a> Visit<'a> for Unsupported {
    fn visit_decorator(&mut self, it: &Decorator<'a>) {
        self.0.push((it.span, "Decorators are not supported. Public fields appear in the Inspector without one"));
    }
    fn visit_ts_import_equals_declaration(&mut self, it: &TSImportEqualsDeclaration<'a>) {
        if matches!(it.module_reference, TSModuleReference::ExternalModuleReference(_)) {
            self.0.push((it.span, "`import x = require()` is not supported. Use `import ... from`"));
        }
    }
    fn visit_ts_export_assignment(&mut self, it: &TSExportAssignment<'a>) {
        self.0.push((it.span, "`export =` is not supported. Use `export default`"));
    }
}

/// Resolves `specifier` against the importing file. Err is the message for the user.
fn resolve_relative(from: &str, specifier: &str, exists: &dyn Fn(&str) -> bool) -> Result<String, String> {
    let mut parts: Vec<&str> = from.split('/').collect();
    parts.pop();
    for part in specifier.split('/') {
        match part {
            "" | "." => {}
            ".." => { if parts.pop().is_none() { return Err(format!("\"{specifier}\" points outside the project")); } }
            part => parts.push(part),
        }
    }
    let base = parts.join("/");
    let mut candidates = vec![];
    if base.ends_with(".ts") || base.ends_with(".js") { candidates.push(base.clone()); }
    if let Some(stem) = base.strip_suffix(".js") { candidates.push(format!("{stem}.ts")); }
    candidates.extend(["ts", "js"].map(|ext| format!("{base}.{ext}")));
    if !base.is_empty() { candidates.extend(["ts", "js"].map(|ext| format!("{base}/index.{ext}"))); }
    if let Some(found) = candidates.into_iter().find(|c| exists(c)) { return Ok(found); }
    if exists(&base) { return Err(format!("\"{specifier}\" is not a script. Only .ts and .js files can be imported")); }
    Err(format!("Cannot find module \"{specifier}\""))
}
/// `target` as a URL relative to the file `from`.
fn relative_url(from: &str, target: &str) -> String {
    let mut from: Vec<&str> = from.split('/').collect();
    from.pop();
    let target: Vec<&str> = target.split('/').collect();
    let common = from.iter().zip(&target[..target.len() - 1]).take_while(|(a, b)| a == b).count();
    let mut url = if common == from.len() { "./".to_string() } else { "../".repeat(from.len() - common) };
    let tail = target[common..].join("/");
    for c in tail.chars() {
        match c { '%' => url.push_str("%25"), '#' => url.push_str("%23"), '?' => url.push_str("%3F"), ' ' => url.push_str("%20"), c => url.push(c) }
    }
    url
}
fn quote(text: &str) -> String { Value::from(text).to_string() }

// ---------------------------------------------------------------- compile

struct Edit { start: usize, end: usize, text: String }

/// Rebuilt text plus, for each kept piece of the input, where it went.
struct Layout { text: String, pieces: Vec<(usize, usize, usize)> }
impl Layout {
    fn keep(&mut self, input: &str, start: usize, end: usize) {
        if start < end { self.pieces.push((start, end, self.text.len())); self.text.push_str(&input[start..end]); }
    }
    fn new_offset(&self, old: usize) -> Option<usize> {
        let i = self.pieces.partition_point(|p| p.0 <= old).checked_sub(1)?;
        let (start, end, new) = self.pieces[i];
        (old < end).then_some(new + old - start)
    }
}

/// Applies `edits` (sorted, disjoint) and moves every printed line to `line_target` (0-based source line) by adding
/// newlines, or by joining with the previous line when the printer used more lines than the author did.
/// Joining is safe because the printer terminates every statement explicitly and comments are not printed.
fn lay_out(code: &str, prefix: &str, edits: &[Edit], templates: &[Span], line_target: &[Option<u32>]) -> Layout {
    let mut out = Layout { text: prefix.to_string(), pieces: vec![] };
    let mut line = prefix.matches('\n').count() as u32;
    let lines = Lines::new(code);
    let mut edits = edits.iter().peekable();
    let mut pos = 0;
    let in_template = |offset: usize| {
        let i = templates.partition_point(|t| (t.start as usize) <= offset);
        i > 0 && offset < templates[i - 1].end as usize
    };
    for (index, &start) in lines.starts.iter().enumerate() {
        let next = lines.starts.get(index + 1).copied();
        let raw_end = next.map_or(code.len(), |n| n - 1);
        if start > 0 && !in_template(start - 1) {
            let content = code[start..raw_end].len() - code[start..raw_end].trim_start().len();
            pos = pos.max(start + content);
            let target = line_target[index].or_else(|| line_target[index..].iter().flatten().next().map(|t| (*t).min(line + 1)));
            match target {
                Some(t) if t > line => { out.text.extend(std::iter::repeat_n('\n', (t - line) as usize)); line = t; }
                _ => out.text.push(' '),
            }
        } else if start > 0 && pos < start {
            out.keep(code, start - 1, start);
            pos = start;
            line += 1;
        }
        while let Some(edit) = edits.next_if(|e| e.start < next.unwrap_or(usize::MAX)) {
            out.keep(code, pos, edit.start);
            out.text.push_str(&edit.text);
            pos = pos.max(edit.end);
        }
        out.keep(code, pos, raw_end);
        pos = pos.max(raw_end);
    }
    out.text.push('\n');
    out
}

fn no_comments(map: Option<PathBuf>, minify: bool) -> CodegenOptions {
    CodegenOptions { minify, comments: CommentOptions::disabled(), source_map_path: map, ..CodegenOptions::default() }
}

/// Runs `job` where oxc's recursion can't overflow the stack.
fn guarded<T: Send>(path: &str, source: &str, exists: &dyn Fn(&str) -> bool, job: impl FnOnce(&dyn Fn(&str) -> bool) -> Result<T, Vec<Diagnostic>> + Send) -> Result<T, Vec<Diagnostic>> {
    if let Err(problem) = nesting::check(source, path.ends_with(".ts")) {
        let (nesting::Problem::TooDeep(offset) | nesting::Problem::Unclear(offset) | nesting::Problem::AsyncCalls(offset)) = problem;
        let (line, column) = Lines::new(source).position(offset);
        return Err(vec![nesting::diagnostic(path, &problem, line + 1, column + 1)]);
    }
    nesting::on_deep_stack(source.len(), exists, job).unwrap_or_else(|panic| {
        let mut report = Reporter::new(path, source);
        report.error(Span::new(0, 0), format!("Internal compiler error: {panic}"));
        Err(report.found)
    })
}

/// See the crate root.
pub fn compile_script(path: &str, source: &str, exists: &dyn Fn(&str) -> bool, options: ScriptOptions) -> Result<CompiledScript, Vec<Diagnostic>> {
    // A BOM is legal in files but would end up in the middle of generated code.
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    guarded(path, source, exists, |exists| compile(path, source, exists, options))
}
pub(crate) fn compile(path: &str, source: &str, exists: &dyn Fn(&str) -> bool, options: ScriptOptions) -> Result<CompiledScript, Vec<Diagnostic>> {
    let mut report = Reporter::new(path, source);
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source, source_type(path)).parse();
    report.oxc(parsed.diagnostics.iter());
    if report.failed() || parsed.fatal_error { return Err(report.found); }
    let mut program = parsed.program;

    if is_legacy(path, &program) {
        let checked = SemanticBuilder::new().with_check_syntax_error(true).build(&program);
        report.oxc(checked.diagnostics.iter());
        if report.failed() { return Err(report.found); }
        let mut code = format!("{LEGACY_OPEN}{source}{LEGACY_CLOSE}");
        let mut builder = SourceMapBuilder::default();
        let id = builder.set_source_and_content(path, source);
        for line in 0..report.lines.starts.len() as u32 {
            builder.add_token(line, if line == 0 { LEGACY_OPEN.len() as u32 } else { 0 }, line, 0, Some(id), None);
        }
        let map = builder.into_sourcemap();
        finish(path, source, &mut code, map, options)?;
        return Ok(CompiledScript { code, imports: vec![], babylon_names: None });
    }

    let mut unsupported = Unsupported(vec![]);
    unsupported.visit_program(&program);
    for (span, message) in unsupported.0 { report.error(span, message); }
    let semantic = SemanticBuilder::new().with_check_syntax_error(true).with_enum_eval(true).with_excess_capacity(2.0).build(&program);
    report.oxc(semantic.diagnostics.iter());
    if report.failed() { return Err(report.found); }

    let mut transform = TransformOptions::default();
    // `light!: PointLight` only declares a type; emitting it would overwrite a field set by Behaviour.
    transform.typescript.remove_class_fields_without_initializer = path.ends_with(".ts");
    let transformed = Transformer::new(&allocator, Path::new(path), &transform).build_with_scoping(semantic.semantic.into_scoping(), &mut program);
    report.oxc(transformed.diagnostics.iter());

    let mut requests = Requests::default();
    requests.visit_program(&program);
    let mut imports: Vec<String> = vec![];
    let mut specifiers = vec![];
    for request in &requests.list {
        let value = request.value.as_str();
        let mut replacement = None;
        if value.starts_with("./") || value.starts_with("../") || value == "." || value == ".." {
            match resolve_relative(path, value, exists) {
                Ok(target) => {
                    replacement = Some(relative_url(path, &target));
                    if !imports.contains(&target) { imports.push(target); }
                }
                Err(message) => report.error(request.specifier, message),
            }
        } else if Host::of(value).is_none() {
            report.error(request.specifier, format!("Cannot import \"{value}\". Scripts can import \"@studio/runtime\", \"@babylonjs/core\" and relative files"));
        } else if matches!(request.kind, RequestKind::ReExport) {
            report.error(request.whole, format!("Cannot re-export from \"{value}\". Import the names where they are used"));
        }
        specifiers.push(replacement);
    }
    if report.failed() { return Err(report.found); }

    let printed = Codegen::new().with_options(no_comments(Some(PathBuf::from(path)), false)).with_source_text(source).build(&program);
    let code = printed.code.trim_end();
    let map = printed.map.expect("source map requested");
    let printed_ast = Parser::new(&allocator, code, SourceType::mjs()).parse();
    debug_assert!(printed_ast.diagnostics.is_empty(), "{code}");
    let mut placed = Requests::default();
    placed.visit_program(&printed_ast.program);
    debug_assert_eq!(placed.list.len(), requests.list.len());

    // Host imports become constants on line 1, so they are initialised before any other statement, as imports are.
    let mut prefix = String::new();
    let mut names: Option<BTreeSet<String>> = Some(BTreeSet::new());
    let unresolved = SemanticBuilder::new().build(&printed_ast.program).semantic;
    if unresolved.scoping().root_unresolved_references().contains_key("BABYLON") {
        prefix.push_str(&format!("const BABYLON = {BABYLON};"));
        names = None;
    }
    let mut edits = vec![];
    for (request, specifier) in placed.list.iter().zip(specifiers) {
        let (start, end) = (request.specifier.start as usize, request.specifier.end as usize);
        if let Some(url) = specifier { edits.push(Edit { start, end, text: quote(&url) }); continue; }
        let Some(host) = Host::of(&request.value) else { continue };
        let mut text = String::new();
        match &request.kind {
            RequestKind::Import(bindings) => {
                let mut fields = vec![];
                for binding in bindings {
                    match binding {
                        Binding::Namespace(local) => {
                            prefix.push_str(&format!("const {local} = {};", host.global()));
                            if host == Host::Babylon { names = None; }
                        }
                        Binding::Named { imported, local } => {
                            fields.push(if imported == local { local.clone() } else { format!("{}: {local}", quote(imported)) });
                            if let (Host::Babylon, Some(names)) = (host, &mut names) { names.insert(imported.clone()); }
                        }
                    }
                }
                if !fields.is_empty() { prefix.push_str(&format!("const {{ {} }} = {};", fields.join(", "), host.global())); }
            }
            RequestKind::Dynamic => {
                text = format!("Promise.resolve({})", host.global());
                if host == Host::Babylon { names = None; }
            }
            RequestKind::ReExport => unreachable!("reported above"),
        }
        edits.push(Edit { start: request.whole.start as usize, end: request.whole.end as usize, text });
    }
    edits.sort_by_key(|e| e.start);
    placed.templates.sort_by_key(|t| t.start);

    let printed_lines = Lines::new(code);
    let mut targets: Vec<Option<u32>> = vec![None; printed_lines.starts.len()];
    for token in map.get_tokens() {
        if token.get_source_id().is_none() { continue; }
        if let Some(target @ None) = targets.get_mut(token.get_dst_line() as usize) { *target = Some(token.get_src_line()); }
    }
    let layout = lay_out(code, &prefix, &edits, &placed.templates, &targets);

    let mut builder = SourceMapBuilder::default();
    let id = builder.set_source_and_content(path, source);
    let new_lines = Lines::new(&layout.text);
    for token in map.get_tokens() {
        if token.get_source_id().is_none() { continue; }
        if let Some(offset) = layout.new_offset(printed_lines.offset(token.get_dst_line(), token.get_dst_col())) {
            let (line, column) = new_lines.position(offset);
            builder.add_token(line, column, token.get_src_line(), token.get_src_col(), Some(id), None);
        }
    }
    let map = builder.into_sourcemap();
    let mut code = layout.text.clone();
    finish(path, source, &mut code, map, options)?;
    Ok(CompiledScript { code, imports, babylon_names: names.map(|n| n.into_iter().collect()) })
}

/// Minifies and appends the source map, as requested. `map` maps `code` to `source`.
fn finish<'a>(path: &'a str, source: &'a str, code: &mut String, mut map: SourceMap<'a>, options: ScriptOptions) -> Result<(), Vec<Diagnostic>> {
    let input = std::mem::take(code);
    if options.minify {
        let allocator = Allocator::default();
        let parsed = Parser::new(&allocator, &input, SourceType::mjs()).parse();
        if parsed.fatal_error || !parsed.diagnostics.is_empty() {
            let mut report = Reporter::new(path, source);
            let detail = parsed.diagnostics.iter().map(|d| d.message.to_string()).collect::<Vec<_>>().join("; ");
            report.error(Span::new(0, 0), format!("Internal error: generated code did not parse: {detail}"));
            return Err(report.found);
        }
        let mut program = parsed.program;
        // Component and hook names show up in logs and in `constructor.name`.
        let minified = Minifier::new(MinifierOptions {
            mangle: Some(MangleOptions { keep_names: MangleOptionsKeepNames::all_true(), ..Default::default() }),
            mangle_properties: None,
            compress: Some(CompressOptions { keep_names: CompressOptionsKeepNames::all_true(), ..CompressOptions::smallest() }),
        }).minify(&allocator, &mut program);
        let printed = Codegen::new().with_options(no_comments(options.source_map.then(|| PathBuf::from(path)), true)).with_scoping(minified.scoping).build(&program);
        if let Some(outer) = &printed.map {
            let table = map.generate_lookup_table();
            let mut builder = SourceMapBuilder::default();
            let id = builder.set_source_and_content(path, source);
            for token in outer.get_tokens() {
                if let Some(origin) = map.lookup_token(&table, token.get_src_line(), token.get_src_col()) {
                    builder.add_token(token.get_dst_line(), token.get_dst_col(), origin.get_src_line(), origin.get_src_col(), Some(id), None);
                }
            }
            let composed = builder.into_sourcemap();
            drop(table);
            map = composed;
        }
        *code = printed.code;
    } else {
        *code = input;
    }
    if options.source_map {
        if !code.ends_with('\n') { code.push('\n'); }
        code.push_str("//# sourceMappingURL=");
        code.push_str(&map.to_data_url());
        code.push('\n');
    }
    Ok(())
}

// ---------------------------------------------------------------- inspector fields

/// ScriptInfo from types.ts.
pub fn script_info(path: &str, source: &str) -> Result<Value, Vec<Diagnostic>> {
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    guarded(path, source, &|_| false, |_| analyze(path, source))
}
fn analyze(path: &str, source: &str) -> Result<Value, Vec<Diagnostic>> {
    let mut report = Reporter::new(path, source);
    let allocator = Allocator::default();
    let parsed = Parser::new(&allocator, source, source_type(path)).parse();
    report.oxc(parsed.diagnostics.iter());
    if report.failed() || parsed.fatal_error { return Err(report.found); }
    let program = &parsed.program;
    if is_legacy(path, program) { return Ok(json!({ "className": file_stem(path), "kind": "legacy", "fields": [] })); }

    let Some(class) = default_class(program) else { return Ok(json!({ "className": file_stem(path), "kind": "module", "fields": [] })) };
    let name = class.id.as_ref().map_or(file_stem(path), |i| i.name.as_str());
    if class.heritage.is_none() { return Ok(json!({ "className": name, "kind": "module", "fields": [] })); }
    let fields: Vec<Value> = class.body.body.iter().filter_map(|element| {
        let ClassElement::PropertyDefinition(field) = element else { return None };
        script_field(program, source, field)
    }).collect();
    Ok(json!({ "className": name, "kind": "behaviour", "fields": fields }))
}

fn default_class<'b, 'a>(program: &'b Program<'a>) -> Option<&'b Class<'a>> {
    let mut wanted = None;
    for statement in &program.body {
        match statement {
            Statement::ExportDefaultDeclaration(e) => match &e.declaration {
                ExportDefaultDeclarationKind::ClassDeclaration(c) => return Some(c),
                ExportDefaultDeclarationKind::ClassExpression(c) => return Some(c),
                ExportDefaultDeclarationKind::Identifier(i) => wanted = Some(i.name.as_str()),
                _ => return None,
            },
            Statement::ExportNamedDeclaration(e) => {
                for s in &e.specifiers { if export_name(&s.exported) == "default" { if let ModuleExportName::IdentifierReference(i) = &s.local { wanted = Some(i.name.as_str()); } } }
            }
            _ => {}
        }
    }
    let wanted = wanted?;
    program.body.iter().find_map(|statement| {
        let class = match statement {
            Statement::ClassDeclaration(c) => c,
            Statement::ExportDeclaration(e) => match &e.declaration { Declaration::ClassDeclaration(c) => c, _ => return None },
            _ => return None,
        };
        (class.id.as_ref()?.name == wanted).then_some(&**class)
    })
}

/// One inspector field, or None when the member is not a public field with a literal initialiser.
fn script_field(program: &Program, source: &str, field: &PropertyDefinition) -> Option<Value> {
    if field.r#static || field.declare || field.readonly || matches!(field.accessibility, Some(TSAccessibility::Private | TSAccessibility::Protected)) { return None; }
    let PropertyKey::StaticIdentifier(key) = &field.key else { return None };
    let name = key.name.as_str();
    if name.starts_with('_') { return None; }
    let doc = JsDoc::before(program, source, field.span.start);
    let (mut kind, default) = literal(field.value.as_ref()?)?;
    if kind == "string" {
        let text = default.as_str().unwrap_or_default();
        if doc.asset || text.starts_with("Assets/") { kind = "asset"; } else if doc.color || is_hex_color(text) { kind = "color"; }
    }
    let mut out = Map::new();
    out.insert("name".into(), name.into());
    out.insert("type".into(), kind.into());
    out.insert("default".into(), default);
    out.insert("label".into(), doc.label.unwrap_or_else(|| humanize(name)).into());
    if !doc.description.is_empty() { out.insert("tooltip".into(), doc.description.into()); }
    if kind == "number" {
        for (key, value) in ["min", "max", "step"].iter().zip(doc.range) { if let Some(value) = value { out.insert((*key).into(), number(value)); } }
    }
    Some(Value::Object(out))
}

fn number(value: f64) -> Value { if value.fract() == 0.0 && value.abs() < 9e15 { json!(value as i64) } else { json!(value) } }
fn is_hex_color(text: &str) -> bool { text.len() == 7 && text.starts_with('#') && text[1..].bytes().all(|b| b.is_ascii_hexdigit()) }

fn numeric(expression: &Expression) -> Option<f64> {
    match expression.get_inner_expression() {
        Expression::NumericLiteral(n) => Some(n.value),
        Expression::UnaryExpression(u) if u.operator == UnaryOperator::UnaryNegation => numeric(&u.argument).map(|n| -n),
        Expression::UnaryExpression(u) if u.operator == UnaryOperator::UnaryPlus => numeric(&u.argument),
        _ => None,
    }
}
fn literal(expression: &Expression) -> Option<(&'static str, Value)> {
    let vec3 = |[x, y, z]: [f64; 3]| ("vec3", json!({ "x": number(x), "y": number(y), "z": number(z) }));
    if let Some(n) = numeric(expression) { return Some(("number", number(n))); }
    match expression.get_inner_expression() {
        Expression::StringLiteral(s) => Some(("string", s.value.as_str()?.into())),
        Expression::BooleanLiteral(b) => Some(("boolean", b.value.into())),
        Expression::TemplateLiteral(t) if t.expressions.is_empty() => Some(("string", t.quasis.first()?.value.cooked?.as_str()?.into())),
        Expression::ObjectExpression(o) => {
            let mut parts = [None; 3];
            if o.properties.len() != 3 { return None; }
            for property in &o.properties {
                let ObjectPropertyKind::ObjectProperty(p) = property else { return None };
                let axis = match p.key.static_name()?.as_str()? { "x" => 0, "y" => 1, "z" => 2, _ => return None };
                parts[axis] = Some(numeric(&p.value)?);
            }
            Some(vec3([parts[0]?, parts[1]?, parts[2]?]))
        }
        Expression::NewExpression(n) => {
            let callee = match n.callee.get_inner_expression() {
                Expression::Identifier(i) => i.name.as_str(),
                Expression::StaticMemberExpression(m) => m.property.name.as_str(),
                _ => return None,
            };
            if callee != "Vector3" || n.arguments.len() > 3 { return None; }
            let mut parts = [0.0; 3];
            for (part, argument) in parts.iter_mut().zip(&n.arguments) { *part = numeric(argument.as_expression()?)?; }
            Some(vec3(parts))
        }
        _ => None,
    }
}

/// `maxSpeed2D` -> `Max Speed 2D`.
fn humanize(name: &str) -> String {
    let chars: Vec<char> = name.trim_start_matches('$').chars().collect();
    let mut out = String::new();
    for (i, &c) in chars.iter().enumerate() {
        if c == '_' { out.push(' '); continue; }
        let previous = i.checked_sub(1).map(|p| chars[p]);
        let boundary = previous.is_some_and(|p| {
            (c.is_uppercase() && (p.is_lowercase() || (p.is_uppercase() && chars.get(i + 1).is_some_and(|n| n.is_lowercase()))))
                || (c.is_ascii_digit() && p.is_lowercase())
        });
        if boundary { out.push(' '); }
        if out.is_empty() || out.ends_with(' ') { out.extend(c.to_uppercase()); } else { out.push(c); }
    }
    out
}

#[derive(Default)]
struct JsDoc { description: String, label: Option<String>, range: [Option<f64>; 3], color: bool, asset: bool }
impl JsDoc {
    /// The `/** */` block directly above `start`, if any.
    fn before(program: &Program, source: &str, start: u32) -> Self {
        let comment = program.comments.iter().rev().find(|c| c.span.end <= start);
        let Some(comment) = comment.filter(|c| c.is_jsdoc() && source[c.span.end as usize..start as usize].trim().is_empty()) else { return Self::default() };
        let mut doc = Self::default();
        let mut description: Vec<&str> = vec![];
        let mut tagged = false;
        let span = comment.content_span();
        for line in source[span.start as usize..span.end as usize].lines() {
            // Also splits `/** Text. @range 0 1 @label Speed */`.
            let line = line.trim().trim_start_matches('*').trim();
            for (i, part) in split_tags(line).into_iter().enumerate() {
                let Some(tag) = part.strip_prefix('@') else {
                    if !tagged && !part.is_empty() && i == 0 { description.push(part); }
                    continue;
                };
                tagged = true;
                let (tag, rest) = tag.split_once(char::is_whitespace).unwrap_or((tag, ""));
                let rest = rest.trim();
                match tag {
                    "range" => {
                        let mut values = rest.split(|c: char| c.is_whitespace() || c == ',').filter(|v| !v.is_empty()).map(|v| v.parse::<f64>().ok().filter(|n| n.is_finite()));
                        doc.range = [values.next().flatten(), values.next().flatten(), values.next().flatten()];
                    }
                    "label" if !rest.is_empty() => doc.label = Some(rest.into()),
                    "color" => doc.color = true,
                    "asset" => doc.asset = true,
                    _ => {}
                }
            }
        }
        doc.description = description.join(" ");
        doc
    }
}
fn split_tags(line: &str) -> Vec<&str> {
    let mut parts = vec![];
    let mut start = 0;
    for tag in ["@range", "@label", "@color", "@asset"].iter().flat_map(|t| line.match_indices(t)).map(|(i, _)| i).collect::<BTreeSet<_>>() {
        if tag > start { parts.push(line[start..tag].trim()); }
        start = tag;
    }
    parts.push(line[start..].trim());
    parts
}

#[cfg(test)]
#[path = "script_tests.rs"]
mod tests;
