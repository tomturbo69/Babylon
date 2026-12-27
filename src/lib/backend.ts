/** The only place in the editor that talks to Rust. Paths are project-relative with '/' unless stated. */
import { Channel, invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { CompiledShader, ProjectSettings, ScriptInfo } from '@studio/runtime/types'

export type AssetType = 'folder' | 'script' | 'shader' | 'material' | 'prefab' | 'scene' | 'texture' | 'proctexture' | 'model' | 'audio' | 'environment' | 'json' | 'text' | 'other'
export interface FileEntry { path: string; name: string; isDir: boolean; size: number; modified: number; assetType: AssetType }
export interface ProjectInfo { root: string; settings: ProjectSettings; files: FileEntry[]; /** origin of the project:// protocol, ends with '/' */ assetOrigin: string }
export interface RecentProject { root: string; name: string; openedAt: number; exists: boolean }
export interface TextFile { content: string; hash: string }
export interface FileChange { path: string; kind: 'created' | 'modified' | 'removed'; isDir: boolean }
/** 1-based line and column. */
export interface Diagnostic { path: string; line: number; column: number; endLine?: number; endColumn?: number; severity: 'error' | 'warning' | 'info'; message: string; source: string }
export interface SearchOptions { caseSensitive: boolean; regex: boolean; wholeWord: boolean; maxResults: number }
export interface SearchHit { path: string; line: number; column: number; length: number; preview: string }
export interface BuildOptions { target: 'web' | 'desktop' | 'server'; /** absolute */ outDir: string; compress: boolean; minify: boolean }
export type BuildEvent = { type: 'step'; message: string; progress: number } | { type: 'diagnostic'; diagnostic: Diagnostic }
export interface BuildResult { ok: boolean; outDir: string; entry: string; files: number; totalBytes: number; compressedBytes: number; durationMs: number; player: 'lean' | 'full' | 'server'; diagnostics: Diagnostic[] }
export interface AiMessage { role: 'user' | 'assistant'; text: string }
export interface AiConfig { model: string; hasKey: boolean }
export interface McpStatus { enabled: boolean; running: boolean; port: number; url: string; token: string; /** absolute path of this executable */ exe: string; error: string | null }
export interface McpCall { id: number; tool: string; args: Record<string, unknown> }

export const backend = {
  projectCreate: (parentDir: string, name: string) => invoke<ProjectInfo>('project_create', { parentDir, name }),
  projectOpen: (root: string) => invoke<ProjectInfo>('project_open', { root }),
  projectImportLegacy: (jsonPath: string, parentDir: string) => invoke<ProjectInfo>('project_import_legacy', { jsonPath, parentDir }),
  /** Same, from the JSON text: files dropped on the webview have no path. */
  projectImportLegacyText: (json: string, parentDir: string) => invoke<ProjectInfo>('project_import_legacy_text', { json, parentDir }),
  /** Adds the original editor's "Export Scene Only" JSON to the open project as a new Assets/Scenes/<name>.scene.json; returns its path. */
  importLegacyScene: (name: string, json: string) => invoke<string>('scene_import_legacy', { name, json }),
  projectClose: () => invoke<void>('project_close'),
  projectSaveSettings: (settings: ProjectSettings) => invoke<void>('project_save_settings', { settings }),
  recentProjects: () => invoke<RecentProject[]>('recent_projects'),
  forgetRecent: (root: string) => invoke<void>('forget_recent', { root }),

  list: () => invoke<FileEntry[]>('fs_list'),
  readText: (path: string) => invoke<TextFile>('fs_read_text', { path }),
  /** Reads a *.d.ts by absolute path, only from the installed types folder or the TypeScript lib folder. */
  readDeclaration: (path: string) => invoke<TextFile>('read_declaration', { path }),
  /** Atomic write. If expectedHash is given and the file on disk differs, rejects with code 'conflict'.
   *  '' means the file must not exist yet, compared as the file system does: 'main.json' conflicts with 'Main.json' on Windows. */
  writeText: (path: string, content: string, expectedHash?: string) => invoke<{ hash: string }>('fs_write_text', { path, content, expectedHash: expectedHash ?? null }),
  createDir: (path: string) => invoke<void>('fs_create_dir', { path }),
  /** Renames/moves and rewrites references to the old path in scenes, prefabs, materials and settings. */
  rename: (from: string, to: string) => invoke<{ updated: string[] }>('fs_rename', { from, to }),
  duplicate: (path: string) => invoke<string>('fs_duplicate', { path }),
  /** Moves to the OS recycle bin. */
  remove: (path: string) => invoke<void>('fs_delete', { path }),
  /** Copies absolute OS paths into destDir, returning the new project paths. */
  importFiles: (sources: string[], destDir: string) => invoke<string[]>('fs_import', { sources, destDir }),
  /** Imports a file whose OS path is unknown (webview drag and drop). Raw body; never overwrites. Returns the new project path. */
  importBytes: (name: string, destDir: string, bytes: Uint8Array) => invoke<string>('fs_import_bytes', bytes, { headers: { 'x-name': encodeURIComponent(name), 'x-dest': encodeURIComponent(destDir) } }),
  reveal: (path: string) => invoke<void>('fs_reveal', { path }),
  search: (query: string, options: SearchOptions) => invoke<SearchHit[]>('search_text', { query, options }),

  scriptInfo: (path: string) => invoke<ScriptInfo>('script_info', { path }),
  /** Compiles unsaved source. path selects the language. */
  checkSource: (path: string, source: string) => invoke<Diagnostic[]>('check_source', { path, source }),
  shaderCompile: (path: string, source: string) => invoke<{ shader: CompiledShader | null; diagnostics: Diagnostic[] }>('shader_compile', { path, source }),
  /** Compiles every script and shader in the project. */
  checkProject: () => invoke<Diagnostic[]>('check_project'),

  /** Starts the TypeScript language server; every JSON-RPC message from it arrives on onMessage.
   *  When the process ends, Rust sends {"jsonrpc":"2.0","method":"$/studio/exited"}. */
  lspStart: (onMessage: (json: string) => void) => { const channel = new Channel<string>(); channel.onmessage = onMessage; return invoke<{ sessionId: number; rootUri: string }>('lsp_start', { channel }) },
  lspSend: (sessionId: number, message: string) => invoke<void>('lsp_send', { sessionId, message }),
  lspStop: (sessionId: number) => invoke<void>('lsp_stop', { sessionId }),

  build: (options: BuildOptions, onEvent: (e: BuildEvent) => void) => { const channel = new Channel<BuildEvent>(); channel.onmessage = onEvent; return invoke<BuildResult>('build_project', { options, channel }) },
  /** Serves an absolute directory on 127.0.0.1 and returns its URL. */
  previewStart: (dir: string) => invoke<string>('preview_start', { dir }),
  previewStop: () => invoke<void>('preview_stop'),
  /** Opens an http(s) URL in the browser, or runs/reveals an absolute path from the last build. */
  openExternal: (target: string) => invoke<void>('open_external', { target }),

  /** Opens the window of a tool, or brings it to the front. */
  openToolWindow: (id: string, title: string, width: number, height: number) => invoke<void>('tool_window_open', { id, title, width, height }),

  /** Opens the relay on which players on this computer meet, or returns the one that is open. Port 0, or one in use: any free port. */
  openNetServer: (port: number) => invoke<{ url: string; addresses: string[] }>('net_open_server', { port }),
  closeNetServer: () => invoke<void>('net_close_server'),
  /** Opens the window of a further player without taking the focus. `index` of `count` says where it goes. */
  openPlayerWindow: (player: number, index: number, count: number, title: string) => invoke<void>('player_window_open', { player, index, count, title }),
  /** Resolves when all of them are gone. */
  closePlayerWindows: () => invoke<void>('player_windows_close'),

  aiConfig: () => invoke<AiConfig>('ai_config'),
  /** The key goes to the OS credential store. Empty string removes it. */
  aiConfigure: (model: string, apiKey: string | null) => invoke<AiConfig>('ai_configure', { model, apiKey }),
  aiChat: (system: string, messages: AiMessage[]) => invoke<string>('ai_chat', { system, messages }),

  mcpStatus: () => invoke<McpStatus>('mcp_status'),
  mcpConfigure: (enabled: boolean, port: number) => invoke<McpStatus>('mcp_configure', { enabled, port }),
  mcpNewToken: () => invoke<McpStatus>('mcp_new_token'),
  /** Answer to an `mcp-call`. `result` is JSON, or `{ image: base64 PNG, text? }`. */
  mcpReply: (id: number, ok: boolean, result?: unknown, error?: string) => invoke<void>('mcp_reply', { id, ok, result: result ?? null, error: error ?? null }),
  onMcpCall: (cb: (call: McpCall) => void): Promise<UnlistenFn> => listen<McpCall>('mcp-call', e => cb(e.payload)),
  onMcpActivity: (cb: (activity: { tool: string; ok: boolean }) => void): Promise<UnlistenFn> => listen<{ tool: string; ok: boolean }>('mcp-activity', e => cb(e.payload)),

  onFilesChanged: (cb: (changes: FileChange[]) => void): Promise<UnlistenFn> => listen<FileChange[]>('fs-changed', e => cb(e.payload)),
}
/** Every rejected command rejects with this shape. */
export interface BackendError { code: 'not_found' | 'conflict' | 'invalid_path' | 'invalid_input' | 'io' | 'compile' | 'no_project' | 'network' | 'internal'; message: string }
export const errorMessage = (e: unknown): string => typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e)
