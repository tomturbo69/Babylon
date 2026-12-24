use super::*;

const PATH: &str = "Assets/Scripts/Main.ts";
const FILES: &[&str] = &["Assets/Scripts/util.ts", "Assets/Scripts/old.js", "Assets/Scripts/both.ts", "Assets/Scripts/both.js", "Assets/Scripts/lib/index.ts", "Assets/Shared/math #1.ts", "Assets/data.json", "root.ts"];
fn exists(p: &str) -> bool { FILES.contains(&p) }
fn compile_at(path: &str, src: &str, options: ScriptOptions) -> Result<CompiledScript, Vec<Diagnostic>> { compile_script(path, src, &exists, options) }
fn compile(src: &str) -> CompiledScript { compile_at(PATH, src, ScriptOptions::default()).unwrap_or_else(|e| panic!("{e:#?}")) }
fn errors(src: &str) -> Vec<Diagnostic> { compile_at(PATH, src, ScriptOptions::default()).expect_err("should fail") }
fn line_of(code: &str, needle: &str) -> usize { code.lines().position(|l| l.contains(needle)).unwrap_or_else(|| panic!("{needle} not in\n{code}")) + 1 }
fn assert_parses(code: &str) {
    let a = Allocator::default();
    let r = Parser::new(&a, code, SourceType::mjs()).parse();
    assert!(r.diagnostics.is_empty(), "{:?}\n{code}", r.diagnostics);
}
/// Every `MARKn` identifier-ish string must be on the same line in both.
fn assert_lines_kept(src: &str, code: &str) {
    assert_parses(code);
    for (i, line) in src.lines().enumerate() {
        if let Some(at) = line.find("MARK") {
            let mark: String = line[at..].chars().take_while(|c| c.is_alphanumeric()).collect();
            assert_eq!(line_of(code, &mark), i + 1, "{mark} moved in\n{code}");
        }
    }
}

#[test]
fn strips_types_and_keeps_lines() {
    let src = r#"// header comment
import { Behaviour, type Entity } from "@studio/runtime";
import type { Mesh } from "@babylonjs/core";

/** Docs that are removed. */
interface Foo {
  a: number;
}

enum Mode { A, B = 5 }

export default class Main extends Behaviour {
  speed: number = 1; // trailing

  light!: Mesh;
  private list = [
    1,
    2,
  ];

  onStart(): void {
    const o = {
      a: 1,
      b: "MARK1",
    };

    if (o.a) return this.log("MARK2");
    this.log(`multi
line ${o.a}

template`); this.log("MARK3");
  }

  onUpdate(dt: number) {
    try { throw new Error("MARK4" as string); }
    catch (e) {
      // comment
      this.log(String(e)); }
    finally { this.log("MARK5"); }
  }
}
"#;
    let out = compile(src);
    assert_lines_kept(src, &out.code);
    assert!(out.code.starts_with("const { Behaviour } = globalThis.__STUDIO__.runtime;"));
    assert!(!out.code.contains("interface") && !out.code.contains("import") && !out.code.contains("Mesh"));
    assert!(!out.code.contains("light"), "type-only field must not overwrite the base class");
    assert!(out.code.contains("multi\nline ${o.a}\n\ntemplate"));
    assert_eq!(out.babylon_names, Some(vec![]));
    assert!(out.imports.is_empty());
}

#[test]
fn lines_survive_statements_the_printer_expands_or_shrinks() {
    let src = "const a = { x: 1, y: { z: [1, 2, 3] } }; const b = [() => { return 1; }, () => { return 2; }];\nconsole.log('MARK1', a, b);\n\n\nfunction f(\n  a,\n  b,\n) { return a + b; }\nlet s = `x\n${f(1, 2)}\n  y`;\nconsole.log('MARK2', s); switch (a.x) { case 1: console.log(1); break; default: console.log(2); }\nconsole.log('MARK3');\nfor (;;) { break; } console.log('MARK4');\n";
    assert_lines_kept(src, &compile(src).code);
    let crlf = src.replace('\n', "\r\n");
    assert_lines_kept(&crlf, &compile(&crlf).code);
}

#[test]
fn host_import_forms() {
    let out = compile("import B, { Vector3, Color3 as C } from '@babylonjs/core/Maths/math.vector';\nimport * as S from \"@studio/runtime\";\nimport '@babylonjs/core/Helpers/sceneHelpers';\nconsole.log(B, Vector3, C, S);\n");
    let first = out.code.lines().next().unwrap();
    assert!(first.contains("const B = globalThis.__STUDIO__.babylon;"), "{first}");
    assert!(first.contains("const { Vector3, \"Color3\": C } = globalThis.__STUDIO__.babylon;"), "{first}");
    assert!(first.contains("const S = globalThis.__STUDIO__.runtime;"), "{first}");
    assert!(!out.code.contains("import"));
    assert_eq!(line_of(&out.code, "console.log"), 4);
    assert_eq!(out.babylon_names, None);
    assert_parses(&out.code);
}

#[test]
fn babylon_names_are_sorted_unique_and_skip_types() {
    let out = compile("import { Vector3, Mesh, Color3 as C, type Scene } from '@babylonjs/core';\nimport { Vector3 as V } from 'babylonjs';\nlet m: Mesh | null = null;\nconsole.log(new Vector3(), new V(), C, m);");
    assert_eq!(out.babylon_names, Some(vec!["Color3".into(), "Vector3".into()]));
}

#[test]
fn late_imports_are_initialised_first() {
    let out = compile("class A extends Behaviour {}\nimport { Behaviour } from '@studio/runtime';\nconsole.log(A);");
    assert!(out.code.find("const { Behaviour }").unwrap() < out.code.find("class A").unwrap());
}

#[test]
fn global_babylon_namespace_is_provided() {
    let out = compile("export const v = new BABYLON.Vector3();");
    assert!(out.code.starts_with("const BABYLON = globalThis.__STUDIO__.babylon;"));
    assert_eq!(out.babylon_names, None);
    let types_only = compile("export function f(v: BABYLON.Vector3) { return v; }");
    assert_eq!(types_only.babylon_names, Some(vec![]));
    assert!(!types_only.code.contains("BABYLON"));
}

#[test]
fn relative_imports_resolve() {
    let out = compile("import { a } from './util';\nimport { b } from './old.js';\nimport { c } from './both';\nimport d from './lib';\nimport { e } from '../Shared/math #1';\nimport { f } from '../../root';\nimport './util.ts';\nexport { g } from './util';\nexport * from './old';\nconsole.log(a, b, c, d, e, f);");
    for specifier in ["\"./util.ts\"", "\"./old.js\"", "\"./both.ts\"", "\"./lib/index.ts\"", "\"../Shared/math%20%231.ts\"", "\"../../root.ts\""] {
        assert!(out.code.contains(specifier), "{specifier}\n{}", out.code);
    }
    assert_eq!(out.imports, ["Assets/Scripts/util.ts", "Assets/Scripts/old.js", "Assets/Scripts/both.ts", "Assets/Scripts/lib/index.ts", "Assets/Shared/math #1.ts", "root.ts"]);
    assert_parses(&out.code);
}

#[test]
fn js_extension_can_mean_ts() { assert_eq!(compile("import { a } from './util.js'; a();").imports, ["Assets/Scripts/util.ts"]); }

#[test]
fn dynamic_imports() {
    let out = compile("const m = await import('./util');\nconst b = await import('@babylonjs/core');\nconst name = './x'; import(name);\nconsole.log(m, b);");
    assert!(out.code.contains("import(\"./util.ts\")"));
    assert!(out.code.contains("await Promise.resolve(globalThis.__STUDIO__.babylon)"));
    assert_eq!(out.babylon_names, None);
    assert_eq!(out.imports, ["Assets/Scripts/util.ts"]);
}

#[test]
fn import_errors_point_at_the_specifier() {
    let found = errors("\nimport { a } from './nope';\nimport x from 'lodash';\nimport d from '../data.json';\nimport o from '../../../out';\nconsole.log(a, x, d, o);\n");
    assert_eq!(found.iter().map(|d| (d.line, d.column)).collect::<Vec<_>>(), [(2, 19), (3, 15), (4, 15), (5, 15)]);
    assert!(found[0].message.contains("Cannot find module"));
    assert!(found[1].message.contains("Cannot import \"lodash\""));
    assert!(found[2].message.contains("not a script"));
    assert!(found[3].message.contains("outside the project"));
}

#[test]
fn unresolved_type_only_import_is_fine() { compile("import type { A } from './types';\nimport { B } from 'pkg';\nexport const f = (a: A, b: B) => [a, b];"); }

#[test]
fn unsupported_syntax_is_reported() {
    assert!(errors("export { Mesh } from '@babylonjs/core';")[0].message.contains("re-export"));
    assert!(errors("export * from '@studio/runtime';")[0].message.contains("re-export"));
    let decorated = errors("class A {\n  @prop x = 1;\n}");
    assert!(decorated[0].message.contains("Decorators"));
    assert_eq!((decorated[0].line, decorated[0].column), (2, 3));
    assert!(errors("import x = require('fs'); x;")[0].message.contains("require"));
    assert!(errors("const a = 1; export = a;")[0].message.contains("export ="));
}

#[test]
fn syntax_errors_have_positions() {
    let d = &errors("const a = 1;\nlet é = \"😀\"; let = ;\n")[0];
    assert_eq!((d.path.as_str(), d.line, d.severity.clone()), (PATH, 2, Severity::Error));
    // `😀` is two UTF-16 units; a byte count would give 24 or more.
    assert!((15..=21).contains(&d.column), "{d:?}");
    assert_eq!(errors("let a = 1;\nlet a = 2;")[0].line, 1);
    assert_eq!(errors("function f() {\n  return (1;\n}")[0].line, 2);
}

#[test]
fn non_ascii_source() {
    let src = "import { Behaviour } from '@studio/runtime';\nconst größe = '日本語 😀';\nexport default class Übung extends Behaviour {\n  onStart() { this.log(größe + 'MARK1'); }\n}\n";
    let out = compile(src);
    assert!(out.code.contains("日本語 😀"));
    assert_lines_kept(src, &out.code);
    compile(&format!("\u{feff}{src}"));
}

fn decode(code: &str) -> Value {
    use std::io::Read;
    let encoded = code.trim_end().rsplit_once("base64,").expect("inline map").1;
    let (mut bits, mut count, mut bytes) = (0u32, 0, vec![]);
    for c in encoded.bytes().filter(|c| *c != b'=') {
        let v = match c { b'A'..=b'Z' => c - b'A', b'a'..=b'z' => c - b'a' + 26, b'0'..=b'9' => c - b'0' + 52, b'+' => 62, _ => 63 };
        bits = bits << 6 | v as u32; count += 6;
        if count >= 8 { count -= 8; bytes.push((bits >> count) as u8); bits &= (1 << count) - 1; }
    }
    let mut text = String::new();
    bytes.as_slice().read_to_string(&mut text).unwrap();
    serde_json::from_str(&text).unwrap()
}
/// Original (1-based line, text at the mapped column) of `needle` in generated code.
fn origin(code: &str, src: &str, needle: &str) -> (u32, String) {
    let json = decode(code).to_string();
    let map = SourceMap::from_json_string(&json).unwrap();
    assert_eq!(map.get_source(0), Some(PATH));
    assert_eq!(map.get_source_content(0), Some(src));
    let lines = Lines::new(code);
    let (line, column) = lines.position(code.find(needle).unwrap());
    let table = map.generate_lookup_table();
    let token = map.lookup_token(&table, line, column).unwrap_or_else(|| panic!("no token at {line}:{column} in {:?}\n{code}", map.get_tokens().map(|t| (t.get_dst_line(), t.get_dst_col(), t.get_src_line(), t.get_src_col())).collect::<Vec<_>>()));
    let source = Lines::new(src);
    (token.get_src_line() + 1, src[source.offset(token.get_src_line(), token.get_src_col())..].chars().take(needle.len() + 2).collect())
}

#[test]
fn source_maps_plain_and_minified() {
    let src = "import { Behaviour } from '@studio/runtime';\n\n// é\nexport default class Main extends Behaviour {\n  onStart() {\n    const é = '😀'; this.log(é, \"needle\");\n  }\n}\n";
    for minify in [false, true] {
        let out = compile_at(PATH, src, ScriptOptions { minify, source_map: true }).unwrap();
        assert_eq!(origin(&out.code, src, "needle"), (6, "\"needle\"".into()), "minify={minify}\n{}", out.code);
    }
}

#[test]
fn minify_shrinks_and_keeps_names() {
    let src = "import { Behaviour } from '@studio/runtime';\nimport { helper } from './util';\nexport default class Spinner extends Behaviour {\n  speed = 1;\n  onUpdate(deltaTime: number) {\n    const amount = deltaTime * this.speed;\n    this.node.rotation.y += helper(amount) + amount;\n  }\n}\n";
    let small = compile_at(PATH, src, ScriptOptions { minify: true, source_map: false }).unwrap();
    assert!(small.code.len() < compile(src).code.len());
    assert!(small.code.contains("class Spinner") && small.code.contains("onUpdate") && !small.code.contains("deltaTime"), "{}", small.code);
    assert!(small.code.contains("./util.ts") && small.code.contains("__STUDIO__.runtime"));
    assert_parses(&small.code);
}

const LEGACY: [(&str, &str); 4] = [
    ("SpinFloat", include_str!("testdata/SpinFloat.js")), ("PulseGlow", include_str!("testdata/PulseGlow.js")),
    ("SunCycle", include_str!("testdata/SunCycle.js")), ("CameraOrbitFX", include_str!("testdata/CameraOrbitFX.js")),
];

#[test]
fn template_scripts_are_wrapped() {
    for (name, src) in LEGACY {
        let path = format!("Assets/Scripts/{name}.js");
        for minify in [false, true] {
            let out = compile_at(&path, src, ScriptOptions { minify, source_map: false }).unwrap();
            assert_parses(&out.code);
            assert!(out.code.starts_with("export default function __legacy(") && out.code.contains("onUpdate"), "{}", out.code);
            assert_eq!(out.babylon_names, None);
        }
        let plain = compile_at(&path, src, ScriptOptions::default()).unwrap().code;
        assert_eq!(line_of(&plain, "function onUpdate"), line_of(src, "function onUpdate"));
        let info = script_info(&path, src).unwrap();
        assert_eq!(info, json!({ "className": name, "kind": "legacy", "fields": [] }));
    }
}

#[test]
fn legacy_needs_plain_js_with_hooks() {
    let kind = |path: &str, src: &str| script_info(path, src).unwrap()["kind"].clone();
    assert_eq!(kind("a.js", "const onUpdate = () => {};"), "legacy");
    assert_eq!(kind("a.js", "export function onUpdate() {}"), "module");
    assert_eq!(kind("a.ts", "function onUpdate() {}"), "module");
    assert_eq!(kind("a.js", "function helper() {}"), "module");
    let bad = compile_at("a.js", "function onStart() {}\nlet a; let a;", ScriptOptions::default()).unwrap_err();
    assert_eq!(bad[0].line, 2);
}

#[test]
fn fields() {
    let src = r##"
import { Behaviour } from "@studio/runtime";
export default class Player extends Behaviour {
  /** Metres per second. @range 0 20 0.5 */
  maxSpeed = 5;
  /**
   * How far it falls.
   * Per second squared.
   * @range -50 0
   * @label Gravity (Y)
   */
  gravity: number = -9.81;
  title = "Hero";
  plain = `text`;
  tint = "#ff8800";
  /** @color */ named = "red";
  /** @asset */
  prefab = "";
  sound = "Assets/Audio/jump.wav";
  active = true;
  offset = { x: 0, y: 1.5, z: -2 };
  target = new Vector3(1, -2);
  target2 = new BABYLON.Vector3(1, 2, 3) as any;
  // not JSDoc
  HUDScale2D = 1;
  _hidden = 1;
  #secret = 1;
  private a = 1;
  protected b = 1;
  static c = 1;
  readonly d = 1;
  declare e: number;
  f: number;
  computed = Math.random();
  list = [1, 2];
  partial = { x: 1, y: 2 };
  onStart() {}
}
"##;
    let info = script_info(PATH, src).unwrap();
    assert_eq!((info["className"].as_str(), info["kind"].as_str()), (Some("Player"), Some("behaviour")));
    assert_eq!(info["fields"], json!([
        { "name": "maxSpeed", "type": "number", "default": 5, "label": "Max Speed", "tooltip": "Metres per second.", "min": 0, "max": 20, "step": 0.5 },
        { "name": "gravity", "type": "number", "default": -9.81, "label": "Gravity (Y)", "tooltip": "How far it falls. Per second squared.", "min": -50, "max": 0 },
        { "name": "title", "type": "string", "default": "Hero", "label": "Title" },
        { "name": "plain", "type": "string", "default": "text", "label": "Plain" },
        { "name": "tint", "type": "color", "default": "#ff8800", "label": "Tint" },
        { "name": "named", "type": "color", "default": "red", "label": "Named" },
        { "name": "prefab", "type": "asset", "default": "", "label": "Prefab" },
        { "name": "sound", "type": "asset", "default": "Assets/Audio/jump.wav", "label": "Sound" },
        { "name": "active", "type": "boolean", "default": true, "label": "Active" },
        { "name": "offset", "type": "vec3", "default": { "x": 0, "y": 1.5, "z": -2 }, "label": "Offset" },
        { "name": "target", "type": "vec3", "default": { "x": 1, "y": -2, "z": 0 }, "label": "Target" },
        { "name": "target2", "type": "vec3", "default": { "x": 1, "y": 2, "z": 3 }, "label": "Target 2" },
        { "name": "HUDScale2D", "type": "number", "default": 1, "label": "HUD Scale 2D" },
    ]));
}

#[test]
fn class_forms() {
    let name = |src: &str| { let i = script_info(PATH, src).unwrap(); (i["className"].as_str().unwrap().to_string(), i["kind"].as_str().unwrap().to_string()) };
    assert_eq!(name("class A extends Behaviour { x = 1 }\nexport default A;"), ("A".into(), "behaviour".into()));
    assert_eq!(name("export class A extends Base {}\nexport { A as default };"), ("A".into(), "behaviour".into()));
    assert_eq!(name("export default class extends Behaviour {}"), ("Main".into(), "behaviour".into()));
    assert_eq!(name("export default class Plain {}"), ("Plain".into(), "module".into()));
    assert_eq!(name("export const a = 1;"), ("Main".into(), "module".into()));
    assert!(script_info(PATH, "export default class {").is_err());
}

#[test]
fn empty_and_comment_only_files() { for src in ["", "\n\n", "// nothing\n", "interface A {}"] { assert_parses(&compile(src).code); } }
