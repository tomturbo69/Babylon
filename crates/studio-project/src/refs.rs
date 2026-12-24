//! References between assets: rewriting them on rename, and following them for builds.
use crate::{
    files,
    paths::{self, is_within},
    AssetType, Project, ProjectError, Result, WRITE_LOCK,
};
use rayon::prelude::*;
use regex::{Captures, Regex};
use std::{
    collections::{BTreeSet, HashSet},
    fs,
    io::ErrorKind,
    path::Path,
    sync::LazyLock,
};

/// One JSON string token; group 2 is set when it is an object key. Working on tokens keeps the file's formatting and numbers byte for byte.
static JSON_STRING: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"("(?:[^"\\]|\\.)*")(\s*:)?"#).unwrap());
/// `from "./x"`, `import "./x"`, `import("./x")`.
static RELATIVE_IMPORT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(\b(?:from|import)\s*\(?\s*)(?:"(\.{1,2}/(?:[^"\\\r\n]|\\.)*)"|'(\.{1,2}/(?:[^'\\\r\n]|\\.)*)')"#).unwrap());
static ASSET_LITERAL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#""(Assets/(?:[^"\\\r\n]|\\.)*)"|'(Assets/(?:[^'\\\r\n]|\\.)*)'|`(Assets/(?:[^`$\\\r\n]|\\.)*)`"#).unwrap());

fn is_json(t: AssetType) -> bool {
    use AssetType::*;
    matches!(t, Scene | Prefab | Material | ProcTexture | Json)
}

/// The text of the script string in the first matched group. Only the escapes a path can need are decoded; with any
/// other the result is not an existing path, so the literal is left alone.
fn string_value(c: &Captures, from: usize) -> String {
    let raw = (from..c.len()).find_map(|i| c.get(i)).map_or("", |m| m.as_str());
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        match chars.peek() {
            Some(&next) if ch == '\\' && "'\"`$".contains(next) => {
                out.push(next);
                chars.next();
            }
            _ => out.push(ch),
        }
    }
    out
}

/// A script string literal for a project path, in the original quotes if the path allows it. Names cannot contain
/// `"` or a backslash (paths::check_name), so double quotes always work.
fn string_literal(path: &str, quote: &str) -> String {
    let clash = match quote {
        "`" => path.contains(['`', '$']),
        q => path.contains(q),
    };
    let quote = if clash { "\"" } else { quote };
    format!("{quote}{path}{quote}")
}

/// Applies `../` and `./` to a folder. None if it climbs out of the project.
fn join_relative(dir: &str, spec: &str) -> Option<String> {
    let mut parts: Vec<&str> = dir.split('/').filter(|s| !s.is_empty()).collect();
    for s in spec.split('/') {
        match s {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            s => parts.push(s),
        }
    }
    Some(parts.join("/"))
}

fn relative(dir: &str, target: &str) -> String {
    let from: Vec<&str> = dir.split('/').filter(|s| !s.is_empty()).collect();
    let to: Vec<&str> = target.split('/').collect();
    let common = from.iter().zip(&to).take_while(|(a, b)| a == b).count();
    let up = "../".repeat(from.len() - common);
    format!("{}{}", if up.is_empty() { "./" } else { &up }, to[common..].join("/"))
}

/// How an import named its target, so a rewrite keeps the style.
#[derive(Clone, Copy, PartialEq)]
enum Style {
    Exact,
    /// `./util.js` meaning `util.ts`.
    JsForTs,
    NoExtension,
    Folder,
}

fn resolve_import(dir: &str, spec: &str, exists: &dyn Fn(&str) -> bool) -> Option<(String, Style)> {
    let base = join_relative(dir, spec)?;
    let mut tries = vec![(base.clone(), Style::Exact)];
    if let Some(stem) = base.strip_suffix(".js") {
        tries.push((format!("{stem}.ts"), Style::JsForTs));
    }
    for ext in ["ts", "js"] {
        tries.push((format!("{base}.{ext}"), Style::NoExtension));
    }
    for ext in ["ts", "js"] {
        tries.push((paths::join(&base, &format!("index.{ext}")), Style::Folder));
    }
    tries.into_iter().find(|(p, _)| exists(p))
}

fn styled(target: &str, style: Style) -> String {
    let stem = target.strip_suffix(".ts").or_else(|| target.strip_suffix(".js")).unwrap_or(target);
    match style {
        Style::Exact => target.to_string(),
        Style::JsForTs => format!("{stem}.js"),
        Style::NoExtension => stem.to_string(),
        Style::Folder => stem.strip_suffix("/index").unwrap_or(stem).to_string(),
    }
}

fn moved(path: &str, from: &str, to: &str) -> Option<String> {
    is_within(path, from).then(|| format!("{to}{}", &path[from.len()..]))
}

fn rewrite_json(text: &str, from: &str, to: &str) -> String {
    JSON_STRING
        .replace_all(text, |c: &Captures| {
            serde_json::from_str::<String>(&c[1])
                .ok()
                .filter(|_| c.get(2).is_none())
                .and_then(|s| moved(&s, from, to))
                .and_then(|s| serde_json::to_string(&s).ok())
                .unwrap_or_else(|| c[0].to_string())
        })
        .into_owned()
}

fn rewrite_script(text: &str, path: &str, from: &str, to: &str, exists: &dyn Fn(&str) -> bool) -> String {
    let new_path = moved(path, from, to);
    let new_dir = paths::parent(new_path.as_deref().unwrap_or(path));
    let step = RELATIVE_IMPORT.replace_all(text, |c: &Captures| {
        let spec = &string_value(c, 2);
        let rewritten = resolve_import(paths::parent(path), spec, exists).and_then(|(target, style)| {
            let new_target = moved(&target, from, to);
            if new_target.is_none() && new_path.is_none() {
                return None;
            }
            // Compare targets, not spelling, so `./a/../b` is left alone when it still works.
            let new_target = new_target.unwrap_or(target);
            let still_works = join_relative(new_dir, spec).as_deref() == Some(styled(&new_target, style).as_str());
            (!still_works).then(|| relative(new_dir, &styled(&new_target, style)))
        });
        match rewritten {
            Some(new) => format!("{}{}", &c[1], string_literal(&new, &c[0][c[0].len() - 1..])),
            None => c[0].to_string(),
        }
    });
    ASSET_LITERAL
        .replace_all(&step, |c: &Captures| {
            match moved(&string_value(c, 1), from, to) {
                Some(new) => string_literal(&new, &c[0][..1]),
                None => c[0].to_string(),
            }
        })
        .into_owned()
}

/// Moves the file or folder, then rewrites references. If any step fails, everything is put back.
pub fn rename(project: &Project, from: &str, to: &str) -> Result<Vec<String>> {
    let (src, dst) = (project.resolve(from)?, project.resolve(to)?);
    files::check_removable(project, from)?;
    let _guard = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if src.symlink_metadata().is_err() {
        return Err(ProjectError::NotFound(from.to_string()));
    }
    if from == to {
        return Ok(vec![]);
    }
    if is_within(to, from) {
        return Err(ProjectError::InvalidInput(format!("cannot move {from} into itself")));
    }
    let taken = || ProjectError::InvalidInput(format!("{to} already exists"));
    // On case-insensitive disks `a.ts` -> `A.ts` finds itself; that is a legitimate rename.
    let case_only = dst.symlink_metadata().is_ok();
    if case_only && !(from.to_lowercase() == to.to_lowercase() && paths::canonical(&src)? == paths::canonical(&dst)?) {
        return Err(taken());
    }
    // The check above is only for a quick answer: reading the project takes time, so the move checks again itself.
    let move_item = |a: &Path, b: &Path| if case_only { files::retry(|| fs::rename(a, b)) } else { files::move_new(a, b) };

    let list = project.list()?;
    let names: HashSet<&str> = list.iter().filter(|f| !f.is_dir).map(|f| f.path.as_str()).collect();
    let exists = |p: &str| names.contains(p);
    struct Edit {
        path: String,
        old: Vec<u8>,
        new: String,
    }
    // Read and compute everything before touching the disk.
    let edits: Vec<Edit> = list
        .par_iter()
        // Names this API cannot address (made by other tools) cannot be rewritten; they must not block the rename.
        .filter(|f| !f.is_dir && project.resolve(&f.path).is_ok())
        // A string such as "Player" is only certain to be a path when it starts with Assets/.
        .filter(|f| (is_json(f.asset_type) && from.starts_with("Assets/")) || f.asset_type == AssetType::Script)
        .map(|f| -> Result<Option<Edit>> {
            let old = match project.read(&f.path) {
                Err(ProjectError::NotFound(_)) => return Ok(None),
                // It may hold a reference, so do not carry on without it, but say which file is in the way.
                other => other.map_err(|e| files::name_error(&f.path, e))?,
            };
            // Not UTF-8: nothing we could have written a reference into.
            let Ok(text) = std::str::from_utf8(&old) else { return Ok(None) };
            let new = if is_json(f.asset_type) { rewrite_json(text, from, to) } else { rewrite_script(text, &f.path, from, to, &exists) };
            if new == text {
                return Ok(None);
            }
            Ok(Some(Edit { path: moved(&f.path, from, to).unwrap_or_else(|| f.path.clone()), old, new }))
        })
        .filter_map(Result::transpose)
        .collect::<Result<_>>()?;

    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    move_item(&src, &dst).map_err(|e| if e.kind() == ErrorKind::AlreadyExists { taken() } else { e.into() })?;
    for (i, edit) in edits.iter().enumerate() {
        let result = project.resolve(&edit.path).and_then(|p| files::atomic_write(&p, edit.new.as_bytes()));
        if let Err(e) = result {
            for done in &edits[..i] {
                if let Ok(p) = project.resolve(&done.path) {
                    let _ = files::atomic_write(&p, &done.old);
                }
            }
            let e = files::name_error(&edit.path, e);
            return Err(match move_item(&dst, &src) {
                Ok(()) => e,
                Err(back) => ProjectError::Io(std::io::Error::other(format!("{e}. {from} is now at {to} and could not be moved back: {back}"))),
            });
        }
    }
    Ok(edits.into_iter().map(|e| e.path).collect())
}

pub fn reachable(project: &Project, roots: &[String]) -> Result<Vec<String>> {
    let list = project.list()?;
    let names: HashSet<&str> = list.iter().filter(|f| !f.is_dir && project.resolve(&f.path).is_ok()).map(|f| f.path.as_str()).collect();
    let exists = |p: &str| names.contains(p);
    // A reference to a folder ("Assets/Levels/" + n) needs everything in it.
    let expand = |reference: &str| -> Vec<String> {
        if exists(reference) {
            return vec![reference.to_string()];
        }
        let dir = reference.trim_end_matches('/');
        if !dir.starts_with("Assets/") {
            return vec![];
        }
        names.iter().filter(|n| is_within(n, dir)).map(|n| n.to_string()).collect()
    };

    let mut seen = BTreeSet::new();
    let mut queue: Vec<String> = roots.iter().filter(|r| exists(r)).cloned().collect();
    while let Some(path) = queue.pop() {
        if !seen.insert(path.clone()) {
            continue;
        }
        let kind = paths::asset_type(&path, false);
        let gltf = path.to_ascii_lowercase().ends_with(".gltf");
        if !is_json(kind) && kind != AssetType::Script && !gltf {
            continue;
        }
        let bytes = project.read(&path).map_err(|e| files::name_error(&path, e))?;
        let text = String::from_utf8_lossy(&bytes);
        let dir = paths::parent(&path);
        if gltf {
            let doc: serde_json::Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).unwrap_or_default();
            for item in ["buffers", "images"].iter().filter_map(|k| doc[*k].as_array()).flatten() {
                let uri = item["uri"].as_str().filter(|u| !u.starts_with("data:"));
                queue.extend(uri.and_then(|u| join_relative(dir, &percent_decode(u))).filter(|p| exists(p)));
            }
        } else if is_json(kind) {
            for c in JSON_STRING.captures_iter(&text) {
                if let Ok(s) = serde_json::from_str::<String>(&c[1]) {
                    queue.extend(expand(&s));
                }
            }
        } else if kind == AssetType::Script {
            for c in RELATIVE_IMPORT.captures_iter(&text) {
                queue.extend(resolve_import(dir, &string_value(&c, 2), &exists).map(|(p, _)| p));
            }
            for c in ASSET_LITERAL.captures_iter(&text) {
                queue.extend(expand(&string_value(&c, 1)));
            }
        }
    }
    Ok(seen.into_iter().collect())
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%').then(|| s.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(bytes[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}
