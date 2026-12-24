/** Connection to the TypeScript language server: lifecycle, document sync and diagnostics. Features are in lspFeatures.ts. */
import { javascript } from '@codemirror/lang-javascript'
import { hoverTooltips, LSPClient, LSPPlugin, signatureHelp, Workspace, type Transport, type WorkspaceFile } from '@codemirror/lsp-client'
import { ChangeSet, type Extension, type Text } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { reactive, watch } from 'vue'
import { backend, errorMessage, type Diagnostic, type FileChange } from '@/lib/backend'
import { bufferOf, dispatchTo, documents, minimalChange, onDocumentEvent, setProblems } from '@/stores/documents'
import { onFilesChanged, project } from '@/stores/project'
import { log } from '@/stores/ui'
import { isScript, languageOf, lspCompartment } from './setup'
import { sanitizeHTML } from './sanitize'
import { canonicalizeMessage, canonicalUri, joinUri } from './uri'

export interface LspRange { start: { line: number; character: number }; end: { line: number; character: number } }
export interface LspLocation { uri: string; range: LspRange }

export const lspState = reactive({ status: 'off' as 'off' | 'starting' | 'ready' | 'restarting' | 'failed', detail: '' })

interface Session { id: number; client: LSPClient; workspace: DocumentWorkspace; rootUri: string }
let session: Session | null = null
/** Identifies the latest start or stop; anything older must not touch state any more. */
let generation = 0
export const currentSession = (): Session | null => lspState.status === 'ready' ? session : null

// --- document sync ---------------------------------------------------------------------------------------------------

class SyncedFile implements WorkspaceFile {
  version = 0
  constructor(readonly path: string, readonly uri: string, readonly languageId: string, public doc: Text) {}
  getView(): EditorView | null { return bufferOf(this.path)?.view ?? null }
}

/** Every open script is open on the server, on screen or not, so unsaved edits always count. */
class DocumentWorkspace extends Workspace {
  files: SyncedFile[] = []
  /** View whose plugin is being constructed; asking CodeMirror for that plugin would construct it again. */
  private opening: EditorView | null = null
  constructor(client: LSPClient, private readonly rootUri: string) { super(client) }

  add(path: string): void {
    const buffer = bufferOf(path)
    const uri = joinUri(this.rootUri, path)
    if (!buffer || this.getFile(uri)) return
    const file = new SyncedFile(path, uri, languageOf(path), buffer.state.doc)
    this.files.push(file)
    if (this.client.connected) this.client.didOpen(file)
  }
  drop(path: string): void {
    const file = this.files.find(f => f.path === path)
    if (!file) return
    this.files = this.files.filter(f => f !== file)
    this.client.didClose(file.uri)
  }
  syncFiles() {
    const updates: { file: SyncedFile; prevDoc: Text; changes: ChangeSet }[] = []
    for (const file of this.files) {
      const view = file.getView()
      const plugin = view && view !== this.opening ? LSPPlugin.get(view) : null
      const next = view?.state.doc ?? bufferOf(file.path)?.state.doc
      if (!next || next === file.doc) continue
      const changes = plugin && plugin.syncedDoc === file.doc ? plugin.unsyncedChanges : ChangeSet.of(minimalChange(file.doc, next), file.doc.length)
      if (!changes.empty) updates.push({ file, prevDoc: file.doc, changes })
      file.doc = next
      if (!changes.empty) file.version++
      plugin?.clear()
    }
    return updates
  }
  /** The plugin assumes the server already has the text the view starts with. */
  openFile(_uri: string, _languageId: string, view: EditorView): void {
    this.opening = view
    try { this.client.sync() } finally { this.opening = null }
  }
  closeFile(): void { /* the document stays open without its view */ }
  override updateFile(uri: string, update: Parameters<Workspace['updateFile']>[1]): void {
    const file = this.files.find(f => f.uri === uri)
    if (file) dispatchTo(file.path, update)
  }
}

// --- transport -------------------------------------------------------------------------------------------------------

type ServerMessage = { id?: number | string; method?: string; params?: { items?: unknown[] } }

function createTransport(send: (json: string) => Promise<void>, onLost: (reason: string) => void): { transport: Transport; receive: (json: string) => void } {
  const handlers = new Set<(value: string) => void>()
  // Tauri may run commands concurrently, but the protocol depends on order.
  let queue = Promise.resolve()
  const post = (json: string): void => { queue = queue.then(() => send(json)).catch(e => onLost(errorMessage(e))) }
  const receive = (raw: string): void => {
    const json = canonicalizeMessage(raw)
    // Only requests and our own exit notice are handled here; answers can be megabytes, so do not parse them twice.
    if (json.slice(0, 400).includes('"method"')) {
      const message = JSON.parse(json) as ServerMessage
      if (message.method === '$/studio/exited') { onLost('the process ended'); return }
      if (message.method && message.id !== undefined) {
        const result = message.method === 'workspace/configuration' ? (message.params?.items ?? []).map(() => null) : null
        post(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }))
        if (message.method === 'workspace/diagnostic/refresh') schedulePull()
        return
      }
    }
    for (const handler of handlers) handler(json)
  }
  return { transport: { send: post, subscribe: h => { handlers.add(h) }, unsubscribe: h => { handlers.delete(h) } }, receive }
}

const capabilities = {
  textDocument: {
    diagnostic: { relatedDocumentSupport: false },
    completion: { completionItem: { resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] }, labelDetailsSupport: true } },
    definition: { linkSupport: false },
  },
  workspace: { didChangeWatchedFiles: { dynamicRegistration: true }, configuration: true, diagnostics: { refreshSupport: true }, workspaceEdit: { documentChanges: false } },
}

const typescript = javascript({ typescript: true }).language

// --- lifecycle -------------------------------------------------------------------------------------------------------

const RESTART_DELAYS = [500, 1000, 2000, 4000, 8000]
let failures = 0
let readyAt = 0
let editorExtensions: Extension = []
/** Editor features that need the connection; set once by lspFeatures.ts. */
export function setEditorExtensions(extension: Extension): void { editorExtensions = extension }

export async function startLsp(): Promise<void> {
  const mine = ++generation
  await shutDown()
  if (!project.info || mine !== generation) return
  lspState.status = failures ? 'restarting' : 'starting'
  lspState.detail = ''
  let lost = false
  const onLost = (reason: string): void => {
    if (lost || mine !== generation) return
    lost = true
    void recover(reason)
  }
  let forward: (json: string) => void = () => {}
  const early: string[] = []
  let sessionId = -1
  try {
    const started = await backend.lspStart(json => { if (sessionId < 0) early.push(json); else if (mine === generation) forward(json) })
    if (mine !== generation) { void backend.lspStop(started.sessionId).catch(() => {}); return }
    const { transport, receive } = createTransport(json => mine === generation ? backend.lspSend(started.sessionId, json) : Promise.resolve(), onLost)
    forward = receive
    sessionId = started.sessionId
    const rootUri = canonicalUri(started.rootUri)
    let workspace!: DocumentWorkspace
    const client = new LSPClient({
      rootUri, timeout: 20_000, sanitizeHTML,
      workspace: c => workspace = new DocumentWorkspace(c, rootUri),
      highlightLanguage: name => /^(ts|tsx|js|jsx|typescript|javascript)$/.test(name) ? typescript : null,
      notificationHandlers: {
        // The server narrates its work at info level and below.
        'window/logMessage': (_c, params: { type: number; message: string }) => { if (params.type <= 2) console.warn('[ts]', params.message); return true },
        'textDocument/publishDiagnostics': () => true,
      },
      extensions: [{ clientCapabilities: capabilities }, hoverTooltips(), signatureHelp()],
    })
    session = { id: started.sessionId, client, workspace, rootUri }
    for (const doc of documents.values()) if (isScript(doc.path) && !doc.external) workspace.add(doc.path)
    client.connect(transport)
    for (const json of early.splice(0)) receive(json)
    await client.initializing
    if (mine !== generation) return
    lspState.status = 'ready'
    readyAt = Date.now()
    for (const file of workspace.files) attach(file.path)
    schedulePull(0)
  } catch (e) { onLost(errorMessage(e)) }
}

async function recover(reason: string): Promise<void> {
  if (Date.now() - readyAt > 60_000) failures = 0
  const delay = RESTART_DELAYS[failures++]
  log('warn', `TypeScript language server stopped: ${reason}`)
  await shutDown()
  if (delay === undefined) {
    lspState.status = 'failed'
    lspState.detail = reason
    log('error', 'The TypeScript language server keeps stopping. Use "Restart language server" to try again.')
    return
  }
  const mine = ++generation
  lspState.status = 'restarting'
  lspState.detail = reason
  setTimeout(() => { if (mine === generation) void startLsp() }, delay)
}

async function shutDown(): Promise<void> {
  const old = session
  session = null
  clearTimeout(pullTimer)
  if (!old) return
  for (const file of old.workspace.files) detach(file.path)
  try { old.client.disconnect() } catch { /* already gone */ }
  await backend.lspStop(old.id).catch(() => {})
}

export async function stopLsp(): Promise<void> {
  generation++
  failures = 0
  await shutDown()
  lspState.status = 'off'
  lspState.detail = ''
}
export function restartLsp(): Promise<void> { failures = 0; return startLsp() }

function attach(path: string): void {
  if (!session || lspState.status !== 'ready' || !bufferOf(path)) return
  const plugin = session.client.plugin(joinUri(session.rootUri, path), languageOf(path))
  dispatchTo(path, { effects: lspCompartment.reconfigure([plugin, editorExtensions]) })
}
function detach(path: string): void { dispatchTo(path, { effects: lspCompartment.reconfigure([]) }) }

// --- diagnostics -----------------------------------------------------------------------------------------------------
// The server answers textDocument/diagnostic requests only; it never pushes problems for source files.

interface LspDiagnostic { range: LspRange; severity?: number; code?: number | string; message: string }
let pullTimer: ReturnType<typeof setTimeout> | undefined
/** Closed files that currently show problems and so must be re-checked when something changes. */
const checkedFiles = new Set<string>()

function schedulePull(delay = 300): void {
  clearTimeout(pullTimer)
  pullTimer = setTimeout(() => {
    if (!session) return
    session.client.sync()
    // An edit in one file can break or fix any other.
    const paths = new Set([...session.workspace.files.map(f => f.path), ...checkedFiles])
    void Promise.all([...paths].map(pullDiagnostics))
  }, delay)
}

async function pullDiagnostics(path: string): Promise<void> {
  const active = session
  if (!active) return
  const uri = joinUri(active.rootUri, path)
  const version = active.workspace.files.find(f => f.path === path)?.version
  try {
    const report = await active.client.request<unknown, { items?: LspDiagnostic[] } | null>('textDocument/diagnostic', { textDocument: { uri } })
    if (session !== active || active.workspace.files.find(f => f.path === path)?.version !== version) return
    const list = toDiagnostics(path, report?.items ?? [])
    if (version === undefined && !list.length) checkedFiles.delete(path)
    setProblems('lsp', path, list)
  } catch (e) {
    if (session === active) console.warn(`[ts] no diagnostics for ${path}:`, errorMessage(e))
  }
}

export function toDiagnostics(path: string, items: LspDiagnostic[]): Diagnostic[] {
  // Severity 4 is a hint such as "declared but never read"; it is not a problem.
  return items.filter(d => (d.severity ?? 1) < 4).map(d => ({
    path, line: d.range.start.line + 1, column: d.range.start.character + 1, endLine: d.range.end.line + 1, endColumn: d.range.end.character + 1,
    severity: d.severity === 2 ? 'warning' : d.severity === 3 ? 'info' : 'error',
    message: d.message, source: d.code === undefined ? 'ts' : `ts(${d.code})`,
  }))
}

/** Type-checks every script in the project, open or not. */
export async function checkAllScripts(): Promise<void> {
  if (!currentSession()) return
  session!.client.sync()
  const paths = project.files.filter(f => !f.isDir && isScript(f.path)).map(f => f.path)
  for (const path of paths) if (!documents.has(path)) checkedFiles.add(path)
  await Promise.all(paths.map(pullDiagnostics))
}

// --- wiring ----------------------------------------------------------------------------------------------------------

export function startLspService(): void {
  onDocumentEvent(event => {
    if (event.type === 'saved' || !isScript(event.path) || documents.get(event.path)?.external) return
    if (event.type === 'closed') { session?.workspace.drop(event.path); return }
    if (event.type === 'opened') { checkedFiles.delete(event.path); session?.workspace.add(event.path); attach(event.path) }
    schedulePull(event.type === 'opened' ? 0 : 300)
  })
  onFilesChanged((changes: FileChange[]) => {
    if (!session) return
    const relevant = changes.filter(c => c.isDir || isScript(c.path) || c.path.endsWith('.json'))
    if (!relevant.length) return
    for (const c of relevant) if (c.kind === 'removed') checkedFiles.delete(c.path)
    const rootUri = session.rootUri
    session.client.notification('workspace/didChangeWatchedFiles', {
      changes: relevant.map(c => ({ uri: joinUri(rootUri, c.path), type: c.kind === 'created' ? 1 : c.kind === 'modified' ? 2 : 3 })),
    })
    schedulePull()
  })
  watch(() => project.info?.root, root => {
    checkedFiles.clear()
    failures = 0
    if (root) void startLsp(); else void stopLsp()
  }, { immediate: true })
}
