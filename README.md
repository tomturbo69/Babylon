# BabylonUnity Studio

A desktop 3D game editor. Tauri 2 and Rust handle files, compilation, language server, search and builds; Vue 3 is the UI; Babylon.js 9 renders, with Havok physics. Games export as a web folder or a standalone executable.

## Requirements

- Node.js 24+ and pnpm 12+
- Rust (stable) with your platform's C++ build tools
- Windows: WebView2 (part of Windows 11). macOS: Xcode command line tools. Linux: the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/)

These are for working on the editor. People who install the packaged editor need none of them, and neither do their players, apart from the system WebView.

## Commands

```sh
pnpm install
pnpm app:dev      # run the editor with hot reload
pnpm app:build    # installer in <cargo target dir>/release/bundle
pnpm typecheck
pnpm test         # TypeScript tests
pnpm test:rust    # Rust tests
```

End-to-end tests drive the real app on Windows; `docs/ARCHITECTURE.md` explains how to build the exe they need:

```sh
node tests/e2e/editor.mjs <editor.exe>
node tests/e2e/project.mjs <editor.exe>   # assets, template import, builds, exported games
```

`app:dev` and `app:build` first run `scripts/prepare-resources.mjs`, which builds the web and native players and collects the TypeScript language server and typings into `src-tauri/resources`. The first run is slow.

`.cargo/config.toml` is git-ignored. Use it to put `target-dir` outside a cloud-synced folder; the build output is several GB.

## Using it

Create a project from the welcome screen, or import a `.babylonproject.json` exported by the original HTML template: drop it on the window or use File > Import Template Export. The template's "Export Scene Only" files are imported the same way, into the open project. A project is an ordinary folder:

```
MyGame/
  project.studio.json   settings
  Assets/               scenes, prefabs, scripts, shaders, materials, textures, models, audio
  tsconfig.json         for other editors; open the project in the studio once per computer first
  Builds/               default output folder of builds; git-ignored
  .studio/              generated; git-ignored
```

New projects contain a small playable demo: roll the ball with WASD, jump with Space, collect every ring.

- [Scripting](docs/SCRIPTING.md)
- [Surface shaders](docs/SHADERS.md)
- [Connecting Claude (MCP)](docs/MCP.md)
- [Architecture](docs/ARCHITECTURE.md)

## Exporting a game

Rust compiles scripts and shaders, finds the assets reachable from the start scene, scales down textures above the size limit (including those embedded in models), and adds a prebuilt player. GIFs, KTX2 images and images in a model's separate `.bin` file keep their size, with a warning; environment maps are not affected by the limit. Missing assets are listed as warnings; compile errors or a missing start scene stop the build and leave the previous output untouched. A build refuses to write into a non-empty folder it did not create.

- **Web**: static files with relative URLs, so any host and any subfolder work. They must be served over HTTP; opening `index.html` from disk does not work. With compression on, `.br` and `.gz` copies are written for servers that support precompressed files.
- **Desktop**: one executable containing the game, shown in the system WebView. On Windows, players' save data is kept in `%LOCALAPPDATA%\BabylonUnity Games\<project name>`, so renaming a released game separates players from their saves.

The starter game exports to about 1.5 MB compressed for the web and a 3 MB executable.

Two web players exist. "Lean" holds the commonly used part of Babylon.js; the build switches to "full" when a script needs more (`import * as BABYLON`, a class outside the lean set, or a template-style script).

## Limits

- A desktop export targets the operating system the editor runs on. There is no cross-compilation. Only Windows has been tested; the macOS and Linux code has not been compiled or run.
- Rendering uses WebGL2. Surface shaders are GLSL only, so there is no WebGPU mode.
- KTX2/Basis textures are not supported. Draco and meshopt compressed glTF files are.
- At most four lights cast shadows at once.
- Exported executables are unsigned; sign them before distribution.
- Play runs project scripts inside the editor window. Only play projects you trust.
- The AI assistant is optional, uses Claude with your own Anthropic API key, and sends project text to Anthropic when used.

"Unity" is a trademark of Unity Technologies. Consider another product name before publishing the editor.
