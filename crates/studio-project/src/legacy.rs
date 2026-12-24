//! Converts a `*.babylonproject.json` export of the original single-file editor.
use crate::{
    files, paths,
    scaffold::{self, fill, pretty},
    Project, ProjectError, Result, SETTINGS_FILE,
};
use serde_json::{json, Map, Value};
use std::{collections::HashSet, fs, path::Path};

const PROJECT_FORMAT: &str = "babylon-unity-studio-project";
const LEGACY_SCENE: &str = "Assets/Scenes/MainScene.scene.json";

pub fn import(json_path: &Path, parent: &Path, types_dir: &Path) -> Result<Project> {
    let bytes = fs::read(json_path).map_err(|_| ProjectError::NotFound(json_path.display().to_string()))?;
    import_text(&String::from_utf8_lossy(&bytes), parent, types_dir)
}

fn parse(json: &str) -> Result<Value> {
    serde_json::from_str(json.trim_start_matches('\u{feff}')).map_err(|e| ProjectError::InvalidInput(format!("not valid JSON: {e}")))
}

/// Adds an "Export Scene Only" file (`{ env, cameraEntity, entities }`) to an open project.
pub fn import_scene(project: &Project, name: &str, json: &str) -> Result<String> {
    let data = parse(json)?;
    if data["format"] == PROJECT_FORMAT {
        return Err(ProjectError::InvalidInput("this is a whole project export, not a scene".into()));
    }
    // Current scenes also have `entities`, but converting one would lose most of it.
    if !data["entities"].is_array() || !data["formatVersion"].is_null() {
        return Err(ProjectError::InvalidInput("not a scene exported from the original editor".into()));
    }
    let lower = name.to_ascii_lowercase();
    let suffix = [".scene.json", ".json"].into_iter().find(|s| lower.ends_with(s)).map_or(0, str::len);
    let base = clean_name(&name[..name.len() - suffix], "Imported Scene");
    let mut n = 1;
    loop {
        let name = if n == 1 { base.clone() } else { format!("{base} {n}") };
        let path = format!("Assets/Scenes/{name}.scene.json");
        match project.write_text(&path, &pretty(&scene_doc(&name, &data, &Value::Null)), Some("")) {
            Err(ProjectError::Conflict(_)) => n += 1,
            other => return other.map(|_| path),
        }
    }
}

pub fn import_text(json: &str, parent: &Path, types_dir: &Path) -> Result<Project> {
    let data = parse(json)?;
    if data["format"] != PROJECT_FORMAT || !data["scene"].is_object() || !data["vfs"].is_array() {
        return Err(ProjectError::InvalidInput("not a BabylonUnity Studio project export".into()));
    }
    let name = data["projectMeta"]["name"].as_str().map(str::trim).filter(|n| !n.is_empty()).unwrap_or("Imported Project");
    let folder = free_folder(parent, name);
    scaffold::create_with(parent, &folder, types_dir, |root| {
        write_vfs(root, data["vfs"].as_array().map_or(&[][..], |v| v))?;
        let scene = scene_doc("MainScene", &data["scene"], &data["projectMeta"]["camera"]);
        files::atomic_write(&root.join(LEGACY_SCENE), pretty(&scene).as_bytes())?;
        let mut settings = scaffold::default_settings(name);
        settings["startScene"] = json!(LEGACY_SCENE);
        files::atomic_write(&root.join(SETTINGS_FILE), pretty(&settings).as_bytes())
    })
}

/// `name` as a valid file or folder name.
fn clean_name(name: &str, fallback: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_control() || "<>:\"|?*\\/".contains(c) { '_' } else { c }).take(80).collect();
    let clean = clean.trim_end_matches(['.', ' ']).trim();
    if paths::check(clean).is_ok() { clean.to_string() } else { fallback.to_string() }
}

/// A valid folder name that is not taken.
fn free_folder(parent: &Path, name: &str) -> String {
    let clean = clean_name(name, "Imported Project");
    (1..).map(|n| if n == 1 { clean.clone() } else { format!("{clean} {n}") }).find(|f| parent.join(f).symlink_metadata().is_err()).unwrap_or(clean)
}

fn write_vfs(root: &Path, nodes: &[Value]) -> Result<()> {
    let mut seen = HashSet::new();
    for node in nodes {
        let path = node["path"].as_str().unwrap_or("");
        let full = paths::resolve(root, path)?;
        if node["type"] == "folder" {
            fs::create_dir_all(full)?;
            continue;
        }
        let lower = path.to_lowercase();
        // Two files that differ only in case were possible in the browser but would overwrite each other here.
        if !lower.starts_with("assets/") || !seen.insert(lower.clone()) {
            return Err(ProjectError::InvalidInput(format!("cannot import {path}: outside Assets, or a duplicate name")));
        }
        let content = node["content"].as_str().unwrap_or("");
        let converted = serde_json::from_str::<Value>(content).ok().filter(Value::is_object).and_then(|v| {
            if lower.ends_with(".prefab.json") {
                Some(prefab_doc(&v))
            } else if lower.ends_with(".mat.json") {
                Some(material(&v))
            } else if lower.ends_with(".scene.json") {
                Some(scene_doc(v["name"].as_str().unwrap_or("Scene"), &v, &Value::Null))
            } else {
                None
            }
        });
        // Content that does not parse is kept as it was; the user can still repair it.
        files::atomic_write(&full, converted.map_or_else(|| content.to_string(), |v| pretty(&v)).as_bytes())?;
    }
    Ok(())
}

fn num(v: &Value, default: f64) -> f64 {
    v.as_f64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok())).filter(|n: &f64| n.is_finite()).unwrap_or(default)
}
fn vec3(v: &Value, d: [f64; 3]) -> Value {
    json!({ "x": num(&v["x"], d[0]), "y": num(&v["y"], d[1]), "z": num(&v["z"], d[2]) })
}
fn color(v: &Value, default: &str) -> Value {
    let ok = v.as_str().is_some_and(|s| s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit()));
    if ok { v.clone() } else { json!(default) }
}

/// The old shape is a subset of MaterialDef; the defaults are the template's.
fn material(v: &Value) -> Value {
    let mut m = json!({
        "color": color(&v["color"], "#38bdf8"), "emissive": color(&v["emissive"], "#000000"),
        "metallic": num(&v["metallic"], 0.45), "roughness": num(&v["roughness"], 0.28),
        "clearCoat": num(&v["clearCoat"], 0.3), "alpha": num(&v["alpha"], 1.0)
    });
    if let Some(p) = v["texturePattern"].as_str().filter(|p| !p.is_empty()) {
        m["texturePattern"] = json!(p);
    }
    m
}

fn scripts(v: &Value) -> Option<Value> {
    let list: Vec<Value> = v["scripts"].as_array()?.iter().filter_map(Value::as_str).map(|s| json!({ "src": s, "enabled": true, "props": {} })).collect();
    (!list.is_empty()).then(|| Value::Array(list))
}

/// Euler degrees whose +Z is `d`, as the template computed them.
fn direction_to_euler(d: [f64; 3]) -> Option<Value> {
    let len = d.iter().map(|c| c * c).sum::<f64>().sqrt();
    (len > 1e-4).then(|| {
        let pitch = -(d[1] / len).clamp(-1.0, 1.0).asin();
        json!({ "x": pitch.to_degrees(), "y": d[0].atan2(d[2]).to_degrees(), "z": 0.0 })
    })
}
fn rotation(v: &Value) -> Option<Value> {
    if v["rotationDeg"].is_object() {
        return Some(vec3(&v["rotationDeg"], [0.0; 3]));
    }
    let d = &v["direction"];
    d.is_object().then(|| direction_to_euler([num(&d["x"], 0.0), num(&d["y"], 0.0), num(&d["z"], 0.0)])).flatten()
}

fn entity(id: &str, v: &Value, default_name: &str, position: Value, rotation: Value, components: Map<String, Value>) -> Value {
    json!({
        "id": id, "name": v["name"].as_str().filter(|n| !n.is_empty()).unwrap_or(default_name), "parent": null,
        "enabled": v["visible"] != json!(false),
        "transform": { "position": position, "rotation": rotation, "scale": vec3(&v["scale"], [1.0; 3]) },
        "components": components
    })
}

fn mesh_entity(id: &str, v: &Value) -> Value {
    let shape = v["type"].as_str().filter(|t| ["sphere", "cylinder", "torus", "ground"].contains(t)).unwrap_or("box");
    let mut c = Map::new();
    c.insert("mesh".into(), json!({ "kind": "primitive", "shape": shape, "castShadows": true, "receiveShadows": true }));
    c.insert("material".into(), material(&v["material"]));
    c.extend(scripts(v).map(|s| ("scripts".to_string(), s)));
    entity(id, v, shape, vec3(&v["position"], [0.0, 1.0, 0.0]), rotation(v).unwrap_or_else(|| vec3(&Value::Null, [0.0; 3])), c)
}

fn light_entity(id: &str, v: &Value, shadows: bool) -> Value {
    let directional = v["type"] == "directionalLight";
    let p = &v["position"];
    let pos = [num(&p["x"], 8.0), num(&p["y"], 12.0), num(&p["z"], -8.0)];
    // Without a rotation the template aimed lights at the origin.
    let rot = rotation(v).or_else(|| direction_to_euler(pos.map(|c| -c))).unwrap_or_else(|| json!({ "x": 90.0, "y": 0.0, "z": 0.0 }));
    let mut c = Map::new();
    c.insert(
        "light".into(),
        json!({
            "kind": if directional { "directional" } else { "point" }, "color": color(&v["light"]["color"], "#fff7ed"),
            "intensity": num(&v["light"]["intensity"], 1.4), "castShadows": shadows
        }),
    );
    c.extend(scripts(v).map(|s| ("scripts".to_string(), s)));
    entity(id, v, if directional { "Directional Light" } else { "Point Light" }, json!({ "x": pos[0], "y": pos[1], "z": pos[2] }), rot, c)
}

fn camera_entity(v: &Value, orbit: &Value) -> Value {
    let cam = &v["camera"];
    let flag = |k: &str| cam[k].as_bool().unwrap_or(true);
    // The orbit is exact; the entity's own transform was rounded for display and is the fallback.
    let (mut position, mut rot) = (vec3(&v["position"], [0.0, 5.0, -10.0]), rotation(v).unwrap_or_else(|| json!({ "x": 20.0, "y": 0.0, "z": 0.0 })));
    if orbit["radius"].is_number() {
        let (a, b, r) = (num(&orbit["alpha"], 0.0), num(&orbit["beta"], 1.0), num(&orbit["radius"], 13.0));
        let offset = [r * a.cos() * b.sin(), r * b.cos(), r * a.sin() * b.sin()];
        let t = &orbit["target"];
        position = json!({ "x": num(&t["x"], 0.0) + offset[0], "y": num(&t["y"], 1.2) + offset[1], "z": num(&t["z"], 0.0) + offset[2] });
        rot = direction_to_euler(offset.map(|c| -c)).unwrap_or(rot);
    }
    let fov = cam["fovDeg"].as_f64().or_else(|| orbit["fov"].as_f64().map(f64::to_degrees)).unwrap_or(46.0);
    let mut c = Map::new();
    c.insert(
        "camera".into(),
        json!({
            "fovDeg": fov, "near": 0.1, "far": 1000, "main": true,
            "postFx": {
                "toneMapping": if flag("acesToneMapping") { "aces" } else { "none" },
                "exposure": num(&cam["exposure"], 1.1), "contrast": num(&cam["contrast"], 1.15),
                "bloom": flag("bloomEnabled"), "bloomWeight": num(&cam["bloomWeight"], 0.32), "bloomThreshold": 0.72,
                "vignette": flag("vignetteEnabled"), "vignetteWeight": 1.4, "fxaa": flag("fxaaEnabled"), "msaaSamples": 4,
                "chromaticAberration": 0, "grain": 0, "ssao": false, "depthOfField": false, "focusDistance": 10
            }
        }),
    );
    c.extend(scripts(v).map(|s| ("scripts".to_string(), s)));
    let mut e = entity("main_camera", v, "Main Camera", position, rot, c);
    e["enabled"] = json!(true);
    e["transform"]["scale"] = vec3(&Value::Null, [1.0; 3]);
    e
}

/// `scene` is `{ env, cameraEntity, entities }`; a missing camera gets the template's default.
fn scene_doc(name: &str, scene: &Value, orbit: &Value) -> Value {
    let env = &scene["env"];
    let mut environment = json!({
        "clearColor": color(&env["clearColor"], "#171b24"),
        "ambientIntensity": num(&env["ambientIntensity"], 0.45), "iblIntensity": num(&env["envIntensity"], 1.0)
    });
    fill(&mut environment, &scaffold::default_environment());

    let mut entities = vec![camera_entity(&scene["cameraEntity"], orbit)];
    let mut ids = HashSet::from(["main_camera".to_string()]);
    let mut shadow_light = false;
    for (i, e) in scene["entities"].as_array().into_iter().flatten().enumerate() {
        let mut id = e["id"].as_str().unwrap_or("").to_string();
        if id.is_empty() || !ids.insert(id.clone()) {
            id = format!("legacy_{i}");
            ids.insert(id.clone());
        }
        match e["category"].as_str() {
            Some("mesh") => entities.push(mesh_entity(&id, e)),
            Some("light") => {
                // Only the first directional light cast shadows in the template.
                let shadows = e["type"] == "directionalLight" && !shadow_light;
                shadow_light |= shadows;
                entities.push(light_entity(&id, e, shadows));
            }
            _ => {}
        }
    }
    json!({ "formatVersion": 1, "name": name, "environment": environment, "entities": entities })
}

fn prefab_doc(v: &Value) -> Value {
    if v["entities"].is_array() {
        return v.clone();
    }
    let root = mesh_entity("root", v);
    json!({ "formatVersion": 1, "name": root["name"], "entities": [root] })
}
