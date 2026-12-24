//! Turns raw file-system notifications into the project-relative changes the UI needs.
use notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{new_debouncer, DebounceEventResult, Debouncer, RecommendedCache};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;
use studio_project::{relative_visible, Project};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeKind { Created, Modified, Removed }
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange { pub path: String, pub kind: ChangeKind, pub is_dir: bool }

pub type Watcher = Debouncer<RecommendedWatcher, RecommendedCache>;

/// Known paths and whether each is a folder. Atomic saves (temp + rename) look like creations to the OS;
/// comparing with what was there before reports them as modifications.
type Known = BTreeMap<String, bool>;

/// `current` = what is on disk now for a touched path: None if gone, Some(is_dir) otherwise.
fn classify(known: &mut Known, touched: BTreeMap<String, Option<bool>>) -> Vec<FileChange> {
    let mut changes = vec![];
    for (path, current) in touched {
        match (known.get(&path).copied(), current) {
            (Some(was_dir), None) => {
                // The OS reports only the folder when a tree is moved away.
                let prefix = format!("{path}/");
                let children: Vec<String> = known.range(prefix.clone()..).map(|(p, _)| p.clone()).take_while(|p| p.starts_with(&prefix)).collect();
                known.remove(&path);
                changes.push(FileChange { path, kind: ChangeKind::Removed, is_dir: was_dir });
                for child in children {
                    let is_dir = known.remove(&child).unwrap_or(false);
                    changes.push(FileChange { path: child, kind: ChangeKind::Removed, is_dir });
                }
            }
            (None, None) => {}
            (Some(false), Some(false)) => changes.push(FileChange { path, kind: ChangeKind::Modified, is_dir: false }),
            // A folder's own timestamp changes whenever a child does; the child is reported itself.
            (Some(true), Some(true)) => {}
            (_, Some(is_dir)) => {
                known.insert(path.clone(), is_dir);
                changes.push(FileChange { path, kind: ChangeKind::Created, is_dir });
            }
        }
    }
    changes
}

pub fn watch(project: &Project, on_change: impl Fn(Vec<FileChange>) + Send + 'static) -> notify::Result<Watcher> {
    // Same visibility rule as for events, so ignored folders such as Builds/ can never surface through a rescan.
    let list = |project: &Project| -> Option<Known> {
        let visible = |path: &str| relative_visible(project.root(), &project.root().join(path)).is_some();
        Some(project.list().ok()?.into_iter().filter(|f| visible(&f.path)).map(|f| (f.path, f.is_dir)).collect())
    };
    let mut known = list(project).unwrap_or_default();
    let project_in_handler = project.clone();
    let mut debouncer = new_debouncer(Duration::from_millis(120), None, move |result: DebounceEventResult| {
        let project = &project_in_handler;
        let mut touched = BTreeSet::new();
        let mut rescan = false;
        match result {
            Ok(events) => {
                for event in events {
                    rescan |= event.need_rescan();
                    if event.kind.is_access() {
                        continue;
                    }
                    touched.extend(event.paths.iter().filter_map(|p| relative_visible(project.root(), p)));
                }
            }
            Err(_) => rescan = true,
        }
        let mut states: BTreeMap<String, Option<bool>> = touched
            .into_iter()
            .filter(|p| !p.is_empty())
            .map(|p| {
                let state = std::fs::metadata(project.root().join(&p)).ok().map(|m| m.is_dir());
                (p, state)
            })
            .collect();
        // Events were lost, or a whole folder moved in (reported as a single event): compare with a fresh listing.
        let new_folder = states.iter().any(|(p, s)| *s == Some(true) && !known.contains_key(p));
        if rescan || new_folder {
            if let Some(now) = list(project) {
                for (path, is_dir) in &now {
                    if known.get(path) != Some(is_dir) {
                        states.insert(path.clone(), Some(*is_dir));
                    }
                }
                for path in known.keys().filter(|p| !now.contains_key(*p)) {
                    states.insert(path.clone(), None);
                }
            }
        }
        let changes = classify(&mut known, states);
        if !changes.is_empty() {
            on_change(changes);
        }
    })?;
    debouncer.watch(project.root(), RecursiveMode::Recursive)?;
    Ok(debouncer)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(known: &mut Known, touched: &[(&str, Option<bool>)]) -> Vec<(String, ChangeKind)> {
        classify(known, touched.iter().map(|(p, s)| (p.to_string(), *s)).collect()).into_iter().map(|c| (c.path, c.kind)).collect()
    }
    #[test]
    fn atomic_save_is_a_modification() {
        let mut known = Known::from([("Assets/a.ts".into(), false)]);
        assert_eq!(run(&mut known, &[("Assets/a.ts", Some(false))]), [("Assets/a.ts".into(), ChangeKind::Modified)]);
    }
    #[test]
    fn folder_removal_includes_children_once() {
        let mut known = Known::from([("A".into(), true), ("A/x".into(), false), ("A/y".into(), false), ("Ab".into(), false)]);
        let got = run(&mut known, &[("A", None), ("A/x", None)]);
        assert_eq!(got.iter().map(|c| c.0.as_str()).collect::<Vec<_>>(), ["A", "A/x", "A/y"]);
        assert!(known.contains_key("Ab") && known.len() == 1);
    }
    #[test]
    fn real_events() {
        let parent = tempfile::tempdir().unwrap();
        let types = parent.path().join("types");
        std::fs::create_dir(&types).unwrap();
        let project = Project::create(parent.path(), "Game", &types).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let _watcher = watch(&project, move |c| tx.send(c).unwrap()).unwrap();
        std::thread::sleep(Duration::from_millis(300));
        let (hash, root) = (project.write_text("Assets/new.txt", "1", None).unwrap(), project.root());
        let collect = |until: &str| {
            let mut all = vec![];
            while !all.iter().any(|c: &FileChange| c.path == until) {
                all.extend(rx.recv_timeout(Duration::from_secs(10)).unwrap_or_else(|_| panic!("no event for {until}, got {all:?}")));
            }
            all
        };
        assert!(collect("Assets/new.txt").iter().any(|c| c.path == "Assets/new.txt" && c.kind == ChangeKind::Created));
        project.write_text("Assets/new.txt", "2", Some(&hash)).unwrap();
        assert_eq!(collect("Assets/new.txt"), [FileChange { path: "Assets/new.txt".into(), kind: ChangeKind::Modified, is_dir: false }]);
        // Build output and generated files stay silent; the marker written last proves they were seen and skipped.
        for hidden in ["Builds/web", ".studio/cache"] {
            std::fs::create_dir_all(root.join(hidden)).unwrap();
            std::fs::write(root.join(hidden).join("x.js"), "x").unwrap();
        }
        std::fs::write(root.join("Assets/marker.txt"), "").unwrap();
        let seen = collect("Assets/marker.txt");
        assert!(seen.iter().all(|c| !c.path.starts_with("Builds") && !c.path.starts_with(".studio")), "{seen:?}");
    }
    #[test]
    fn create_then_transient() {
        let mut known = Known::new();
        assert_eq!(run(&mut known, &[("n", Some(true)), ("gone", None)]), [("n".into(), ChangeKind::Created)]);
        assert!(run(&mut known, &[("n", Some(true))]).is_empty());
    }
}
