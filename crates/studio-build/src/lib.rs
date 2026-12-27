//! Export a project as a web folder, a standalone executable or a dedicated server.
mod branding;
mod model;
mod output;
mod process;
mod server;

use output::{display_path, Staging};
use process::{diagnostic, is_declaration, published_path};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use studio_compile::{compile_script, compile_shader, Diagnostic, ScriptOptions, Severity};
use studio_pak::{Encoding, PakEntry};
use studio_project::{AssetType, Project};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Target { Web, Desktop, Server }

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildOptions { pub target: Target, pub out_dir: PathBuf, pub compress: bool, pub minify: bool }

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum BuildEvent { Step { message: String, progress: f32 }, Diagnostic { diagnostic: Diagnostic } }

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildResult {
    pub ok: bool, pub out_dir: String, pub entry: String, pub files: usize, pub total_bytes: u64, pub compressed_bytes: u64,
    pub duration_ms: u64, pub player: String, pub diagnostics: Vec<Diagnostic>,
}

/// Installed resources: `web_player` holds `lean/`, `full/`, `lean-names.json` and, for dedicated servers, `server/`; `player_exe` is studio-player.
#[derive(Debug, Clone)]
pub struct Toolchain { pub web_player: PathBuf, pub player_exe: PathBuf }

#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct BuildError(pub String);

const SETTINGS_FILE: &str = "project.studio.json";

fn fail(context: &str) -> impl Fn(std::io::Error) -> BuildError + '_ {
    move |e| BuildError(format!("{context}: {e}"))
}

/// Compile errors are reported in the result with ok=false; Err is for environment failures.
pub fn build(project: &Project, tools: &Toolchain, options: &BuildOptions, on_event: &(dyn Fn(BuildEvent) + Sync)) -> Result<BuildResult, BuildError> {
    let started = Instant::now();
    let step = |message: &str, progress: f32| on_event(BuildEvent::Step { message: message.into(), progress });
    let out_dir = output::validate(&options.out_dir, project.root())?;
    if options.target == Target::Desktop && !tools.player_exe.is_file() {
        return Err(BuildError(format!("The desktop player is missing: {}", display_path(&tools.player_exe))));
    }

    step("Collecting assets", 0.0);
    let settings = project.settings().map_err(|e| BuildError(format!("Cannot read the project settings: {e}")))?;
    let mut assets = Assets::gather(project, &settings)?;

    let (icon, icon_problem) = branding::load_icon(project, &settings);
    assets.diagnostics.extend(icon_problem);

    step("Compiling scripts and shaders", 0.08);
    let mut compiled = Compiled::default();
    assets.compile(project, options, &mut compiled)?;
    let mut diagnostics = std::mem::take(&mut assets.diagnostics);
    diagnostics.append(&mut compiled.diagnostics);
    diagnostics.sort_by(|a, b| (&a.path, a.line, a.column).cmp(&(&b.path, b.line, b.column)));
    for d in &diagnostics {
        on_event(BuildEvent::Diagnostic { diagnostic: d.clone() });
    }

    let (player, player_dir) = if options.target == Target::Server { server::program(tools)? } else { choose_player(tools, compiled.babylon_names.as_ref())? };
    if options.target == Target::Server {
        assets.paths.retain(|path| !server::is_useless(path));
    }
    let mut result = BuildResult {
        ok: false, out_dir: display_path(&out_dir), entry: String::new(), files: 0, total_bytes: 0, compressed_bytes: 0,
        duration_ms: 0, player: player.into(), diagnostics,
    };
    if result.diagnostics.iter().any(|d| d.severity == Severity::Error) {
        result.duration_ms = started.elapsed().as_millis() as u64;
        step("Build failed", 1.0);
        return Ok(result);
    }

    let staging = Staging::new(out_dir)?;
    let sink = Sink { staging: &staging, options, paths: Mutex::default(), entries: Mutex::default(), files: AtomicUsize::new(0), total: AtomicU64::new(0), compressed: AtomicU64::new(0) };

    step("Processing assets", 0.25);
    let max_texture = match options.target {
        // Nobody sees the pictures inside models, which are most of their size.
        Target::Server => 1,
        _ => settings.pointer("/build/maxTextureSize").and_then(|v| v.as_u64()).map_or(0, |v| u32::try_from(v).unwrap_or(u32::MAX)),
    };
    let work = assets.paths.len().max(1);
    let done = AtomicUsize::new(0);
    let warnings: Vec<Diagnostic> = assets.paths.par_iter().map(|path| {
        let (data, warning) = match compiled.outputs.get(path) {
            Some(data) if is_model(path) => shrink_model(project, path, data.clone(), max_texture),
            Some(data) => (data.clone(), None),
            None => load_asset(project, path, max_texture)?,
        };
        sink.add(&format!("game/{}", published_path(path)), data)?;
        let n = done.fetch_add(1, Ordering::Relaxed) + 1;
        if n * 20 / work != (n - 1) * 20 / work {
            step(&format!("Processing assets ({n}/{work})"), 0.25 + 0.4 * n as f32 / work as f32);
        }
        // On a server it does not matter that a picture kept its size.
        Ok(warning.filter(|_| options.target != Target::Server))
    }).collect::<Result<Vec<_>, BuildError>>()?.into_iter().flatten().collect();
    for d in &warnings {
        on_event(BuildEvent::Diagnostic { diagnostic: d.clone() });
    }
    result.diagnostics.extend(warnings);

    step(if options.target == Target::Server { "Adding the server" } else { "Adding the player" }, 0.66);
    let mut player_files = Vec::new();
    list_files(&player_dir, "", &mut player_files).map_err(fail("Cannot read the web player"))?;
    player_files.retain(|f| !f.ends_with(".map"));
    let title = settings.pointer("/window/title").or_else(|| settings.get("name")).and_then(|v| v.as_str()).unwrap_or("Game");
    player_files.par_iter().try_for_each(|file| {
        let mut data = std::fs::read(player_dir.join(file)).map_err(fail("Cannot read the web player"))?;
        if file == "index.html" {
            let mut html = set_title(&String::from_utf8_lossy(&data), title);
            if options.target == Target::Web && icon.is_some() {
                html = html.replace(r#"<link rel="icon" href="data:," />"#, r#"<link rel="icon" type="image/png" href="./favicon.png" />"#);
            }
            data = html.into_bytes();
        }
        sink.add(file, data)
    })?;
    if let (Target::Web, Some(icon)) = (options.target, &icon) {
        sink.add("favicon.png", icon.png(256).map_err(|e| BuildError(format!("Cannot write the favicon: {e}")))?)?;
    }
    if options.target == Target::Server {
        for (path, text) in server::extras(&settings) {
            sink.add(path, text.into_bytes())?;
        }
        server::make_executable(&staging.path(server::START_SH)).map_err(fail("Cannot write start.sh"))?;
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let manifest = serde_json::json!({ "settings": settings, "builtAt": process::iso_time(now), "assets": assets.paths });
    sink.add("game/manifest.json", manifest.to_string().into_bytes())?;

    result.files = sink.files.load(Ordering::Relaxed);
    result.total_bytes = sink.total.load(Ordering::Relaxed);
    result.compressed_bytes = sink.compressed.load(Ordering::Relaxed);
    let mut entries = sink.entries.into_inner().unwrap_or_else(|e| e.into_inner());

    let entry = match options.target {
        Target::Web => "index.html".to_owned(),
        Target::Server => server::START.to_owned(),
        Target::Desktop => {
            step("Writing the executable", 0.9);
            entries.sort_by(|a, b| a.path.cmp(&b.path));
            let mut name = executable_name(settings.get("name").and_then(|v| v.as_str()).unwrap_or("Game"));
            if let Some(extension) = tools.player_exe.extension() {
                name = format!("{name}.{}", extension.to_string_lossy());
            }
            let exe = staging.path(&name);
            let (branded, problem) = branding::brand_executable(&tools.player_exe, &name, &settings, icon.as_ref());
            if let Some(diagnostic) = problem {
                on_event(BuildEvent::Diagnostic { diagnostic: diagnostic.clone() });
                result.diagnostics.push(diagnostic);
            }
            let host = branded.as_ref().map_or(tools.player_exe.as_path(), |file| file.path());
            studio_pak::write_executable(host, &exe, &entries).map_err(|e| BuildError(format!("Cannot write {name}: {e}")))?;
            result.files = 1;
            result.compressed_bytes = std::fs::metadata(&exe).map_err(fail("Cannot read the executable"))?.len();
            name
        }
    };

    step("Finishing", 0.97);
    result.entry = display_path(&staging.commit()?.join(entry));
    result.ok = true;
    result.duration_ms = started.elapsed().as_millis() as u64;
    step("Build complete", 1.0);
    Ok(result)
}

/// Compiles every script and shader.
pub fn check_project(project: &Project) -> Vec<Diagnostic> {
    let files = match project.list() {
        Ok(files) => files,
        Err(e) => return vec![diagnostic(SETTINGS_FILE, 1, 1, Severity::Error, e.to_string())],
    };
    let mut found: Vec<Diagnostic> = files.par_iter()
        // Builds/ inside the project holds compiled copies.
        .filter(|f| f.path.starts_with("Assets/") && matches!(f.asset_type, AssetType::Script | AssetType::Shader) && !is_declaration(&f.path))
        .flat_map_iter(|f| match project.read_text(&f.path) {
            Err(e) => vec![diagnostic(&f.path, 1, 1, Severity::Error, e.to_string())],
            Ok((source, _)) if f.asset_type == AssetType::Shader => compile_shader(&f.path, &source).1,
            Ok((source, _)) => compile_script(&f.path, &source, &|p| project.exists(p), ScriptOptions::default()).err().unwrap_or_default(),
        })
        .collect();
    found.sort_by(|a, b| (&a.path, a.line, a.column).cmp(&(&b.path, b.line, b.column)));
    found
}

#[derive(Default)]
struct Assets { paths: BTreeSet<String>, diagnostics: Vec<Diagnostic> }

/// Results of the stages that can report errors, by project path.
#[derive(Default)]
struct Compiled { outputs: BTreeMap<String, Vec<u8>>, diagnostics: Vec<Diagnostic>, babylon_names: Option<HashSet<String>> }

enum CompiledAsset { Script(studio_compile::CompiledScript, Vec<Diagnostic>), Data(Vec<u8>, Vec<String>, Vec<Diagnostic>), Raw }

impl Assets {
    fn gather(project: &Project, settings: &serde_json::Value) -> Result<Self, BuildError> {
        let read = |e: studio_project::ProjectError| BuildError(format!("Cannot collect assets: {e}"));
        let mut assets = Self::default();
        match settings.get("startScene").and_then(|v| v.as_str()) {
            Some(scene) if !scene.is_empty() && project.exists(scene) => {}
            Some(scene) if !scene.is_empty() => assets.diagnostics.push(diagnostic(SETTINGS_FILE, 1, 1, Severity::Error, format!("The start scene {scene} does not exist."))),
            _ => assets.diagnostics.push(diagnostic(SETTINGS_FILE, 1, 1, Severity::Error, "No start scene is set in the project settings.")),
        }
        let mut roots = Vec::new();
        // The icon goes into the executable or the page, not among the game's assets.
        let mut shipped = settings.clone();
        shipped["build"]["icon"] = serde_json::Value::Null;
        asset_strings(&shipped, &mut roots);
        let start = settings.get("startScene").and_then(|v| v.as_str());
        for missing in roots.iter().filter(|p| !project.exists(p) && Some(p.as_str()) != start) {
            assets.diagnostics.push(diagnostic(SETTINGS_FILE, 1, 1, Severity::Warning, format!("Missing asset: {missing}")));
        }
        roots.retain(|p| project.exists(p));
        let mut candidates = project.reachable(&roots).map_err(read)?;
        candidates.append(&mut roots);
        if settings.pointer("/build/includeAllAssets").and_then(|v| v.as_bool()).unwrap_or(false) {
            candidates.extend(project.list().map_err(read)?.into_iter().filter(|f| !f.is_dir && f.path.starts_with("Assets/")).map(|f| f.path));
        }
        for path in candidates {
            assets.add(project, path, None);
        }
        Ok(assets)
    }

    /// Returns whether the path is new and has to be processed.
    fn add(&mut self, project: &Project, path: String, from: Option<&str>) -> bool {
        if is_declaration(&path) || self.paths.contains(&path) {
            return false;
        }
        if !project.exists(&path) {
            self.diagnostics.push(diagnostic(from.unwrap_or(&path), 1, 1, Severity::Warning, format!("Missing asset: {path}")));
            return false;
        }
        self.paths.insert(path)
    }

    /// Compiles scripts and shaders and validates JSON, following imports that were not found by the reference scan.
    fn compile(&mut self, project: &Project, options: &BuildOptions, out: &mut Compiled) -> Result<(), BuildError> {
        let mut names = Some(HashSet::new());
        let mut queue: Vec<String> = self.paths.iter().cloned().collect();
        while !queue.is_empty() {
            let results: Vec<_> = queue.par_iter().map(|path| (path, compile_asset(project, path, options))).collect();
            let mut next = Vec::new();
            for (path, result) in results {
                let references = match result {
                    Err(mut diagnostics) => {
                        out.diagnostics.append(&mut diagnostics);
                        continue;
                    }
                    Ok(CompiledAsset::Raw) => continue,
                    Ok(CompiledAsset::Data(data, references, mut diagnostics)) => {
                        out.outputs.insert(path.clone(), data);
                        out.diagnostics.append(&mut diagnostics);
                        references
                    }
                    Ok(CompiledAsset::Script(script, mut diagnostics)) => {
                        out.diagnostics.append(&mut diagnostics);
                        match (&mut names, script.babylon_names) {
                            (Some(all), Some(used)) => all.extend(used),
                            _ => names = None,
                        }
                        out.outputs.insert(path.clone(), process::publish_imports(&script.code).into_bytes());
                        script.imports
                    }
                };
                for reference in references {
                    if self.add(project, reference.clone(), Some(path)) {
                        next.push(reference);
                    }
                }
            }
            queue = next;
        }
        out.babylon_names = names;
        Ok(())
    }
}

fn compile_asset(project: &Project, path: &str, options: &BuildOptions) -> Result<CompiledAsset, Vec<Diagnostic>> {
    let unreadable = |e: studio_project::ProjectError| vec![diagnostic(path, 1, 1, Severity::Error, e.to_string())];
    match studio_project::asset_type(path, false) {
        AssetType::Script => {
            let (source, _) = project.read_text(path).map_err(unreadable)?;
            let script_options = ScriptOptions { minify: options.minify, source_map: false };
            compile_script(path, &source, &|p| project.exists(p), script_options)
                .map(|script| CompiledAsset::Script(script, missing_assets(project, path, &source, true)))
        }
        AssetType::Shader => {
            let (source, _) = project.read_text(path).map_err(unreadable)?;
            match compile_shader(path, &source) {
                (Some(shader), diagnostics) => Ok(CompiledAsset::Data(shader.to_string().into_bytes(), Vec::new(), diagnostics)),
                (None, diagnostics) if diagnostics.is_empty() => Err(vec![diagnostic(path, 1, 1, Severity::Error, "The shader could not be compiled.")]),
                (None, diagnostics) => Err(diagnostics),
            }
        }
        _ => {
            let gltf = path.to_ascii_lowercase().ends_with(".gltf");
            if !gltf && !path.to_ascii_lowercase().ends_with(".json") {
                return Ok(CompiledAsset::Raw);
            }
            let source = project.read(path).map_err(unreadable)?;
            let data = process::minify_json(path, &source).map_err(|d| vec![d])?;
            let references = if gltf { gltf_references(path, &data) } else { Vec::new() };
            let missing = if gltf { Vec::new() } else { missing_assets(project, path, &String::from_utf8_lossy(&source), false) };
            Ok(CompiledAsset::Data(data, references, missing))
        }
    }
}

/// Warnings for `"Assets/..."` literals that name neither a file nor a folder.
fn missing_assets(project: &Project, path: &str, source: &str, script: bool) -> Vec<Diagnostic> {
    process::asset_literals(source, script).into_iter()
        .filter(|(asset, ..)| !project.exists(asset) && !project.resolve(asset.trim_end_matches('/')).is_ok_and(|p| p.is_dir()))
        .map(|(asset, line, column)| diagnostic(path, line, column, Severity::Warning, format!("Missing asset: {asset}")))
        .collect()
}

/// Files a text glTF keeps next to itself.
fn gltf_references(path: &str, data: &[u8]) -> Vec<String> {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(data) else { return Vec::new() };
    ["buffers", "images"].iter()
        .filter_map(|key| value.get(key)?.as_array())
        .flatten()
        .filter_map(|item| relative_uri(path, item.get("uri")?.as_str()?))
        .collect()
}

/// Project path of a file named by a glTF; None for `data:` and other absolute URIs.
fn relative_uri(path: &str, uri: &str) -> Option<String> {
    if uri.contains(':') {
        return None;
    }
    let mut parts: Vec<&str> = path.rsplit_once('/')?.0.split('/').collect();
    let decoded = percent_decode(uri);
    for part in decoded.split('/') {
        match part {
            "" | "." => {}
            ".." => { parts.pop()?; }
            part => parts.push(part),
        }
    }
    Some(parts.join("/"))
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%').then(|| text.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(bytes[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn asset_strings(value: &serde_json::Value, out: &mut Vec<String>) {
    match value {
        serde_json::Value::String(s) if s.starts_with("Assets/") => out.push(s.clone()),
        serde_json::Value::Array(items) => items.iter().for_each(|v| asset_strings(v, out)),
        serde_json::Value::Object(map) => map.values().for_each(|v| asset_strings(v, out)),
        _ => {}
    }
}

/// Reads an asset that needs no compiling. A texture that cannot be resized ships unchanged, with a warning.
fn load_asset(project: &Project, path: &str, max_texture: u32) -> Result<(Vec<u8>, Option<Diagnostic>), BuildError> {
    let data = project.read(path).map_err(|e| BuildError(format!("Cannot read {path}: {e}")))?;
    if is_model(path) {
        return Ok(shrink_model(project, path, data, max_texture));
    }
    if studio_project::asset_type(path, false) != AssetType::Texture {
        return Ok((data, None));
    }
    Ok(match process::shrink_texture(path, &data, max_texture) {
        Ok(smaller) => (smaller.unwrap_or(data), None),
        Err(e) => (data, Some(diagnostic(path, 1, 1, Severity::Warning, format!("Texture was not resized: {e}")))),
    })
}

fn is_model(path: &str) -> bool {
    studio_project::asset_type(path, false) == AssetType::Model
}

/// Applies the texture limit to images stored inside a model. Images in files of their own are assets like any other.
fn shrink_model(project: &Project, path: &str, data: Vec<u8>, max_texture: u32) -> (Vec<u8>, Option<Diagnostic>) {
    let external = |uri: &str| project.read(&relative_uri(path, uri)?).ok();
    let (smaller, problem) = model::shrink(&data, max_texture, &external);
    let warning = problem.map(|p| diagnostic(path, 1, 1, Severity::Warning, format!("Textures in this model were not resized: {p}")));
    (smaller.unwrap_or(data), warning)
}

/// The lean player holds only the Babylon names in lean-names.json.
fn choose_player(tools: &Toolchain, used: Option<&HashSet<String>>) -> Result<(&'static str, PathBuf), BuildError> {
    let list = tools.web_player.join("lean-names.json");
    let text = std::fs::read(&list).map_err(fail("The web player is missing (lean-names.json)"))?;
    let lean: HashSet<String> = serde_json::from_slice(&text).map_err(|e| BuildError(format!("lean-names.json is damaged: {e}")))?;
    let name = if used.is_some_and(|used| used.is_subset(&lean)) { "lean" } else { "full" };
    let dir = tools.web_player.join(name);
    if !dir.join("index.html").is_file() {
        return Err(BuildError(format!("The {name} web player is missing: {}", display_path(&dir))));
    }
    Ok((name, dir))
}

struct Sink<'a> { staging: &'a Staging, options: &'a BuildOptions, paths: Mutex<HashSet<String>>, entries: Mutex<Vec<PakEntry>>, files: AtomicUsize, total: AtomicU64, compressed: AtomicU64 }

impl Sink<'_> {
    fn add(&self, path: &str, data: Vec<u8>) -> Result<(), BuildError> {
        if !process::is_safe_path(path) {
            return Err(BuildError(format!("{path} cannot be packaged: the name contains characters that are not allowed.")));
        }
        if !self.paths.lock().unwrap_or_else(|e| e.into_inner()).insert(path.to_owned()) {
            return Err(BuildError(format!("Two files would be published as {path}. Rename one of them.")));
        }
        // Compressed copies are for web hosts; a server reads its files from disk.
        let small = if self.options.compress && self.options.target != Target::Server { process::brotli(path, &data) } else { None };
        self.files.fetch_add(1, Ordering::Relaxed);
        self.total.fetch_add(data.len() as u64, Ordering::Relaxed);
        self.compressed.fetch_add(small.as_ref().unwrap_or(&data).len() as u64, Ordering::Relaxed);
        if self.options.target == Target::Desktop {
            let entry = match small {
                Some(data) => PakEntry { path: path.into(), encoding: Encoding::Brotli, data },
                None => PakEntry { path: path.into(), encoding: Encoding::Identity, data },
            };
            self.entries.lock().unwrap_or_else(|e| e.into_inner()).push(entry);
            return Ok(());
        }
        self.staging.write(path, &data)?;
        if let Some(small) = small {
            self.staging.write(&format!("{path}.br"), &small)?;
            self.staging.write(&format!("{path}.gz"), &process::gzip(&data).map_err(fail("Cannot compress"))?)?;
        }
        Ok(())
    }
}

fn list_files(dir: &Path, prefix: &str, out: &mut Vec<String>) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let path = format!("{prefix}{}", entry.file_name().to_string_lossy());
        if entry.file_type()?.is_dir() {
            list_files(&entry.path(), &format!("{path}/"), out)?;
        } else {
            out.push(path);
        }
    }
    Ok(())
}

fn set_title(html: &str, title: &str) -> String {
    let (Some(start), Some(end)) = (html.find("<title>"), html.find("</title>")) else { return html.to_owned() };
    if end < start {
        return html.to_owned();
    }
    let escaped = title.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    format!("{}{escaped}{}", &html[..start + "<title>".len()], &html[end..])
}

/// A file name that is valid on every desktop system.
fn executable_name(name: &str) -> String {
    let cleaned: String = name.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c }).collect();
    let cleaned = cleaned.trim_matches(|c: char| c == '.' || c.is_whitespace());
    let stem = cleaned.split('.').next().unwrap_or("").to_ascii_uppercase();
    let numbered = stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.ends_with(|c: char| c.is_ascii_digit());
    if cleaned.is_empty() {
        "Game".into()
    } else if numbered || ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str()) {
        format!("{cleaned}_")
    } else {
        cleaned.into()
    }
}

#[cfg(test)]
mod tests;
