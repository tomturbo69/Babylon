//! Everything that touches a project folder on disk.
mod files;
mod legacy;
mod paths;
mod refs;
mod scaffold;
mod search;
mod thumbs;

use lock::WRITE_LOCK;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub use paths::{asset_type, check_name, relative_visible};

pub const SETTINGS_FILE: &str = "project.studio.json";

#[derive(Debug, thiserror::Error)]
pub enum ProjectError {
    #[error("not found: {0}")]
    NotFound(String),
    #[error("{0} was changed on disk")]
    Conflict(String),
    #[error("invalid path: {0}")]
    InvalidPath(String),
    #[error("{0}")]
    InvalidInput(String),
    #[error("{0}")]
    Io(#[from] std::io::Error),
}
pub type Result<T> = std::result::Result<T, ProjectError>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    /// Milliseconds since the Unix epoch.
    pub modified: u64,
    pub asset_type: AssetType,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AssetType {
    Folder,
    Script,
    Shader,
    Material,
    Prefab,
    Scene,
    Texture,
    ProcTexture,
    Model,
    Audio,
    Environment,
    Json,
    Text,
    Other,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchOptions {
    pub case_sensitive: bool,
    pub regex: bool,
    pub whole_word: bool,
    pub max_results: usize,
}

/// 1-based line and column; column and length count UTF-16 units, like the editor.
/// `preview` starts at the beginning of the line.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub line: u32,
    pub column: u32,
    pub length: u32,
    pub preview: String,
}

/// Cheap to clone; all methods take project-relative paths and refuse to leave the root (including through links).
/// `.git` and `.studio` are not reachable through this API.
#[derive(Debug, Clone)]
pub struct Project {
    /// Canonical, without the Windows `\\?\` prefix.
    root: PathBuf,
}

impl Project {
    /// `types_dir` = absolute folder with `studio.d.ts` and `babylon.d.ts`, referenced from the generated tsconfig.
    pub fn create(parent: &Path, name: &str, types_dir: &Path) -> Result<Self> {
        scaffold::create(parent, name, types_dir)
    }
    /// Validates project.studio.json and refreshes `.studio/`.
    pub fn open(root: &Path, types_dir: &Path) -> Result<Self> {
        scaffold::open(root, types_dir)
    }
    /// Creates a project from a template-era `babylon-unity-studio-project` JSON export.
    pub fn import_legacy(json: &Path, parent: &Path, types_dir: &Path) -> Result<Self> {
        legacy::import(json, parent, types_dir)
    }
    /// Same, from the JSON text.
    pub fn import_legacy_text(json: &str, parent: &Path, types_dir: &Path) -> Result<Self> {
        legacy::import_text(json, parent, types_dir)
    }
    /// Converts a template-era "Export Scene Only" JSON into a new `Assets/Scenes/<name>.scene.json`; returns its path.
    /// `name` may be the dropped file's name. A number is added if the scene exists.
    pub fn import_legacy_scene(&self, name: &str, json: &str) -> Result<String> {
        legacy::import_scene(self, name, json)
    }
    pub fn root(&self) -> &Path {
        &self.root
    }
    /// Absolute path for a project path. The file need not exist.
    pub fn resolve(&self, path: &str) -> Result<PathBuf> {
        paths::resolve(&self.root, path)
    }
    /// Settings with missing fields filled from the defaults.
    pub fn settings(&self) -> Result<serde_json::Value> {
        scaffold::read_settings(&self.root)
    }
    pub fn save_settings(&self, settings: &serde_json::Value) -> Result<()> {
        scaffold::validate_settings(settings)?;
        let _guard = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        files::atomic_write(&self.root.join(SETTINGS_FILE), scaffold::pretty(settings).as_bytes())
    }
    pub fn list(&self) -> Result<Vec<FileEntry>> {
        files::list(&self.root)
    }
    /// True if `path` is a file.
    pub fn exists(&self, path: &str) -> bool {
        self.resolve(path).is_ok_and(|p| p.is_file())
    }
    pub fn read(&self, path: &str) -> Result<Vec<u8>> {
        files::read(self, path)
    }
    /// Content and hash.
    pub fn read_text(&self, path: &str) -> Result<(String, String)> {
        files::read_text(self, path)
    }
    /// Atomic. Returns the new hash. Missing parent folders are created.
    /// `Conflict` if the file does not have `expected_hash`; `Some("")` means it must not exist yet.
    pub fn write_text(&self, path: &str, content: &str, expected_hash: Option<&str>) -> Result<String> {
        files::write_text(self, path, content, expected_hash)
    }
    pub fn create_dir(&self, path: &str) -> Result<()> {
        files::create_dir(self, path)
    }
    /// Returns files whose references were rewritten (at their new paths).
    pub fn rename(&self, from: &str, to: &str) -> Result<Vec<String>> {
        refs::rename(self, from, to)
    }
    pub fn duplicate(&self, path: &str) -> Result<String> {
        files::duplicate(self, path)
    }
    pub fn trash(&self, path: &str) -> Result<()> {
        files::trash(self, path)
    }
    /// `dest` may be "" for the project root.
    pub fn import_files(&self, sources: &[PathBuf], dest: &str) -> Result<Vec<String>> {
        files::import(self, sources, dest)
    }
    pub fn search(&self, query: &str, options: &SearchOptions) -> Result<Vec<SearchHit>> {
        search::search(self, query, options)
    }
    /// PNG bytes, at most size x size, cached under .studio/cache.
    pub fn thumbnail(&self, path: &str, size: u32) -> Result<Vec<u8>> {
        thumbs::thumbnail(self, path, size)
    }
    /// Every asset reachable from `roots` through scenes, prefabs, materials, script imports and "Assets/..." literals.
    /// Roots that do not exist and dangling references are left out.
    pub fn reachable(&self, roots: &[String]) -> Result<Vec<String>> {
        refs::reachable(self, roots)
    }
}

mod lock {
    /// Serialises check-then-write sequences within this process.
    pub static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
}

#[cfg(test)]
mod tests;
