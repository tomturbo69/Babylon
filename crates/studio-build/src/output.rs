//! Output folder safety: validation, staging, and an all-or-nothing swap that never discards files we did not write.
use crate::process::is_safe_path;
use crate::BuildError;
use std::collections::BTreeSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Present in every folder produced by a build; lists the files that build wrote.
pub const MARKER: &str = ".studio-build.json";
/// `.studio-previous-<token>-<output folder name>`: the old output while a build is being swapped in. The name matters
/// because sibling outputs (Builds/web, Builds/desktop) share a parent.
const BACKUP_PREFIX: &str = ".studio-previous-";

fn err(message: impl Into<String>) -> BuildError {
    BuildError(message.into())
}

/// Windows' `\\?\` prefix confuses other programs and users.
pub fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\UNC\") {
        Some(rest) => format!(r"\\{rest}"),
        None => text.strip_prefix(r"\\?\").unwrap_or(&text).to_string(),
    }
}

/// Resolves links and letter case for the part of the path that exists.
fn canonical(path: &Path) -> Result<PathBuf, BuildError> {
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(err("The output folder must be an absolute path without '..'."));
    }
    // Windows silently drops trailing dots and spaces in ordinary calls but not below a canonical path, so such a folder
    // would be created and then be impossible to open.
    let check = |name: &std::ffi::OsStr| match name.to_str() {
        Some(name) if studio_project::check_name(name).is_ok() => Ok(()),
        _ => Err(err(format!("\"{}\" cannot be used as a folder name in the output path. Avoid names that end in a dot or space, reserved names such as CON, and the characters < > : \" | ? * \\ /.", name.to_string_lossy()))),
    };
    if cfg!(windows) {
        path.components().try_for_each(|c| if let Component::Normal(name) = c { check(name) } else { Ok(()) })?;
    }
    let mut missing = Vec::new();
    let mut existing = path;
    while !existing.exists() {
        let name = existing.file_name().ok_or_else(|| err("The output drive does not exist."))?;
        check(name)?;
        missing.push(name);
        existing = existing.parent().ok_or_else(|| err("The output drive does not exist."))?;
    }
    let mut result = existing.canonicalize().map_err(|e| err(format!("Cannot access {}: {e}", existing.display())))?;
    result.extend(missing.iter().rev());
    Ok(result)
}

/// Files are compared the way the file system does.
fn key(path: &str) -> String {
    if cfg!(any(windows, target_os = "macos")) { path.to_lowercase() } else { path.to_owned() }
}

fn has_below(files: &BTreeSet<String>, dir: &str) -> bool {
    let prefix = format!("{dir}/");
    files.range(prefix.clone()..).next().is_some_and(|f| f.starts_with(&prefix))
}

fn is_empty(dir: &Path) -> bool {
    fs::read_dir(dir).is_ok_and(|mut entries| entries.next().is_none())
}

/// What the marker says a build wrote, marker included. None = not a build folder.
fn listed_files(dir: &Path) -> Option<BTreeSet<String>> {
    let value: serde_json::Value = serde_json::from_slice(&fs::read(dir.join(MARKER)).ok()?).ok()?;
    let files = value.get("files")?.as_array()?.iter().filter_map(|f| f.as_str());
    Some(files.filter(|f| is_safe_path(f)).chain([MARKER]).map(str::to_owned).collect())
}

fn keys(files: &BTreeSet<String>) -> BTreeSet<String> {
    files.iter().map(|f| key(f)).collect()
}

/// Entries of an old output folder that its build did not write.
#[derive(Default)]
struct Foreign { moves: Vec<PathBuf>, clashes: Vec<String> }

impl Foreign {
    /// `old` and `new` are the keys of the files written by the previous and the new build. A folder neither of them uses
    /// is one move, so its contents (empty folders included) stay exactly as they are.
    fn find(dir: &Path, old: &BTreeSet<String>, new: &BTreeSet<String>) -> Result<Self, BuildError> {
        let mut found = Self::default();
        found.scan(dir, Path::new(""), "", old, new)?;
        Ok(found)
    }

    fn scan(&mut self, root: &Path, below: &Path, prefix: &str, old: &BTreeSet<String>, new: &BTreeSet<String>) -> Result<(), BuildError> {
        let dir = root.join(below);
        let fail = |e: std::io::Error| err(format!("Cannot read {}: {e}", display_path(&dir)));
        for entry in fs::read_dir(&dir).map_err(fail)? {
            let entry = entry.map_err(fail)?;
            let path = below.join(entry.file_name());
            let shown = format!("{prefix}{}", entry.file_name().to_string_lossy());
            let id = key(&shown);
            // Links are carried over as links, never followed.
            let is_dir = entry.file_type().map_err(fail)?.is_dir();
            if is_dir && (has_below(old, &id) || has_below(new, &id)) {
                self.scan(root, &path, &format!("{shown}/"), old, new)?;
            } else if is_dir || !old.contains(&id) {
                let under_file = id.match_indices('/').any(|(i, _)| new.contains(&id[..i]));
                if under_file || new.contains(&id) || has_below(new, &id) {
                    self.clashes.push(shown);
                } else {
                    self.moves.push(path);
                }
            }
        }
        Ok(())
    }

    /// Moves everything it can and returns the first problem. Never overwrites.
    fn carry(&self, from: &Path, to: &Path) -> Result<(), BuildError> {
        let mut result = Ok(());
        for path in &self.moves {
            let target = to.join(path);
            let moved = if target.symlink_metadata().is_ok() {
                Err(err("a file with that name appeared"))
            } else {
                target.parent().map_or(Ok(()), fs::create_dir_all).map_err(|e| err(e.to_string())).and_then(|()| rename(&from.join(path), &target))
            };
            if let (Err(e), true) = (moved, result.is_ok()) {
                result = Err(err(format!("The build finished, but {} could not be carried over: {e} It is still in {}.", path.display(), display_path(from))));
            }
        }
        result
    }
}

/// Deletes the files a build listed, then the folders that leaves empty. Anything unexpected stays, with the marker.
fn discard(backup: &Path, listed: &BTreeSet<String>) {
    fn prune(dir: &Path) {
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            if entry.file_type().is_ok_and(|t| t.is_dir()) {
                prune(&entry.path());
                let _ = fs::remove_dir(entry.path());
            }
        }
    }
    for file in listed.iter().filter(|f| *f != MARKER) {
        let _ = fs::remove_file(backup.join(file));
    }
    prune(backup);
    let only_marker = fs::read_dir(backup).is_ok_and(|entries| entries.flatten().all(|e| e.file_name() == MARKER));
    if only_marker {
        let _ = fs::remove_file(backup.join(MARKER));
        let _ = fs::remove_dir(backup);
    }
}

/// Backups of exactly this output folder left by an interrupted build, newest first.
fn backups(out: &Path) -> Vec<PathBuf> {
    let (Some(parent), Some(name)) = (out.parent(), out.file_name().and_then(|n| n.to_str())) else { return Vec::new() };
    let mut found: Vec<(u128, PathBuf)> = fs::read_dir(parent).into_iter().flatten().flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            let file_name = e.file_name();
            let mut parts = file_name.to_str()?.strip_prefix(BACKUP_PREFIX)?.splitn(3, '-');
            let (_pid, time, of) = (parts.next()?.parse::<u32>().ok()?, parts.next()?.parse().ok()?, parts.next()?);
            (key(of) == key(name)).then(|| (time, e.path()))
        })
        .collect();
    found.sort_by(|a, b| b.cmp(a));
    found.into_iter().map(|(_, path)| path).collect()
}

/// Finishes or undoes a swap that a crash interrupted.
fn recover(out: &Path) -> Result<(), BuildError> {
    for backup in backups(out) {
        // Without a marker there is no telling whose files these are.
        let Some(listed) = listed_files(&backup) else { continue };
        if !out.exists() || is_empty(out) {
            if out.exists() {
                fs::remove_dir(out).map_err(|e| err(format!("Cannot replace {}: {e}", display_path(out))))?;
            }
            rename(&backup, out)?;
        } else if let Some(current) = listed_files(out) {
            // The new build is in place; only the user's files are still missing. Whatever cannot be moved stays put.
            if let Ok(foreign) = Foreign::find(&backup, &keys(&listed), &keys(&current)) {
                if foreign.carry(&backup, out).is_ok() {
                    discard(&backup, &listed);
                }
            }
        }
    }
    Ok(())
}

/// Checks that a build may write to `out_dir`, repairs what an interrupted build left there, and returns its canonical form.
pub fn validate(out_dir: &Path, project_root: &Path) -> Result<PathBuf, BuildError> {
    let out = canonical(out_dir)?;
    let root = canonical(project_root)?;
    if out.parent().is_none() {
        return Err(err("The output folder cannot be the root of a drive."));
    }
    if root.starts_with(&out) {
        return Err(err("The output folder cannot be the project folder or a folder that contains it."));
    }
    if ["Assets", ".studio", ".git"].iter().any(|d| {
        out.strip_prefix(&root).ok().and_then(|p| p.components().next()).is_some_and(|c| c.as_os_str().eq_ignore_ascii_case(d))
    }) {
        return Err(err("The output folder cannot be inside the project's Assets, .studio or .git folder."));
    }
    if !out.exists() || out.is_dir() {
        recover(&out)?;
    }
    if out.exists() {
        if !out.is_dir() {
            return Err(err(format!("{} is a file, not a folder.", display_path(&out))));
        }
        let empty = fs::read_dir(&out).map_err(|e| err(format!("Cannot read {}: {e}", display_path(&out))))?.next().is_none();
        if !empty && listed_files(&out).is_none() {
            return Err(err(format!("{} is not empty and was not created by a build. Choose an empty folder.", display_path(&out))));
        }
    }
    Ok(out)
}

/// A temporary sibling of the output folder, removed on drop unless committed.
pub struct Staging {
    dir: PathBuf,
    out: PathBuf,
    token: String,
}

impl Staging {
    pub fn new(out: PathBuf) -> Result<Self, BuildError> {
        let parent = out.parent().ok_or_else(|| err("The output folder has no parent."))?;
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        let token = format!("{}-{nanos}", std::process::id());
        // studio-project hides this prefix, so the watcher and asset list ignore a build in progress.
        let dir = parent.join(format!(".studio-tmp-build-{token}"));
        fs::create_dir_all(&dir).map_err(|e| err(format!("Cannot create {}: {e}", display_path(&dir))))?;
        Ok(Self { dir, out, token })
    }

    pub fn path(&self, relative: &str) -> PathBuf {
        self.dir.join(relative)
    }

    pub fn write(&self, relative: &str, data: &[u8]) -> Result<(), BuildError> {
        let target = self.path(relative);
        let fail = |e: std::io::Error| err(format!("Cannot write {relative}: {e}"));
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(fail)?;
        }
        fs::write(&target, data).map_err(fail)
    }

    /// Writes the marker and puts the staged folder in place of the previous build. Files in the previous folder that
    /// no build wrote (a CNAME, a .git folder) are carried over.
    pub fn commit(self) -> Result<PathBuf, BuildError> {
        let mut files = BTreeSet::new();
        collect(&self.dir, "", &mut files)?;
        let marker = serde_json::json!({ "note": "Generated by BabylonUnity Studio. Files listed here are replaced by the next build.", "files": files });
        self.write(MARKER, marker.to_string().as_bytes())?;

        if !self.out.exists() {
            return rename(&self.dir, &self.out).map(|()| self.out.clone());
        }
        // Checked again: the build may have taken a while.
        let old = match listed_files(&self.out) {
            Some(old) => old,
            None if is_empty(&self.out) => BTreeSet::new(),
            None => return Err(err(format!("{} is no longer empty; nothing was changed.", display_path(&self.out)))),
        };
        files.insert(MARKER.to_owned());
        let foreign = Foreign::find(&self.out, &keys(&old), &keys(&files))?;
        if let Some(clash) = foreign.clashes.first() {
            return Err(err(format!("{clash} in the output folder was not created by a build and would be overwritten. Move it away first.")));
        }

        let name = self.out.file_name().unwrap_or_default().to_string_lossy();
        let backup = self.out.with_file_name(format!("{BACKUP_PREFIX}{}-{name}", self.token));
        rename(&self.out, &backup)?;
        if let Err(e) = rename(&self.dir, &self.out) {
            // If this fails too, the next build restores the backup.
            let _ = rename(&backup, &self.out);
            return Err(e);
        }
        foreign.carry(&backup, &self.out)?;
        discard(&backup, &old);
        let _ = fs::remove_dir(&backup);
        Ok(self.out.clone())
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

/// Virus scanners and sync clients briefly hold new files open on Windows, so retry for about a second and a half.
fn rename(from: &Path, to: &Path) -> Result<(), BuildError> {
    let mut wait = 25;
    loop {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(_) if wait <= 800 => {
                std::thread::sleep(Duration::from_millis(wait));
                wait *= 2;
            }
            Err(e) => {
                return Err(err(format!("Cannot replace {} ({e}). Close the game or any program using that folder and build again.", display_path(to))));
            }
        }
    }
}

fn collect(dir: &Path, prefix: &str, files: &mut BTreeSet<String>) -> Result<(), BuildError> {
    let fail = |e: std::io::Error| err(format!("Cannot read {}: {e}", display_path(dir)));
    for entry in fs::read_dir(dir).map_err(fail)? {
        let entry = entry.map_err(fail)?;
        let path = format!("{prefix}{}", entry.file_name().to_string_lossy());
        if entry.file_type().map_err(fail)?.is_dir() {
            collect(&entry.path(), &format!("{path}/"), files)?;
        } else {
            files.insert(path);
        }
    }
    Ok(())
}
