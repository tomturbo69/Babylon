use crate::error::{AppError, AppResult};
use crate::lsp::LspSession;
use crate::preview::Preview;
use crate::protocol::CompileCache;
use crate::watcher::Watcher;
use parking_lot::{Mutex, RwLock};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use studio_project::Project;
use tauri::{AppHandle, Manager};

/// The open project and everything that must go away with it.
pub struct Session {
    pub project: Project,
    pub cache: Arc<CompileCache>,
    pub _watcher: Watcher,
}

#[derive(Default)]
pub struct AppState {
    pub session: RwLock<Option<Arc<Session>>>,
    pub lsp: Mutex<Option<LspSession>>,
    pub next_lsp_id: AtomicU32,
    pub preview: Mutex<Option<Preview>>,
    /// Where the players of a test meet, see net.rs.
    pub relay: Mutex<Option<studio_relay::Relay>>,
    /// Output folder and entry point of the last build.
    pub last_build: Mutex<Option<(PathBuf, PathBuf)>>,
    pub building: AtomicBool,
    pub mcp: crate::mcp::McpState,
}
impl AppState {
    pub fn session(&self) -> AppResult<Arc<Session>> {
        self.session.read().clone().ok_or_else(AppError::no_project)
    }
}

/// Bundled resources; the source folder in development so a rebuilt player is picked up at once.
pub fn resource(app: &AppHandle, name: &str) -> AppResult<PathBuf> {
    let dir = if cfg!(debug_assertions) { Path::new(env!("CARGO_MANIFEST_DIR")).join("resources") } else { app.path().resource_dir().map_err(AppError::internal)? };
    Ok(PathBuf::from(display_path(&dir.join(name))))
}

pub fn config_file(app: &AppHandle, name: &str) -> AppResult<PathBuf> {
    let dir = app.path().app_config_dir().map_err(AppError::internal)?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join(name))
}

/// Windows canonical paths start with `\\?\`, which users and other programs should not see.
pub fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) => rest.strip_prefix(r"UNC\").map_or_else(|| rest.to_string(), |unc| format!(r"\\{unc}")),
        None => text.into_owned(),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentProject {
    pub root: String,
    pub name: String,
    pub opened_at: u64,
    #[serde(default, skip_deserializing)]
    pub exists: bool,
}

/// Reads, edits and writes the recent-projects list.
pub fn update_recents(app: &AppHandle, edit: impl FnOnce(&mut Vec<RecentProject>) -> bool) -> AppResult<Vec<RecentProject>> {
    edit_recents(&config_file(app, "recent.json")?, edit)
}

/// One atomic read-modify-write, safe against other running editors. `edit` returns whether to save.
fn edit_recents(file: &Path, edit: impl FnOnce(&mut Vec<RecentProject>) -> bool) -> AppResult<Vec<RecentProject>> {
    // A separate lock file, because the list itself is replaced on save. Released when closed, even by a crash.
    let lock = std::fs::File::options().create(true).truncate(false).write(true).open(file.with_extension("lock"))?;
    lock.lock()?;
    let mut list: Vec<RecentProject> = match std::fs::read(file) {
        // Unreadable content counts as empty: the list is a convenience and must never block opening a project.
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => vec![],
        // Any other failure may be temporary, so do not go on to save an empty list.
        Err(e) => return Err(e.into()),
    };
    if edit(&mut list) {
        let temp = file.with_extension("tmp");
        std::fs::write(&temp, serde_json::to_vec_pretty(&list).map_err(AppError::internal)?)?;
        std::fs::rename(temp, file)?;
    }
    drop(lock);
    for recent in &mut list {
        recent.exists = Path::new(&recent.root).join("project.studio.json").is_file();
    }
    Ok(list)
}

pub fn remember(list: &mut Vec<RecentProject>, root: String, name: String) {
    list.retain(|r| r.root != root);
    let opened_at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    list.insert(0, RecentProject { root, name, opened_at, exists: true });
    list.truncate(20);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_verbatim_prefix() {
        assert_eq!(display_path(Path::new(r"\\?\C:\a")), r"C:\a");
        assert_eq!(display_path(Path::new(r"\\?\UNC\srv\s")), r"\\srv\s");
    }
    /// Runs itself again as several processes, each adding its own projects.
    #[test]
    fn concurrent_editors_keep_each_others_recents() {
        const WRITER: &str = "STUDIO_TEST_RECENTS_WRITER";
        if let Some(job) = std::env::var_os(WRITER) {
            let job = job.into_string().unwrap();
            let (id, file) = job.split_once('|').unwrap();
            for i in 0..2 {
                let add = |list: &mut Vec<RecentProject>| {
                    std::thread::sleep(std::time::Duration::from_millis(5)); // widen the race window
                    remember(list, format!("{id}-{i}"), "n".into());
                    true
                };
                edit_recents(Path::new(file), add).unwrap();
            }
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        let writers: Vec<_> = (0..8)
            .map(|id| {
                std::process::Command::new(std::env::current_exe().unwrap())
                    .args(["--exact", "state::tests::concurrent_editors_keep_each_others_recents"])
                    .env(WRITER, format!("{id}|{}", file.display()))
                    .stdout(std::process::Stdio::null())
                    .spawn()
                    .unwrap()
            })
            .collect();
        for mut writer in writers {
            assert!(writer.wait().unwrap().success());
        }
        let mut roots: Vec<_> = edit_recents(&file, |_| false).unwrap().into_iter().map(|r| r.root).collect();
        roots.sort();
        let expected: Vec<_> = (0..8).flat_map(|id| (0..2).map(move |i| format!("{id}-{i}"))).collect();
        assert_eq!(roots, expected);
    }
    #[test]
    fn corrupt_recents_are_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        for junk in [&b"{not json"[..], b"", b"\xff\xfe", b"{\"a\":1}"] {
            std::fs::write(&file, junk).unwrap();
            assert!(edit_recents(&file, |_| false).unwrap().is_empty());
            edit_recents(&file, |list| {
                remember(list, "a".into(), "n".into());
                true
            })
            .unwrap();
            assert_eq!(edit_recents(&file, |_| false).unwrap().len(), 1);
        }
    }
    #[test]
    fn recents_are_unique_and_newest_first() {
        let mut list = vec![];
        for i in 0..25 {
            remember(&mut list, format!("p{i}"), "n".into());
        }
        remember(&mut list, "p10".into(), "renamed".into());
        assert_eq!((list.len(), list[0].name.as_str()), (20, "renamed"));
        assert_eq!(list.iter().filter(|r| r.root == "p10").count(), 1);
    }
}
