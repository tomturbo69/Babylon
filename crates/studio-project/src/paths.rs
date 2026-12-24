//! Path validation, confinement to the project root, and classification.
use crate::{AssetType, ProjectError, Result};
use std::path::{Component, Path, PathBuf, Prefix};

pub const TEMP_PREFIX: &str = ".studio-tmp-";
/// Never listed, watched, searched or reachable through the API.
const HIDDEN: [&str; 2] = [".git", ".studio"];

/// Validates one file or folder name. The rules are the Windows ones on every OS, so projects stay portable.
pub fn check_name(name: &str) -> Result<()> {
    let bad = || ProjectError::InvalidPath(name.to_string());
    if name.is_empty() || name == "." || name == ".." || name.ends_with(['.', ' ']) {
        return Err(bad());
    }
    if name.chars().any(|c| c.is_control() || "<>:\"|?*\\/".contains(c)) || name.encode_utf16().count() > 255 {
        return Err(bad());
    }
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    let numbered = |p: &str| {
        stem.strip_prefix(p).is_some_and(|r| {
            let mut c = r.chars();
            matches!((c.next(), c.next()), (Some('0'..='9' | '¹' | '²' | '³'), None))
        })
    };
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$") || numbered("COM") || numbered("LPT") {
        return Err(bad());
    }
    Ok(())
}

/// Checks a non-empty project path, component by component.
pub fn check(path: &str) -> Result<()> {
    for part in path.split('/') {
        check_name(part).map_err(|_| ProjectError::InvalidPath(path.to_string()))?;
        if HIDDEN.iter().any(|h| part.eq_ignore_ascii_case(h)) {
            return Err(ProjectError::InvalidPath(path.to_string()));
        }
    }
    Ok(())
}

pub fn resolve(root: &Path, path: &str) -> Result<PathBuf> {
    check(path)?;
    let full = path.split('/').fold(root.to_path_buf(), |p, part| p.join(part));
    confine(root, &full, path)?;
    Ok(full)
}

/// Follows links in the deepest existing part of `full` and requires the result to be inside `root`.
pub fn confine(root: &Path, full: &Path, shown: &str) -> Result<()> {
    let mut existing = full;
    while existing.symlink_metadata().is_err() {
        existing = existing.parent().ok_or_else(|| ProjectError::InvalidPath(shown.to_string()))?;
    }
    // A dangling link exists but cannot be canonicalised; writing through it could land anywhere.
    let real = canonical(existing).map_err(|_| ProjectError::InvalidPath(shown.to_string()))?;
    let inside = real.strip_prefix(root).map_err(|_| ProjectError::InvalidPath(shown.to_string()))?;
    if inside.components().any(|c| HIDDEN.iter().any(|h| c.as_os_str().eq_ignore_ascii_case(h))) {
        return Err(ProjectError::InvalidPath(shown.to_string()));
    }
    Ok(())
}

/// `fs::canonicalize` without the `\\?\` prefix, which most programs do not accept.
pub fn canonical(path: &Path) -> std::io::Result<PathBuf> {
    Ok(simplify(&std::fs::canonicalize(path)?))
}

pub fn simplify(path: &Path) -> PathBuf {
    let mut parts = path.components();
    match parts.next() {
        Some(Component::Prefix(p)) => {
            let head = match p.kind() {
                Prefix::VerbatimDisk(d) => format!("{}:\\", d as char),
                Prefix::VerbatimUNC(server, share) => format!("\\\\{}\\{}\\", server.to_string_lossy(), share.to_string_lossy()),
                _ => return path.to_path_buf(),
            };
            let mut out = PathBuf::from(head);
            out.extend(parts.filter(|c| !matches!(c, Component::RootDir)));
            out
        }
        _ => path.to_path_buf(),
    }
}

pub fn is_hidden_name(name: &str) -> bool {
    // The last two are studio-build's staging and backup folders.
    [TEMP_PREFIX, ".studio-build-", ".studio-previous-"].iter().any(|p| name.starts_with(p)) || name.eq_ignore_ascii_case("node_modules") || HIDDEN.iter().any(|h| name.eq_ignore_ascii_case(h))
}

/// Build output, ignored at the project root only: `Assets/Builds` is an ordinary folder.
pub const BUILDS_DIR: &str = "Builds";
/// studio-build puts this file in every output folder, wherever the user chose to build.
pub const BUILD_MARKER: &str = ".studio-build.json";

pub fn is_build_output(dir: &Path) -> bool {
    dir.join(BUILD_MARKER).is_file()
}

/// Project-relative path for an absolute one inside `root`, or None for ignored files
/// (`.studio`, `.git`, `node_modules`, temp files, the root-level `Builds` folder, and any build output folder).
pub fn relative_visible(root: &Path, absolute: &Path) -> Option<String> {
    let (root, absolute) = (simplify(root), simplify(absolute));
    let mut parts = Vec::new();
    let mut dir = root.clone();
    for c in absolute.strip_prefix(&root).ok()?.components() {
        let Component::Normal(name) = c else { return None };
        let name = name.to_str()?;
        if is_hidden_name(name) || (parts.is_empty() && name.eq_ignore_ascii_case(BUILDS_DIR)) {
            return None;
        }
        dir.push(name);
        if is_build_output(&dir) {
            return None;
        }
        parts.push(name);
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

pub fn asset_type(path: &str, is_dir: bool) -> AssetType {
    use AssetType::*;
    if is_dir {
        return Folder;
    }
    let p = path.to_ascii_lowercase();
    for (suffix, kind) in [
        (".pbr.glsl", Shader),
        (".mat.json", Material),
        (".prefab.json", Prefab),
        (".scene.json", Scene),
        (".tex.json", ProcTexture),
        (".d.ts", Text),
    ] {
        if p.ends_with(suffix) {
            return kind;
        }
    }
    let name = p.rsplit('/').next().unwrap_or(&p);
    match name.rsplit_once('.').map_or("", |(_, e)| e) {
        "ts" | "js" => Script,
        "png" | "jpg" | "jpeg" | "webp" | "bmp" | "tga" | "gif" => Texture,
        "glb" | "gltf" => Model,
        "mp3" | "ogg" | "wav" => Audio,
        "env" | "hdr" => Environment,
        "json" => Json,
        "txt" | "md" | "glsl" | "css" | "html" | "csv" | "xml" | "yml" | "yaml" | "toml" | "gitignore" | "gitattributes" => Text,
        _ => Other,
    }
}

/// ("Foo", ".mat.json") for "Foo.mat.json".
pub fn split_name(name: &str) -> (&str, &str) {
    let lower = name.to_ascii_lowercase();
    for s in [".pbr.glsl", ".mat.json", ".prefab.json", ".scene.json", ".tex.json", ".d.ts"] {
        if lower.ends_with(s) && lower.len() == name.len() && name.len() > s.len() {
            return name.split_at(name.len() - s.len());
        }
    }
    match name.rfind('.') {
        Some(i) if i > 0 => name.split_at(i),
        _ => (name, ""),
    }
}

/// Parent project path; "" for the root.
pub fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(p, _)| p)
}

pub fn join(dir: &str, name: &str) -> String {
    if dir.is_empty() { name.to_string() } else { format!("{dir}/{name}") }
}

/// True if `path` is `dir` or below it.
pub fn is_within(path: &str, dir: &str) -> bool {
    path == dir || path.strip_prefix(dir).is_some_and(|r| r.starts_with('/'))
}
