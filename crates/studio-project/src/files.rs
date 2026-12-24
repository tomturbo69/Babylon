//! Reading, writing, copying and removing.
use crate::{paths, FileEntry, Project, ProjectError, Result, SETTINGS_FILE, WRITE_LOCK};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::{Duration, UNIX_EPOCH},
};
use walkdir::WalkDir;

const MAX_TEXT: u64 = 32 * 1024 * 1024;

pub fn hash(bytes: &[u8]) -> String {
    blake3::hash(bytes).to_hex().to_string()
}

/// Antivirus, indexers and cloud sync briefly lock files on Windows; retry those for up to about half a second.
pub fn retry<T>(mut op: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    let mut wait = 5;
    loop {
        match op() {
            Err(e) if cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32 | 33)) && wait <= 320 => {
                std::thread::sleep(Duration::from_millis(wait));
                wait *= 2;
            }
            other => return other,
        }
    }
}

/// Writes beside the target, flushes, then renames over it: readers see the old or the new file, never a part.
pub fn atomic_write(target: &Path, bytes: &[u8]) -> Result<()> {
    Ok(atomic_replace(target, bytes, true)?)
}

/// With `overwrite` false, fails with `AlreadyExists` if anything has the target's name. The file system decides
/// during the rename itself, so there is no window for a race and its own case rules apply.
fn atomic_replace(target: &Path, bytes: &[u8], overwrite: bool) -> std::io::Result<()> {
    let dir = target.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let mut tmp = tempfile::Builder::new().prefix(paths::TEMP_PREFIX).tempfile_in(dir)?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(target).map_or(0o644, |m| m.permissions().mode());
        tmp.as_file().set_permissions(fs::Permissions::from_mode(mode))?;
    }
    // persist() also clears FILE_ATTRIBUTE_TEMPORARY, which would make OneDrive and backups skip the file.
    let mut pending = Some(tmp);
    retry(|| {
        let Some(tmp) = pending.take() else { return Ok(()) };
        let result = if overwrite { tmp.persist(target) } else { tmp.persist_noclobber(target) };
        result.map(drop).map_err(|e| {
            pending = Some(e.file);
            e.error
        })
    })
}

/// Moves a file or folder within a volume, failing with `AlreadyExists` rather than replacing anything. The file
/// system checks during the move, so files created by other programs in the meantime are safe too.
pub fn move_new(from: &Path, to: &Path) -> std::io::Result<()> {
    retry(|| rename_noreplace(from, to))
}

#[cfg(windows)]
fn rename_noreplace(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;
    // The verbatim form has no 260-character limit.
    let wide = |p: &Path| -> Vec<u16> {
        let text: Vec<u16> = p.as_os_str().encode_wide().map(|c| if c == u16::from(b'/') { u16::from(b'\\') } else { c }).collect();
        let slash = u16::from(b'\\');
        let (prefix, rest) = match text.as_slice() {
            [a, b, q, _, ..] if *a == slash && *b == slash && *q == u16::from(b'?') => ("", &text[..]),
            [a, b, ..] if *a == slash && *b == slash => (r"\\?\UNC\", &text[2..]),
            _ => (r"\\?\", &text[..]),
        };
        prefix.encode_utf16().chain(rest.iter().copied()).chain([0]).collect()
    };
    let (from, to) = (wide(&std::path::absolute(from)?), wide(&std::path::absolute(to)?));
    // SAFETY: both are NUL-terminated and outlive the call. No flags: never replace, never copy across volumes.
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(unix)]
fn rename_noreplace(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(any(target_os = "linux", target_os = "android", target_vendor = "apple"))]
    {
        use rustix::fs::{renameat_with, RenameFlags, CWD};
        use rustix::io::Errno;
        match renameat_with(CWD, from, CWD, to, RenameFlags::NOREPLACE) {
            // Some network and FUSE file systems cannot do this; check first there.
            Err(Errno::INVAL | Errno::NOSYS | Errno::NOTSUP) => {}
            other => return other.map_err(Into::into),
        }
    }
    if to.symlink_metadata().is_ok() {
        return Err(std::io::ErrorKind::AlreadyExists.into());
    }
    fs::rename(from, to)
}

/// Adds the file's name to an I/O error.
pub fn name_error(path: &str, e: ProjectError) -> ProjectError {
    match e {
        ProjectError::Io(e) => ProjectError::Io(std::io::Error::new(e.kind(), format!("{path}: {e}"))),
        other => other,
    }
}

pub fn list(root: &Path) -> Result<Vec<FileEntry>> {
    let mut out = Vec::new();
    let walk = WalkDir::new(root)
        .min_depth(1)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            // Prunes whole folders; relative_visible below has the same rules.
            e.file_name().to_str().is_some_and(|n| !paths::is_hidden_name(n) && !(e.depth() == 1 && n.eq_ignore_ascii_case(paths::BUILDS_DIR)))
                && !(e.file_type().is_dir() && paths::is_build_output(e.path()))
        });
    // Entries can vanish or be unreadable while we walk; skip those instead of failing the whole listing.
    for entry in walk.flatten() {
        let Some(path) = paths::relative_visible(root, entry.path()) else { continue };
        // Links are listed only when they lead to a file inside the project.
        let meta = if entry.path_is_symlink() {
            match paths::confine(root, entry.path(), &path).ok().and_then(|()| fs::metadata(entry.path()).ok()) {
                Some(m) if m.is_file() => m,
                _ => continue,
            }
        } else {
            match entry.path().symlink_metadata() {
                Ok(m) => m,
                Err(_) => continue,
            }
        };
        let is_dir = meta.is_dir();
        out.push(FileEntry {
            name: path.rsplit('/').next().unwrap_or(&path).to_string(),
            is_dir,
            size: if is_dir { 0 } else { meta.len() },
            modified: modified_ms(&meta),
            asset_type: paths::asset_type(&path, is_dir),
            path,
        });
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

pub fn modified_ms(meta: &fs::Metadata) -> u64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

fn not_found(path: &str) -> impl FnOnce(std::io::Error) -> ProjectError + '_ {
    move |e| if e.kind() == std::io::ErrorKind::NotFound { ProjectError::NotFound(path.to_string()) } else { e.into() }
}

pub fn read(p: &Project, path: &str) -> Result<Vec<u8>> {
    let full = p.resolve(path)?;
    if full.is_dir() {
        return Err(ProjectError::InvalidInput(format!("{path} is a folder")));
    }
    retry(|| fs::read(&full)).map_err(not_found(path))
}

pub fn read_text(p: &Project, path: &str) -> Result<(String, String)> {
    let full = p.resolve(path)?;
    if fs::metadata(&full).map_err(not_found(path))?.len() > MAX_TEXT {
        return Err(ProjectError::InvalidInput(format!("{path} is too large to open as text")));
    }
    let bytes = read(p, path)?;
    let digest = hash(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| ProjectError::InvalidInput(format!("{path} is not a UTF-8 text file")))?;
    Ok((text.strip_prefix('\u{feff}').map(str::to_string).unwrap_or(text), digest))
}

pub fn write_text(p: &Project, path: &str, content: &str, expected: Option<&str>) -> Result<String> {
    let full = p.resolve(path)?;
    if expected == Some("") {
        return match atomic_replace(&full, content.as_bytes(), false) {
            Ok(()) => Ok(hash(content.as_bytes())),
            // Windows reports an existing folder as "access denied".
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists || full.symlink_metadata().is_ok() => Err(ProjectError::Conflict(path.to_string())),
            Err(e) => Err(e.into()),
        };
    }
    if full.is_dir() {
        return Err(ProjectError::InvalidInput(format!("{path} is a folder")));
    }
    let _guard = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(expected) = expected {
        match retry(|| fs::read(&full)) {
            Ok(bytes) if hash(&bytes) == expected => {}
            Ok(_) => return Err(ProjectError::Conflict(path.to_string())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(ProjectError::Conflict(path.to_string())),
            Err(e) => return Err(e.into()),
        }
    }
    atomic_write(&full, content.as_bytes())?;
    Ok(hash(content.as_bytes()))
}

pub fn create_dir(p: &Project, path: &str) -> Result<()> {
    let full = p.resolve(path)?;
    if full.symlink_metadata().is_ok() {
        return Err(ProjectError::InvalidInput(format!("{path} already exists")));
    }
    Ok(fs::create_dir_all(full)?)
}

/// The project cannot work without these.
pub fn check_removable(p: &Project, path: &str) -> Result<()> {
    // The real name, so that a short name such as PROJEC~1.JSO does not get around this.
    let real = p.resolve(path).ok().and_then(|f| paths::canonical(&f).ok());
    let real = real.as_deref().and_then(|f| f.strip_prefix(p.root()).ok()).and_then(Path::to_str).unwrap_or(path);
    if [path, real].iter().any(|n| n.eq_ignore_ascii_case("Assets") || n.eq_ignore_ascii_case(SETTINGS_FILE)) {
        return Err(ProjectError::InvalidInput(format!("{path} is required by the project")));
    }
    Ok(())
}

pub fn duplicate(p: &Project, path: &str) -> Result<String> {
    let full = p.resolve(path)?;
    let meta = fs::metadata(&full).map_err(not_found(path))?;
    let (dir, name) = (paths::parent(path), path.rsplit('/').next().unwrap_or(path));
    let (stem, ext) = if meta.is_dir() { (name, "") } else { paths::split_name(name) };
    let names = (1..).map(|n| if n == 1 { format!("{stem} Copy{ext}") } else { format!("{stem} Copy {n}{ext}") });
    copy_into(p, &full, dir, names)
}

pub fn trash(p: &Project, path: &str) -> Result<()> {
    let full = p.resolve(path)?;
    check_removable(p, path)?;
    full.symlink_metadata().map_err(not_found(path))?;
    ::trash::delete(&full).map_err(|e| ProjectError::Io(std::io::Error::other(format!("could not move {path} to the recycle bin: {e}"))))
}

/// Copies bytes only: fs::copy would bring along attributes such as read-only and temporary (common in download
/// folders), which break saving and cloud sync.
fn copy_content(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut source = retry(|| fs::File::open(from))?;
    let mut target = fs::File::create_new(to)?;
    std::io::copy(&mut source, &mut target)?;
    target.sync_all()
}

fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    if from.is_file() {
        return Ok(copy_content(from, to)?);
    }
    for entry in WalkDir::new(from).follow_links(false) {
        let entry = entry.map_err(std::io::Error::from)?;
        let target = to.join(entry.path().strip_prefix(from).unwrap_or(entry.path()));
        if entry.path_is_symlink() {
            continue;
        } else if entry.file_type().is_dir() {
            fs::create_dir_all(target)?;
        } else {
            copy_content(entry.path(), &target)?;
        }
    }
    Ok(())
}

/// Copies a file or folder (without links) into project folder `dir` under the first free name; returns its path.
/// The copy is made in a hidden folder of its own and then moved into place, so a failure has nothing visible to
/// clean up and cannot touch anyone else's files.
fn copy_into(p: &Project, from: &Path, dir: &str, names: impl Iterator<Item = String>) -> Result<String> {
    let dir_full = if dir.is_empty() { p.root().to_path_buf() } else { p.resolve(dir)? };
    fs::create_dir_all(&dir_full)?;
    let staging = tempfile::Builder::new().prefix(paths::TEMP_PREFIX).tempdir_in(&dir_full)?;
    let item = staging.path().join("item");
    copy_tree(from, &item)?;
    for name in names {
        let target = paths::join(dir, &name);
        let full = p.resolve(&target)?;
        if full.symlink_metadata().is_ok() {
            continue;
        }
        match move_new(&item, &full) {
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            other => other?,
        }
        return Ok(target);
    }
    Err(ProjectError::InvalidInput(format!("no free name in {dir}")))
}

pub fn import(p: &Project, sources: &[PathBuf], dest: &str) -> Result<Vec<String>> {
    let dest_full = if dest.is_empty() { p.root().to_path_buf() } else { p.resolve(dest)? };
    if dest_full.is_file() {
        return Err(ProjectError::InvalidInput(format!("{dest} is not a folder")));
    }
    // Validate everything first, so a bad item does not leave half an import behind.
    let mut plan = Vec::new();
    for source in sources {
        let shown = source.display().to_string();
        if !source.is_absolute() {
            return Err(ProjectError::InvalidPath(shown));
        }
        let real = paths::canonical(source).map_err(not_found(&shown))?;
        let name = source.file_name().and_then(|n| n.to_str()).ok_or_else(|| ProjectError::InvalidPath(shown.clone()))?;
        paths::check(name)?;
        if real.is_dir() && dest_full.starts_with(&real) {
            return Err(ProjectError::InvalidInput(format!("cannot copy {shown} into itself")));
        }
        plan.push((real, name.to_string()));
    }
    plan.into_iter()
        .map(|(source, name)| {
            let (stem, ext) = if source.is_dir() { (name.as_str(), "") } else { paths::split_name(&name) };
            copy_into(p, &source, dest, (0..).map(|n| if n == 0 { name.clone() } else { format!("{stem} {n}{ext}") }))
        })
        .collect()
}
