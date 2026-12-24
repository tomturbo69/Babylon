//! Commands of src/lib/backend.ts. Blocking work never runs on the UI thread.
use crate::error::{blocking, AppError, AppResult};
use crate::lsp::LspSession;
use crate::preview::Preview;
use crate::protocol::{CompileCache, ORIGIN};
use crate::state::{display_path, remember, resource, update_recents, AppState, RecentProject, Session};
use crate::watcher::{watch, ChangeKind};
use serde::Serialize;
use serde_json::Value;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use studio_build::{BuildEvent, BuildOptions, BuildResult, Toolchain};
use studio_compile::{compile_script, compile_shader, Diagnostic, ScriptOptions, Severity};
use studio_project::{asset_type, AssetType, FileEntry, Project, SearchHit, SearchOptions};
use tauri::ipc::{Channel, InvokeBody, Request};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo { root: String, settings: Value, files: Vec<FileEntry>, asset_origin: &'static str }
#[derive(Serialize)]
pub struct TextFile { content: String, hash: String }
#[derive(Serialize)]
pub struct Written { hash: String }
#[derive(Serialize)]
pub struct Renamed { updated: Vec<String> }
#[derive(Serialize)]
pub struct ShaderResult { shader: Option<Value>, diagnostics: Vec<Diagnostic> }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LspStarted { session_id: u32, root_uri: String }

/// Runs `f` with the open project on a worker thread.
async fn with_project<T: Send + 'static>(state: State<'_, AppState>, f: impl FnOnce(&Project) -> AppResult<T> + Send + 'static) -> AppResult<T> {
    let session = state.session()?;
    blocking(move || f(&session.project)).await
}

// ---- project ----------------------------------------------------------------------------------

async fn activate(app: AppHandle, make: impl FnOnce(&Path) -> studio_project::Result<Project> + Send + 'static) -> AppResult<ProjectInfo> {
    blocking(move || {
        let project = make(&resource(&app, "types")?)?;
        let settings = project.settings()?;
        let files = project.list()?;
        let root = display_path(project.root());

        let cache = Arc::new(CompileCache::default());
        let (emitter, watched_cache) = (app.clone(), cache.clone());
        let watcher = watch(&project, move |changes| {
            if changes.iter().any(|c| c.kind != ChangeKind::Modified) {
                watched_cache.clear();
            }
            let _ = emitter.emit("fs-changed", &changes);
        })
        .map_err(|e| AppError::new("io", format!("Could not watch the project folder: {e}")))?;

        let state = app.state::<AppState>();
        drop(state.lsp.lock().take());
        let previous = state.session.write().replace(Arc::new(Session { project, cache, _watcher: watcher }));
        drop(previous);

        let name = settings["name"].as_str().unwrap_or("Untitled").to_string();
        // Not being able to remember a project is no reason to refuse opening it.
        let _ = update_recents(&app, |list| {
            remember(list, root.clone(), name);
            true
        });
        Ok(ProjectInfo { root, settings, files, asset_origin: ORIGIN })
    })
    .await
}

#[tauri::command]
pub async fn project_create(app: AppHandle, parent_dir: PathBuf, name: String) -> AppResult<ProjectInfo> {
    activate(app, move |types| Project::create(&parent_dir, &name, types)).await
}
#[tauri::command]
pub async fn project_open(app: AppHandle, root: PathBuf) -> AppResult<ProjectInfo> {
    activate(app, move |types| Project::open(&root, types)).await
}
#[tauri::command]
pub async fn project_import_legacy(app: AppHandle, json_path: PathBuf, parent_dir: PathBuf) -> AppResult<ProjectInfo> {
    activate(app, move |types| Project::import_legacy(&json_path, &parent_dir, types)).await
}
#[tauri::command]
pub async fn project_import_legacy_text(app: AppHandle, json: String, parent_dir: PathBuf) -> AppResult<ProjectInfo> {
    activate(app, move |types| Project::import_legacy_text(&json, &parent_dir, types)).await
}
#[tauri::command]
pub async fn scene_import_legacy(state: State<'_, AppState>, name: String, json: String) -> AppResult<String> {
    with_project(state, move |p| Ok(p.import_legacy_scene(&name, &json)?)).await
}
#[tauri::command]
pub async fn project_close(app: AppHandle) -> AppResult<()> {
    blocking(move || {
        let state = app.state::<AppState>();
        drop(state.lsp.lock().take());
        let session = state.session.write().take();
        drop(session);
        Ok(())
    })
    .await
}
#[tauri::command]
pub async fn project_save_settings(state: State<'_, AppState>, settings: Value) -> AppResult<()> {
    with_project(state, move |p| Ok(p.save_settings(&settings)?)).await
}
#[tauri::command]
pub async fn recent_projects(app: AppHandle) -> AppResult<Vec<RecentProject>> {
    blocking(move || update_recents(&app, |_| false)).await
}
#[tauri::command]
pub async fn forget_recent(app: AppHandle, root: String) -> AppResult<()> {
    blocking(move || {
        update_recents(&app, |list| {
            list.retain(|r| r.root != root);
            true
        })
        .map(drop)
    })
    .await
}

// ---- files ------------------------------------------------------------------------------------

#[tauri::command]
pub async fn fs_list(state: State<'_, AppState>) -> AppResult<Vec<FileEntry>> {
    with_project(state, |p| Ok(p.list()?)).await
}
#[tauri::command]
pub async fn fs_read_text(state: State<'_, AppState>, path: String) -> AppResult<TextFile> {
    with_project(state, move |p| p.read_text(&path).map(|(content, hash)| TextFile { content, hash }).map_err(Into::into)).await
}
#[tauri::command]
pub async fn fs_write_text(state: State<'_, AppState>, path: String, content: String, expected_hash: Option<String>) -> AppResult<Written> {
    with_project(state, move |p| Ok(Written { hash: p.write_text(&path, &content, expected_hash.as_deref())? })).await
}
/// Go-to-definition leaves the project for the bundled typings; this reads those files and nothing else.
#[tauri::command]
pub async fn read_declaration(app: AppHandle, path: String) -> AppResult<TextFile> {
    blocking(move || {
        let file = declaration_file(Path::new(&path), &[resource(&app, "types")?, resource(&app, "tsc")?])?;
        let content = std::fs::read_to_string(file)?;
        let mut hasher = std::hash::DefaultHasher::new();
        content.hash(&mut hasher);
        Ok(TextFile { hash: format!("{:016x}", hasher.finish()), content })
    })
    .await
}
/// The real path of `path` if it is an existing `*.d.ts` file inside one of `roots`, links resolved.
fn declaration_file(path: &Path, roots: &[PathBuf]) -> AppResult<PathBuf> {
    let refused = || AppError::new("invalid_path", "Only the bundled type declarations can be read.");
    if !path.is_absolute() {
        return Err(refused());
    }
    let real = path.canonicalize().map_err(|_| refused())?;
    let inside = roots.iter().filter_map(|r| r.canonicalize().ok()).any(|r| real.starts_with(r));
    let declares = real.file_name().is_some_and(|n| n.to_string_lossy().to_ascii_lowercase().ends_with(".d.ts"));
    if inside && declares && real.is_file() { Ok(real) } else { Err(refused()) }
}
#[tauri::command]
pub async fn fs_create_dir(state: State<'_, AppState>, path: String) -> AppResult<()> {
    with_project(state, move |p| Ok(p.create_dir(&path)?)).await
}
#[tauri::command]
pub async fn fs_rename(state: State<'_, AppState>, from: String, to: String) -> AppResult<Renamed> {
    with_project(state, move |p| Ok(Renamed { updated: p.rename(&from, &to)? })).await
}
#[tauri::command]
pub async fn fs_duplicate(state: State<'_, AppState>, path: String) -> AppResult<String> {
    with_project(state, move |p| Ok(p.duplicate(&path)?)).await
}
#[tauri::command]
pub async fn fs_delete(state: State<'_, AppState>, path: String) -> AppResult<()> {
    with_project(state, move |p| Ok(p.trash(&path)?)).await
}
#[tauri::command]
pub async fn fs_import(state: State<'_, AppState>, sources: Vec<PathBuf>, dest_dir: String) -> AppResult<Vec<String>> {
    with_project(state, move |p| Ok(p.import_files(&sources, &dest_dir)?)).await
}
/// A file dropped on the window, whose OS path the webview does not reveal. Raw body, percent-encoded headers.
#[tauri::command]
pub async fn fs_import_bytes(state: State<'_, AppState>, request: Request<'_>) -> AppResult<String> {
    let text = |name: &str| -> AppResult<String> {
        let value = request.headers().get(name).and_then(|v| v.to_str().ok()).ok_or_else(|| AppError::input(format!("missing header {name}")))?;
        Ok(percent_encoding::percent_decode_str(value).decode_utf8().map_err(|_| AppError::input("header is not UTF-8"))?.into_owned())
    };
    let (name, dest) = (text("x-name")?, text("x-dest")?);
    if crate::http::decode_path(request.headers()["x-name"].to_str().unwrap_or("")).is_none() || name.is_empty() || name.contains('/') {
        return Err(AppError::new("invalid_path", format!("Invalid file name: {name}")));
    }
    let InvokeBody::Raw(bytes) = request.body() else { return Err(AppError::input("expected a binary body")) };
    let bytes = bytes.clone();
    with_project(state, move |p| {
        let dir = tempfile::tempdir()?;
        let file = dir.path().join(&name);
        std::fs::write(&file, bytes)?;
        p.import_files(&[file], &dest)?.pop().ok_or_else(|| AppError::internal("nothing was imported"))
    })
    .await
}
#[tauri::command]
pub async fn fs_reveal(app: AppHandle, state: State<'_, AppState>, path: String) -> AppResult<()> {
    with_project(state, move |p| {
        let absolute = if path.is_empty() { p.root().to_path_buf() } else { p.resolve(&path)? };
        if !absolute.exists() {
            return Err(AppError::new("not_found", format!("not found: {path}")));
        }
        app.opener().reveal_item_in_dir(display_path(&absolute)).map_err(|e| AppError::new("io", e.to_string()))
    })
    .await
}
#[tauri::command]
pub async fn search_text(state: State<'_, AppState>, query: String, options: SearchOptions) -> AppResult<Vec<SearchHit>> {
    with_project(state, move |p| Ok(p.search(&query, &options)?)).await
}

// ---- compilers --------------------------------------------------------------------------------

#[tauri::command]
pub async fn script_info(state: State<'_, AppState>, path: String) -> AppResult<Value> {
    with_project(state, move |p| {
        let (source, _) = p.read_text(&path)?;
        studio_compile::script_info(&path, &source).map_err(|d| AppError::compile(&d))
    })
    .await
}
#[tauri::command]
pub async fn check_source(state: State<'_, AppState>, path: String, source: String) -> AppResult<Vec<Diagnostic>> {
    with_project(state, move |p| Ok(check_text(p, &path, &source))).await
}
/// Problems in `source` as the content of `path`: scripts, shaders and JSON files are checked, anything else has none.
pub(crate) fn check_text(p: &Project, path: &str, source: &str) -> Vec<Diagnostic> {
    match asset_type(path, false) {
        AssetType::Script => compile_script(path, source, &|f| p.exists(f), ScriptOptions::default()).err().unwrap_or_default(),
        AssetType::Shader => compile_shader(path, source).1,
        _ if path.ends_with(".json") => json_problem(path, source).into_iter().collect(),
        _ => vec![],
    }
}
fn json_problem(path: &str, source: &str) -> Option<Diagnostic> {
    let e = serde_json::from_str::<serde::de::IgnoredAny>(source).err()?;
    let full = e.to_string();
    let message = full.split(" at line ").next().unwrap_or(&full).to_string();
    Some(Diagnostic { path: path.into(), line: e.line().max(1) as u32, column: e.column().max(1) as u32, end_line: None, end_column: None, severity: Severity::Error, message, source: "json".into() })
}
#[tauri::command]
pub async fn shader_compile(path: String, source: String) -> AppResult<ShaderResult> {
    blocking(move || {
        let (shader, diagnostics) = compile_shader(&path, &source);
        Ok(ShaderResult { shader, diagnostics })
    })
    .await
}
#[tauri::command]
pub async fn check_project(state: State<'_, AppState>) -> AppResult<Vec<Diagnostic>> {
    with_project(state, |p| Ok(studio_build::check_project(p))).await
}

// ---- language server --------------------------------------------------------------------------

#[tauri::command]
pub async fn lsp_start(app: AppHandle, state: State<'_, AppState>, channel: Channel<String>) -> AppResult<LspStarted> {
    let session = state.session()?;
    let root = PathBuf::from(display_path(session.project.root()));
    let exe = resource(&app, "tsc")?.join(if cfg!(windows) { "tsc.exe" } else { "tsc" });
    let root_uri = tauri::Url::from_directory_path(&root).map_err(|_| AppError::internal("project root has no file URI"))?.to_string();
    let id = state.next_lsp_id.fetch_add(1, Ordering::Relaxed) + 1;
    let started = LspSession::start(id, &exe, &root, channel)?;
    drop(state.lsp.lock().replace(started));
    Ok(LspStarted { session_id: id, root_uri: root_uri.trim_end_matches('/').to_string() })
}
/// Deliberately not async: synchronous commands run in call order, which document edits rely on. It only queues.
#[tauri::command]
pub fn lsp_send(state: State<'_, AppState>, session_id: u32, message: String) -> AppResult<()> {
    match state.lsp.lock().as_ref() {
        Some(session) if session.id == session_id => session.send(message),
        _ => Err(AppError::input("This language server session has ended.")),
    }
}
#[tauri::command]
pub async fn lsp_stop(state: State<'_, AppState>, session_id: u32) -> AppResult<()> {
    let mut lsp = state.lsp.lock();
    if lsp.as_ref().is_some_and(|s| s.id == session_id) {
        lsp.take();
    }
    Ok(())
}

// ---- build and preview ------------------------------------------------------------------------

/// A build may replace its output folder, so it must not contain or sit among the sources.
fn check_out_dir(root: &Path, out: &Path) -> AppResult<()> {
    if !out.is_absolute() || out.components().any(|c| c == std::path::Component::ParentDir) || out.parent().is_none() {
        return Err(AppError::input("Choose an absolute output folder."));
    }
    // The folder may not exist yet: canonicalize its nearest existing ancestor.
    let existing = out.ancestors().find(|p| p.exists()).ok_or_else(|| AppError::input("The output drive does not exist."))?;
    let real = existing.canonicalize()?.join(out.strip_prefix(existing).unwrap_or(Path::new("")));
    let root = root.canonicalize()?;
    if root.starts_with(&real) || real.starts_with(root.join("Assets")) || real.starts_with(root.join(".studio")) {
        return Err(AppError::input("The output folder must not be the project folder, a parent of it, or inside Assets."));
    }
    Ok(())
}

pub(crate) struct Building(pub(crate) AppHandle);
impl Drop for Building {
    fn drop(&mut self) {
        self.0.state::<AppState>().building.store(false, Ordering::Release);
    }
}

#[tauri::command]
pub async fn build_project(app: AppHandle, state: State<'_, AppState>, options: BuildOptions, channel: Channel<BuildEvent>) -> AppResult<BuildResult> {
    let session = state.session()?;
    if state.building.swap(true, Ordering::AcqRel) {
        return Err(AppError::input("A build is already running."));
    }
    let guard = Building(app.clone());
    blocking(move || {
        let _guard = guard;
        let result = run_build(&session.project, &toolchain(&app)?, &options, &|event| {
            let _ = channel.send(event);
        })?;
        remember_build(&app, &result);
        Ok(result)
    })
    .await
}
/// The bundled players that builds are made from.
pub(crate) fn toolchain(app: &AppHandle) -> AppResult<Toolchain> {
    let exe = if cfg!(windows) { "studio-player.exe" } else { "studio-player" };
    Ok(Toolchain { web_player: resource(app, "web-player")?, player_exe: resource(app, "player")?.join(exe) })
}
/// A build with the output folder checked. The caller holds the `building` flag.
pub(crate) fn run_build(project: &Project, tools: &Toolchain, options: &BuildOptions, on_event: &(dyn Fn(BuildEvent) + Sync)) -> AppResult<BuildResult> {
    check_out_dir(project.root(), &options.out_dir)?;
    studio_build::build(project, tools, options, on_event).map_err(|e| AppError::internal(e.0))
}
/// Lets `open_external` run or show the result of a successful build.
pub(crate) fn remember_build(app: &AppHandle, result: &BuildResult) {
    if result.ok {
        let out = PathBuf::from(&result.out_dir);
        let entry = out.join(&result.entry); // an absolute entry replaces `out`
        *app.state::<AppState>().last_build.lock() = Some((out, entry));
    }
}

#[tauri::command]
pub async fn preview_start(app: AppHandle, dir: PathBuf) -> AppResult<String> {
    blocking(move || {
        if !dir.is_absolute() {
            return Err(AppError::input("Expected an absolute folder."));
        }
        let preview = Preview::start(&dir)?;
        let url = preview.url.clone();
        drop(app.state::<AppState>().preview.lock().replace(preview));
        Ok(url)
    })
    .await
}
#[tauri::command]
pub async fn preview_stop(state: State<'_, AppState>) -> AppResult<()> {
    drop(state.preview.lock().take());
    Ok(())
}

#[tauri::command]
pub async fn open_external(app: AppHandle, target: String) -> AppResult<()> {
    let io = |e: tauri_plugin_opener::Error| AppError::new("io", e.to_string());
    if let Ok(url) = tauri::Url::parse(&target) {
        if matches!(url.scheme(), "http" | "https") {
            return app.opener().open_url(url.as_str(), None::<&str>).map_err(io);
        }
    }
    blocking(move || {
        let (out, entry) = app.state::<AppState>().last_build.lock().clone().ok_or_else(refused_target)?;
        match external_action(&target, &out, &entry)? {
            External::Folder(dir) => app.opener().open_path(display_path(&dir), None::<&str>).map_err(io),
            External::Run(exe) => {
                // The game outlives the editor; reap it so it does not linger as a zombie on Unix.
                let mut child = std::process::Command::new(display_path(&exe)).current_dir(display_path(&out.canonicalize()?)).spawn()?;
                std::thread::spawn(move || child.wait());
                Ok(())
            }
        }
    })
    .await
}

fn refused_target() -> AppError {
    AppError::new("invalid_path", "Only web links and the result of the last build can be opened.")
}
#[derive(Debug, PartialEq)]
enum External { Folder(PathBuf), Run(PathBuf) }
/// Exactly two paths are allowed: the last build's folder, and its entry (run if it is a program, else show its folder).
fn external_action(target: &str, out: &Path, entry: &Path) -> AppResult<External> {
    let out = out.canonicalize()?;
    let path = out.join(target).canonicalize()?; // an absolute target replaces `out`
    if path == out {
        return Ok(External::Folder(out));
    }
    if !entry.canonicalize().is_ok_and(|e| e == path) {
        return Err(refused_target());
    }
    let is_page = path.is_dir() || path.extension().is_some_and(|e| e.eq_ignore_ascii_case("html"));
    Ok(if is_page { External::Folder(out) } else { External::Run(path) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_folder_rules() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Game");
        std::fs::create_dir_all(root.join("Assets")).unwrap();
        for bad in [root.clone(), dir.path().into(), root.join("Assets/out"), root.join(".studio/x"), "relative".into(), root.join("Build/../Assets")] {
            assert!(check_out_dir(&root, &bad).is_err(), "{bad:?}");
        }
        for good in [root.join("Build/web"), dir.path().join("GameOut")] {
            assert!(check_out_dir(&root, &good).is_ok(), "{good:?}");
        }
    }
    #[test]
    fn only_the_last_build_can_be_opened() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("web");
        std::fs::create_dir(&out).unwrap();
        for f in ["web/index.html", "web/game.exe", "web/other.exe", "outside.exe"] {
            std::fs::write(dir.path().join(f), "").unwrap();
        }
        let real = out.canonicalize().unwrap();
        let act = |target: &Path, entry: &str| external_action(target.to_str().unwrap(), &out, &out.join(entry));
        assert_eq!(act(&out, "game.exe").unwrap(), External::Folder(real.clone()));
        assert_eq!(act(&out.join("game.exe"), "game.exe").unwrap(), External::Run(real.join("game.exe")));
        assert_eq!(act(Path::new("game.exe"), "game.exe").unwrap(), External::Run(real.join("game.exe")));
        assert_eq!(act(&out.join("index.html"), "index.html").unwrap(), External::Folder(real));
        for bad in [out.join("other.exe"), dir.path().join("outside.exe"), out.join("../outside.exe"), dir.path().into(), out.join("missing")] {
            assert!(act(&bad, "game.exe").is_err(), "{bad:?}");
        }
    }
    fn link_dir(target: &Path, link: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        // Unlike symlinks, junctions need no special privilege.
        #[cfg(windows)]
        let native = |p: &Path| p.to_string_lossy().replace('/', "\\"); // mklink reads a forward slash as a switch
        #[cfg(windows)]
        assert!(std::process::Command::new("cmd").args(["/c", "mklink", "/J", &native(link), &native(target)]).output().unwrap().status.success());
    }
    #[test]
    fn declarations_only_from_bundled_folders() {
        let dir = tempfile::tempdir().unwrap();
        let at = |p: &str| dir.path().join(p);
        for d in ["types", "tsc", "outside", "types/folder.d.ts"] {
            std::fs::create_dir_all(at(d)).unwrap();
        }
        for f in ["types/studio.d.ts", "types/notes.txt", "tsc/lib.dom.d.ts", "outside/secret.d.ts"] {
            std::fs::write(at(f), "x").unwrap();
        }
        link_dir(&at("outside"), &at("types/link"));
        let roots = [at("types"), at("tsc")];
        for good in ["types/studio.d.ts", "tsc/lib.dom.d.ts"] {
            let slashed = at(good).to_string_lossy().replace('\\', "/");
            assert!(declaration_file(Path::new(&slashed), &roots).is_ok(), "{good}");
        }
        assert!(at("types/link/secret.d.ts").is_file());
        for bad in ["types/notes.txt", "types/missing.d.ts", "types/folder.d.ts", "types/../outside/secret.d.ts", "types/link/secret.d.ts", "outside/secret.d.ts"] {
            assert_eq!(declaration_file(&at(bad), &roots).unwrap_err().code, "invalid_path", "{bad}");
        }
        assert!(declaration_file(Path::new("types/studio.d.ts"), &roots).is_err());
    }
    #[test]
    fn json_errors_have_positions() {
        let d = json_problem("a.json", "{\n  \"a\": }").unwrap();
        assert_eq!((d.line, d.message.as_str()), (2, "expected value"));
        assert!(json_problem("a.json", "{}").is_none());
    }
}
