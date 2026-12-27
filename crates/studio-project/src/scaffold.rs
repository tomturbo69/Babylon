//! Creating and opening projects, settings, and the generated `.studio/` folder.
use crate::{files, paths, Project, ProjectError, Result, SETTINGS_FILE};
use include_dir::{include_dir, Dir};
use serde_json::{json, Value};
use std::{fs, path::Path};

static STARTER: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../../starter");
pub const MAIN_SCENE: &str = "Assets/Scenes/Main.scene.json";

pub fn pretty(v: &Value) -> String {
    format!("{v:#}\n")
}

pub fn default_settings(name: &str) -> Value {
    json!({
        "formatVersion": 1, "name": name, "version": "1.0.0", "startScene": MAIN_SCENE,
        "window": { "title": name, "width": 1280, "height": 720, "fullscreen": false, "resizable": true },
        "rendering": { "antialias": true, "maxPixelRatio": 2 },
        "physics": { "gravity": { "x": 0, "y": -9.81, "z": 0 }, "fixedTimeStep": 1.0 / 60.0 },
        // No STUN servers: asking one tells a stranger who plays, so that is for the author of the game to decide.
        "network": {
            "topology": "server", "server": "", "port": 7777, "maxPlayers": 8, "sendRate": 20, "interpolation": 0.1, "maxBytes": 131072,
            "clientObjects": true, "direct": true, "iceServers": []
        },
        "build": { "includeAllAssets": false, "maxTextureSize": 2048, "icon": "" }
    })
}

pub fn default_environment() -> Value {
    json!({
        "clearColor": "#171b24", "ambientIntensity": 0.45, "ambientColor": "#ffffff", "iblIntensity": 1.0,
        "iblTexture": "", "skybox": false, "fog": { "enabled": false, "color": "#171b24", "density": 0.01 }
    })
}

pub fn empty_scene(name: &str) -> Value {
    json!({ "formatVersion": 1, "name": name, "environment": default_environment(), "entities": [] })
}

/// Adds keys of `defaults` that are absent, or have another JSON type, in `value`.
pub fn fill(value: &mut Value, defaults: &Value) {
    match (value, defaults) {
        (Value::Object(v), Value::Object(d)) => {
            for (k, dv) in d {
                fill(v.entry(k.clone()).or_insert_with(|| dv.clone()), dv);
            }
        }
        (v, d) if std::mem::discriminant(v) != std::mem::discriminant(d) => *v = d.clone(),
        _ => {}
    }
}

pub fn validate_settings(s: &Value) -> Result<()> {
    let bad = |m: &str| Err(ProjectError::InvalidInput(format!("{SETTINGS_FILE}: {m}")));
    if !s.is_object() {
        return bad("expected an object");
    }
    match s["formatVersion"].as_u64() {
        Some(1) => {}
        Some(n) if n > 1 => return bad("made by a newer version of the editor"),
        _ => return bad("missing or invalid formatVersion"),
    }
    if s["name"].as_str().is_none_or(|n| n.trim().is_empty()) {
        return bad("name is empty");
    }
    match s["startScene"].as_str() {
        Some("") => {}
        Some(p) => paths::check(p)?,
        None => return bad("startScene is missing"),
    }
    Ok(())
}

pub fn read_settings(root: &Path) -> Result<Value> {
    let bytes = files::retry(|| fs::read(root.join(SETTINGS_FILE))).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => ProjectError::NotFound(format!("{} (not a project folder)", root.join(SETTINGS_FILE).display())),
        _ => e.into(),
    })?;
    let text = String::from_utf8_lossy(&bytes);
    let mut value: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| ProjectError::InvalidInput(format!("{SETTINGS_FILE}: {e}")))?;
    if value.is_object() {
        // formatVersion is not defaulted: its absence means this is some other file.
        let mut defaults = default_settings(value["name"].as_str().unwrap_or("Untitled"));
        defaults.as_object_mut().map(|d| d.shift_remove("formatVersion"));
        fill(&mut value, &defaults);
    }
    validate_settings(&value)?;
    Ok(value)
}

/// Builds the project in a temporary sibling folder and renames it into place, so failure leaves nothing behind.
pub fn create_with(parent: &Path, folder: &str, types_dir: &Path, populate: impl FnOnce(&Path) -> Result<()>) -> Result<Project> {
    paths::check(folder)?;
    if folder.contains('/') {
        return Err(ProjectError::InvalidPath(folder.to_string()));
    }
    if !parent.is_absolute() || !parent.is_dir() {
        return Err(ProjectError::NotFound(parent.display().to_string()));
    }
    // Path checks compare against canonical paths; the caller's may differ in case or go through a link.
    let parent = &paths::canonical(parent)?;
    let target = parent.join(folder);
    if target.symlink_metadata().is_ok() {
        // remove_dir only succeeds on an empty folder, so existing files are never lost.
        fs::remove_dir(&target).map_err(|_| ProjectError::InvalidInput(format!("{} already exists and is not empty", target.display())))?;
    }
    let staging = tempfile::Builder::new().prefix(paths::TEMP_PREFIX).tempdir_in(parent)?;
    let root = staging.path().join("project");
    fs::create_dir_all(root.join("Assets"))?;
    populate(&root)?;
    add_gitignore(&root)?;
    files::move_new(&root, &target)?;
    open(&target, types_dir)
}

pub fn create(parent: &Path, name: &str, types_dir: &Path) -> Result<Project> {
    let name = name.trim();
    create_with(parent, name, types_dir, |root| {
        extract(&STARTER, root)?;
        let path = root.join(SETTINGS_FILE);
        let mut settings = if path.exists() { read_settings(root)? } else { default_settings(name) };
        settings["name"] = json!(name);
        settings["window"]["title"] = json!(name);
        fs::write(path, pretty(&settings))?;
        let scene = settings["startScene"].as_str().unwrap_or(MAIN_SCENE);
        write_missing(root, scene, &pretty(&empty_scene("Main")))
    })
}

fn extract(dir: &Dir<'_>, root: &Path) -> Result<()> {
    for sub in dir.dirs() {
        fs::create_dir_all(root.join(sub.path()))?;
        extract(sub, root)?;
    }
    for file in dir.files() {
        if file.path().file_name().is_none_or(|n| n != ".gitkeep") {
            fs::write(root.join(file.path()), file.contents())?;
        }
    }
    Ok(())
}

pub fn open(root: &Path, types_dir: &Path) -> Result<Project> {
    if !root.is_dir() {
        return Err(ProjectError::NotFound(root.display().to_string()));
    }
    let root = paths::canonical(root)?;
    read_settings(&root)?;
    fs::create_dir_all(root.join("Assets"))?;
    write_studio_dir(&root, types_dir)?;
    write_missing(&root, "tsconfig.json", &pretty(&json!({ "extends": "./.studio/tsconfig.base.json", "include": ["Assets"] })))?;
    Ok(Project { root })
}

/// Keeps whatever the starter ships and adds the lines every project needs.
fn add_gitignore(root: &Path) -> Result<()> {
    let path = root.join(".gitignore");
    let mut text = fs::read_to_string(&path).unwrap_or_default();
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    for line in [".studio/", "/Builds/", "node_modules/"] {
        if !text.lines().any(|l| l.trim().trim_start_matches('/') == line.trim_start_matches('/')) {
            text.push_str(line);
            text.push('\n');
        }
    }
    files::atomic_write(&path, text.as_bytes())
}

fn write_missing(root: &Path, path: &str, content: &str) -> Result<()> {
    let full = root.join(path);
    if full.symlink_metadata().is_err() {
        files::atomic_write(&full, content.as_bytes())?;
    }
    Ok(())
}

fn write_studio_dir(root: &Path, types_dir: &Path) -> Result<()> {
    let types = paths::simplify(types_dir).to_string_lossy().replace('\\', "/");
    let types = types.trim_end_matches('/');
    let (studio, babylon) = (format!("{types}/studio.d.ts"), format!("{types}/babylon.d.ts"));
    // `files` loads the ambient declarations; `paths` covers them being plain modules. Machine-specific, hence generated.
    let config = json!({
        "compilerOptions": {
            "target": "ESNext", "module": "ESNext", "moduleResolution": "bundler", "lib": ["ESNext", "DOM", "DOM.Iterable"],
            "strict": true, "strictPropertyInitialization": false, "useDefineForClassFields": true,
            "allowJs": true, "checkJs": false, "allowImportingTsExtensions": true, "isolatedModules": true,
            "noEmit": true, "skipLibCheck": true, "types": [],
            "paths": {
                "@studio/runtime": [studio], "babylonjs": [babylon],
                "@babylonjs/core": [babylon], "@babylonjs/core/*": [babylon]
            }
        },
        "files": [studio, babylon]
    });
    let dir = root.join(".studio");
    if dir.symlink_metadata().is_ok_and(|m| m.is_symlink()) {
        return Err(ProjectError::InvalidPath(".studio is a link".into()));
    }
    for (name, content) in [("tsconfig.base.json", pretty(&config)), (".gitignore", "*\n".to_string())] {
        let path = dir.join(name);
        if fs::read(&path).ok().as_deref() != Some(content.as_bytes()) {
            files::atomic_write(&path, content.as_bytes())?;
        }
    }
    Ok(())
}
