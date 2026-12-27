use super::*;
use std::fs;
use tempfile::TempDir;

struct Fixture { _tmp: TempDir, project: Project, tools: Toolchain, out: PathBuf }

fn put(root: &Path, path: &str, data: impl AsRef<[u8]>) {
    let file = root.join(path);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(file, data).unwrap();
}

fn png(width: u32, height: u32) -> Vec<u8> {
    let mut out = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgba8(width, height).write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

/// A minimal project written over a fresh one: scene -> script -> util, material -> texture, plus an unused file.
fn fixture() -> Fixture {
    let tmp = TempDir::new().unwrap();
    let base = tmp.path();
    fs::create_dir_all(base.join("types")).unwrap();
    let project = Project::create(base, "My Game", &base.join("types")).unwrap();
    let root = project.root().to_path_buf();
    fs::remove_dir_all(root.join("Assets")).unwrap();
    put(&root, "Assets/Main.scene.json", r#"{ "formatVersion": 1, "name": "a  b", "entities": [ { "id": "1", "components": {
        "material": "Assets/M.mat.json", "scripts": [ { "src": "Assets/Scripts/Spin.ts" } ] } } ] }"#);
    put(&root, "Assets/M.mat.json", r##"{ "color": "#ffffff", "albedoTexture": "Assets/Big.png", "shader": "Assets/Glow.pbr.glsl" }"##);
    put(&root, "Assets/Glow.pbr.glsl", "// @name Glow\nvoid surface(inout Surface s) { s.emissive = vec3(1.0); }\n");
    put(&root, "Assets/Big.png", png(64, 32));
    put(&root, "Assets/Unused.png", png(4, 4));
    put(&root, "Assets/Scripts/Spin.ts", "import { Behaviour } from '@studio/runtime'\nimport { Vector3 } from '@babylonjs/core'\nimport { half } from './util'\nexport default class Spin extends Behaviour { speed: number = 2; onStart() { this.log(String(half(this.speed) + Vector3.Up().y)) } }\n");
    put(&root, "Assets/Scripts/util.ts", "export const half = (n: number): number => n / 2\n");
    let mut settings = project.settings().unwrap();
    settings["startScene"] = "Assets/Main.scene.json".into();
    settings["window"]["title"] = "A <Game>".into();
    settings["build"]["maxTextureSize"] = 16.into();
    settings["build"]["includeAllAssets"] = false.into();
    project.save_settings(&settings).unwrap();

    let web = base.join("player");
    put(&web, "lean-names.json", r#"["Vector3"]"#);
    for variant in ["lean", "full"] {
        put(&web, &format!("{variant}/index.html"), format!("<title>x</title>{variant}"));
        put(&web, &format!("{variant}/assets/p.js"), "console.log('player');".repeat(100));
        put(&web, &format!("{variant}/assets/p.js.map"), "{}");
    }
    put(&web, "server/server.mjs", "console.log('server');".repeat(100));
    put(&web, "server/HavokPhysics.wasm", b"\0asm");
    put(base, "studio-player.exe", b"MZ fake player");
    let tools = Toolchain { web_player: web, player_exe: base.join("studio-player.exe") };
    Fixture { out: base.join("out"), project, tools, _tmp: tmp }
}

impl Fixture {
    fn build(&self, target: Target, out: &Path) -> Result<BuildResult, BuildError> {
        build(&self.project, &self.tools, &BuildOptions { target, out_dir: out.into(), compress: true, minify: true }, &|_| {})
    }
    fn root(&self) -> &Path { self.project.root() }
    fn leftovers(&self) -> bool {
        fs::read_dir(self.out.parent().unwrap()).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with(".studio-"))
    }
}

#[test]
fn web_build_contains_exactly_what_is_used() {
    let f = fixture();
    let last = Mutex::new(0.0f32);
    let options = BuildOptions { target: Target::Web, out_dir: f.out.clone(), compress: true, minify: true };
    let result = build(&f.project, &f.tools, &options, &|e| if let BuildEvent::Step { progress, .. } = e { *last.lock().unwrap() = progress }).unwrap();
    assert!(result.ok, "{:?}", result.diagnostics);
    assert_eq!(*last.lock().unwrap(), 1.0);
    assert_eq!(result.player, "lean");
    assert!(Path::new(&result.entry).is_file() && !result.entry.starts_with(r"\\?\"));

    let manifest: serde_json::Value = serde_json::from_slice(&fs::read(f.out.join("game/manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest["assets"], serde_json::json!(["Assets/Big.png", "Assets/Glow.pbr.glsl", "Assets/M.mat.json", "Assets/Main.scene.json", "Assets/Scripts/Spin.ts", "Assets/Scripts/util.ts"]));
    let script = fs::read_to_string(f.out.join("game/Assets/Scripts/Spin.ts.js")).unwrap();
    assert!(script.contains("./util.ts.js"), "{script}");
    assert!(f.out.join("game/Assets/Scripts/util.ts.js").is_file());
    let shader: serde_json::Value = serde_json::from_slice(&fs::read(f.out.join("game/Assets/Glow.pbr.glsl")).unwrap()).unwrap();
    assert_eq!(shader["name"], "Glow");
    let scene = fs::read_to_string(f.out.join("game/Assets/Main.scene.json")).unwrap();
    assert!(scene.starts_with(r#"{"formatVersion":1,"name":"a  b""#), "{scene}");
    assert_eq!(image::image_dimensions(f.out.join("game/Assets/Big.png")).unwrap(), (16, 8));
    assert!(!f.out.join("game/Assets/Unused.png").exists() && !f.out.join("assets/p.js.map").exists());
    assert!(f.out.join("assets/p.js.br").is_file() && f.out.join("assets/p.js.gz").is_file());
    assert_eq!(fs::read_to_string(f.out.join("index.html")).unwrap(), "<title>A &lt;Game&gt;</title>lean");
    assert!(result.compressed_bytes < result.total_bytes);
    assert!(!f.leftovers());
}

#[test]
fn all_assets_and_unknown_babylon_names_use_the_full_player() {
    let f = fixture();
    let mut settings = f.project.settings().unwrap();
    settings["build"]["includeAllAssets"] = true.into();
    f.project.save_settings(&settings).unwrap();
    put(f.root(), "Assets/Scripts/Extra.ts", "import { Mesh } from '@babylonjs/core'\nexport const make = () => new Mesh('m')\n");
    let result = f.build(Target::Web, &f.out).unwrap();
    assert!(result.ok, "{:?}", result.diagnostics);
    assert_eq!(result.player, "full");
    assert!(f.out.join("game/Assets/Unused.png").is_file());
}

#[test]
fn desktop_build_is_one_executable() {
    let f = fixture();
    let result = f.build(Target::Desktop, &f.out).unwrap();
    assert!(result.ok, "{:?}", result.diagnostics);
    assert!(result.entry.ends_with("My Game.exe"));
    let pak = studio_pak::Pak::open(Path::new(&result.entry)).unwrap().expect("pak");
    assert!(pak.get("index.html").unwrap().is_some() && pak.get("game/manifest.json").unwrap().is_some());
    assert!(pak.get("assets/p.js").unwrap().unwrap().encoding == Encoding::Brotli);
}

#[test]
fn server_build_has_the_program_and_no_pictures_or_sounds() {
    let f = fixture();
    put(f.root(), "Assets/Hum.wav", [0u8; 100]);
    put(f.root(), "Assets/Warm.cube", "LUT_3D_SIZE 2\n");
    put(f.root(), "Assets/M.mat.json", r#"{ "albedoTexture": "Assets/Big.png", "sound": "Assets/Hum.wav", "lut": "Assets/Warm.cube", "gone": "Assets/Gone.png" }"#);
    let result = f.build(Target::Server, &f.out).unwrap();
    assert!(result.ok, "{:?}", result.diagnostics);
    assert_eq!((result.player.as_str(), result.diagnostics.len()), ("server", 1), "a missing file is still reported: {:?}", result.diagnostics);
    assert!(Path::new(&result.entry).is_file() && result.entry.ends_with(server::START));

    let mut files = Vec::new();
    list_files(&f.out, "", &mut files).unwrap();
    files.sort();
    assert_eq!(files, [output::MARKER, "HavokPhysics.wasm", "README.txt", "game/Assets/M.mat.json", "game/Assets/Main.scene.json", "game/Assets/Scripts/Spin.ts.js", "game/Assets/Scripts/util.ts.js", "game/manifest.json", "package.json", "server.mjs", "start.cmd", "start.sh"]);
    let read = |path: &str| fs::read_to_string(f.out.join(path)).unwrap();
    let manifest: serde_json::Value = serde_json::from_str(&read("game/manifest.json")).unwrap();
    assert_eq!(manifest["assets"].as_array().unwrap().len(), 4);
    let package: serde_json::Value = serde_json::from_str(&read("package.json")).unwrap();
    // Without "module" Node.js would take the scripts of the game for the old kind.
    assert_eq!((&package["type"], &package["name"]), (&"module".into(), &"my-game-server".into()));
    assert!(!read("start.sh").contains('\r') && read("start.cmd").matches('\n').count() == read("start.cmd").matches("\r\n").count());
    assert!(read("README.txt").contains("My Game"));
    #[cfg(unix)]
    assert!(std::os::unix::fs::PermissionsExt::mode(&fs::metadata(f.out.join("start.sh")).unwrap().permissions()) & 0o111 != 0);
    assert!(!f.leftovers());

    fs::remove_file(f.tools.web_player.join("server/server.mjs")).unwrap();
    assert!(f.build(Target::Server, &f.out).unwrap_err().0.contains("server is missing"));
}

/// Pictures inside models shrink to nothing; the shape stays, because colliders are made from it.
#[test]
fn server_build_keeps_the_shape_of_models() {
    let f = fixture();
    let data = |bytes: &[u8]| base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes);
    let shape: Vec<u8> = (0..36).collect();
    put(f.root(), "Assets/Rock.gltf", format!(r#"{{"asset":{{"version":"2.0"}},"buffers":[{{"byteLength":36,"uri":"data:application/octet-stream;base64,{}"}}],"images":[{{"uri":"data:image/png;base64,{}"}},{{"uri":"Big.png"}}]}}"#, data(&shape), data(&png(64, 64))));
    put(f.root(), "Assets/M.mat.json", r#"{ "model": "Assets/Rock.gltf" }"#);
    let result = f.build(Target::Server, &f.out).unwrap();
    assert!(result.ok && result.diagnostics.is_empty(), "{:?}", result.diagnostics);
    let model: serde_json::Value = serde_json::from_slice(&fs::read(f.out.join("game/Assets/Rock.gltf")).unwrap()).unwrap();
    assert!(model["buffers"][0]["uri"].as_str().unwrap().ends_with(&data(&shape)));
    let picture = model["images"][0]["uri"].as_str().unwrap().split_once(',').unwrap().1;
    let picture = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, picture).unwrap();
    assert_eq!(image::load_from_memory(&picture).unwrap().width(), 1);
    assert!(!f.out.join("game/Assets/Big.png").exists());
}

/// Runs the real server when Node.js is there and `pnpm build:server` has been run.
#[test]
fn server_build_starts_and_runs_the_scripts() {
    use std::io::BufRead;
    let real = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../dist-player/server");
    if !real.join("server.mjs").is_file() || std::process::Command::new("node").arg("--version").output().is_err() {
        eprintln!("SKIPPED: Node.js or dist-player/server is missing");
        return;
    }
    let f = fixture();
    for file in fs::read_dir(real).unwrap().flatten() {
        fs::copy(file.path(), f.tools.web_player.join("server").join(file.file_name())).unwrap();
    }
    assert!(f.build(Target::Server, &f.out).unwrap().ok);
    let mut server = std::process::Command::new("node").args(["server.mjs", "--bind", "127.0.0.1", "--port", "0"]).current_dir(&f.out)
        .stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::inherit()).spawn().unwrap();
    let mut said = Vec::new();
    for line in std::io::BufReader::new(server.stdout.take().unwrap()).lines().map_while(Result::ok) {
        said.push(line);
        if said.last().unwrap().contains("Listening on 127.0.0.1:") { break; }
    }
    let _ = server.kill();
    let _ = server.wait();
    let said = said.join("\n");
    assert!(said.contains("Listening on 127.0.0.1:"), "{said}");
    // half(2) + Vector3.Up().y, so its import, its field and Babylon were there.
    assert!(said.lines().any(|l| l.ends_with(" 2") || l.ends_with(": 2")), "{said}");
}

/// Uses the release player when it has been built (`cargo build --release -p studio-player`).
#[test]
fn desktop_build_with_the_real_player_reads_back() {
    let test_exe = std::env::current_exe().unwrap();
    let name = format!("release/studio-player{}", std::env::consts::EXE_SUFFIX);
    let Some(player) = test_exe.ancestors().map(|dir| dir.join(&name)).find(|p| p.is_file()) else {
        eprintln!("SKIPPED: {name} has not been built");
        return;
    };
    let mut f = fixture();
    f.tools.player_exe = player.clone();
    let wav = vec![0u8; 20_000];
    put(f.root(), "Assets/Hum.wav", &wav);
    put(f.root(), "Assets/M.mat.json", r#"{ "albedoTexture": "Assets/Big.png", "sound": "Assets/Hum.wav" }"#);
    let desktop = f.build(Target::Desktop, &f.out).unwrap();
    assert!(desktop.ok, "{:?}", desktop.diagnostics);
    if cfg!(windows) {
        assert!(desktop.diagnostics.is_empty(), "{:?}", desktop.diagnostics);
        // Resources are added; every original section keeps its bytes.
        let (original, branded) = (editpe::Image::parse_file(&player).unwrap(), editpe::Image::parse_file(&desktop.entry).unwrap());
        assert_eq!(branded.resource_directory().unwrap().get_version_info().unwrap().unwrap().strings[0].strings["ProductName"], "My Game");
        for section in original.section_table() {
            let same = branded.section_table().iter().find(|s| s.name() == section.name()).expect("section kept");
            let bytes = |image: &editpe::Image, s: &editpe::types::SectionHeader| image.data()[s.pointer_to_raw_data as usize..][..s.size_of_raw_data as usize].to_vec();
            assert!(bytes(&original, section) == bytes(&branded, same), "{:?} changed", section.name());
        }
    }

    // Same files as a web build, byte for byte once decoded (the manifest differs only in its time stamp).
    let web = f.out.with_file_name("web");
    let options = BuildOptions { target: Target::Web, out_dir: web.clone(), compress: false, minify: true };
    assert!(build(&f.project, &f.tools, &options, &|_| {}).unwrap().ok);
    let mut expected = Vec::new();
    list_files(&web, "", &mut expected).unwrap();
    expected.retain(|p| p != output::MARKER);
    expected.sort();
    let pak = studio_pak::Pak::open(Path::new(&desktop.entry)).unwrap().expect("pak");
    let mut paths = pak.paths();
    paths.sort();
    assert_eq!(paths, expected);
    for path in paths.iter().filter(|p| *p != "game/manifest.json") {
        assert!(process::is_safe_path(path));
        let file = pak.get(path).unwrap().unwrap();
        let data = match file.encoding {
            Encoding::Identity => file.data,
            Encoding::Brotli => {
                let mut out = Vec::new();
                brotli::BrotliDecompress(&mut &file.data[..], &mut out).unwrap();
                out
            }
        };
        assert_eq!(data, fs::read(web.join(path)).unwrap(), "{path}");
    }
    let sound = pak.get("game/Assets/Hum.wav").unwrap().unwrap();
    assert!(sound.encoding == Encoding::Identity && sound.data == wav);
}

#[test]
fn dangling_references_are_warnings_that_name_the_file_and_line() {
    let f = fixture();
    put(f.root(), "Assets/Main.scene.json", "{ \"entities\": [\n  { \"components\": { \"mesh\": { \"src\": \"Assets/Gone.glb\" }, \"material\": \"Assets/M.mat.json\" } },\n  { \"prefab\": \"Assets/P.prefab.json\", \"scripts\": [{ \"src\": \"Assets/Scripts/Load.ts\" }] } ] }");
    put(f.root(), "Assets/M.mat.json", "{\n\n  \"albedoTexture\": \"Assets/Lost.png\" }");
    put(f.root(), "Assets/P.prefab.json", r#"{ "entities": [{ "audio": "Assets/Lost.mp3" }] }"#);
    put(f.root(), "Assets/Levels/One.mat.json", "{}");
    put(f.root(), "Assets/Scripts/Load.ts", "// see \"Assets/Comment.png\"\nexport const all = \"Assets/Levels/\"\nexport const one = (n: number) => \"Assets/Levels/l\" + n + `Assets/x${n}.png`\nexport const bad = 'Assets/Nope.scene.json'\n");
    let result = f.build(Target::Web, &f.out).unwrap();
    assert!(result.ok, "{:?}", result.diagnostics);
    assert!(result.diagnostics.iter().all(|d| d.severity == Severity::Warning));
    let found: Vec<_> = result.diagnostics.iter().map(|d| (d.path.as_str(), d.line, d.column, d.message.trim_start_matches("Missing asset: "))).collect();
    assert_eq!(found, [
        ("Assets/M.mat.json", 3, 21, "Assets/Lost.png"),
        ("Assets/Main.scene.json", 2, 39, "Assets/Gone.glb"),
        ("Assets/P.prefab.json", 1, 28, "Assets/Lost.mp3"),
        ("Assets/Scripts/Load.ts", 4, 21, "Assets/Nope.scene.json"),
    ]);
    assert!(f.out.join("game/Assets/Levels/One.mat.json").is_file());
}

#[test]
fn colliding_published_names_are_refused() {
    let f = fixture();
    let mut settings = f.project.settings().unwrap();
    settings["build"]["includeAllAssets"] = true.into();
    f.project.save_settings(&settings).unwrap();
    put(f.root(), "Assets/Scripts/util.ts.js", "export const half = 1\n");
    for target in [Target::Web, Target::Desktop] {
        assert!(f.build(target, &f.out).unwrap_err().0.contains("util.ts.js"));
    }
    assert!(!f.out.exists() && !f.leftovers());
}

#[test]
fn errors_leave_the_previous_build_alone() {
    let f = fixture();
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    put(f.root(), "Assets/Scripts/util.ts", "export const = ;\n");
    let result = f.build(Target::Web, &f.out).unwrap();
    assert!(!result.ok && result.diagnostics.iter().any(|d| d.path == "Assets/Scripts/util.ts" && d.severity == Severity::Error));
    assert!(f.out.join("index.html").is_file() && !f.leftovers());
    assert!(check_project(&f.project).iter().any(|d| d.path == "Assets/Scripts/util.ts"));

    put(f.root(), "Assets/Scripts/util.ts", "export const half = (n: number) => n\n");
    put(f.root(), "Assets/M.mat.json", "{\n  \"color\": }");
    let result = f.build(Target::Web, &f.out).unwrap();
    assert!(result.diagnostics.iter().any(|d| d.path == "Assets/M.mat.json" && d.line == 2));
}

#[test]
fn missing_start_scene_is_an_error() {
    let f = fixture();
    fs::remove_file(f.root().join("Assets/Main.scene.json")).unwrap();
    let result = f.build(Target::Web, &f.out).unwrap();
    assert!(!result.ok && result.diagnostics[0].message.contains("start scene"));
}

#[test]
fn rebuild_replaces_build_files_and_keeps_foreign_ones() {
    let f = fixture();
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    put(&f.out, ".git/HEAD", "ref");
    put(&f.out, "CNAME", "example.com");
    put(f.root(), "Assets/M.mat.json", "{}");
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    assert_eq!(fs::read_to_string(f.out.join(".git/HEAD")).unwrap(), "ref");
    assert!(f.out.join("CNAME").is_file());
    assert!(!f.out.join("game/Assets/Big.png").exists(), "stale output must go");
    assert!(!f.leftovers());

    // A foreign file where a new output would land stops the build.
    put(&f.out, "game/Assets/Big.png", "mine");
    put(f.root(), "Assets/M.mat.json", r#"{"albedoTexture":"Assets/Big.png"}"#);
    assert!(f.build(Target::Web, &f.out).is_err());
    assert_eq!(fs::read_to_string(f.out.join("game/Assets/Big.png")).unwrap(), "mine");
}

#[test]
fn rebuild_keeps_empty_folders_and_a_packed_git_repository() {
    let f = fixture();
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    let git = |args: &[&str]| std::process::Command::new("git").arg("-C").arg(&f.out).args(["-c", "user.name=t", "-c", "user.email=t@example.com"]).args(args).output();
    let has_git = git(&["init", "-q"]).is_ok_and(|o| o.status.success());
    if has_git {
        for args in [&["add", "-A"][..], &["commit", "-qm", "x"], &["gc", "-q"]] {
            assert!(git(args).unwrap().status.success(), "{args:?}");
        }
    } else {
        eprintln!("git is not installed; checking folders only");
    }
    for dir in ["empty", "nested/deep/empty", "game/Assets/mine", "assets/also mine/x"] {
        fs::create_dir_all(f.out.join(dir)).unwrap();
    }
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    for dir in ["empty", "nested/deep/empty", "game/Assets/mine", "assets/also mine/x"] {
        assert!(f.out.join(dir).is_dir(), "{dir}");
    }
    if has_git {
        assert!(f.out.join(".git/refs").is_dir() && git(&["log", "--oneline"]).unwrap().status.success());
    }
    assert!(!f.leftovers());
}

#[cfg(windows)]
#[test]
fn foreign_files_differing_only_in_case_are_not_overwritten() {
    let f = fixture();
    let material = f.root().join("Assets/M.mat.json");
    let original = fs::read(&material).unwrap();
    fs::write(&material, "{}").unwrap();
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    put(&f.out, "game/Assets/BIG.png", "mine");
    fs::write(&material, original).unwrap();
    assert!(f.build(Target::Web, &f.out).is_err());
    assert_eq!(fs::read_to_string(f.out.join("game/Assets/BIG.png")).unwrap(), "mine");
}

#[test]
fn unusable_folder_names_are_refused() {
    let f = fixture();
    let base = f.out.join("d");
    for bad in ["web.", "web ", "a./web", "a /web", "CON", "a?b"] {
        let error = f.build(Target::Web, &base.join(bad)).unwrap_err().0;
        assert!(error.contains("folder name"), "{bad}: {error}");
    }
    assert!(!f.out.exists());
}

/// The state after a crash between the two renames, for the output folder `of`.
fn interrupted(out: &Path, of: &str, time: u32) -> PathBuf {
    let backup = out.with_file_name(format!(".studio-previous-77-{time}-{of}"));
    fs::rename(out, &backup).unwrap();
    backup
}

#[test]
fn an_interrupted_swap_is_undone_by_the_next_build() {
    let f = fixture();
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    put(&f.out, "CNAME", "example.com");
    fs::create_dir(f.out.join("empty")).unwrap();
    interrupted(&f.out, "out", 5);
    // Even a build with errors brings the old output back.
    put(f.root(), "Assets/Scripts/util.ts", "export const = ;\n");
    assert!(!f.build(Target::Web, &f.out).unwrap().ok);
    assert!(f.out.join("CNAME").is_file() && f.out.join("empty").is_dir() && f.out.join("index.html").is_file());
    assert!(!f.leftovers());

    // The same when someone has recreated the folder in the meantime.
    interrupted(&f.out, "out", 6);
    fs::create_dir(&f.out).unwrap();
    put(f.root(), "Assets/Scripts/util.ts", "export const half = (n: number) => n\n");
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    assert!(f.out.join("CNAME").is_file() && !f.leftovers());
}

#[test]
fn an_interrupted_carry_over_is_finished_by_the_next_build() {
    let f = fixture();
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    put(&f.out, "CNAME", "example.com");
    put(&f.out, "game/notes/a.txt", "old notes");
    let backup = interrupted(&f.out, "out", 5);
    let other = f.out.with_file_name("other");
    assert!(f.build(Target::Web, &other).unwrap().ok);
    fs::rename(&other, &f.out).unwrap();
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    assert_eq!(fs::read_to_string(f.out.join("game/notes/a.txt")).unwrap(), "old notes");
    assert!(f.out.join("CNAME").is_file() && !backup.exists() && !f.leftovers());
}

#[test]
fn backups_that_cannot_be_accounted_for_are_left_alone() {
    let f = fixture();
    // Of a sibling output, without a marker, and with a file that also exists in the current output.
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    let sibling = interrupted(&f.out, "desktop", 5);
    let unmarked = f.out.with_file_name(".studio-previous-77-6-out");
    put(&unmarked, "photo.jpg", "photo");
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    assert!(sibling.join("index.html").is_file());
    assert_eq!(fs::read_to_string(unmarked.join("photo.jpg")).unwrap(), "photo");

    put(&f.out, "CNAME", "old");
    let clashing = interrupted(&f.out, "out", 7);
    let other = f.out.with_file_name("other");
    assert!(f.build(Target::Web, &other).unwrap().ok);
    fs::rename(&other, &f.out).unwrap();
    put(&f.out, "CNAME", "new");
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    assert_eq!(fs::read_to_string(f.out.join("CNAME")).unwrap(), "new");
    assert_eq!(fs::read_to_string(clashing.join("CNAME")).unwrap(), "old");
}

#[test]
fn a_marker_cannot_name_files_outside_the_folder() {
    let f = fixture();
    let precious = f.out.with_file_name("precious.txt");
    fs::write(&precious, "keep").unwrap();
    put(&f.out, output::MARKER, r#"{"files":["../precious.txt","a/../../precious.txt"]}"#);
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    assert_eq!(fs::read_to_string(&precious).unwrap(), "keep");
}

#[test]
fn build_folders_anywhere_in_the_project_are_not_sources() {
    let f = fixture();
    let mut settings = f.project.settings().unwrap();
    settings["build"]["includeAllAssets"] = true.into();
    f.project.save_settings(&settings).unwrap();
    assert!(f.build(Target::Web, &f.root().join("Export/site")).unwrap().ok);
    put(f.root(), "Export/site/game/Assets/broken.ts", "export const = ;");
    put(f.root(), "Assets/OldBuild/.studio-build.json", r#"{"files":[]}"#);
    put(f.root(), "Assets/OldBuild/broken.ts", "export const = ;");
    assert!(check_project(&f.project).is_empty(), "{:?}", check_project(&f.project));
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    assert!(!f.out.join("game/Assets/OldBuild").exists());
}

#[test]
fn unsafe_output_folders_are_refused() {
    let f = fixture();
    put(&f.out, "holiday.jpg", "photo");
    let root = f.root().to_path_buf();
    for bad in [f.out.clone(), root.clone(), root.parent().unwrap().into(), root.join("Assets/Build"), root.join("assets"), PathBuf::from("relative"), root.join("Build/../Assets")] {
        assert!(f.build(Target::Web, &bad).is_err(), "{}", bad.display());
    }
    assert_eq!(fs::read_to_string(f.out.join("holiday.jpg")).unwrap(), "photo");
    assert!(f.build(Target::Web, &root.join("Build")).unwrap().ok);
}

#[test]
fn texture_limit_covers_tga_and_models_and_reports_exceptions() {
    let f = fixture();
    let encode = |format| {
        let image = image::RgbaImage::from_fn(64, 32, |_, y| if y < 16 { image::Rgba([200, 10, 20, 255]) } else { image::Rgba([10, 20, 200, 128]) });
        let mut out = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image).write_to(&mut out, format).unwrap();
        out.into_inner()
    };
    put(f.root(), "Assets/Wall.TGA", encode(image::ImageFormat::Tga));
    put(f.root(), "Assets/Anim.gif", encode(image::ImageFormat::Gif));
    let picture = encode(image::ImageFormat::Png);
    let gltf = |uri: &str| format!(r#"{{ "buffers": [{{ "byteLength": {0}, "uri": "{uri}" }}], "bufferViews": [{{ "buffer": 0, "byteLength": {0} }}], "images": [{{ "bufferView": 0 }}] }}"#, picture.len());
    put(f.root(), "Assets/Models/house.gltf", gltf("house%201.bin"));
    put(f.root(), "Assets/Models/house 1.bin", &picture);
    put(f.root(), "Assets/M.mat.json", r#"{ "a": "Assets/Wall.TGA", "b": "Assets/Anim.gif", "c": "Assets/Models/house.gltf" }"#);
    let result = f.build(Target::Web, &f.out).unwrap();
    assert!(result.ok, "{:?}", result.diagnostics);
    let wall = image::load_from_memory_with_format(&fs::read(f.out.join("game/Assets/Wall.TGA")).unwrap(), image::ImageFormat::Tga).unwrap().into_rgba8();
    assert_eq!(wall.dimensions(), (16, 8));
    for (y, expected) in [(1, [200u8, 10, 20, 255]), (6, [10, 20, 200, 128])] {
        assert!(wall.get_pixel(1, y).0.iter().zip(expected).all(|(a, b)| a.abs_diff(b) <= 1), "{:?}", wall.get_pixel(1, y));
    }
    let mut warned: Vec<_> = result.diagnostics.iter().map(|d| (d.path.as_str(), d.severity == Severity::Warning)).collect();
    warned.sort();
    assert_eq!(warned, [("Assets/Anim.gif", true), ("Assets/Models/house.gltf", true)]);
}

#[test]
fn zero_max_texture_size_keeps_the_original() {
    let f = fixture();
    let mut settings = f.project.settings().unwrap();
    settings["build"]["maxTextureSize"] = 0.into();
    f.project.save_settings(&settings).unwrap();
    assert!(f.build(Target::Web, &f.out).unwrap().ok);
    assert_eq!(fs::read(f.out.join("game/Assets/Big.png")).unwrap(), fs::read(f.root().join("Assets/Big.png")).unwrap());
}

#[test]
fn default_builds_folder_inside_the_project_is_not_an_asset() {
    let f = fixture();
    let mut settings = f.project.settings().unwrap();
    settings["build"]["includeAllAssets"] = true.into();
    f.project.save_settings(&settings).unwrap();
    let web = f.root().join("Builds/web");
    assert!(f.build(Target::Web, &web).unwrap().ok);
    // A broken leftover in Builds/ must affect neither the project check nor the next builds.
    put(&web, "game/Assets/Scripts/broken.ts", "export const = ;");
    assert!(check_project(&f.project).is_empty());
    for (target, folder) in [(Target::Web, "Builds/web"), (Target::Desktop, "Builds/desktop")] {
        let result = f.build(target, &f.root().join(folder)).unwrap();
        assert!(result.ok, "{:?}", result.diagnostics);
        assert!(Path::new(&result.out_dir).is_absolute() && Path::new(&result.out_dir).is_dir());
        assert!(Path::new(&result.entry).is_absolute() && Path::new(&result.entry).is_file());
    }
    let manifest: serde_json::Value = serde_json::from_slice(&fs::read(web.join("game/manifest.json")).unwrap()).unwrap();
    assert!(manifest["assets"].as_array().unwrap().iter().all(|a| a.as_str().unwrap().starts_with("Assets/")));
    assert!(!web.join("game/Builds").exists());
}

#[test]
fn tga_textures_shrink_to_the_limit() {
    let mut tga = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(256, 128).write_to(&mut tga, image::ImageFormat::Tga).unwrap();
    let small = process::shrink_texture("a.tga", tga.get_ref(), 100).unwrap().unwrap();
    assert_eq!((&small[12..14], &small[14..16]), (&[100, 0][..], &[50, 0][..]));
    assert_eq!(process::shrink_texture("a.tga", tga.get_ref(), 256), Ok(None));
}

#[test]
fn helpers() {
    assert_eq!(process::iso_time(0), "1970-01-01T00:00:00Z");
    assert_eq!(process::iso_time(1_709_210_096), "2024-02-29T12:34:56Z");
    assert_eq!(process::minify_json("a", br#"{ "a\" b" : [ 1.10, "\\" , 2 ] }"#).unwrap(), br#"{"a\" b":[1.10,"\\",2]}"#);
    assert_eq!(process::publish_imports(r#"import{a}from"./u.ts";import("../b.ts");import "./c.js""#), r#"import{a}from"./u.ts.js";import("../b.ts.js");import "./c.js""#);
    assert_eq!(gltf_references("Assets/M/a.gltf", br#"{"buffers":[{"uri":"a%20b.bin"},{"uri":"data:x"}],"images":[{"uri":"../T/t.png"}]}"#), ["Assets/M/a b.bin", "Assets/T/t.png"]);
    assert_eq!(executable_name("a/b: c."), "a_b_ c");
    for bad in ["", "/a", "a//b", "../a", "a/./b", "C:/a", "a\\b"] {
        assert!(!process::is_safe_path(bad), "{bad}");
    }
    assert!(process::is_safe_path("game/Assets/a..b.png"));
    assert_eq!(executable_name("con"), "con_");
    assert_eq!(executable_name(" .. "), "Game");
}

#[test]
fn icon_becomes_the_favicon_and_not_an_asset() {
    let f = fixture();
    let page = f.tools.web_player.join("lean/index.html");
    fs::write(&page, r#"<title>x</title><link rel="icon" href="data:," />"#).unwrap();
    let mut settings = f.project.settings().unwrap();
    settings["build"]["icon"] = "Assets/Icon.png".into();
    f.project.save_settings(&settings).unwrap();
    let missing = f.build(Target::Web, &f.out).unwrap();
    assert!(missing.ok && missing.diagnostics.iter().any(|d| d.message.contains("icon")), "{:?}", missing.diagnostics);
    assert!(!f.out.join("favicon.png").exists());

    put(f.root(), "Assets/Icon.png", png(300, 100));
    let padded = f.build(Target::Web, &f.out).unwrap();
    assert!(padded.diagnostics.iter().any(|d| d.message.contains("not square")));
    let icon = image::open(f.out.join("favicon.png")).unwrap();
    assert_eq!((icon.width(), icon.height()), (256, 256));
    assert!(fs::read_to_string(f.out.join("index.html")).unwrap().contains("./favicon.png"));
    assert!(!f.out.join("game/Assets/Icon.png").exists());
}
