use crate::*;
use serde_json::{json, Value};
use std::fs;
use tempfile::TempDir;

fn setup() -> (TempDir, Project) {
    let dir = tempfile::tempdir().unwrap();
    let p = Project::create(dir.path(), "Game", &dir.path().join("types")).unwrap();
    (dir, p)
}
fn put(p: &Project, path: &str, text: &str) {
    p.write_text(path, text, None).unwrap();
}
fn get(p: &Project, path: &str) -> String {
    p.read_text(path).unwrap().0
}
#[cfg(windows)]
fn link_dir(target: &Path, link: &Path) {
    // Junctions need no privilege, unlike symlinks.
    let ok = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).args([link, target].map(|p| p.to_string_lossy().replace('/', "\\"))).output().unwrap();
    assert!(ok.status.success(), "{ok:?}");
}
#[cfg(unix)]
fn link_dir(target: &Path, link: &Path) {
    std::os::unix::fs::symlink(target, link).unwrap();
}

#[test]
fn rejects_hostile_paths() {
    let (_d, p) = setup();
    for bad in [
        "", ".", "..", "../x", "Assets/../../x", "Assets/..", "/etc/passwd", "C:/Windows", "C:x", "\\\\server\\share\\x", "//server/share", "Assets\\x", "Assets//x", "Assets/",
        "Assets/CON", "Assets/nul.txt", "Assets/com1.ts", "Assets/LPT9", "Assets/CON .txt", "Assets/x.", "Assets/x ", "Assets/a:stream", "Assets/a\0b", "Assets/a?b", ".git/hooks/pre-commit",
        ".GIT/config", ".studio/tsconfig.base.json", "Assets/.git/x", "Assets/./x",
    ] {
        assert!(matches!(p.resolve(bad), Err(ProjectError::InvalidPath(_))), "{bad:?} accepted");
        assert!(p.write_text(bad, "x", None).is_err(), "{bad:?} written");
        assert!(p.rename("Assets", bad).is_err());
        assert!(!p.exists(bad));
    }
    for good in ["Assets/a b.ts", "Assets/ünï.ts", "Assets/console.ts", "Assets/com10.ts", "Assets/.hidden", "Assets/a..b"] {
        assert!(p.resolve(good).is_ok(), "{good}");
    }
}

#[test]
fn links_cannot_escape() {
    let (d, p) = setup();
    let outside = d.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("secret.txt"), "s").unwrap();
    link_dir(&outside, &p.root().join("Assets/link"));
    assert!(matches!(p.read("Assets/link/secret.txt"), Err(ProjectError::InvalidPath(_))));
    assert!(p.write_text("Assets/link/new.txt", "x", None).is_err());
    assert!(p.create_dir("Assets/link/deep/er").is_err());
    assert!(p.trash("Assets/link/secret.txt").is_err());
    assert!(p.import_files(&[outside.join("secret.txt")], "Assets/link").is_err());
    assert!(!p.list().unwrap().iter().any(|f| f.path.contains("link")));
    // A link to a protected folder inside the project does not help either.
    link_dir(&p.root().join(".studio"), &p.root().join("Assets/inner"));
    assert!(p.read("Assets/inner/tsconfig.base.json").is_err());
    assert_eq!(fs::read_dir(&outside).unwrap().count(), 1);
}

#[test]
fn dangling_link_is_refused() {
    let (d, p) = setup();
    let gone = d.path().join("gone");
    fs::create_dir(&gone).unwrap();
    link_dir(&gone, &p.root().join("Assets/dangling"));
    fs::remove_dir(&gone).unwrap();
    assert!(p.write_text("Assets/dangling/x.txt", "x", None).is_err());
    assert!(!gone.exists());
}

#[test]
fn write_detects_conflicts() {
    let (_d, p) = setup();
    let h1 = p.write_text("Assets/n/a.txt", "one", None).unwrap();
    assert_eq!(p.read_text("Assets/n/a.txt").unwrap(), ("one".into(), h1.clone()));
    let h2 = p.write_text("Assets/n/a.txt", "two", Some(&h1)).unwrap();
    assert!(matches!(p.write_text("Assets/n/a.txt", "three", Some(&h1)), Err(ProjectError::Conflict(_))));
    assert_eq!(get(&p, "Assets/n/a.txt"), "two");
    fs::remove_file(p.root().join("Assets/n/a.txt")).unwrap();
    assert!(matches!(p.write_text("Assets/n/a.txt", "x", Some(&h2)), Err(ProjectError::Conflict(_))));
    assert!(p.write_text("Assets/n", "x", None).is_err());
    // No temp files left behind.
    assert_eq!(fs::read_dir(p.root().join("Assets/n")).unwrap().count(), 0);
}

#[test]
fn concurrent_guarded_writes_have_one_winner() {
    let (_d, p) = setup();
    let h = p.write_text("Assets/a.txt", "base", None).unwrap();
    let wins = std::thread::scope(|s| {
        let all: Vec<_> = (0..8).map(|i| { let (p, h) = (&p, &h); s.spawn(move || p.write_text("Assets/a.txt", &format!("w{i}"), Some(h)).is_ok()) }).collect();
        all.into_iter().map(|t| t.join().unwrap()).filter(|w| *w).count()
    });
    assert_eq!(wins, 1);
}

#[test]
fn text_reading() {
    let (_d, p) = setup();
    fs::write(p.root().join("Assets/bom.json"), "\u{feff}{}").unwrap();
    fs::write(p.root().join("Assets/bin.txt"), [0xff, 0xfe, 0x00]).unwrap();
    assert_eq!(get(&p, "Assets/bom.json"), "{}");
    assert!(matches!(p.read_text("Assets/bin.txt"), Err(ProjectError::InvalidInput(_))));
    assert!(matches!(p.read_text("Assets/none.txt"), Err(ProjectError::NotFound(_))));
}

#[test]
fn create_open_and_settings() {
    let (d, p) = setup();
    let types = d.path().join("types");
    let s = p.settings().unwrap();
    assert_eq!(s["name"], "Game");
    assert!(p.exists(s["startScene"].as_str().unwrap()), "start scene missing");
    let base: Value = serde_json::from_slice(&fs::read(p.root().join(".studio/tsconfig.base.json")).unwrap()).unwrap();
    assert!(base["files"][0].as_str().unwrap().ends_with("types/studio.d.ts"));
    assert!(!base["files"][0].as_str().unwrap().contains('\\'));
    assert!(p.exists("tsconfig.json"));

    // Never on top of existing content.
    fs::create_dir(d.path().join("Full")).unwrap();
    fs::write(d.path().join("Full/keep.txt"), "k").unwrap();
    assert!(Project::create(d.path(), "Full", &types).is_err());
    assert!(Project::create(d.path(), "Game", &types).is_err());
    assert_eq!(fs::read_to_string(d.path().join("Full/keep.txt")).unwrap(), "k");
    for bad in ["", "a/b", "..", "NUL", "x:y"] {
        assert!(Project::create(d.path(), bad, &types).is_err(), "{bad}");
    }
    assert!(!fs::read_dir(d.path()).unwrap().flatten().any(|e| e.file_name().to_string_lossy().starts_with(".studio-tmp-")));

    // User edits to tsconfig survive reopening; missing settings are defaulted; unknown ones kept.
    put(&p, "tsconfig.json", "{}");
    fs::write(p.root().join(SETTINGS_FILE), r#"{"formatVersion":1,"name":"N","custom":5}"#).unwrap();
    let p = Project::open(p.root(), &types).unwrap();
    assert_eq!(get(&p, "tsconfig.json"), "{}");
    let s = p.settings().unwrap();
    assert_eq!((&s["window"]["width"], &s["custom"]), (&json!(1280), &json!(5)));
    assert_eq!((&s["network"]["port"], &s["network"]["iceServers"]), (&json!(7777), &json!([])));
    let mut stun = s.clone();
    stun["network"] = json!({ "topology": "peer", "iceServers": ["stun:a:1"] });
    p.save_settings(&stun).unwrap();
    let read = p.settings().unwrap();
    assert_eq!((&read["network"]["topology"], &read["network"]["iceServers"], &read["network"]["maxPlayers"]), (&json!("peer"), &json!(["stun:a:1"]), &json!(8)));
    p.save_settings(&s).unwrap();
    assert!(p.save_settings(&json!({"formatVersion": 1})).is_err());
    let mut evil = s.clone();
    evil["startScene"] = json!("../../x.scene.json");
    assert!(p.save_settings(&evil).is_err());
    assert_eq!(p.settings().unwrap(), s);

    fs::write(p.root().join(SETTINGS_FILE), r#"{"formatVersion":2,"name":"N"}"#).unwrap();
    assert!(Project::open(p.root(), &types).is_err());
    assert!(matches!(Project::open(&d.path().join("Full"), &types), Err(ProjectError::NotFound(_))));
}

#[test]
fn listing_and_visibility() {
    let (_d, p) = setup();
    put(&p, "Assets/t/a.pbr.glsl", "");
    fs::create_dir_all(p.root().join("node_modules/x")).unwrap();
    let list = p.list().unwrap();
    let f = list.iter().find(|f| f.path == "Assets/t/a.pbr.glsl").unwrap();
    assert_eq!((f.asset_type, f.name.as_str()), (AssetType::Shader, "a.pbr.glsl"));
    assert!(f.modified > 1_600_000_000_000);
    assert!(!list.iter().any(|f| f.path.starts_with(".studio/") || f.path == ".studio" || f.path.contains("node_modules")));
    let r = p.root();
    assert_eq!(relative_visible(r, &r.join("Assets").join("x.ts")).as_deref(), Some("Assets/x.ts"));
    for hidden in [".studio/cache/x", ".git/HEAD", "Assets/.studio-tmp-abc", "node_modules/a"] {
        assert_eq!(relative_visible(r, &r.join(hidden)), None);
    }
    assert_eq!(relative_visible(r, r), None);
    assert_eq!(relative_visible(r, r.parent().unwrap()), None);
    assert_eq!(asset_type("a.d.ts", false), AssetType::Text);
    assert_eq!(asset_type("A.PNG", false), AssetType::Texture);
}

#[test]
fn root_builds_folder_is_ignored() {
    let (_d, p) = setup();
    put(&p, "Assets/a.mat.json", r##"{"color":"#ffffff"}"##);
    let copy = r#"{"m":"Assets/a.mat.json","w":"findme"}"#;
    fs::create_dir_all(p.root().join("Builds/web/game")).unwrap();
    fs::write(p.root().join("Builds/web/game/s.scene.json"), copy).unwrap();
    put(&p, "Assets/Builds/s.scene.json", copy);

    let listed: Vec<_> = p.list().unwrap().into_iter().map(|f| f.path).filter(|f| f.contains("Builds")).collect();
    assert_eq!(listed, ["Assets/Builds", "Assets/Builds/s.scene.json"]);
    let o = SearchOptions { case_sensitive: true, regex: false, whole_word: false, max_results: 9 };
    assert_eq!(p.search("findme", &o).unwrap().iter().map(|h| h.path.as_str()).collect::<Vec<_>>(), ["Assets/Builds/s.scene.json"]);
    let r = p.root();
    assert_eq!(relative_visible(r, &r.join("Builds")), None);
    assert_eq!(relative_visible(r, &r.join("Builds/web/index.html")), None);
    assert_eq!(relative_visible(r, &r.join("Assets/Builds/x")).as_deref(), Some("Assets/Builds/x"));
    assert!(p.reachable(&["Builds/web/game/s.scene.json".into()]).unwrap().is_empty());
    assert_eq!(p.reachable(&["Assets/Builds/s.scene.json".into()]).unwrap().len(), 2);

    assert_eq!(p.rename("Assets/a.mat.json", "Assets/b.mat.json").unwrap(), ["Assets/Builds/s.scene.json"]);
    assert_eq!(fs::read_to_string(r.join("Builds/web/game/s.scene.json")).unwrap(), copy);
    assert!(fs::read_to_string(r.join(".gitignore")).unwrap().lines().any(|l| l.trim_start_matches('/') == "Builds/"));
}

#[test]
fn rename_updates_references() {
    let (_d, p) = setup();
    put(&p, "Assets/r/m.mat.json", "{ \"color\": \"#fff\",   \"metallic\": 0.10, \"albedoTexture\": \"Assets/r/t.png\" }");
    put(&p, "Assets/r/s.scene.json", r#"{"a":"Assets/r/m.mat.json","b":"Assets/r/m.mat.json.bak","n":1.0}"#);
    put(&p, "Assets/r/Load.ts", "const a = 'Assets/r/m.mat.json'\n");
    let mut up = p.rename("Assets/r/m.mat.json", "Assets/new/n.mat.json").unwrap();
    up.sort();
    assert_eq!(up, ["Assets/r/Load.ts", "Assets/r/s.scene.json"]);
    assert_eq!(get(&p, "Assets/r/s.scene.json"), r#"{"a":"Assets/new/n.mat.json","b":"Assets/r/m.mat.json.bak","n":1.0}"#);
    assert_eq!(get(&p, "Assets/r/Load.ts"), "const a = 'Assets/new/n.mat.json'\n");

    // Folder move: contents and self references follow; formatting is untouched; "Assets/rx" is not "Assets/r".
    put(&p, "Assets/rx/k.mat.json", r#"{"t":"Assets/rx/q.png"}"#);
    assert_eq!(p.rename("Assets/r", "Assets/z").unwrap(), ["Assets/new/n.mat.json", "Assets/z/s.scene.json"]);
    assert!(get(&p, "Assets/new/n.mat.json").contains("\"metallic\": 0.10, \"albedoTexture\": \"Assets/z/t.png\""));
    assert_eq!(get(&p, "Assets/rx/k.mat.json"), r#"{"t":"Assets/rx/q.png"}"#);

    // The start scene setting follows too.
    let start = p.settings().unwrap()["startScene"].as_str().unwrap().to_string();
    p.rename(&start, "Assets/Start.scene.json").unwrap();
    assert_eq!(p.settings().unwrap()["startScene"], "Assets/Start.scene.json");
}

#[test]
fn rename_updates_script_imports() {
    let (_d, p) = setup();
    put(&p, "Assets/s/util.ts", "import { q } from './lib/q'\nexport const u = q\n");
    put(&p, "Assets/s/lib/q.ts", "export const q = 1\n");
    put(&p, "Assets/s/lib/index.ts", "export * from \"./q.js\"\n");
    put(&p, "Assets/s/Main.ts", "import { u } from \"./util\"\nimport * as l from './lib'\nimport x from '@studio/runtime'\nconst d = import('./util.ts')\n");
    p.rename("Assets/s/util.ts", "Assets/shared/helpers.ts").unwrap();
    assert_eq!(get(&p, "Assets/s/Main.ts"), "import { u } from \"../shared/helpers\"\nimport * as l from './lib'\nimport x from '@studio/runtime'\nconst d = import('../shared/helpers.ts')\n");
    assert_eq!(get(&p, "Assets/shared/helpers.ts"), "import { q } from '../s/lib/q'\nexport const u = q\n");
    // Moving a folder leaves imports inside it alone and fixes those that cross its edge.
    p.rename("Assets/s/lib", "Assets/lib2").unwrap();
    assert_eq!(get(&p, "Assets/lib2/index.ts"), "export * from \"./q.js\"\n");
    assert_eq!(get(&p, "Assets/shared/helpers.ts"), "import { q } from '../lib2/q'\nexport const u = q\n");
    assert!(get(&p, "Assets/s/Main.ts").contains("from '../lib2'"));
}

#[test]
fn rename_never_overwrites() {
    let (_d, p) = setup();
    put(&p, "Assets/a.txt", "a");
    put(&p, "Assets/b.txt", "b");
    p.create_dir("Assets/dir").unwrap();
    assert!(p.rename("Assets/a.txt", "Assets/b.txt").is_err());
    assert_eq!((get(&p, "Assets/a.txt"), get(&p, "Assets/b.txt")), ("a".into(), "b".into()));
    assert!(p.rename("Assets/dir", "Assets/dir/sub").is_err());
    assert!(p.rename("Assets", "Other").is_err());
    assert!(p.rename(SETTINGS_FILE, "x.json").is_err());
    assert!(matches!(p.rename("Assets/none", "Assets/c"), Err(ProjectError::NotFound(_))));
    p.rename("Assets/a.txt", "Assets/A.txt").unwrap();
    assert!(p.list().unwrap().iter().any(|f| f.path == "Assets/A.txt"));
}

#[test]
fn trash_guards() {
    let (_d, p) = setup();
    assert!(p.trash("Assets").is_err());
    assert!(p.trash(SETTINGS_FILE).is_err());
    assert!(matches!(p.trash("Assets/none"), Err(ProjectError::NotFound(_))));
}

/// Leaves an item in the real recycle bin, so it only runs on request.
#[test]
#[ignore]
fn trash_removes() {
    let (_d, p) = setup();
    put(&p, "Assets/studio-trash-test.txt", "x");
    p.trash("Assets/studio-trash-test.txt").unwrap();
    assert!(!p.exists("Assets/studio-trash-test.txt"));
}

#[test]
fn import_and_duplicate_do_not_clobber() {
    let (d, p) = setup();
    let src = d.path().join("ext");
    fs::create_dir_all(src.join("sub")).unwrap();
    fs::write(src.join("m.mat.json"), "1").unwrap();
    fs::write(src.join("sub/x.txt"), "x").unwrap();
    let one = [src.join("m.mat.json")];
    assert_eq!(p.import_files(&one, "Assets/in").unwrap(), ["Assets/in/m.mat.json"]);
    fs::write(src.join("m.mat.json"), "2").unwrap();
    assert_eq!(p.import_files(&one, "Assets/in").unwrap(), ["Assets/in/m 1.mat.json"]);
    assert_eq!(get(&p, "Assets/in/m.mat.json"), "1");
    assert_eq!(p.import_files(std::slice::from_ref(&src), "Assets").unwrap(), ["Assets/ext"]);
    assert_eq!(get(&p, "Assets/ext/sub/x.txt"), "x");
    assert!(p.import_files(&[d.path().to_path_buf()], "Assets").is_err());
    assert!(p.import_files(&[p.root().join("Assets")], "Assets/ext").is_err());
    // One bad source: nothing is copied.
    assert!(p.import_files(&[src.join("sub"), src.join("missing")], "Assets/none").is_err());
    assert!(!p.root().join("Assets/none").exists());

    assert_eq!(p.duplicate("Assets/in/m.mat.json").unwrap(), "Assets/in/m Copy.mat.json");
    assert_eq!(p.duplicate("Assets/in/m.mat.json").unwrap(), "Assets/in/m Copy 2.mat.json");
    assert_eq!(p.duplicate("Assets/ext").unwrap(), "Assets/ext Copy");
    assert!(p.exists("Assets/ext Copy/sub/x.txt"));
}

#[test]
fn search_finds() {
    let (_d, p) = setup();
    put(&p, "Assets/q.ts", "const é = 'needleX'; needlex\nneedle_y\n");
    let o = |c, r, w, m| SearchOptions { case_sensitive: c, regex: r, whole_word: w, max_results: m };
    let hits = p.search("needleX", &o(false, false, false, 100)).unwrap();
    assert_eq!(hits.iter().map(|h| (h.line, h.column, h.length)).collect::<Vec<_>>(), [(1, 12, 7), (1, 22, 7)]);
    assert_eq!(p.search("needleX", &o(true, false, false, 100)).unwrap().len(), 1);
    assert_eq!(p.search("needle", &o(false, false, true, 100)).unwrap().len(), 0);
    assert_eq!(p.search(r"needle[_x]", &o(false, true, false, 100)).unwrap().len(), 3);
    assert_eq!(p.search("needle", &o(false, false, false, 2)).unwrap().len(), 2);
    assert!(p.search("(", &o(false, true, false, 9)).is_err());
    assert!(p.search("", &o(false, true, false, 9)).unwrap().is_empty());
}

#[test]
fn thumbnails() {
    let (_d, p) = setup();
    let save = |name: &str, w, h| image::RgbImage::new(w, h).save(p.root().join("Assets").join(name)).unwrap();
    save("big.png", 400, 200);
    save("tiny.tga", 4, 4);
    let size = |b: Vec<u8>| { let i = image::load_from_memory(&b).unwrap(); (i.width(), i.height()) };
    assert_eq!(size(p.thumbnail("Assets/big.png", 100).unwrap()), (100, 50));
    assert_eq!(size(p.thumbnail("Assets/tiny.tga", 100).unwrap()), (4, 4));
    let count = || fs::read_dir(p.root().join(".studio/cache/thumbs")).unwrap().count();
    p.thumbnail("Assets/big.png", 100).unwrap();
    assert_eq!(count(), 2);
    save("big.png", 300, 300);
    assert_eq!(size(p.thumbnail("Assets/big.png", 100).unwrap()), (100, 100));
    assert_eq!(count(), 2, "stale thumbnail kept");
    put(&p, "Assets/fake.png", "not an image");
    assert!(p.thumbnail("Assets/fake.png", 64).is_err());
    assert!(p.thumbnail(SETTINGS_FILE, 64).is_err());
}

#[test]
fn reachability() {
    let (_d, p) = setup();
    put(&p, "Assets/x/s.scene.json", r#"{"m":"Assets/x/m.mat.json","p":["Assets/x/A.ts"],"g":"Assets/x/g/m.gltf","gone":"Assets/x/gone.png"}"#);
    put(&p, "Assets/x/m.mat.json", r#"{"t":"Assets/x/t.png"}"#);
    put(&p, "Assets/x/t.png", "");
    put(&p, "Assets/x/A.ts", "import './b'\nload(\"Assets/x/lv/\" + n); go('Assets/x/s.scene.json')");
    put(&p, "Assets/x/b.ts", "export {}");
    put(&p, "Assets/x/lv/1.json", "{}");
    put(&p, "Assets/x/unused.png", "");
    put(&p, "Assets/x/g/m.gltf", r#"{"buffers":[{"uri":"my%20data.bin"}],"images":[{"uri":"data:image/png;base64,AA"}]}"#);
    put(&p, "Assets/x/g/my data.bin", "");
    let got = p.reachable(&["Assets/x/s.scene.json".into(), "Assets/x/nope.json".into()]).unwrap();
    assert_eq!(got, ["Assets/x/A.ts", "Assets/x/b.ts", "Assets/x/g/m.gltf", "Assets/x/g/my data.bin", "Assets/x/lv/1.json", "Assets/x/m.mat.json", "Assets/x/s.scene.json", "Assets/x/t.png"]);
}

#[test]
fn legacy_import() {
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("old.json");
    let mesh = json!({"id":"m1","name":"Crate","type":"box","category":"mesh","visible":false,"position":{"x":1,"y":2,"z":3},"rotationDeg":{"x":0,"y":90,"z":0},"direction":{"x":1,"y":0,"z":0},
        "scale":{"x":2,"y":2,"z":2},"material":{"color":"#0ea5e9","emissive":"#082f49","metallic":0.75,"roughness":0.22,"clearCoat":0.7,"alpha":1,"texturePattern":"grid"},"scripts":["Assets/Scripts/Spin.js"]});
    let light = json!({"id":"l1","name":"Sun","type":"directionalLight","category":"light","position":{"x":0,"y":10,"z":0},"direction":{"x":0,"y":-1,"z":0},"light":{"color":"#fff7ed","intensity":1.6}});
    let mut doc = json!({
        "format":"babylon-unity-studio-project","version":"2.0",
        "projectMeta":{"name":"My: Game","camera":{"alpha":-std::f64::consts::FRAC_PI_2,"beta":std::f64::consts::FRAC_PI_2,"radius":10,"fov":0.8,"target":{"x":0,"y":1,"z":0}}},
        "scene":{"env":{"clearColor":"#112233","ambientIntensity":0.3,"envIntensity":0.8,"showGrid":true},
            "cameraEntity":{"name":"Cam","camera":{"fovDeg":60,"acesToneMapping":false,"exposure":1.3,"contrast":1.0,"bloomEnabled":false,"bloomWeight":0.1,"vignetteEnabled":true,"fxaaEnabled":false},"scripts":["Assets/Scripts/Spin.js"]},
            "entities":[light, mesh]},
        "vfs":[{"path":"Assets","type":"folder"},{"path":"Assets/Empty","type":"folder"},
            {"path":"Assets/Scripts/Spin.js","type":"file","content":"function onUpdate(t, dt) {}"},
            {"path":"Assets/Prefabs/O.prefab.json","type":"file","content":"{\"name\":\"Orb\",\"type\":\"sphere\",\"scale\":{\"x\":1.5,\"y\":1.5,\"z\":1.5},\"material\":{\"color\":\"#e2e8f0\"},\"scripts\":[]}"},
            {"path":"Assets/Materials/Broken.mat.json","type":"file","content":"{oops"},
            {"path":"Assets/Scenes/MainScene.scene.json","type":"file","content":"{\"name\":\"MainScene\"}"}]
    });
    fs::write(&src, doc.to_string()).unwrap();
    let types = d.path().join("types");
    let p = Project::import_legacy(&src, d.path(), &types).unwrap();
    assert!(p.root().ends_with("My_ Game"));
    let s = p.settings().unwrap();
    assert_eq!(s["name"], "My: Game");
    let scene: Value = serde_json::from_str(&get(&p, s["startScene"].as_str().unwrap())).unwrap();
    assert_eq!(scene["environment"]["iblIntensity"], 0.8);
    assert_eq!(scene["environment"]["fog"]["enabled"], false);
    let [cam, sun, crate_] = &scene["entities"].as_array().unwrap()[..] else { panic!() };
    // Orbit alpha=-90, beta=90 looks along +Z from z=-10.
    assert!((cam["transform"]["position"]["z"].as_f64().unwrap() + 10.0).abs() < 1e-6);
    assert!((cam["transform"]["position"]["y"].as_f64().unwrap() - 1.0).abs() < 1e-6);
    assert!(cam["transform"]["rotation"]["y"].as_f64().unwrap().abs() < 1e-6);
    let fx = &cam["components"]["camera"]["postFx"];
    assert_eq!((&fx["toneMapping"], &fx["exposure"], &fx["bloom"], &fx["fxaa"], &fx["vignette"]), (&json!("none"), &json!(1.3), &json!(false), &json!(false), &json!(true)));
    assert_eq!(cam["components"]["scripts"][0]["src"], "Assets/Scripts/Spin.js");
    assert_eq!(sun["components"]["light"]["castShadows"], true);
    assert!((sun["transform"]["rotation"]["x"].as_f64().unwrap() - 90.0).abs() < 1e-6);
    assert_eq!((&crate_["enabled"], &crate_["components"]["material"]["texturePattern"]), (&json!(false), &json!("grid")));
    let prefab: Value = serde_json::from_str(&get(&p, "Assets/Prefabs/O.prefab.json")).unwrap();
    assert_eq!(prefab["entities"][0]["components"]["mesh"]["shape"], "sphere");
    assert_eq!(prefab["entities"][0]["parent"], Value::Null);
    assert_eq!(get(&p, "Assets/Materials/Broken.mat.json"), "{oops");
    assert!(p.root().join("Assets/Empty").is_dir());

    // Importing again never touches the first project.
    assert!(Project::import_legacy(&src, d.path(), &types).unwrap().root().ends_with("My_ Game 2"));
    // Hostile paths are refused and leave nothing behind.
    let before = fs::read_dir(d.path()).unwrap().count();
    doc["vfs"] = json!([{"path":"Assets/../../evil.js","type":"file","content":"x"}]);
    fs::write(&src, doc.to_string()).unwrap();
    assert!(Project::import_legacy(&src, d.path(), &types).is_err());
    assert_eq!(fs::read_dir(d.path()).unwrap().count(), before);
    fs::write(&src, "{}").unwrap();
    assert!(Project::import_legacy(&src, d.path(), &types).is_err());
}

#[cfg(windows)]
#[test]
fn saved_files_have_plain_attributes() {
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use std::io::Write;
    const READONLY: u32 = 0x1;
    const TEMPORARY: u32 = 0x100;
    let (d, p) = setup();
    put(&p, "Assets/a.ts", "x");
    p.write_text("Assets/new.ts", "x", Some("")).unwrap();
    p.save_settings(&p.settings().unwrap()).unwrap();
    image::RgbImage::new(9, 9).save(p.root().join("Assets/t.png")).unwrap();
    p.thumbnail("Assets/t.png", 64).unwrap();
    // A source that is itself temporary and read-only.
    let src = d.path().join("dl.txt");
    fs::OpenOptions::new().write(true).create_new(true).attributes(TEMPORARY | READONLY).open(&src).unwrap().write_all(b"x").unwrap();
    assert_ne!(fs::metadata(&src).unwrap().file_attributes() & TEMPORARY, 0);
    p.import_files(&[src], "Assets").unwrap();
    p.duplicate("Assets/dl.txt").unwrap();
    let mut seen = 0;
    for e in walkdir::WalkDir::new(p.root()).into_iter().flatten().filter(|e| e.file_type().is_file()) {
        assert_eq!(fs::metadata(e.path()).unwrap().file_attributes() & (TEMPORARY | READONLY), 0, "{:?}", e.path());
        seen += 1;
    }
    assert!(seen > 8);
}

#[test]
fn renaming_outside_assets_leaves_strings_alone() {
    let (_d, p) = setup();
    p.create_dir("Player").unwrap();
    p.create_dir("name").unwrap();
    let scene = r#"{"entities":[{"name":"Player","tag":"Player"}]}"#;
    put(&p, "Assets/L.scene.json", scene);
    let before = get(&p, SETTINGS_FILE);
    assert!(p.rename("Player", "Docs").unwrap().is_empty());
    assert!(p.rename("name", "notes").unwrap().is_empty());
    assert_eq!((get(&p, "Assets/L.scene.json").as_str(), get(&p, SETTINGS_FILE)), (scene, before));
    // Keys are never references, even when they look like one.
    put(&p, "Assets/k.json", r#"{"Assets/a.png" : "Assets/a.png"}"#);
    put(&p, "Assets/a.png", "");
    p.rename("Assets/a.png", "Assets/b.png").unwrap();
    assert_eq!(get(&p, "Assets/k.json"), r#"{"Assets/a.png" : "Assets/b.png"}"#);
}

#[test]
fn build_output_anywhere_is_ignored() {
    let (_d, p) = setup();
    let r = p.root();
    put(&p, "Assets/T.png", "x");
    let text = r#"{"t":"Assets/T.png"}"#;
    let places = ["Out/web", "Assets/exported", ".studio-build-1a2b", "Assets/.studio-previous-1a2b"];
    for dir in places {
        fs::create_dir_all(r.join(dir).join("game")).unwrap();
        fs::write(r.join(dir).join("game/M.mat.json"), text).unwrap();
    }
    for dir in &places[..2] {
        fs::write(r.join(dir).join(paths::BUILD_MARKER), "{}").unwrap();
    }
    assert!(!p.list().unwrap().iter().any(|f| f.path.contains("M.mat.json") || f.path.contains(".studio-") || f.path.ends_with("exported")));
    assert!(p.search("Assets/T.png", &SearchOptions { case_sensitive: true, regex: false, whole_word: false, max_results: 9 }).unwrap().is_empty());
    assert!(p.rename("Assets/T.png", "Assets/U.png").unwrap().is_empty());
    for dir in places {
        let file = r.join(dir).join("game/M.mat.json");
        assert_eq!(fs::read_to_string(&file).unwrap(), text);
        assert_eq!(relative_visible(r, &file), None);
        assert_eq!(relative_visible(r, &r.join(dir)), None);
    }
    assert_eq!(relative_visible(r, &r.join("Out")).as_deref(), Some("Out"));
}

#[cfg(windows)]
#[test]
fn rename_names_the_file_in_the_way() {
    use std::os::windows::fs::OpenOptionsExt;
    let (_d, p) = setup();
    put(&p, "Assets/a.png", "x");
    put(&p, "Assets/locked.json", "{}");
    let lock = |share| fs::OpenOptions::new().read(true).share_mode(share).open(p.root().join("Assets/locked.json")).unwrap();
    let held = lock(0);
    let e = p.rename("Assets/a.png", "Assets/b.png").unwrap_err().to_string();
    assert!(e.contains("Assets/locked.json"), "{e}");
    assert!(p.exists("Assets/a.png"));
    drop(held);
    // Readable but not replaceable: rolled back, and named.
    put(&p, "Assets/early.json", r#"["Assets/a.png"]"#);
    put(&p, "Assets/locked.json", r#"["Assets/a.png"]"#);
    let held = lock(3);
    let e = p.rename("Assets/a.png", "Assets/b.png").unwrap_err().to_string();
    assert!(e.contains("Assets/locked.json"), "{e}");
    drop(held);
    assert!(p.exists("Assets/a.png") && !p.exists("Assets/b.png"));
    assert_eq!(get(&p, "Assets/early.json"), r#"["Assets/a.png"]"#);
}

#[cfg(windows)]
#[test]
fn rename_skips_unaddressable_names() {
    let (_d, p) = setup();
    put(&p, "Assets/a.png", "x");
    // Only the verbatim form can create a name with a trailing dot, as other tools do.
    let odd = fs::canonicalize(p.root().join("Assets")).unwrap().join("odd.json.");
    fs::write(&odd, "{}").unwrap();
    let result = p.rename("Assets/a.png", "Assets/b.png");
    fs::remove_file(&odd).unwrap();
    result.unwrap();
}

#[test]
fn non_canonical_parent() {
    let d = tempfile::tempdir().unwrap();
    let (real, types) = (d.path().join("Parent"), d.path().join("types"));
    fs::create_dir(&real).unwrap();
    link_dir(&real, &d.path().join("jn"));
    let src = d.path().join("l.json");
    fs::write(&src, r#"{"format":"babylon-unity-studio-project","projectMeta":{"name":"X"},"scene":{},"vfs":[{"type":"file","path":"Assets/a.js","content":"1"}]}"#).unwrap();
    let mut parents = vec![d.path().join("jn")];
    if cfg!(windows) {
        parents.push(d.path().join("parent"));
    }
    for (i, parent) in parents.iter().enumerate() {
        let p = Project::import_legacy(&src, parent, &types).unwrap();
        assert_eq!(p.root().parent(), Some(paths::canonical(&real).unwrap().as_path()));
        Project::create(parent, &format!("New{i}"), &types).unwrap();
    }
}

#[cfg(windows)]
#[test]
fn short_names_do_not_reach_protected_files() {
    let (_d, p) = setup();
    fs::create_dir_all(p.root().join("Assets/lib/.git")).unwrap();
    // Short names can be switched off per volume; then there is nothing to get around.
    if !p.root().join("Assets/lib/GIT~1").exists() {
        eprintln!("8.3 names are disabled here; not tested");
        return;
    }
    assert!(matches!(p.write_text("Assets/lib/GIT~1/hooks/post-checkout", "evil", None), Err(ProjectError::InvalidPath(_))));
    assert!(p.create_dir("Assets/lib/GIT~1/hooks").is_err());
    assert!(!p.root().join("Assets/lib/.git/hooks").exists());
    assert!(p.root().join("PROJEC~1.JSO").exists());
    assert!(p.rename("PROJEC~1.JSO", "x.json").is_err());
    assert!(p.exists(SETTINGS_FILE));
}

#[test]
fn reachable_reads_any_bytes() {
    let (_d, p) = setup();
    let root = p.root().join("Assets");
    put(&p, "Assets/s.scene.json", r#"{"a":["Assets/n.csv","Assets/big.gltf","Assets/l.json"]}"#);
    fs::write(root.join("n.csv"), b"caf\xe9").unwrap();
    fs::write(root.join("l.json"), b"{\"t\":\"caf\xe9\",\"u\":\"Assets/t.png\"}").unwrap();
    put(&p, "Assets/t.png", "");
    put(&p, "Assets/b.bin", "");
    fs::write(root.join("big.gltf"), format!(r#"{{"buffers":[{{"uri":"data:;base64,{}"}},{{"uri":"b.bin"}}]}}"#, "A".repeat(33 << 20))).unwrap();
    let got = p.reachable(&["Assets/s.scene.json".into()]).unwrap();
    assert_eq!(got, ["Assets/b.bin", "Assets/big.gltf", "Assets/l.json", "Assets/n.csv", "Assets/s.scene.json", "Assets/t.png"]);
}

#[test]
fn write_new_never_overwrites() {
    let (_d, p) = setup();
    let new = |path: &str, text: &str| p.write_text(path, text, Some(""));
    let hash = new("Assets/n/Level.scene.json", "one").unwrap();
    assert_eq!(p.read_text("Assets/n/Level.scene.json").unwrap(), ("one".into(), hash));
    assert!(matches!(new("Assets/n/Level.scene.json", "two"), Err(ProjectError::Conflict(_))));
    if p.exists("Assets/n/LEVEL.scene.json") {
        assert!(matches!(new("Assets/n/LEVEL.scene.json", "two"), Err(ProjectError::Conflict(_))));
    }
    p.create_dir("Assets/n/dir").unwrap();
    assert!(matches!(new("Assets/n/dir", "two"), Err(ProjectError::Conflict(_))));
    assert_eq!(get(&p, "Assets/n/Level.scene.json"), "one");
    assert_eq!(fs::read_dir(p.root().join("Assets/n")).unwrap().count(), 2, "temp file left behind");

    let wins = std::thread::scope(|s| {
        let all: Vec<_> = (0..8).map(|i| { let new = &new; s.spawn(move || new("Assets/race.txt", &format!("w{i}")).is_ok()) }).collect();
        all.into_iter().map(|t| t.join().unwrap()).filter(|w| *w).count()
    });
    assert_eq!(wins, 1);
}

#[test]
fn quotes_in_new_names_keep_scripts_valid() {
    let (_d, p) = setup();
    let original = "import { u } from './util'\nconst a = 'Assets/q/util.ts', b = `Assets/q/util.ts`, c = \"Assets/q/util.ts\"\n";
    put(&p, "Assets/q/util.ts", "export const u = 1\n");
    put(&p, "Assets/q/Main.ts", original);
    let back = original.replace('\'', "\"");

    p.rename("Assets/q/util.ts", "Assets/q/it's.ts").unwrap();
    assert_eq!(get(&p, "Assets/q/Main.ts"), "import { u } from \"./it's\"\nconst a = \"Assets/q/it's.ts\", b = `Assets/q/it's.ts`, c = \"Assets/q/it's.ts\"\n");
    assert!(p.reachable(&["Assets/q/Main.ts".into()]).unwrap().contains(&"Assets/q/it's.ts".to_string()));
    p.rename("Assets/q/it's.ts", "Assets/q/util.ts").unwrap();
    assert_eq!(get(&p, "Assets/q/Main.ts"), back);

    // Folder, seen from outside it.
    put(&p, "Assets/Out.ts", "import './q/util'\nimport '../Assets/q/Main'\n");
    p.rename("Assets/q", "Assets/Tom's").unwrap();
    assert_eq!(get(&p, "Assets/Out.ts"), "import \"./Tom's/util\"\nimport \"./Tom's/Main\"\n");
    p.rename("Assets/Tom's", "Assets/q").unwrap();
    assert_eq!(get(&p, "Assets/Out.ts"), "import \"./q/util\"\nimport \"./q/Main\"\n");

    // Template literals would also interpolate.
    p.rename("Assets/q/util.ts", "Assets/q/`${x}.ts").unwrap();
    assert!(get(&p, "Assets/q/Main.ts").contains("b = \"Assets/q/`${x}.ts\""));
    p.rename("Assets/q/`${x}.ts", "Assets/q/util.ts").unwrap();
    assert_eq!(get(&p, "Assets/q/Main.ts"), back.replace('`', "\""));

    // Escapes written by hand are understood.
    put(&p, "Assets/e's.ts", "");
    put(&p, "Assets/E.ts", r"import './e\'s'; load('Assets/e\'s.ts')");
    assert_eq!(p.reachable(&["Assets/E.ts".into()]).unwrap().len(), 2);
    p.rename("Assets/e's.ts", "Assets/f.ts").unwrap();
    assert_eq!(get(&p, "Assets/E.ts"), "import './f'; load('Assets/f.ts')");
}

#[test]
fn move_refuses_to_replace() {
    let d = tempfile::tempdir().unwrap();
    let at = |n: &str| d.path().join(n);
    for n in ["a", "b"] {
        fs::write(at(n), n).unwrap();
        fs::create_dir(at(&format!("dir_{n}"))).unwrap();
    }
    for (from, to) in [("a", "b"), ("dir_a", "dir_b"), ("a", "dir_b"), ("dir_a", "b")] {
        assert_eq!(files::move_new(&at(from), &at(to)).unwrap_err().kind(), std::io::ErrorKind::AlreadyExists, "{from} -> {to}");
    }
    assert_eq!((fs::read(at("a")).unwrap(), fs::read(at("b")).unwrap()), (b"a".to_vec(), b"b".to_vec()));
    // Longer than MAX_PATH.
    let deep = (0..6).fold(at("deep"), |p, _| p.join("x".repeat(50)));
    fs::create_dir_all(&deep).unwrap();
    files::move_new(&at("a"), &deep.join("a")).unwrap();
    files::move_new(&at("dir_a"), &at("dir_c")).unwrap();
    assert!(at("dir_c").is_dir() && !at("a").exists());
}

#[test]
fn rename_does_not_destroy_a_file_created_meanwhile() {
    let (_d, p) = setup();
    for i in 0..300 {
        put(&p, &format!("Assets/s/{i}.ts"), "export const x = 'Assets/from0.txt'\n");
    }
    let mut both = 0;
    for round in 0..12u64 {
        let (from, to) = (format!("Assets/from{round}.txt"), format!("Assets/to{round}.txt"));
        put(&p, &from, "moved");
        let (renamed, written) = std::thread::scope(|s| {
            let r = s.spawn(|| p.rename(&from, &to).is_ok());
            std::thread::sleep(std::time::Duration::from_millis(round * 4));
            let w = p.write_text(&to, "USER WORK", Some("")).is_ok();
            (r.join().unwrap(), w)
        });
        both += u32::from(renamed && written);
        assert_eq!(get(&p, &to), if written { "USER WORK" } else { "moved" });
        assert_eq!(p.exists(&from), !renamed);
    }
    assert_eq!(both, 0);
}

#[test]
fn simultaneous_copies_all_survive() {
    let (d, p) = setup();
    p.create_dir("Assets/tree").unwrap();
    put(&p, "Assets/tree/a/x.txt", "x");
    let sources: Vec<_> = (0..4).map(|i| { let dir = d.path().join(format!("src{i}")); fs::create_dir(&dir).unwrap(); fs::write(dir.join("a.bin"), i.to_string()).unwrap(); dir.join("a.bin") }).collect();
    for round in 0..15 {
        let dest = format!("Assets/i{round}");
        let gate = std::sync::Barrier::new(8);
        let (files, trees) = std::thread::scope(|s| {
            let f: Vec<_> = sources.iter().map(|src| s.spawn(|| { gate.wait(); p.import_files(std::slice::from_ref(src), &dest).unwrap().remove(0) })).collect();
            let t: Vec<_> = (0..4).map(|_| s.spawn(|| { gate.wait(); p.duplicate("Assets/tree").unwrap() })).collect();
            (f.into_iter().map(|t| t.join().unwrap()).collect::<Vec<_>>(), t.into_iter().map(|t| t.join().unwrap()).collect::<Vec<_>>())
        });
        for (i, f) in files.iter().enumerate() {
            assert_eq!(get_bytes(&p, f), i.to_string().into_bytes(), "{f}");
        }
        assert_eq!(files.iter().chain(&trees).collect::<std::collections::HashSet<_>>().len(), 8);
        for t in &trees {
            assert_eq!(get(&p, &format!("{t}/a/x.txt")), "x");
        }
    }
    let leftovers = walkdir::WalkDir::new(p.root()).into_iter().flatten().filter(|e| e.file_name().to_string_lossy().starts_with(paths::TEMP_PREFIX)).count();
    assert_eq!(leftovers, 0);
}
fn get_bytes(p: &Project, path: &str) -> Vec<u8> {
    p.read(path).unwrap()
}

#[test]
fn legacy_scene_import() {
    let (_d, p) = setup();
    let scene = json!({
        "env": {"clearColor":"#112233","ambientIntensity":0.3,"envIntensity":0.8,"showGrid":true},
        "cameraEntity": {"position":{"x":1,"y":2,"z":-3},"rotationDeg":{"x":10,"y":20,"z":0},"camera":{"fovDeg":60}},
        "entities": [{"id":"m","name":"Orb","type":"sphere","category":"mesh","position":{"x":0,"y":1,"z":0},"material":{"color":"#e2e8f0"}}]
    })
    .to_string();
    assert_eq!(p.import_legacy_scene("My: Level.scene.json", &scene).unwrap(), "Assets/Scenes/My_ Level.scene.json");
    let first = get(&p, "Assets/Scenes/My_ Level.scene.json");
    let doc: Value = serde_json::from_str(&first).unwrap();
    assert_eq!((&doc["formatVersion"], &doc["name"], &doc["environment"]["clearColor"]), (&json!(1), &json!("My_ Level"), &json!("#112233")));
    assert_eq!(doc["entities"][0]["transform"]["position"], json!({"x":1.0,"y":2.0,"z":-3.0}));
    assert_eq!(doc["entities"][0]["components"]["camera"]["fovDeg"], 60.0);
    assert_eq!(doc["entities"][1]["components"]["mesh"]["shape"], "sphere");

    assert_eq!(p.import_legacy_scene("My: Level", &scene).unwrap(), "Assets/Scenes/My_ Level 2.scene.json");
    assert_eq!(get(&p, "Assets/Scenes/My_ Level.scene.json"), first);
    for odd in ["", "..", "../../x", "NUL", ".json", "é.json"] {
        let path = p.import_legacy_scene(odd, &scene).unwrap();
        assert!(path.starts_with("Assets/Scenes/") && path.matches('/').count() == 2 && p.exists(&path), "{odd}: {path}");
    }
    for bad in ["{", "[]", "{}", r#"{"formatVersion":1,"entities":[]}"#, r#"{"format":"babylon-unity-studio-project","entities":[]}"#] {
        assert!(matches!(p.import_legacy_scene("x", bad), Err(ProjectError::InvalidInput(_))), "{bad}");
    }
}

#[test]
fn legacy_project_from_text() {
    let d = tempfile::tempdir().unwrap();
    let text = "\u{feff}{\"format\":\"babylon-unity-studio-project\",\"projectMeta\":{\"name\":\"T\"},\"scene\":{},\"vfs\":[]}";
    let p = Project::import_legacy_text(text, d.path(), &d.path().join("types")).unwrap();
    assert!(p.root().ends_with("T") && p.exists("Assets/Scenes/MainScene.scene.json"));
    assert!(Project::import_legacy_text("nope", d.path(), &d.path().join("types")).is_err());
}
