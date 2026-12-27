# Architecture

Tauri 2 desktop editor. Rust owns files, compilation, the language server, search, thumbnails, builds and network.
Vue 3 owns the UI. Babylon.js 9 (WebGL2) renders. One runtime package is shared by the editor viewport and shipped games,
so what plays in the editor is what ships.

```
crates/studio-compile   TS/JS -> ES module, script field analysis, *.pbr.glsl compiler (pure functions, no I/O)
crates/studio-project   Project: sandboxed file ops, settings, starter project, legacy import, references, search, thumbnails
crates/studio-pak       Pak archive: writer, reader, append to / find in an executable
crates/studio-build     Export pipeline: web folder, standalone executable and dedicated server
crates/studio-player    Small wry/tao window that serves an embedded pak (no Tauri, no editor code); command line and relay for playing together
crates/studio-relay     Relay for network games: library and small server, the Rust twin of packages/runtime/src/net/relay.ts
src-tauri               Commands, project:// protocol, watcher, LSP broker, preview server, AI, credential store
packages/runtime        @studio/runtime: World, materials, shaders, physics, input, audio, Behaviour, networking
player                  Vite entry that turns the runtime into the web player ("lean" and "full" variants)
server                  Dedicated server for Node.js: runs a build without a screen, or only the relay
starter                 Starter project content, embedded into studio-project
src                     Editor UI
```

## Conventions
- Project paths: relative to project root, forward slashes, e.g. `Assets/Scripts/Spin.ts`. Never absolute, never `..`.
- Asset type by suffix: `.ts/.js` script; `.pbr.glsl` shader; `.mat.json`; `.prefab.json`; `.scene.json`; `.tex.json` procedural
  texture (`{pattern, primary, secondary}`); png/jpg/jpeg/webp/bmp/tga/gif texture; glb/gltf model; mp3/ogg/wav audio; env/hdr environment.
- Project root contains `project.studio.json` (ProjectSettings), `Assets/`, `tsconfig.json` (extends `.studio/tsconfig.base.json`),
  `.gitignore`, and generated, ignorable `.studio/`.
- Data model: `packages/runtime/src/types.ts`. Editor <-> Rust commands: `src/lib/backend.ts`. These two files are the contract; Rust
  serde types use camelCase to match them exactly. Change them only when unavoidable, and update both sides.

## project:// protocol
Origin is `http://project.localhost/` on Windows/Android, `project://localhost/` elsewhere (`ProjectInfo.assetOrigin`).
All responses carry `Access-Control-Allow-Origin: *`, correct MIME types and `Cache-Control: no-store`; ranges are supported.
- `/asset/<rev>/<path>`  the *compiled* asset: scripts -> JS module, `.pbr.glsl` -> CompiledShader JSON, everything else raw.
  `<rev>` is any opaque token; changing it defeats the browser's module cache for a script and its relative imports.
- `/thumb/<size>/<path>?v=<modified>`  PNG thumbnail of an image.
Compile failure -> HTTP 422 with a JSON `Diagnostic[]`.
A build uses the same relative layout: `game/<path>` holds the same compiled bytes, so the runtime only changes its base URL.
One exception: in a build, `X.ts` is published as `X.ts.js` (static hosts serve `.ts` as MPEG video, which browsers refuse to run as a
module). Relative imports are already rewritten; the player's `AssetSource` must append `.js` to paths ending in `.ts`. `.js` scripts keep their name.

## Scripts
Modules default-export `class X extends Behaviour`. The Rust compiler strips types, resolves relative imports to a real file name
(`./util` -> `./util.ts`), and replaces bare imports with reads from a host global, preserving line numbers:
- `@studio/runtime` -> `globalThis.__STUDIO__.runtime`
- `@babylonjs/core`, `@babylonjs/core/...`, `babylonjs` -> `globalThis.__STUDIO__.babylon` (namespace imports allowed)
- any other bare import -> diagnostic error.
Legacy template scripts (`.js`, no import/export, top-level `onStart`/`onUpdate`) become
`export default function __legacy(BABYLON){ ...; return { onStart, onUpdate } }`, instantiated once per entity.
Public class fields with literal initialisers are inspector fields. JSDoc on a field: description = tooltip, `@range min max [step]`,
`@label text`, `@color`, `@asset`. Names starting with `_`, and `private`/`protected`/`static`/`readonly`/`declare` fields, are skipped.
`{x:..,y:..,z:..}` literals and `new Vector3(a,b,c)` are vec3 (default given as {x,y,z}).
`import * as` of Babylon, or a legacy script, or a name outside `lean-names.json`, forces the "full" player.

## Surface shaders (`*.pbr.glsl`)
```glsl
// @name Hologram
// @uniform float scanDensity = 40.0 [0, 200] "Scan density"
// @uniform color tint = #22d3ee "Tint"
// @texture noiseMap "Noise"
float helper(float x) { return x * x; }
void vertex(inout Vertex v) { v.position += v.normal * sin(time) * 0.02; }
void surface(inout Surface s) { s.albedo *= tint; s.emissive += tint * helper(s.uv.x); }
```
- `struct Vertex { vec3 position; vec3 normal; vec2 uv; }` (object space)
- `struct Surface { vec3 albedo; float alpha; float metallic; float roughness; float occlusion; vec3 normal; vec3 emissive; vec2 uv; vec3 worldPosition; vec3 viewDirection; }`
  (albedo/emissive linear; normal world space; albedo etc. arrive holding the material's own values.)
- Globals in both stages: `float time` (seconds), all uniforms (color -> `vec3`, linear) and textures (`sampler2D`).
- Injected into Babylon's PBR material via MaterialPluginBase, so lights, IBL, shadows, clear coat and fog still apply.
- The compiler returns the *bodies*, not the signatures, for `vertex` and `surface`, and everything else in `definitions`.
  The runtime wraps them: `void studioSurface(inout Surface s){ <body> }`.

## Runtime API (`@studio/runtime`)
- `class World` (`packages/runtime/src/world.ts`):
  `static create(opts: WorldOptions): Promise<World>`; `WorldOptions = { engine: AbstractEngine; canvas: HTMLCanvasElement; assets: AssetSource; mode: 'edit' | 'play'; settings: ProjectSettings; onLog?(level: 'info'|'warn'|'error', message: string, source?: {path?: string; entityId?: string}): void; launch?: NetLaunch | null; program?: NetProgram | null }`
  `scene: Scene`; `load(doc: SceneDoc): Promise<void>`; `applyEntity(def: EntityDef): Promise<void>` (create or minimal in-place update; transform/material/light/camera
  edits never rebuild the mesh); `removeEntity(id)`; `setEnvironment(env)`; `prepareEnvironment(iblTexture)` (loads and keeps an environment texture, so that `setEnvironment` switches to it without a pause); `detail: number` (0.1 to 1, for a graphics setting of the game: shortens draw distances and sun shadows, below 0.75 no ambient occlusion and sun shafts); `sight: number` (0.1 to 10, multiplies draw distances only, e.g. for the view from a mountain or an aeroplane); `getNode(id): TransformNode | undefined`; `entityIdOf(node: Node): string | null`;
  `invalidateAsset(path)` (reload a changed material/texture/shader/model everywhere it is used); `start(): Promise<void>` (play mode: physics, scripts, audio, main camera);
  `paused: boolean`; `tick()` (advance and render one frame); `stats(): {fps, drawCalls, meshes, triangles}`; `dispose()`.
  Physics and scripts exist only in play mode. In edit mode the host supplies `scene.activeCamera`.
- `class AssetSource { constructor(base: string); url(path): string; json<T>(path): Promise<T>; invalidate(path) }` (`assets.ts`)
- `abstract class Behaviour` (`behaviour.ts`): `entity: Entity`, `world`, `scene`, `net`, `input`, `time`, `node`, `body`, `light`, `camera`; hooks `onStart`, `onUpdate(dt)`,
  `onFixedUpdate(dt)`, `onLateUpdate(dt)`, `onCollisionEnter(other: Entity, info)`, `onCollisionExit(other)`, `onTriggerEnter(other)`, `onTriggerExit(other)`, `onDestroy`; helpers `log`,
  `instantiate(prefabPath, position?)`, `destroy(entity?)`, `find(name)`, `findByTag(tag)`, `loadScene(path)`, `onCleanup(fn)`, `startCoroutine(gen)`.
- `installHostGlobals(babylon: object)` sets `globalThis.__STUDIO__ = { babylon, runtime }`.
- `defaults.ts`: `createEntity(partial)`, `defaultMaterial()`, `defaultLight(kind)`, `defaultCamera()`, `defaultPhysics()`, `defaultEnvironment()`, `defaultPostFx()`, `defaultSettings(name)`, `newId()`.
- `depthfx.ts`: ambient occlusion and sun shafts (`postFx.ssao`, `postFx.sunShafts`), drawn from a copy of the depth buffer before particles and see-through things. No second geometry pass.
- `air.ts`: volumetric fog and clouds (`postFx.volumetricFog`, `postFx.clouds`), marched at half or a third of the resolution in the same pass over the depth buffer. The fog takes its light from the sun with its cascaded shadows, from up to four spot lights and from a map of lamps; clouds shade the ground. Both are shaped by one 3D texture of Perlin and cell noise made at the start (`cloudNoise`) and drift with `world.air.wind`. Scripts set the details in `world.air` in any frame. A `world.detail` below 0.75 switches both off.
- `lut.ts`: colour tables (`.cube` files, `postFx.lut` and `postFx.lutWeight`). `world.setGrade([{ lut, weight }, ...])` mixes several, `null` gives the camera's own back.
- `details.ts`: `world.useSurfaces(maps, rule)` gives the materials of models a full set of scanned maps (colour, normals, roughness, occlusion, metal, displacement) without texture coordinates; `world.dressMaterials(materials, model)` does so for materials made by a script.
- `pacer.ts`: evens out the time steps handed to the game, because the browser calls for frames a little early or late.
- `instancing.ts` draws equal meshes together; `bundles.ts` copies small, resting ones of a neighbourhood into one mesh (play mode only).
Runtime code imports Babylon by deep path (`@babylonjs/core/Meshes/mesh`) so the lean player tree-shakes; side-effect imports are explicit.

## Editor stores (plain Vue `reactive`/`shallowReactive` modules, no Pinia)
Babylon objects are never made reactive (use plain module variables or `markRaw`).
- `src/stores/ui.ts`: `ui` (state: `logs`, `toasts`, `dialog`); `log(level, message, source?)`; `toast(message, level?)`;
  `confirmDialog({title,message,confirmLabel?,danger?}): Promise<boolean>`; `promptDialog({title,message,value?,validate?}): Promise<string|null>`;
  `openPanel(id: PanelId)`; `registerPanelOpener(fn)`; `reportError(context, e)`.
  `PanelId = 'viewport'|'hierarchy'|'inspector'|'project'|'console'|'problems'|'search'|'assistant'|'build'|'settings'`
  Also `saveChangesDialog({title,message}): Promise<'save'|'discard'|'cancel'>`, `showContextMenu(event, entries)`, `clearLogs()`.
- `src/stores/commands.ts`: `registerCommand({ id, title, category?, key?: 'Ctrl+S', when?: () => boolean, run })`, `runCommand(id)`, `commands`, `handleKeydown(e)`.
- `src/stores/project.ts`: `project` (`info: ProjectInfo|null`, `files`, `currentFolder`, `selectedPath`, `rev`); `openProject(root)`, `createProject(parent,name)`,
  `importLegacy(json,parent)`, `closeProject()`, `refresh()`, `saveSettings()`, `filesOfType(type)`, `assetUrl(path)`, `thumbUrl(entry,size)`, `onFilesChanged(cb): () => void`
  (central fan-out of the Rust event, already refreshed `files` and bumped `rev`), `scriptInfo(path): Promise<ScriptInfo>` (cached, invalidated on change).
- `src/stores/scene.ts`: `sceneState` (`path`, `doc: SceneDoc|null`, `selection: string[]`, `dirty`, `playState: 'stopped'|'starting'|'playing'|'paused'`, `tool: 'select'|'move'|'rotate'|'scale'`,
  `space: 'local'|'world'`, `snap`, `showGrid`, `wireframe`, `stats`); `openScene(path)`, `saveScene()`, `newScene()`, `entity(id)`, `selected` (computed first selected EntityDef),
  `select(ids)`; `edit(label, ids: string[], fn: () => void, coalesceKey?: string)` (**the only way to mutate entities**: snapshots `ids` before/after, records undo, syncs the
  viewport; to create or remove, mutate `doc.entities` within fn and include the ids); `editEnvironment(label, fn, coalesceKey?)`; `undo()`, `redo()`, `canUndo`, `canRedo`;
  `addEntity(def)`, `removeEntities(ids)`, `duplicateEntities(ids)`, `reparent(ids, parent, beforeId?)`, `instantiatePrefab(path, position?)`, `saveAsPrefab(id)`; `play()`, `pause()`, `stop()`;
  `registerSceneSync(sync: SceneSync)` where the viewport implements `SceneSync = { loadDoc(doc), applyEntity(def), removeEntity(id), setEnvironment(env), play(doc), pause(paused), stop() }`.
- `src/stores/documents.ts`: open text files. `openFile(path, pos?: {line,column})`, `saveDocument(path)`, `saveAll()`, `isDirty`, `closeDocument(path)`, `problems` (Map<path, Diagnostic[]>), `setProblems(source, path, list)`.
  Each document is a dock panel with component `code` and id `code:<path>`.
- `src/layout.ts`: dockview setup, `showCodePanel(path)`, layout persistence per user in localStorage, "Reset layout".
Panels are `src/panels/<Name>Panel.vue`, one component per PanelId, plus `CodePanel.vue` (prop `params.params.path`). Reusable inputs live in `src/components/`.

OS file drops: Tauri's native drop handler must stay off (`dragDropEnabled: false`), because on Windows it disables HTML5 drag and drop, which docking
and asset dragging use. `components/shell/fileDrop.ts` reads dropped files and sends bytes to `fs_import_bytes`. An element with `data-drop-folder="Assets/x"` receives into that folder.

## Streets

One `streets` component holds a network: nodes with a height, segments (`line`, `curve`, `bezier`) with lanes, and settings. The runtime (`packages/runtime/src/streets/`) turns it into
geometry and traffic: `path` (curves) → `layout` (junctions, widths, heights) → `build` (meshes: surface, kerbs, markings, ramps, bridges, pillars, signals) and `lanes` → `traffic` → `driving`.
Whatever is higher than `bridge.clearance` above the measured ground becomes a bridge. Measured heights (`node.ground`, `segment.ground`) are derived data: the editor renews them when the
terrain changes (`src/streets/state.ts`), outside the undo history. Ground is any large flat mesh that does not move; the tags `ground` and `not-ground` override that (`GroundFinder` in `packages/runtime/src/ground.ts`, `world.ground`).
The grass and pebbles beside the streets (`scatter.ts`) stand on the same ground: each blade looks for it within 3 m of its rectangle, and nothing grows where there is none.
Lamps (`lamplight.ts`, `world.lamps`): every PBR material carries a plugin that looks up, in a texture laid out as a map of the ground, the lamps that reach a pixel, so there may be hundreds. The four nearest to the camera cast shadows, drawn into the layers of one cascaded shadow map whose matrices are replaced; one of them is drawn in every frame and one of the others in turn.
Grass and pebbles are fine casters (`setFineCaster` in `shadows.ts`): only the sun draws them, and not into its farthest cascade. The colours of a blade's corners are not colours but where on which blade they are; `grass.ts` paints from that.

In the editor, `src/streets/ops.ts` has every change as a plain function; the mouse tool (`tool.ts`), the panel (`panel.ts`, `StreetsPanel.vue`) and MCP (`mcp.ts`) all go through it and
`editStreets`. `generate.ts` places buildings as ordinary entities tagged `generated-building`.

`followGround` in `ops.ts` fits streets to hills: it surveys the ground, bridges hollows narrower than about 90 m, adds points every 20 m and limits the slope, counting only the length that a level
junction leaves over. Streets lifted on purpose are left alone.

While playing, `bundles.ts` copies static generated buildings of a neighbourhood into one mesh per material (textures included, for meshes that exist only once), and parts with a `far` distance
(window frames, railings) are not drawn beyond it. The scene `example/Assets/Scenes/Streets.scene.json` shows all of it; `example/tools/build-streets.mjs` builds it through MCP.

## Networking

User guide, security and the relay protocol: `docs/NETWORKING.md`. Everything is in `packages/runtime/src/net/`; nothing outside it knows how messages travel.

| Module | Task |
|---|---|
| `relay.ts` | `Relay`: rooms and passing on, pure logic without sockets. Runs in the page (`local:`), in `server/` behind `gate.ts`, and as `crates/studio-relay` in Rust |
| `transport.ts` | `NetTransport`, a place in a room; `RelayTransport` over a WebSocket or within the page; `registerNetTransport` |
| `rtc.ts` | `DirectTransport` around it for rooms of equals: WebRTC where possible, the relay otherwise, numbered messages so that a change of way loses nothing |
| `session.ts` | `NetSession`, `world.net`: players, objects, ownership, calls, shared values, snapshots, prediction, checks of a server |
| `object.ts`, `wire.ts` | `NetObject`: fields, versions, display in the past. Binary encoding, field types |
| `launch.ts` | `parseLaunch` (address of the page) and `NetProgram` (`openServer`, `closeServer`), which the desktop player offers as `studioHost` |

**Each frame** (`World.tick`): `net.update()` takes in messages and moves what others control; then the scripts and the physics, with `net.fixed(dt)` before and `net.stepped()` after each step for prediction; then `net.flush()` collects changes and sends them `sendRate` times a second. Update and flush also run while the game is paused.
`PlaySession` implements `NetStage` (create, destroy, hand bodies over); `World` implements `NetWorld`. The session outlives scenes: `enter`, `entered` and `exit` mark their change, and objects are only exchanged with members who are in the same scene, counted by `sceneNumber`.

**Invariants**
- One side is the authority for an object (`NetObject.holder`): its owner with `authority: 'owner'`, otherwise the host. Only it sends state. `epoch` counts changes of owner, so late messages of an earlier one are recognised.
- Reliable messages carry events (spawn, owner, call, state); snapshots are unreliable and hold, per receiver, whatever has changed since the last version that receiver confirmed. Nothing is sent again as such; the newest state is.
- Ids of spawned objects hold the player who made them in the upper half; those of the scene, and of `create` with a `key`, are a hash with the top bit set, so nobody has to announce them.
- With a server, clients know only the host. What comes from a client is checked in `read`, `spawned`, `called` and `believe`; what comes from the host is taken as it is.
- Alone, `id` and `hostId` are both 0, so everything is `isMine` and no script needs a second path.
- `relay.ts` and `crates/studio-relay/src/rooms.rs` change together. A change of the control messages raises `RELAY_VERSION`, one of the game's own messages `PROTOCOL` in `session.ts`.

**Around it**
- `player/visibility.ts` keeps an online game running while it is hidden, `src/net/heartbeat.ts` does so in the editor.
- `crates/studio-player`: `launch.rs` turns the command line into the query that `parseLaunch` reads, `hosting.rs` opens the relay when the page asks. Its `Origins::Local` keeps websites out.
- `server/`: `game.ts` runs the full Babylon build on `NullEngine` with stand-ins for the browser and puts the page's `local:` relay behind `gate.ts`. `crates/studio-build/src/server.rs` packs it with the game.
- Editor, `src/net/`: `party.ts` opens a relay on 127.0.0.1 (`net_open_server`, `src-tauri/src/net.rs`) and the windows of further players (`player_window_open`, labels `tool-player-<n>`), which get the scene by event (`share.ts`, `game.ts`). `panel.ts` is the Network panel, tool id `network`.
- Tests: `packages/runtime/tests/net.test.ts` and `relay.test.ts` with a virtual clock, `pnpm test:server`, `cargo test -p studio-relay -p studio-player`, `tests/e2e/net.mjs` (WebRTC in a real browser), `tests/e2e/network.mjs` (editor).

## Extending the editor

**Mouse tools in the 3D view**: `registerViewportTool({ id, title, icon, key, pointerDown, pointerMove, pointerUp, click, doubleClick, keyDown, update, hint, … })` in `src/viewport/tools.ts`.
It gets a toolbar button, a command and a shortcut. Events carry the ray, the ground point and `pick()`; returning true from `pointerDown` keeps the drag from the camera. Draw handles into
`view.overlay`.

**Tool panels and windows**: `defineEditorTool({ id, title, icon, state, actions })` in `src/windows/registry.ts`, plus one line in `src/windows/panels.ts` for its Vue component. The component
gets the props `state` (plain JSON) and `run(action, args)` and must not import stores: the same one is docked (`tool:<id>`) or shown in a second Tauri window (label `tool-<id>`, opened by
`tool_window_open`, permissions in `capabilities/tools.json`). The main window owns all state; the windows exchange events only.

## Look
Template palette as Tailwind 4 theme colours: `bg-bg #1e1e1e`, `panel #282828`, `header #323232`, `input #181818`, `line #3d3d3d`, `hover #3a3a3a`, `accent #2c5d87`, `accent-bright #3b82f6`.
Inter for UI at 12px, JetBrains Mono for code, Font Awesome Free icons, all bundled locally. No CDN use anywhere, in the editor or in games.

## Security
Opening a project never runs its code; Play does, inside the editor window, so only play projects you trust (as with any engine).
File commands are confined to the open project root, the preview server and the relay for tests with several players bind to 127.0.0.1, and the editor webview has a CSP.
A desktop game opens a port on all adapters once it hosts, a dedicated server when it starts; see `docs/NETWORKING.md`.

## Work rules while several agents edit this tree
- Edit only files you own. If a contract file must change, make the smallest edit and say so in your report.
- Rust: run only `cargo test -p <your crate>` / `cargo clippy -p <your crate>`. The target dir lock is shared; do not set another target dir and never run `cargo clean`.
- TS: `pnpm exec vue-tsc --noEmit 2>&1 | grep <your files>`; errors in files other agents are still writing are expected.
- Do not run `pnpm add`, start `tauri dev`, commit, or kill processes you did not start. Report a missing dependency instead.
- Runtime split: `world.ts` owns `World`; `play.ts` owns `class PlaySession { static start(world: World): Promise<PlaySession>; update(dt: number): void; dispose(): void; entityAdded(id: string): void; entityRemoved(id: string): void }`.
  `World.entities: Map<string, EntityRuntime>` where `EntityRuntime = { def: EntityDef; node: TransformNode; meshes: AbstractMesh[]; light?: Light; camera?: TargetCamera }` (type in `world.ts`).

## Testing the real app
`tests/e2e/harness.mjs` launches a private copy of an exe with its own profile; give every concurrent run its own port. Build with
`pnpm prepare:resources && pnpm build && cargo build -p babylonunity-studio --features tauri/custom-protocol` (production frontend and CSP), then `node tests/e2e/editor.mjs <exe> [screenshot dir]`.

## MCP server (Claude and other MCP clients drive the running editor)
User guide: `docs/MCP.md`. Off by default; the user turns it on in Help > Connect Claude (MCP).

**Rust, `src-tauri/src/mcp/`** (all protocol work and every tool that needs no UI state)
- `config`: `mcp.json` in the app config dir: `{ enabled: bool, port: u16 (default 39217), token: 64 hex chars from the OS RNG, made on first use }`.
- `server`: Streamable HTTP on `127.0.0.1:<port>`, single endpoint `POST /mcp`, JSON responses (no SSE; `GET` answers 405). Requires `Authorization: Bearer <token>`
  (constant-time compare, else 401), a `Host` of `127.0.0.1:<port>` or `localhost:<port>`, and no `Origin` other than those (else 403): a web page must not reach it.
  Body limit 16 MB. Starts with the app when enabled; a busy port is reported in `McpStatus.error`, never a crash.
- `protocol`: JSON-RPC 2.0: `initialize`, `ping`, `tools/list`, `tools/call`, notifications (202). One static tool table with JSON Schemas is the single source for both transports.
- `stdio`: `babylonunity-studio --mcp-stdio` opens no window. It speaks MCP on stdin/stdout (one JSON message per line), answers `initialize` and `tools/list` itself, and
  forwards `tools/call` to the running editor over HTTP using `mcp.json`. No editor, or MCP disabled there: the call returns `isError` with what to do. This is what Claude
  Desktop and `claude mcp add` use, so users never copy a token.
- Tools run in Rust unless marked *(UI)*. A UI tool is sent to the webview as event `mcp-call` `{ id: number, tool: string, args: object }`; the webview answers with command
  `mcp_reply { id, ok, result?, error? }`. `result` is any JSON, or `{ image: <base64 PNG>, text?: string }` for an image. 60 s timeout; no window or no answer is an `isError` result.
- Tool results: one `text` content holding JSON (pretty-printed), or an `image` content. Failures are `isError: true` with a plain sentence, never a JSON-RPC error
  (those are for protocol faults only). Paths are project paths as everywhere else. File tools use `studio-project`, so they are confined to the project and keep its guarantees.
- Commands: `mcp_status() -> McpStatus`, `mcp_configure { enabled, port } -> McpStatus`, `mcp_new_token() -> McpStatus`, `mcp_reply` (above).
  `McpStatus = { enabled, running, port, url, token, exe: absolute path of this executable, error: string | null }`. Event `mcp-activity` `{ tool: string, ok: boolean }` after every call.

**Tools** (names are final; arguments in `camelCase`)
| Tool | Arguments | Returns |
|---|---|---|
| `list_files` | `folder?`, `type?: AssetType` | `FileEntry[]` without folders' contents filtered out |
| `read_file` | `path`, `offset?` (1-based line), `limit?` (lines) | `{ content, hash, totalLines }`; text files only, at most 2,000 lines per call |
| `write_file` | `path`, `content`, `expectedHash?` (`""` = must not exist) | `{ hash, diagnostics }` (diagnostics of that script or shader) |
| `edit_file` | `path`, `oldText`, `newText`, `replaceAll?` | `{ hash, replacements, diagnostics }`; `oldText` must occur exactly once unless `replaceAll` |
| `create_folder` | `path` | `{}` |
| `rename_path` | `from`, `to` | `{ updated: string[] }` (files whose references were rewritten) |
| `delete_path` | `path` | `{}` (moved to the recycle bin) |
| `search_files` | `query`, `regex?`, `caseSensitive?`, `wholeWord?`, `maxResults?` (default 100) | `SearchHit[]` |
| `check_project` | none | `Diagnostic[]` of all scripts, shaders, scenes |
| `get_scripting_reference` | none | text of `studio.d.ts` (the script API) |
| `build_game` | `target: 'web' \| 'desktop' \| 'server'`, `outDir?` (absolute; default `<project>/Builds/<target>`) | `BuildResult` |
| `get_editor_state` *(UI)* | none | `{ project: { root, name } \| null, scene: { path, name, dirty, entityCount } \| null, playState, selection, unsavedFiles, stats }` |
| `get_scene` *(UI)* | `detail?: 'tree' \| 'full'` (default tree) | tree: `{ path, environment, entities: [{ id, name, parent, enabled, components: string[] }] }`; full: the `SceneDoc` |
| `get_entities` *(UI)* | `ids: string[]` | `EntityDef[]` |
| `create_entity` *(UI)* | `name`, `parent?`, `transform?` (partial), `components?`, `tags?`, `enabled?`, `static?` | the new `EntityDef` |
| `update_entity` *(UI)* | `id`, `name?`, `enabled?`, `static?`, `tags?`, `parent?` (null = root), `transform?` (partial, merged), `components?` (per component: object replaces, `null` removes) | the updated `EntityDef` |
| `delete_entities` *(UI)* | `ids` | `{ removed: string[] }` (includes children) |
| `duplicate_entities` *(UI)* | `ids` | `{ ids: string[] }` |
| `instantiate_prefab` *(UI)* | `path`, `position?` | `{ id }` |
| `set_environment` *(UI)* | partial `EnvironmentDef` | the `EnvironmentDef` |
| `select_entities` *(UI)* | `ids` | `{}` |
| `open_scene` *(UI)* | `path` | `{ path }`; fails instead of asking when the open scene has unsaved changes, unless `discardChanges: true` |
| `save_all` *(UI)* | none | `{ saved: boolean }` (scene, documents, shared materials) |
| `undo` / `redo` *(UI)* | none | `{ label }` |
| `set_play_state` *(UI)* | `state: 'playing' \| 'paused' \| 'stopped'` | `{ playState, errors? }` once it is reached |
| `get_console` *(UI)* | `limit?` (default 100), `levels?`, `afterId?` | `LogEntry[]`, oldest first |
| `screenshot` *(UI)* | `maxSize?` (default 1024, longest side) | PNG of the viewport as it is (edit or play) |
| `get_streets` *(UI)* | `entity?` | nodes, streets with measurements, settings |
| `create_street` *(UI)* | `points`, `curve?`, `handles?`, `height?`, `style?`, lanes…, `join?` | `{ entity, nodes, junctions, streets }` |
| `update_streets` *(UI)* | `streets?`, `nodes?`, `settings?`, `layOnGround?` | as `get_streets` |
| `delete_streets` *(UI)* | `streets?`, `nodes?` | what is left |
| `generate_buildings` *(UI)* | generator settings, `streets?`, `remove?` | `{ made, group, total }` |
| `open_tool_window` *(UI)* | `tool`, `docked?` | `{ tool, docked }` |
| `viewport_input` *(UI)* | `tool?`, `mode?`, `camera?`, `events?` | `{ tool, hint, selection, … }` |
Scene tools fail with a clear sentence while Play is running (except `set_play_state`, `get_*`, `screenshot`), when no scene is open, or for unknown ids. They go through the
scene store's `edit`, so every change is one undo step and marks the scene dirty; nothing is saved until `save_all`. UI tools never open a dialog.

**Frontend, `src/mcp/`**: `bridge.ts` listens for `mcp-call`, runs the handler from `tools.ts`, replies; started once from `App.vue`. `McpDialog.vue` (Help > Connect Claude (MCP)…,
command `help.mcp`): switch, port, status or error, the ready-to-copy `claude mcp add` line and Claude Desktop JSON (both use `<exe> --mcp-stdio`), "New token". Each call is logged
to the Console as level `action` ("Claude: create_entity"), and the status bar shows "MCP" while the server runs.
