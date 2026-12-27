//! The tools offered to MCP clients: one table for both transports, and the tools that need no editor window.
use crate::commands::{check_text, run_build};
use crate::error::{AppError, AppResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use studio_build::{BuildOptions, Toolchain};
use studio_project::{Project, SearchOptions};

pub struct Tool {
    pub name: &'static str,
    /// Answered by the editor window instead of Rust.
    pub ui: bool,
    /// What `tools/list` returns for it.
    pub definition: Value,
}

/// Everything a tool needs from the running editor. Tests supply their own.
pub trait Host: Send + Sync + 'static {
    fn project(&self) -> AppResult<Arc<dyn AsRef<Project> + Send + Sync>>;
    /// The bundled script API typings.
    fn scripting_reference(&self) -> AppResult<String>;
    fn toolchain(&self) -> AppResult<Toolchain>;
    /// Set while any build runs, whoever started it.
    fn building(&self) -> &AtomicBool;
    fn built(&self, result: &studio_build::BuildResult);
    /// Asks the editor window. Ok is its JSON result, or `{ image, text? }`.
    fn ui<'a>(&'a self, tool: &'static str, arguments: Value) -> Pin<Box<dyn Future<Output = Result<Value, String>> + Send + 'a>>;
    fn activity(&self, tool: &str, ok: bool);
}

const READ_LIMIT: usize = 2000;

// ---- definitions --------------------------------------------------------------------------------

const PATH: &str = "Path inside the project folder, with '/', for example Assets/Scripts/Player.ts.";

fn vec3(description: &str) -> Value {
    json!({ "type": "object", "description": description, "properties": { "x": { "type": "number" }, "y": { "type": "number" }, "z": { "type": "number" } } })
}
fn transform() -> Value {
    json!({
        "type": "object",
        "description": "Relative to the parent. Parts that are left out keep their value (new entities: position 0, rotation 0, scale 1).",
        "properties": {
            "position": vec3("Metres. +X is right, +Y is up, +Z is forward."),
            "rotation": vec3("Euler angles in degrees: x = pitch, y = yaw, z = roll."),
            "scale": vec3("1 is the original size."),
        },
    })
}
fn colour(description: &str) -> Value {
    json!({ "type": "string", "pattern": "^#[0-9a-fA-F]{6}$", "description": format!("{description} '#rrggbb'.") })
}
fn material() -> Value {
    json!({
        "description": "The surface of the mesh: the path of a shared *.mat.json file, or an inline material.",
        "anyOf": [
            { "type": "string", "description": "Path of a *.mat.json file. Editing that file changes every entity that uses it." },
            {
                "type": "object",
                "properties": {
                    "color": colour("Base colour,"),
                    "emissive": colour("Colour of the light it gives off; '#000000' for none,"),
                    "emissiveIntensity": { "type": "number", "minimum": 0 },
                    "metallic": { "type": "number", "minimum": 0, "maximum": 1 },
                    "roughness": { "type": "number", "minimum": 0, "maximum": 1, "description": "0 is a mirror, 1 is matte." },
                    "clearCoat": { "type": "number", "minimum": 0, "maximum": 1 },
                    "clearCoatRoughness": { "type": "number", "minimum": 0, "maximum": 1 },
                    "alpha": { "type": "number", "minimum": 0, "maximum": 1, "description": "1 is opaque." },
                    "albedoTexture": { "type": "string", "description": "Path of an image, or of a *.tex.json procedural texture." },
                    "normalTexture": { "type": "string" },
                    "ormTexture": { "type": "string", "description": "Occlusion (R), roughness (G), metallic (B)." },
                    "emissiveTexture": { "type": "string" },
                    "tiling": { "type": "object", "properties": { "u": { "type": "number" }, "v": { "type": "number" } } },
                    "doubleSided": { "type": "boolean" },
                    "unlit": { "type": "boolean", "description": "Shows the colour as it is, without lighting." },
                    "shader": { "type": "string", "description": "Path of a *.pbr.glsl surface shader." },
                    "shaderParams": { "type": "object", "description": "Values of the shader's uniforms by name: number, boolean, colour string, or number array." },
                },
            },
        ],
    })
}
/// `nullable`: update_entity removes a component that is given as null.
fn components(nullable: bool) -> Value {
    let mut all = json!({
        "mesh": {
            "type": "object",
            "description": "What is drawn: a built-in shape, a model file, a generated building (origin in the middle of the ground floor, front towards +Z), or the built-in car (facing +Z).",
            "properties": {
                "kind": { "type": "string", "enum": ["primitive", "model", "building", "car"] },
                "shape": { "type": "string", "enum": ["box", "sphere", "cylinder", "cone", "capsule", "torus", "plane", "ground"], "description": "For kind 'primitive'. All are about 1 m in size except ground, which is a large floor." },
                "src": { "type": "string", "description": "For kind 'model': path of a .glb or .gltf file." },
                "style": { "type": "string", "enum": ["office", "apartment", "deco", "house", "warehouse"], "description": "For kind 'building'." },
                "width": { "type": "number", "description": "Buildings: metres along the front." }, "depth": { "type": "number" }, "floors": { "type": "integer" },
                "base": { "type": "number", "description": "Buildings: how far the walls reach into the ground, for slopes." },
                "body": { "type": "string", "enum": ["sedan", "coupe", "wagon", "van"], "description": "For kind 'car'." },
                "seed": { "type": "integer", "description": "Buildings and cars: another number varies the details." },
                "color": colour("Buildings and cars: wall or paint colour,"),
                "castShadows": { "type": "boolean" },
                "receiveShadows": { "type": "boolean" },
                "drawDistance": { "type": "number", "minimum": 0, "description": "Metres from the camera beyond which it is not drawn while playing; 0 = always drawn. For small things in large scenes." },
                "animation": { "type": "string", "description": "For models: name of the animation to play." },
                "animationLoop": { "type": "boolean" },
            },
            "required": ["kind"],
        },
        "material": material(),
        "light": {
            "type": "object",
            "description": "Directional and spot lights shine along the entity's +Z axis, so aim them with its rotation.",
            "properties": {
                "kind": { "type": "string", "enum": ["directional", "point", "spot", "hemispheric"] },
                "color": colour("Light colour,"),
                "intensity": { "type": "number", "minimum": 0 },
                "range": { "type": "number", "description": "Metres; point and spot lights." },
                "angleDeg": { "type": "number", "description": "Cone angle of a spot light." },
                "castShadows": { "type": "boolean", "description": "At most four lights cast shadows." },
                "groundColor": colour("Hemispheric lights: colour from below,"),
            },
            "required": ["kind"],
        },
        "camera": {
            "type": "object",
            "description": "Looks along the entity's +Z axis. The game is seen through the camera with main: true.",
            "properties": {
                "fovDeg": { "type": "number", "description": "Vertical field of view in degrees." },
                "near": { "type": "number" },
                "far": { "type": "number" },
                "main": { "type": "boolean" },
                "postFx": {
                    "type": "object",
                    "description": "Image effects; parts that are left out get the defaults.",
                    "properties": {
                        "toneMapping": { "type": "string", "enum": ["none", "standard", "aces", "neutral"] },
                        "exposure": { "type": "number" }, "contrast": { "type": "number" },
                        "bloom": { "type": "boolean" }, "bloomWeight": { "type": "number" }, "bloomThreshold": { "type": "number" },
                        "vignette": { "type": "boolean" }, "vignetteWeight": { "type": "number" },
                        "fxaa": { "type": "boolean" }, "msaaSamples": { "type": "integer", "enum": [1, 2, 4, 8] },
                        "chromaticAberration": { "type": "number" }, "grain": { "type": "number" }, "ssao": { "type": "boolean" },
                        "depthOfField": { "type": "boolean" }, "focusDistance": { "type": "number" },
                        "sunShafts": { "type": "number", "description": "0 to 1: light streaming past things in front of the brightest directional light." },
                        "sharpen": { "type": "number", "description": "0 to 1" },
                        "volumetricFog": { "type": "number", "description": "0 to 1: fog in which beams of light and shadows can be seen." },
                        "clouds": { "type": "number", "description": "0 to 1: how much of the sky volumetric clouds cover." },
                        "lut": { "type": "string", "description": "Project path of a .cube colour table; empty for none." },
                        "lutWeight": { "type": "number", "description": "0 to 1: how strongly the colour table is applied." },
                    },
                },
            },
        },
        "physics": {
            "type": "object",
            "description": "Makes the entity a physics body (Havok). Only active while playing.",
            "properties": {
                "body": { "type": "string", "enum": ["static", "dynamic", "kinematic"], "description": "static never moves; dynamic is moved by forces and gravity; kinematic is moved by scripts and pushes others." },
                "shape": { "type": "string", "enum": ["auto", "box", "sphere", "capsule", "cylinder", "convex", "mesh"], "description": "Collider. auto fits the mesh; mesh is exact and for static bodies only." },
                "mass": { "type": "number", "description": "Kilograms." },
                "friction": { "type": "number" }, "restitution": { "type": "number", "description": "Bounciness, 0 to 1." },
                "linearDamping": { "type": "number" }, "angularDamping": { "type": "number" },
                "trigger": { "type": "boolean", "description": "Reports overlaps to scripts instead of colliding." },
            },
            "required": ["body"],
        },
        "network": {
            "type": "object",
            "description": "Makes the entity exist for every player of a network game. Its scripts say in `static synced` which of their fields are sent. Without a connection it changes nothing.",
            "properties": {
                "authority": { "type": "string", "enum": ["owner", "server"], "description": "Whose word counts: owner = the player it belongs to (default), server = the host, whoever controls it." },
                "transform": { "type": "string", "enum": ["none", "position", "full"], "description": "What is sent of its place. full = position and rotation (default)." },
                "rate": { "type": "number", "minimum": 0, "maximum": 60, "description": "Updates per second at most; 0 = as in the project settings." },
                "range": { "type": "number", "minimum": 0, "description": "Metres from a player beyond which it does not exist for them; 0 = it always exists." },
                "transfer": { "type": "string", "enum": ["fixed", "request", "free"], "description": "Whether other players may take it over: never, if its scripts agree (default), or always." },
                "ownerLeft": { "type": "string", "enum": ["destroy", "keep"], "description": "What happens to it when its owner leaves. Entities of the scene always stay." },
                "maxSpeed": { "type": "number", "minimum": 0, "description": "Only with authority owner: metres per second above which the server puts it back; 0 = not checked." },
                "predict": { "type": "boolean", "description": "Only with authority server: the player who controls it does not wait for the server. Needs a script with onNetInput and onNetStep." },
            },
        },
        "audio": {
            "type": "object",
            "properties": {
                "src": { "type": "string", "description": "Path of an .mp3, .ogg or .wav file." },
                "volume": { "type": "number", "minimum": 0, "maximum": 1 },
                "loop": { "type": "boolean" }, "autoplay": { "type": "boolean" },
                "spatial": { "type": "boolean", "description": "Heard from the entity's position." },
                "maxDistance": { "type": "number" },
            },
            "required": ["src"],
        },
        "scripts": {
            "type": "array",
            "description": "Behaviours that run while playing, in this order.",
            "items": {
                "type": "object",
                "properties": {
                    "src": { "type": "string", "description": "Path of a .ts or .js script in the project." },
                    "enabled": { "type": "boolean" },
                    "props": { "type": "object", "description": "Values for the script's exposed fields, by field name." },
                },
                "required": ["src"],
            },
        },
    });
    if nullable {
        for component in all.as_object_mut().expect("an object").values_mut() {
            *component = json!({ "anyOf": [component.take(), { "type": "null", "description": "Removes the component." }] });
        }
    }
    let description = if nullable {
        "Components to set or remove. A component that is given replaces the entity's current one completely (fields left out get the editor's defaults); null removes it; components that are not mentioned stay as they are."
    } else {
        "What the entity is made of. An entity with no components is an empty group. Fields left out of a component get the editor's defaults."
    };
    json!({ "type": "object", "description": description, "properties": all })
}

fn street_entity() -> Value {
    json!({ "type": "string", "description": "Entity with the streets. Only needed if the scene has more than one network." })
}
fn flat_point() -> Value {
    json!({ "type": "object", "properties": { "x": { "type": "number" }, "z": { "type": "number" } }, "required": ["x", "z"] })
}
fn lane_count(description: &str) -> Value {
    json!({ "type": "integer", "minimum": 0, "maximum": 6, "description": description })
}
fn building_settings() -> Value {
    json!({
        "grass": { "type": "boolean", "description": "Fill the ground between pavement and buildings with grass. Default: true." },
        "lawn": scatter_settings("Grass, by the height of its blades."), "pebbles": scatter_settings("Pebbles and rocks, by their width."),
        "culture": { "type": "string", "enum": ["Western", "Thai"], "description": "Whose architecture, outside painted areas. Default: Western." },
        "style": { "type": "string", "enum": ["office", "apartment", "deco", "house", "warehouse", "mixed"], "description": "For streets without a zone of their own." },
        "seed": { "type": "integer", "minimum": 1, "description": "Another number gives another variation." },
        "density": { "type": "number", "minimum": 0, "maximum": 1, "description": "Share of the lots that are built on." },
        "minFloors": { "type": "integer" }, "maxFloors": { "type": "integer" },
        "minWidth": { "type": "number" }, "maxWidth": { "type": "number" }, "depth": { "type": "number" },
        "setback": { "type": "number", "description": "Metres from the pavement to the front." }, "gap": { "type": "number", "description": "Metres between neighbours." },
    })
}
fn scatter_settings(what: &str) -> Value {
    json!({ "type": "object", "description": what, "properties": {
        "minSize": { "type": "number" }, "maxSize": { "type": "number" },
        "density": { "type": "number", "description": "Per m² under 10 m from the camera." },
        "density10": { "type": "number", "description": "Per m² from 10 m." },
        "density50": { "type": "number", "description": "Per m² from 50 m." },
        "hideAt": { "type": "number", "description": "Metres beyond which none are drawn." },
    } })
}
/// What a call can do to the user's work; shown by clients when they ask for permission.
#[derive(Clone, Copy, PartialEq)]
enum Effect {
    Reads,
    Adds,
    /// Replaces, removes or overwrites something.
    Changes,
}
use Effect::{Adds, Changes, Reads};

fn tool(name: &'static str, ui: bool, title: &str, description: &str, properties: Value, required: &[&str], effect: Effect) -> Tool {
    let definition = json!({
        "name": name,
        "title": title,
        "description": description,
        "inputSchema": { "type": "object", "properties": properties, "required": required },
        "annotations": { "title": title, "readOnlyHint": effect == Reads, "destructiveHint": effect == Changes, "openWorldHint": false },
    });
    Tool { name, ui, definition }
}

fn table() -> &'static [Tool] {
    static TABLE: OnceLock<Vec<Tool>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let ids = |description: &str| json!({ "type": "array", "items": { "type": "string" }, "minItems": 1, "description": description });
        let hash = "Hash from read_file. The write is refused if the file has changed since, so nobody's edits are lost.";
        vec![
            // ---- project files (Rust) ----
            tool("list_files", false, "List project files",
                "Lists the files and folders of the open project, recursively. Each entry has path, name, isDir, size in bytes, modified (ms since 1970) and assetType. Game content lives under Assets/.",
                json!({
                    "folder": { "type": "string", "description": "Only entries inside this folder, for example Assets/Scripts." },
                    "type": { "type": "string", "enum": ["folder", "script", "shader", "material", "prefab", "scene", "texture", "proctexture", "model", "audio", "environment", "json", "text", "other"], "description": "Only entries of this kind." },
                }), &[], Reads),
            tool("read_file", false, "Read a text file",
                "Reads a text file of the project: scripts (.ts, .js), shaders (.pbr.glsl), and JSON files such as scenes, prefabs, materials and project.studio.json. Returns { content, hash, totalLines }, plus nextOffset when more lines follow. At most 2,000 lines per call. Reads what is on disk: unsaved changes in the editor are not included (see get_scene for the open scene).",
                json!({
                    "path": { "type": "string", "description": PATH },
                    "offset": { "type": "integer", "minimum": 1, "description": "First line to return, counted from 1. Default 1." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": READ_LIMIT, "description": "Number of lines. Default and maximum 2000." },
                }), &["path"], Reads),
            tool("write_file", false, "Write a text file",
                "Creates or replaces a text file with the given content and returns { hash, diagnostics }. diagnostics lists the problems found in a script (TypeScript syntax and imports), a shader (structure and annotations) or a JSON file (syntax), with 1-based line and column; an empty list means it is fine. The editor picks the change up at once. Use edit_file for a small change to a large file. Do not write the scene that is open in the editor; change it with the entity tools instead.",
                json!({
                    "path": { "type": "string", "description": PATH },
                    "content": { "type": "string", "description": "The whole new content." },
                    "expectedHash": { "type": "string", "description": format!("{hash} Pass an empty string to create a file that must not exist yet.") },
                }), &["path", "content"], Changes),
            tool("edit_file", false, "Edit part of a text file",
                "Replaces text in a file and returns { hash, replacements, diagnostics } (diagnostics as for write_file). oldText must match exactly, including indentation, and must occur exactly once unless replaceAll is true; include neighbouring lines to make it unique.",
                json!({
                    "path": { "type": "string", "description": PATH },
                    "oldText": { "type": "string", "description": "The text to replace. Must not be empty." },
                    "newText": { "type": "string", "description": "What to put in its place; empty deletes oldText." },
                    "replaceAll": { "type": "boolean", "description": "Replace every occurrence. Default false." },
                }), &["path", "oldText", "newText"], Changes),
            tool("create_folder", false, "Create a folder", "Creates a folder in the project, with any missing parent folders.",
                json!({ "path": { "type": "string", "description": "For example Assets/Scripts/Enemies." } }), &["path"], Adds),
            tool("rename_path", false, "Rename or move a file or folder",
                "Renames or moves a file or folder inside the project and rewrites every reference to it in scenes, prefabs, materials and script imports. Returns { updated }, the files whose references were rewritten. Fails if the target exists.",
                json!({ "from": { "type": "string", "description": "Current path." }, "to": { "type": "string", "description": "New path, including the file name." } }), &["from", "to"], Changes),
            tool("delete_path", false, "Delete a file or folder",
                "Moves a file or folder of the project to the operating system's recycle bin. References to it are not removed; run check_project afterwards.",
                json!({ "path": { "type": "string", "description": PATH } }), &["path"], Changes),
            tool("search_files", false, "Search in files",
                "Searches the text files of the project. Each hit has path, line and column (1-based), length and preview (the line).",
                json!({
                    "query": { "type": "string", "description": "Text to find, or a regular expression if regex is true." },
                    "regex": { "type": "boolean", "description": "Default false." },
                    "caseSensitive": { "type": "boolean", "description": "Default false." },
                    "wholeWord": { "type": "boolean", "description": "Default false." },
                    "maxResults": { "type": "integer", "minimum": 1, "maximum": 2000, "description": "Default 100." },
                }), &["query"], Reads),
            tool("check_project", false, "Check the project for problems",
                "Compiles every script and shader and checks scenes, prefabs and materials for broken references. Returns a list of { path, line, column, severity, message, source }; an empty list means no problems. Checks the files on disk, so call save_all first if the scene has unsaved changes.",
                json!({}), &[], Reads),
            tool("get_scripting_reference", false, "Get the script API",
                "Returns the TypeScript declarations of the script API (@studio/runtime): the Behaviour base class with its lifecycle methods (onStart, onUpdate, collision and trigger callbacks, …), the Entity wrapper, input, audio, physics, scene loading and the decorators that expose fields to the editor. Read this before writing or changing a script. A script is a .ts file that default-exports a class extending Behaviour; attach it to an entity through components.scripts. Use this.log(...) for output that get_console should show. The full Babylon.js API is available to scripts as well.",
                json!({}), &[], Reads),
            tool("build_game", false, "Build the game",
                "Exports the project as a standalone game and returns { ok, outDir, entry, files, totalBytes, compressedBytes, durationMs, player, diagnostics }. target 'web' makes a folder with index.html for any static web host; 'desktop' makes an executable for this operating system; 'server' makes a dedicated server for the multiplayer mode, a folder for any computer with Node.js 20 or newer (start.cmd, start.sh, `node server.mjs --help`). The output folder is replaced. Builds what is on disk, so call save_all first. May take a minute.",
                json!({
                    "target": { "type": "string", "enum": ["web", "desktop", "server"] },
                    "outDir": { "type": "string", "description": "Absolute path of the output folder. Default: Builds/web, Builds/desktop or Builds/server in the project folder. Must not be the project folder or inside Assets." },
                }), &["target"], Changes),
            // ---- the editor window ----
            tool("get_editor_state", true, "Get the editor state",
                "What the editor shows right now: { project: { root, name } or null, scene: { path, name, dirty, entityCount } or null, playState ('stopped', 'starting', 'playing' or 'paused'), selection (entity ids), unsavedFiles, stats (fps, drawCalls, meshes, triangles) }. Call this first. If project is null, ask the user to open a project in the editor.",
                json!({}), &[], Reads),
            tool("get_scene", true, "Get the open scene",
                "Returns the scene that is open in the editor, including unsaved changes. detail 'tree' (default) gives { path, environment, entities: [{ id, name, parent, enabled, components: [names] }] }, enough to find your way; 'full' gives the whole scene document with every transform and component. Entities form a tree through parent (null for the top level).",
                json!({ "detail": { "type": "string", "enum": ["tree", "full"] } }), &[], Reads),
            tool("get_entities", true, "Get entities in full",
                "Returns the complete definitions of the given entities: { id, name, parent, enabled, static, tags, transform, components }.",
                json!({ "ids": ids("Entity ids from get_scene.") }), &["ids"], Reads),
            tool("create_entity", true, "Create an entity",
                "Adds an entity to the open scene and returns its full definition, including its new id. Example: a red box 2 m up is { name: 'Crate', transform: { position: { x: 0, y: 2, z: 0 } }, components: { mesh: { kind: 'primitive', shape: 'box' }, material: { color: '#ff0000' } } }. One undo step; not saved until save_all. Not possible while the game is playing.",
                json!({
                    "name": { "type": "string" },
                    "parent": { "type": ["string", "null"], "description": "Id of the parent entity. Default: top level." },
                    "transform": transform(),
                    "components": components(false),
                    "tags": { "type": "array", "items": { "type": "string" }, "description": "Labels that scripts can search for." },
                    "enabled": { "type": "boolean", "description": "Default true. A disabled entity and its children are neither drawn nor simulated." },
                    "static": { "type": "boolean", "description": "Default false. Promises that neither the entity nor its parents move while playing, which makes scenery much cheaper to draw. It can still be hidden." },
                }), &["name"], Adds),
            tool("update_entity", true, "Change an entity",
                "Changes an entity of the open scene and returns its full new definition. Only what is given changes. One undo step; not saved until save_all. Not possible while the game is playing.",
                json!({
                    "id": { "type": "string" },
                    "name": { "type": "string" },
                    "enabled": { "type": "boolean" },
                    "static": { "type": "boolean", "description": "Whether the entity and its parents never move while playing." },
                    "tags": { "type": "array", "items": { "type": "string" }, "description": "Replaces all tags." },
                    "parent": { "type": ["string", "null"], "description": "New parent id, or null for the top level. The transform values stay as they are, so the entity may move." },
                    "transform": transform(),
                    "components": components(true),
                }), &["id"], Changes),
            tool("delete_entities", true, "Delete entities",
                "Removes entities and all their children from the open scene. Returns { removed }, every id that went. One undo step.",
                json!({ "ids": ids("Entities to remove.") }), &["ids"], Changes),
            tool("duplicate_entities", true, "Duplicate entities",
                "Copies entities with their children, next to the originals. Returns { ids } of the copies, in the order given.",
                json!({ "ids": ids("Entities to copy.") }), &["ids"], Adds),
            tool("instantiate_prefab", true, "Place a prefab",
                "Adds a copy of a *.prefab.json file to the open scene and returns { id } of its root entity.",
                json!({ "path": { "type": "string", "description": "Path of the prefab file." }, "position": vec3("Where to put it, in metres. Default: the origin.") }), &["path"], Adds),
            tool("set_environment", true, "Change the scene environment",
                "Changes the lighting environment of the open scene and returns it in full. Only what is given changes. One undo step.",
                json!({
                    "clearColor": colour("Background colour when there is no skybox,"),
                    "ambientIntensity": { "type": "number", "minimum": 0 },
                    "ambientColor": colour("Ambient light colour,"),
                    "iblIntensity": { "type": "number", "minimum": 0, "description": "Strength of the image-based lighting and reflections." },
                    "iblTexture": { "type": "string", "description": "Path of an .env or .hdr file, or an empty string for the built-in studio lighting." },
                    "skybox": { "type": "boolean", "description": "Show the environment as the background." },
                    "fog": { "type": "object", "properties": { "enabled": { "type": "boolean" }, "color": colour("Fog colour,"), "density": { "type": "number", "minimum": 0 } } },
                }), &[], Changes),
            tool("select_entities", true, "Select entities",
                "Selects entities in the editor, so the user sees them highlighted in the viewport and can inspect them. An empty list clears the selection.",
                json!({ "ids": { "type": "array", "items": { "type": "string" } } }), &["ids"], Adds),
            tool("open_scene", true, "Open a scene",
                "Opens a *.scene.json file in the editor and returns { path }. Fails if the open scene has unsaved changes, unless discardChanges is true; prefer save_all first.",
                json!({ "path": { "type": "string", "description": "Path of the scene file." }, "discardChanges": { "type": "boolean", "description": "Throw away unsaved changes of the open scene. Default false." } }), &["path"], Changes),
            tool("save_all", true, "Save everything",
                "Writes the open scene, edited text files and shared materials to disk. Returns { saved }; false means something could not be saved and the editor shows why.",
                json!({}), &[], Adds),
            tool("undo", true, "Undo", "Undoes the last scene change, whoever made it. Returns { label } of the step.", json!({}), &[], Changes),
            tool("redo", true, "Redo", "Redoes the scene change that was undone last. Returns { label } of the step.", json!({}), &[], Changes),
            tool("set_play_state", true, "Play, pause or stop the game",
                "Runs the open scene inside the editor with its scripts and physics ('playing'), freezes it ('paused'), or ends the run and brings back the scene as it was edited ('stopped'). Returns { playState } once it is reached, plus errors if something failed while starting, such as a script that does not compile; the rest of the game runs without it. While playing, the scene cannot be edited. Watch the run with screenshot and get_console.",
                json!({ "state": { "type": "string", "enum": ["playing", "paused", "stopped"] } }), &["state"], Adds),
            tool("get_console", true, "Read the editor console",
                "Returns the editor's log, oldest first: script errors with file and line, messages that scripts write with this.log(...) or this.warn(...) while playing (console.log does not appear here), and editor actions. Each entry has id, time, level, message, count (repeats) and sometimes source. Pass the last id you saw as afterId to get only what is new.",
                json!({
                    "limit": { "type": "integer", "minimum": 1, "maximum": 1000, "description": "Newest entries to return. Default 100." },
                    "levels": { "type": "array", "items": { "type": "string", "enum": ["info", "warn", "error", "action"] }, "description": "Only these levels." },
                    "afterId": { "type": "integer", "description": "Only entries newer than this id." },
                }), &[], Reads),
            tool("screenshot", true, "Look at the viewport",
                "Returns a picture of the editor's 3D viewport as it is now: the editing view with grid and selection outlines, or the running game while playing. Use it to check what your changes look like.",
                json!({ "maxSize": { "type": "integer", "minimum": 64, "maximum": 2048, "description": "Longest side in pixels. Default 1024." } }), &[], Reads),
            // ---- streets ----
            tool("get_streets", true, "Get the streets",
                "Returns the street network of the open scene: { entity, name, nodes: [{ id, position, aboveGround, kind ('end', 'bend', 'through' or 'junction'), control }], streets: [{ id, from, to, curve, handles, forward, backward, median, sidewalk, speed, zone, length, lowest and highest (metres above the ground), bridge (metres of it on a bridge), grade (steepest, in percent) }], settings }.",
                json!({ "entity": street_entity() }), &[], Reads),
            tool("create_street", true, "Build a street",
                "Builds a street through two or more points and returns { entity, nodes, junctions, streets }. The first call creates the entity that holds all streets. Ends within 5 m of an existing point or street connect to it, and where the street crosses another at about the same height a junction is made (more than 2.4 m apart, one passes over the other). Heights are measured from the ground: where the street is higher than settings.bridge.clearance it stands on a bridge with pillars, below that on a ramp. Keep grades below about 8 percent: 6 m of height needs some 90 m of street. Example: an overpass is { points: [{x:-150,z:0},{x:-50,z:0,height:7},{x:50,z:0,height:7},{x:150,z:0}], curve: 'bezier', style: 'highway' }. One undo step.",
                json!({
                    "entity": street_entity(),
                    "points": { "type": "array", "minItems": 2, "items": { "type": "object", "properties": {
                        "x": { "type": "number" }, "z": { "type": "number" },
                        "height": { "type": "number", "description": "Metres above the ground. Default 0: on the ground." },
                        "y": { "type": "number", "description": "Height in the world, instead of height." },
                    }, "required": ["x", "z"] } },
                    "curve": { "type": "string", "enum": ["line", "curve", "bezier"], "description": "line: straight pieces (default). curve: one bend per piece. bezier: two handles per piece. Curves run smoothly through all points unless handles are given." },
                    "handles": { "type": "array", "items": flat_point(), "description": "Control points for a street of exactly two points: one for 'curve', two for 'bezier'." },
                    "height": { "type": "number", "description": "Height above the ground of all points without their own." },
                    "style": { "type": "string", "enum": ["street", "avenue", "highway", "ramp", "oneway", "country"], "description": "Lanes, median, pavement and speed limit to start from. Default street." },
                    "forward": lane_count("Lanes from the first to the last point. Traffic drives on the right."),
                    "backward": lane_count("Lanes in the other direction; 0 makes a one-way street."),
                    "median": { "type": "number", "minimum": 0, "description": "Metres between the two directions." },
                    "sidewalk": { "type": "number", "minimum": 0, "description": "Width of the pavements in metres; 0 for none." },
                    "speed": { "type": "number", "description": "Speed limit in km/h." },
                    "followGround": { "type": "boolean", "description": "Adds nodes where hills would bury a street that lies on the ground, or hollows leave it in the air. Default true." },
                    "join": { "type": "boolean", "description": "Make junctions where it crosses others. Default true." },
                }), &["points"], Adds),
            tool("update_streets", true, "Change streets",
                "Changes streets, their nodes and the settings of the network, and returns it as get_streets does. Only what is given changes. One undo step.",
                json!({
                    "entity": street_entity(),
                    "streets": { "type": "array", "items": { "type": "object", "properties": {
                        "id": { "type": "string" },
                        "curve": { "type": "string", "enum": ["line", "curve", "bezier"] },
                        "handles": { "type": "array", "items": flat_point() },
                        "forward": lane_count("Lanes from -> to."), "backward": lane_count("Lanes to -> from."),
                        "median": { "type": "number" }, "sidewalk": { "type": "number" }, "speed": { "type": "number" },
                        "zone": { "type": "string", "enum": ["office", "apartment", "deco", "house", "warehouse", "mixed", "none"], "description": "What generate_buildings puts beside it." },
                    }, "required": ["id"] } },
                    "nodes": { "type": "array", "items": { "type": "object", "properties": {
                        "id": { "type": "string" }, "x": { "type": "number" }, "z": { "type": "number" },
                        "height": { "type": "number", "description": "Metres above the ground." }, "y": { "type": "number", "description": "Height in the world, instead of height." },
                        "control": { "type": "string", "enum": ["auto", "lights", "stop", "yield", "none"], "description": "Right of way at a junction." },
                    }, "required": ["id"] } },
                    "settings": { "type": "object", "properties": {
                        "laneWidth": { "type": "number" },
                        "bridge": { "type": "object", "properties": { "clearance": { "type": "number", "description": "Metres above the ground from which there is a bridge." }, "spacing": { "type": "number", "description": "Metres between pillars." }, "thickness": { "type": "number" } } },
                        "traffic": { "type": "object", "properties": { "count": { "type": "integer", "description": "Cars while playing." }, "cars": { "type": "array", "items": { "type": "string" }, "description": "Paths of .glb models or prefabs facing +Z; empty for built-in cars." }, "radius": { "type": "number", "description": "Metres around the camera within which they stay; 0 = everywhere." } } },
                        "buildings": { "type": "object", "properties": building_settings() },
                    } },
                    "layOnGround": { "type": "boolean", "description": "Puts every node back on the ground." },
                }), &[], Changes),
            tool("delete_streets", true, "Delete streets",
                "Removes streets, or nodes: a street that only passes through a removed node stays whole. Returns how many are left. One undo step.",
                json!({ "entity": street_entity(), "streets": { "type": "array", "items": { "type": "string" } }, "nodes": { "type": "array", "items": { "type": "string" } } }), &[], Changes),
            tool("generate_buildings", true, "Generate buildings",
                "Lines the streets with buildings and returns { made, group, total }. They are ordinary entities below one group and can be changed one by one. Running it again replaces those it made; take the tag generated-building off one to keep it. They stay clear of streets, bridges and other buildings and stand on the ground. The settings are remembered. One undo step.",
                {
                    let mut p = building_settings();
                    p["streets"] = json!({ "type": "array", "items": { "type": "string" }, "description": "Only along these streets. Default: all." });
                    p["remove"] = json!({ "type": "boolean", "description": "Only remove what was generated." });
                    p
                }, &[], Changes),
            tool("open_tool_window", true, "Open a tool panel",
                "Shows a tool panel such as 'streets' to the user: in a window of its own, or docked in the editor.",
                json!({ "tool": { "type": "string", "description": "Id of the tool, for example streets." }, "docked": { "type": "boolean", "description": "Default false: its own window." } }), &["tool"], Adds),
            tool("viewport_input", true, "Use the mouse in the viewport",
                "Moves the camera of the 3D view, chooses a tool of it and sends it mouse and key events, as if the user did it. For trying out tools; to build streets, create_street is more exact. Returns { tool, hint, selection } and for streets { mode, node, street }.",
                json!({
                    "tool": { "type": "string", "description": "select, move, rotate, scale, or a registered tool such as streets." },
                    "mode": { "type": "string", "enum": ["draw", "edit"], "description": "For the tool streets." },
                    "camera": { "type": "object", "description": "Moves the camera of the view first, for example before a screenshot.", "properties": { "from": vec3("Where the camera stands."), "at": vec3("What it looks at.") }, "required": ["from", "at"] },
                    "events": { "type": "array", "items": { "type": "object", "properties": {
                        "type": { "type": "string", "enum": ["down", "move", "up", "click", "doubleClick", "key"] },
                        "x": { "type": "number", "minimum": 0, "maximum": 1, "description": "0 = left, 1 = right edge of the view." }, "y": { "type": "number", "minimum": 0, "maximum": 1, "description": "0 = top, 1 = bottom." },
                        "at": vec3("Point in the world to aim at, instead of x and y."),
                        "button": { "type": "integer", "enum": [0, 1, 2], "description": "0 left (default), 1 middle, 2 right." },
                        "shift": { "type": "boolean" }, "ctrl": { "type": "boolean" }, "alt": { "type": "boolean" },
                        "key": { "type": "string", "description": "For type key, for example Escape, Delete, PageUp or 2." },
                    }, "required": ["type"] } },
                }), &[], Changes),
        ]
    })
}

pub fn find(name: &str) -> Option<&'static Tool> {
    table().iter().find(|t| t.name == name)
}
/// Always in the same order, so clients can cache it.
pub fn list() -> Vec<&'static Value> {
    table().iter().map(|t| &t.definition).collect()
}

// ---- results ------------------------------------------------------------------------------------

pub fn text_result(text: &str, is_error: bool) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": is_error })
}
fn pretty(value: &Value) -> String {
    serde_json::to_string_pretty(value).unwrap_or_else(|_| value.to_string())
}
/// What the editor window sent back, as tool content.
fn ui_result(value: Value) -> Value {
    if let Some(image) = value.get("image").and_then(Value::as_str) {
        let mut content = vec![json!({ "type": "image", "data": image, "mimeType": "image/png" })];
        if let Some(text) = value.get("text").and_then(Value::as_str).filter(|t| !t.is_empty()) {
            content.push(json!({ "type": "text", "text": text }));
        }
        return json!({ "content": content, "isError": false });
    }
    text_result(&pretty(&value), false)
}

/// Runs a tool to its `CallToolResult`. Failures are results too, so that the model can read and correct them.
pub async fn run(host: Arc<dyn Host>, tool: &'static Tool, arguments: Value) -> Value {
    let result = if tool.ui {
        match host.ui(tool.name, arguments).await {
            Ok(value) => ui_result(value),
            Err(message) => text_result(&message, true),
        }
    } else {
        let worker = host.clone();
        match tokio::task::spawn_blocking(move || rust_tool(&*worker, tool.name, arguments)).await {
            Ok(Ok(Output::Json(value))) => text_result(&pretty(&value), false),
            Ok(Ok(Output::Text(text))) => text_result(&text, false),
            Ok(Err(e)) => text_result(&e.message, true),
            Err(e) => text_result(&format!("The tool stopped unexpectedly: {e}"), true),
        }
    };
    host.activity(tool.name, result["isError"] != true);
    result
}

// ---- tools without the window -------------------------------------------------------------------

enum Output {
    Json(Value),
    Text(String),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListArgs { folder: Option<String>, r#type: Option<String> }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadArgs { path: String, offset: Option<usize>, limit: Option<usize> }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WriteArgs { path: String, content: String, expected_hash: Option<String> }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EditArgs { path: String, old_text: String, new_text: String, #[serde(default)] replace_all: bool }
#[derive(Deserialize)]
struct PathArgs { path: String }
#[derive(Deserialize)]
struct RenameArgs { from: String, to: String }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchArgs { query: String, #[serde(default)] regex: bool, #[serde(default)] case_sensitive: bool, #[serde(default)] whole_word: bool, max_results: Option<usize> }
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BuildArgs { target: String, out_dir: Option<PathBuf> }

fn arguments<T: serde::de::DeserializeOwned>(value: Value) -> AppResult<T> {
    serde_json::from_value(value).map_err(|e| AppError::input(format!("Invalid arguments: {e}")))
}
fn json_of(value: impl serde::Serialize) -> AppResult<Output> {
    serde_json::to_value(value).map(Output::Json).map_err(AppError::internal)
}

struct Building<'a>(&'a AtomicBool);
impl Drop for Building<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn rust_tool(host: &dyn Host, name: &str, args: Value) -> AppResult<Output> {
    if name == "get_scripting_reference" {
        return host.scripting_reference().map(Output::Text);
    }
    let project = host.project()?;
    let p: &Project = (*project).as_ref();
    match name {
        "list_files" => {
            let ListArgs { folder, r#type } = arguments(args)?;
            let folder = folder.map(|f| f.trim_matches('/').to_string()).filter(|f| !f.is_empty());
            if let Some(folder) = &folder {
                if !p.resolve(folder)?.is_dir() {
                    return Err(AppError::new("not_found", format!("There is no folder {folder}.")));
                }
            }
            let entries: Vec<Value> = p
                .list()?
                .into_iter()
                .filter(|e| folder.as_deref().is_none_or(|f| e.path.len() > f.len() && e.path.starts_with(f) && e.path.as_bytes()[f.len()] == b'/'))
                .map(|e| serde_json::to_value(e).unwrap_or_default())
                .filter(|e| r#type.as_deref().is_none_or(|t| e["assetType"] == t))
                .collect();
            Ok(Output::Json(entries.into()))
        }
        "read_file" => {
            let ReadArgs { path, offset, limit } = arguments(args)?;
            let (content, hash) = p.read_text(&path)?;
            let lines: Vec<&str> = content.split_inclusive('\n').collect();
            let first = offset.unwrap_or(1).max(1) - 1;
            let count = limit.unwrap_or(READ_LIMIT).clamp(1, READ_LIMIT);
            let end = first.saturating_add(count).min(lines.len());
            let mut result = json!({ "content": lines.get(first..end).unwrap_or_default().concat(), "hash": hash, "totalLines": lines.len() });
            if end < lines.len() {
                result["nextOffset"] = json!(end + 1);
            }
            Ok(Output::Json(result))
        }
        "write_file" => {
            let WriteArgs { path, content, expected_hash } = arguments(args)?;
            let hash = p.write_text(&path, &content, expected_hash.as_deref()).map_err(|e| conflict(e, &path, expected_hash.as_deref()))?;
            Ok(Output::Json(json!({ "hash": hash, "diagnostics": check_text(p, &path, &content) })))
        }
        "edit_file" => {
            let EditArgs { path, mut old_text, mut new_text, replace_all } = arguments(args)?;
            if old_text.is_empty() {
                return Err(AppError::input("oldText must not be empty. Use write_file to create a file."));
            }
            let (content, hash) = p.read_text(&path)?;
            // The file may use Windows line ends where the caller wrote plain ones.
            if !content.contains(&old_text) && content.contains("\r\n") && !old_text.contains('\r') {
                old_text = old_text.replace('\n', "\r\n");
                new_text = new_text.replace("\r\n", "\n").replace('\n', "\r\n");
            }
            let found = content.matches(&old_text).count();
            match found {
                0 => return Err(AppError::input(format!("oldText was not found in {path}. It must match the file exactly, including indentation; read the file again."))),
                1 => {}
                _ if replace_all => {}
                n => return Err(AppError::input(format!("oldText occurs {n} times in {path}. Include more of the surrounding text to make it unique, or set replaceAll."))),
            }
            let edited = content.replace(&old_text, &new_text);
            let new_hash = p.write_text(&path, &edited, Some(&hash)).map_err(|e| conflict(e, &path, Some(&hash)))?;
            Ok(Output::Json(json!({ "hash": new_hash, "replacements": found, "diagnostics": check_text(p, &path, &edited) })))
        }
        "create_folder" => {
            p.create_dir(&arguments::<PathArgs>(args)?.path)?;
            Ok(Output::Json(json!({})))
        }
        "rename_path" => {
            let RenameArgs { from, to } = arguments(args)?;
            Ok(Output::Json(json!({ "updated": p.rename(&from, &to)? })))
        }
        "delete_path" => {
            p.trash(&arguments::<PathArgs>(args)?.path)?;
            Ok(Output::Json(json!({})))
        }
        "search_files" => {
            let SearchArgs { query, regex, case_sensitive, whole_word, max_results } = arguments(args)?;
            let options = SearchOptions { case_sensitive, regex, whole_word, max_results: max_results.unwrap_or(100).clamp(1, 2000) };
            json_of(p.search(&query, &options)?)
        }
        "check_project" => json_of(studio_build::check_project(p)),
        "build_game" => {
            let BuildArgs { target, out_dir } = arguments(args)?;
            if !["web", "desktop", "server"].contains(&target.as_str()) {
                return Err(AppError::input("target must be \"web\", \"desktop\" or \"server\"."));
            }
            let out_dir = out_dir.unwrap_or_else(|| PathBuf::from(crate::state::display_path(p.root())).join("Builds").join(&target));
            let options: BuildOptions = serde_json::from_value(json!({ "target": target, "outDir": out_dir, "compress": true, "minify": true })).map_err(AppError::internal)?;
            let tools = host.toolchain()?;
            if host.building().swap(true, Ordering::AcqRel) {
                return Err(AppError::input("A build is already running. Try again when it has finished."));
            }
            let _building = Building(host.building());
            let result = run_build(p, &tools, &options, &|_| {})?;
            host.built(&result);
            json_of(result)
        }
        _ => Err(AppError::internal(format!("The tool {name} is not implemented."))),
    }
}

/// Says what to do about a refused write.
fn conflict(e: studio_project::ProjectError, path: &str, expected: Option<&str>) -> AppError {
    match (&e, expected) {
        (studio_project::ProjectError::Conflict(_), Some("")) => AppError::new("conflict", format!("{path} already exists. Leave expectedHash out to replace it.")),
        (studio_project::ProjectError::Conflict(_), Some(_)) => AppError::new("conflict", format!("{path} has changed since it was read. Read it again and repeat the change.")),
        _ => e.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::bridge::Bridge;
    use std::path::Path;
    use std::time::Duration;

    struct Held(Project);
    impl AsRef<Project> for Held {
        fn as_ref(&self) -> &Project {
            &self.0
        }
    }
    /// An editor with a project in a temporary folder and no window.
    struct Fake {
        _dir: tempfile::TempDir,
        project: Option<Project>,
        building: AtomicBool,
        bridge: Bridge,
        /// What the "window" answers; None leaves calls unanswered.
        window: Option<Result<Value, String>>,
        log: parking_lot::Mutex<Vec<(String, bool)>>,
    }
    fn resources() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("resources")
    }
    impl Host for Fake {
        fn project(&self) -> AppResult<Arc<dyn AsRef<Project> + Send + Sync>> {
            Ok(Arc::new(Held(self.project.clone().ok_or_else(AppError::no_project)?)))
        }
        fn scripting_reference(&self) -> AppResult<String> {
            Ok("declare module '@studio/runtime' {}".into())
        }
        fn toolchain(&self) -> AppResult<Toolchain> {
            let exe = if cfg!(windows) { "studio-player.exe" } else { "studio-player" };
            Ok(Toolchain { web_player: resources().join("web-player"), player_exe: resources().join("player").join(exe) })
        }
        fn building(&self) -> &AtomicBool {
            &self.building
        }
        fn built(&self, _: &studio_build::BuildResult) {}
        fn ui<'a>(&'a self, _: &'static str, _: Value) -> Pin<Box<dyn Future<Output = Result<Value, String>> + Send + 'a>> {
            Box::pin(async move {
                self.bridge.call(|id| {
                    if let Some(answer) = self.window.clone() {
                        self.bridge.reply(id, answer);
                    }
                    Ok(())
                })
                .await
            })
        }
        fn activity(&self, tool: &str, ok: bool) {
            self.log.lock().push((tool.to_string(), ok));
        }
    }
    fn fake(window: Option<Result<Value, String>>) -> Arc<Fake> {
        let dir = tempfile::tempdir().unwrap();
        let types = dir.path().join("types");
        std::fs::create_dir(&types).unwrap();
        let project = Project::create(dir.path(), "Game", &types).unwrap();
        let mut bridge = Bridge::default();
        bridge.timeout = Duration::from_millis(50);
        Arc::new(Fake { _dir: dir, project: Some(project), building: AtomicBool::new(false), bridge, window, log: Default::default() })
    }
    /// The parsed result of a call, or its error sentence.
    fn call(host: &Arc<Fake>, name: &str, arguments: Value) -> Result<Value, String> {
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let result = runtime.block_on(run(host.clone(), find(name).expect(name), arguments));
        let text = result["content"][0]["text"].as_str().expect("text content").to_string();
        assert_eq!(result["content"].as_array().unwrap().len(), 1);
        let ok = result["isError"] == false;
        assert_eq!(host.log.lock().last(), Some(&(name.to_string(), ok)), "activity is reported");
        if ok { Ok(serde_json::from_str(&text).unwrap_or(Value::String(text))) } else { Err(text) }
    }

    #[test]
    fn the_table_is_what_the_contract_lists() {
        let names: Vec<&str> = table().iter().map(|t| t.name).collect();
        assert_eq!(names, [
            "list_files", "read_file", "write_file", "edit_file", "create_folder", "rename_path", "delete_path", "search_files", "check_project", "get_scripting_reference", "build_game",
            "get_editor_state", "get_scene", "get_entities", "create_entity", "update_entity", "delete_entities", "duplicate_entities", "instantiate_prefab", "set_environment",
            "select_entities", "open_scene", "save_all", "undo", "redo", "set_play_state", "get_console", "screenshot",
            "get_streets", "create_street", "update_streets", "delete_streets", "generate_buildings", "open_tool_window", "viewport_input",
        ]);
        assert_eq!(table().iter().filter(|t| !t.ui).count(), 11);
        for tool in table() {
            let d = &tool.definition;
            assert_eq!(d["name"], tool.name);
            assert!(d["description"].as_str().unwrap().len() > 40, "{}", tool.name);
            let schema = &d["inputSchema"];
            assert_eq!(schema["type"], "object", "{}", tool.name);
            let properties = schema["properties"].as_object().unwrap();
            for required in schema["required"].as_array().unwrap() {
                assert!(properties.contains_key(required.as_str().unwrap()), "{}: {required}", tool.name);
            }
            // Arguments are camelCase, like the editor's own types.
            assert!(properties.keys().all(|k| !k.contains('_')), "{}", tool.name);
            // The window tools answer for themselves; every Rust tool must be implemented.
            assert!(tool.ui || tool.name == "get_scripting_reference" || !matches!(rust_tool(&*fake(None), tool.name, json!({})), Err(e) if e.message.contains("not implemented")), "{}", tool.name);
        }
        assert_eq!(list().len(), 35);
        assert!(find("create_entity").unwrap().definition["inputSchema"]["properties"]["components"]["properties"]["light"]["properties"]["kind"]["enum"].is_array());
        assert_eq!(find("update_entity").unwrap().definition["inputSchema"]["properties"]["components"]["properties"]["mesh"]["anyOf"][1]["type"], "null");
        assert!(find("no_such_tool").is_none());
    }
    #[test]
    fn files_are_listed_read_and_written() {
        let host = fake(None);
        let all = call(&host, "list_files", json!({})).unwrap();
        let paths = |list: &Value| list.as_array().unwrap().iter().map(|e| e["path"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert!(paths(&all).contains(&"Assets".to_string()) && paths(&all).iter().any(|p| p.ends_with(".scene.json")));
        let scenes = call(&host, "list_files", json!({ "type": "scene" })).unwrap();
        assert!(!paths(&scenes).is_empty() && paths(&scenes).iter().all(|p| p.ends_with(".scene.json")));
        call(&host, "create_folder", json!({ "path": "Assets/Deep/Er" })).unwrap();
        call(&host, "write_file", json!({ "path": "Assets/Deeper.txt", "content": "x" })).unwrap();
        assert_eq!(paths(&call(&host, "list_files", json!({ "folder": "Assets/Deep/" })).unwrap()), ["Assets/Deep/Er"]);
        assert!(call(&host, "list_files", json!({ "folder": "Assets/Nope" })).unwrap_err().contains("no folder"));
        assert!(call(&host, "list_files", json!({ "folder": "../.." })).is_err());

        // New, guarded and unguarded writes.
        let made = call(&host, "write_file", json!({ "path": "Assets/a.txt", "content": "one\ntwo\nthree\n", "expectedHash": "" })).unwrap();
        assert_eq!(made["diagnostics"], json!([]));
        assert!(call(&host, "write_file", json!({ "path": "Assets/a.txt", "content": "x", "expectedHash": "" })).unwrap_err().contains("already exists"));
        assert!(call(&host, "write_file", json!({ "path": "Assets/a.txt", "content": "x", "expectedHash": "0000" })).unwrap_err().contains("has changed since"));
        let read = call(&host, "read_file", json!({ "path": "Assets/a.txt" })).unwrap();
        assert_eq!(read, json!({ "content": "one\ntwo\nthree\n", "hash": made["hash"], "totalLines": 3 }));
        let again = call(&host, "write_file", json!({ "path": "Assets/a.txt", "content": "1\n2\n3\n4", "expectedHash": read["hash"] })).unwrap();
        assert_ne!(again["hash"], read["hash"]);
        // Windows of lines.
        let window = call(&host, "read_file", json!({ "path": "Assets/a.txt", "offset": 2, "limit": 2 })).unwrap();
        assert_eq!(window, json!({ "content": "2\n3\n", "hash": again["hash"], "totalLines": 4, "nextOffset": 4 }));
        assert_eq!(call(&host, "read_file", json!({ "path": "Assets/a.txt", "offset": 4 })).unwrap()["content"], "4");
        assert_eq!(call(&host, "read_file", json!({ "path": "Assets/a.txt", "offset": 99 })).unwrap()["content"], "");
        let long = "line\n".repeat(2500);
        call(&host, "write_file", json!({ "path": "Assets/long.txt", "content": long })).unwrap();
        let first = call(&host, "read_file", json!({ "path": "Assets/long.txt", "limit": 100000 })).unwrap();
        assert_eq!((first["content"].as_str().unwrap().lines().count(), &first["totalLines"], &first["nextOffset"]), (2000, &json!(2500), &json!(2001)));
        // Refusals.
        assert!(call(&host, "read_file", json!({ "path": "Assets/missing.txt" })).is_err());
        assert!(call(&host, "read_file", json!({ "path": "../outside.txt" })).is_err());
        assert!(call(&host, "write_file", json!({ "path": "C:/Windows/x.txt", "content": "" })).is_err());
        assert!(call(&host, "read_file", json!({})).unwrap_err().contains("Invalid arguments"));
        assert!(call(&host, "read_file", json!({ "path": 5 })).unwrap_err().contains("Invalid arguments"));
    }
    #[test]
    fn writes_report_compile_problems() {
        let host = fake(None);
        let good = "import { Behaviour } from '@studio/runtime'\nexport default class Spin extends Behaviour { onUpdate(dt: number) { this.entity.rotate(0, dt, 0) } }\n";
        assert_eq!(call(&host, "write_file", json!({ "path": "Assets/Spin.ts", "content": good })).unwrap()["diagnostics"], json!([]));
        let bad = call(&host, "write_file", json!({ "path": "Assets/Bad.ts", "content": "export default class {\n  onStart( {\n" })).unwrap();
        let problem = &bad["diagnostics"][0];
        assert!(problem["line"].as_u64().unwrap() >= 1 && problem["message"].is_string() && problem["path"] == "Assets/Bad.ts", "{bad}");
        let shader = call(&host, "write_file", json!({ "path": "Assets/Glow.pbr.glsl", "content": "// @name Glow\nvoid surface(inout Surface s) { s.emissive = vec3(1.0);\n" })).unwrap();
        assert!(!shader["diagnostics"].as_array().unwrap().is_empty(), "{shader}");
        let json_file = call(&host, "write_file", json!({ "path": "Assets/M.mat.json", "content": "{ \"color\": }" })).unwrap();
        assert_eq!(json_file["diagnostics"].as_array().unwrap().len(), 1);
        // An edit that repairs the script.
        let fixed = call(&host, "edit_file", json!({ "path": "Assets/Bad.ts", "oldText": "onStart( {", "newText": "onStart() {}\n}" })).unwrap();
        assert_eq!((&fixed["replacements"], &fixed["diagnostics"]), (&json!(1), &json!([])), "{fixed}");
        // The whole project agrees about what is still broken.
        let problems = call(&host, "check_project", json!({})).unwrap();
        let broken: Vec<&str> = problems.as_array().unwrap().iter().map(|d| d["path"].as_str().unwrap()).collect();
        assert!(broken.contains(&"Assets/Glow.pbr.glsl") && !broken.contains(&"Assets/Bad.ts") && !broken.contains(&"Assets/Spin.ts"), "{problems}");
    }
    #[test]
    fn edits_need_one_exact_match() {
        let host = fake(None);
        call(&host, "write_file", json!({ "path": "Assets/e.txt", "content": "a = 1\r\nb = 1\r\nc = 2\r\n" })).unwrap();
        assert!(call(&host, "edit_file", json!({ "path": "Assets/e.txt", "oldText": "zzz", "newText": "" })).unwrap_err().contains("was not found"));
        assert!(call(&host, "edit_file", json!({ "path": "Assets/e.txt", "oldText": "= 1", "newText": "" })).unwrap_err().contains("occurs 2 times"));
        assert!(call(&host, "edit_file", json!({ "path": "Assets/e.txt", "oldText": "", "newText": "x" })).unwrap_err().contains("must not be empty"));
        let all = call(&host, "edit_file", json!({ "path": "Assets/e.txt", "oldText": "= 1", "newText": "= 9", "replaceAll": true })).unwrap();
        assert_eq!(all["replacements"], 2);
        // Plain line ends in the request match the file's Windows ones, which are kept.
        let across = call(&host, "edit_file", json!({ "path": "Assets/e.txt", "oldText": "b = 9\nc = 2", "newText": "b\nc" })).unwrap();
        assert_eq!(across["replacements"], 1);
        let read = call(&host, "read_file", json!({ "path": "Assets/e.txt" })).unwrap();
        assert_eq!((read["content"].as_str(), &read["hash"]), (Some("a = 9\r\nb\r\nc\r\n"), &across["hash"]));
        assert!(call(&host, "edit_file", json!({ "path": "Assets/none.txt", "oldText": "a", "newText": "b" })).is_err());
    }
    #[test]
    fn renames_rewrite_references_and_search_finds_them() {
        let host = fake(None);
        call(&host, "write_file", json!({ "path": "Assets/Scripts/Whirl.ts", "content": "export default class Whirligig {}\n" })).unwrap();
        call(&host, "write_file", json!({ "path": "Assets/Level.scene.json", "content": r#"{ "formatVersion": 1, "name": "Level", "entities": [{ "id": "1", "name": "A", "components": { "scripts": [{ "src": "Assets/Scripts/Whirl.ts" }] } }] }"# })).unwrap();
        let renamed = call(&host, "rename_path", json!({ "from": "Assets/Scripts/Whirl.ts", "to": "Assets/Scripts/Turn.ts" })).unwrap();
        assert_eq!(renamed, json!({ "updated": ["Assets/Level.scene.json"] }));
        assert!(call(&host, "read_file", json!({ "path": "Assets/Level.scene.json" })).unwrap()["content"].as_str().unwrap().contains("Assets/Scripts/Turn.ts"));
        assert!(call(&host, "rename_path", json!({ "from": "Assets/Scripts/Whirl.ts", "to": "Assets/x.ts" })).is_err(), "gone");
        assert!(call(&host, "rename_path", json!({ "from": "Assets/Scripts/Turn.ts", "to": "Assets/Level.scene.json" })).is_err(), "taken");

        let hits = call(&host, "search_files", json!({ "query": "turn.TS" })).unwrap();
        assert_eq!((hits.as_array().unwrap().len(), hits[0]["path"].as_str(), hits[0]["line"].as_u64()), (1, Some("Assets/Level.scene.json"), Some(1)));
        assert_eq!(call(&host, "search_files", json!({ "query": "turn.TS", "caseSensitive": true })).unwrap(), json!([]));
        assert_eq!(call(&host, "search_files", json!({ "query": "class\\s+Whirl[a-z]+", "regex": true })).unwrap()[0]["path"], "Assets/Scripts/Turn.ts");
        assert_eq!(call(&host, "search_files", json!({ "query": "Whirl", "wholeWord": true })).unwrap(), json!([]));
        call(&host, "write_file", json!({ "path": "Assets/many.txt", "content": "hit\n".repeat(30) })).unwrap();
        assert_eq!(call(&host, "search_files", json!({ "query": "hit", "maxResults": 7 })).unwrap().as_array().unwrap().len(), 7);
        assert!(call(&host, "search_files", json!({ "query": "(", "regex": true })).is_err());
        // Deleting goes to the user's recycle bin, so only refusals are tried here.
        assert!(call(&host, "delete_path", json!({ "path": "Assets/never-there.txt" })).is_err());
        assert!(call(&host, "delete_path", json!({ "path": "../Game" })).is_err());
        assert!(call(&host, "delete_path", json!({})).unwrap_err().contains("Invalid arguments"));
        assert!(call(&host, "create_folder", json!({ "path": "../Outside" })).is_err());
    }
    #[test]
    fn reference_and_missing_project() {
        let host = fake(None);
        assert_eq!(call(&host, "get_scripting_reference", json!({})).unwrap(), "declare module '@studio/runtime' {}");
        let shipped = resources().join("types/studio.d.ts");
        if shipped.exists() {
            assert!(std::fs::read_to_string(shipped).unwrap().contains("Behaviour"), "the reference describes the script base class");
        }
        let closed = Arc::new(Fake { _dir: tempfile::tempdir().unwrap(), project: None, building: AtomicBool::new(false), bridge: Bridge::default(), window: None, log: Default::default() });
        for (name, arguments) in [("list_files", json!({})), ("read_file", json!({ "path": "a" })), ("check_project", json!({})), ("build_game", json!({ "target": "web" }))] {
            let error = call(&closed, name, arguments).unwrap_err();
            assert!(error.to_lowercase().contains("project"), "{name}: {error}");
        }
    }
    #[test]
    fn builds_respect_the_flag_and_the_output_rules() {
        let host = fake(None);
        assert!(call(&host, "build_game", json!({ "target": "console" })).unwrap_err().contains("\"web\", \"desktop\" or \"server\""));
        host.building.store(true, Ordering::Release);
        assert!(call(&host, "build_game", json!({ "target": "web" })).unwrap_err().contains("already running"));
        assert!(host.building.load(Ordering::Acquire), "the other build's flag is left alone");
        host.building.store(false, Ordering::Release);
        // The project folder itself must never be replaced by a build.
        let root = host.project.as_ref().unwrap().root().to_path_buf();
        assert!(call(&host, "build_game", json!({ "target": "web", "outDir": root })).is_err());
        assert!(call(&host, "build_game", json!({ "target": "web", "outDir": root.join("Assets/out") })).is_err());
        assert!(!host.building.load(Ordering::Acquire), "released after a failure");
        if !resources().join("web-player/lean-names.json").exists() {
            return; // the players are built by `pnpm build`, not by cargo
        }
        let built = call(&host, "build_game", json!({ "target": "web" })).unwrap();
        assert_eq!(built["ok"], true, "{built}");
        let out = PathBuf::from(built["outDir"].as_str().unwrap());
        assert!(out.ends_with("Builds/web") && out.starts_with(dunce_free(&root)) && out.join("index.html").is_file(), "{out:?}");
        assert!(!host.building.load(Ordering::Acquire));
        if resources().join("web-player/server/server.mjs").exists() {
            let built = call(&host, "build_game", json!({ "target": "server" })).unwrap();
            assert_eq!((&built["ok"], &built["player"]), (&json!(true), &json!("server")), "{built}");
            assert!(PathBuf::from(built["outDir"].as_str().unwrap()).join("server.mjs").is_file());
        }
    }
    /// `root` as tools report paths: without the `\\?\` prefix.
    fn dunce_free(path: &Path) -> PathBuf {
        PathBuf::from(crate::state::display_path(path))
    }
    #[test]
    fn window_tools_pass_answers_through() {
        let state = fake(Some(Ok(json!({ "playState": "stopped", "selection": [] }))));
        assert_eq!(call(&state, "get_editor_state", json!({})).unwrap(), json!({ "playState": "stopped", "selection": [] }));
        let refused = fake(Some(Err("No scene is open.".into())));
        assert_eq!(call(&refused, "create_entity", json!({ "name": "A" })).unwrap_err(), "No scene is open.");

        let picture = fake(Some(Ok(json!({ "image": "iVBORw0KGgo=", "text": "1024 x 576" }))));
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let result = runtime.block_on(run(picture.clone(), find("screenshot").unwrap(), json!({})));
        assert_eq!(result, json!({ "content": [{ "type": "image", "data": "iVBORw0KGgo=", "mimeType": "image/png" }, { "type": "text", "text": "1024 x 576" }], "isError": false }));
        assert_eq!(picture.log.lock().as_slice(), [("screenshot".to_string(), true)]);
    }
    #[test]
    fn a_silent_window_times_out() {
        let host = fake(None);
        let error = call(&host, "get_scene", json!({})).unwrap_err();
        assert!(error.contains("did not answer"), "{error}");
        assert_eq!(host.bridge.waiting(), 0, "nothing is left waiting");
        // The next call is not disturbed by the lost one.
        assert!(call(&host, "undo", json!({})).unwrap_err().contains("did not answer"));
    }
}
