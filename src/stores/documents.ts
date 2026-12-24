/** Open text files. The dock shows them; this module owns their content, saved state and problems. */
import { Text, type ChangeSet, type EditorState, type TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { shallowReactive } from 'vue'
import { createState, languageOf, type LanguageId } from '@/code/setup'
import { backend, type Diagnostic, type FileChange } from '@/lib/backend'
import { onFilesChanged, project } from '@/stores/project'
import { log, reportError, saveChangesDialog, toast } from '@/stores/ui'

/** 1-based. */
export interface TextPosition { line: number; column: number }
export interface OpenDocument {
  readonly path: string
  readonly name: string
  readonly language: LanguageId
  /** Read-only view of a declaration file outside the project; path is then absolute. */
  readonly external: boolean
  dirty: boolean
  cursor: TextPosition
  /** The file changed on disk while it had unsaved edits. */
  conflict: { content: string; hash: string } | null
  /** The file was deleted on disk while it had unsaved edits. */
  missing: boolean
}

/** Editor data kept away from Vue's reactivity. `state` is always current, whether or not a view is mounted. */
export interface DocumentBuffer {
  state: EditorState
  view: EditorView | null
  saved: Text
  hash: string
  eol: '\n' | '\r\n'
  scroll: ReturnType<EditorView['scrollSnapshot']> | null
  reveal: TextPosition | null
}

export const documents = shallowReactive(new Map<string, OpenDocument>())
/** All problems by path, already merged. Read-only for panels; write with setProblems. */
export const problems = shallowReactive(new Map<string, Diagnostic[]>())

const buffers = new Map<string, DocumentBuffer>()
const loading = new Map<string, Promise<OpenDocument | null>>()

type DocumentEvent = { type: 'opened' | 'closed' | 'saved'; path: string } | { type: 'changed'; path: string; changes: ChangeSet }
const listeners = new Set<(event: DocumentEvent) => void>()
export function onDocumentEvent(cb: (event: DocumentEvent) => void): () => void { listeners.add(cb); return () => listeners.delete(cb) }
function emit(event: DocumentEvent): void { for (const cb of [...listeners]) cb(event) }

export const bufferOf = (path: string): DocumentBuffer | undefined => buffers.get(path)
/** With a path: that document. Without: any document. */
export function isDirty(path?: string): boolean {
  return path === undefined ? [...documents.values()].some(d => d.dirty) : documents.get(path)?.dirty ?? false
}

// --- opening ---------------------------------------------------------------------------------------------------------

/** Loads the document without showing it. */
export function ensureDocument(path: string, external = false): Promise<OpenDocument | null> {
  const open = documents.get(path)
  if (open) return Promise.resolve(open)
  let pending = loading.get(path)
  if (!pending) {
    pending = load(path, external).finally(() => loading.delete(path))
    loading.set(path, pending)
  }
  return pending
}

async function load(path: string, external: boolean): Promise<OpenDocument | null> {
  const owner = project.info?.root
  const file = external ? await backend.readDeclaration(path) : await backend.readText(path)
  if (project.info?.root !== owner) return null
  return createDocument(path, file.content, file.hash, external)
}

function createDocument(path: string, content: string, hash: string, external: boolean): OpenDocument {
  const doc = shallowReactive<OpenDocument>({
    path, name: path.split(/[\\/]/).pop() ?? path, language: languageOf(path), external,
    dirty: false, cursor: { line: 1, column: 1 }, conflict: null, missing: false,
  })
  const state = createState(path, content, {
    readOnly: external,
    onUpdate: EditorView.updateListener.of(update => {
      const buffer = buffers.get(path)
      if (!buffer || buffer.view !== update.view) return
      absorb(doc, buffer, update.state, update.docChanged ? update.changes : null)
    }),
  })
  buffers.set(path, {
    state, view: null, saved: state.doc, hash,
    eol: content.includes('\r\n') ? '\r\n' : '\n', scroll: null, reveal: null,
  })
  documents.set(path, doc)
  emit({ type: 'opened', path })
  return doc
}

function absorb(doc: OpenDocument, buffer: DocumentBuffer, state: EditorState, changes: ChangeSet | null): void {
  buffer.state = state
  const head = state.selection.main.head
  const line = state.doc.lineAt(head)
  if (doc.cursor.line !== line.number || doc.cursor.column !== head - line.from + 1) doc.cursor = { line: line.number, column: head - line.from + 1 }
  if (!changes) return
  doc.dirty = !state.doc.eq(buffer.saved)
  emit({ type: 'changed', path: doc.path, changes })
}

/** Edits a document whether or not it is on screen. */
export function dispatchTo(path: string, spec: TransactionSpec): void {
  const doc = documents.get(path)
  const buffer = buffers.get(path)
  if (!doc || !buffer) return
  if (buffer.view) { buffer.view.dispatch(spec); return }
  const transaction = buffer.state.update(spec)
  absorb(doc, buffer, transaction.state, transaction.docChanged ? transaction.changes : null)
}

/** The single replacement that turns one text into another. */
export function minimalChange(from: Text, to: Text): { from: number; to: number; insert: Text } {
  const a = from.toString(), b = to.toString()
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length, endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
  return { from: start, to: endA, insert: to.slice(start, endB) }
}

/** Shows the file, loading it if needed, and optionally moves the cursor. */
export async function openFile(path: string, pos?: TextPosition, options: { external?: boolean } = {}): Promise<void> {
  try {
    if (!await ensureDocument(path, options.external)) return
    if (pos) revealPosition(path, pos)
    const { showCodePanel } = await import('@/layout')
    showCodePanel(path)
  } catch (e) { reportError(`Could not open ${path}`, e) }
}

export function revealPosition(path: string, pos: TextPosition): void {
  const buffer = buffers.get(path)
  if (!buffer) return
  if (!buffer.view) { buffer.reveal = pos; return }
  buffer.reveal = null
  const anchor = offsetAt(buffer.state.doc, pos)
  buffer.view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) })
  buffer.view.focus()
}

export function offsetAt(doc: Text, pos: TextPosition): number {
  const line = doc.line(Math.min(Math.max(1, pos.line), doc.lines))
  return Math.min(line.to, line.from + Math.max(0, pos.column - 1))
}

// --- saving and closing ----------------------------------------------------------------------------------------------

/** Current text with the file's original line endings. */
function textOf(buffer: DocumentBuffer): string { return buffer.state.doc.sliceString(0, undefined, buffer.eol) }
const saving = new Map<string, Promise<boolean>>()

/** Saves one document. Resolves false if it could not be saved; the user has been told. */
export function saveDocument(path: string): Promise<boolean> {
  const queued = (saving.get(path) ?? Promise.resolve(true)).then(() => write(path, false))
  saving.set(path, queued)
  void queued.finally(() => { if (saving.get(path) === queued) saving.delete(path) })
  return queued
}

async function write(path: string, overwrite: boolean): Promise<boolean> {
  const doc = documents.get(path)
  const buffer = buffers.get(path)
  if (!doc || !buffer || doc.external) return true
  if (!doc.dirty && !doc.missing && !overwrite) return true
  if (doc.conflict && !overwrite) { toast(`${doc.name} changed on disk. Choose which version to keep.`, 'warn'); return false }
  const text = buffer.state.doc
  try {
    const { hash } = await backend.writeText(path, textOf(buffer), overwrite || doc.missing ? undefined : buffer.hash)
    if (buffers.get(path) !== buffer) return true
    Object.assign(buffer, { hash, saved: text })
    doc.conflict = null
    doc.missing = false
    doc.dirty = !buffer.state.doc.eq(text)
    emit({ type: 'saved', path })
    return true
  } catch (e) {
    if ((e as { code?: string }).code === 'conflict') { await checkDisk(path); if (!doc.conflict) return write(path, false) }
    else reportError(`Could not save ${path}`, e)
    return false
  }
}

export async function saveAll(): Promise<boolean> {
  const results = await Promise.all([...documents.values()].filter(d => d.dirty).map(d => saveDocument(d.path)))
  return results.every(Boolean)
}

/** Settles a conflict: 'disk' takes the version on disk, 'mine' overwrites it. */
export async function resolveConflict(path: string, keep: 'disk' | 'mine'): Promise<void> {
  const doc = documents.get(path)
  if (!doc) return
  if (keep === 'mine') { await write(path, true); return }
  if (doc.conflict) replaceContent(path, doc.conflict.content, doc.conflict.hash)
}

/** Closes a document, asking first if it has unsaved edits. Resolves false if the user kept it open. */
export async function closeDocument(path: string, options: { force?: boolean } = {}): Promise<boolean> {
  const doc = documents.get(path)
  if (!doc) return true
  if (doc.dirty && !options.force) {
    const choice = await saveChangesDialog({ title: 'Save changes?', message: `${doc.name} has unsaved changes.` })
    if (choice === 'cancel') return false
    if (choice === 'save' && !await saveDocument(path)) return false
  }
  documents.delete(path)
  // Listeners may still need the buffer while they handle the event.
  emit({ type: 'closed', path })
  buffers.delete(path)
  for (const source of ['lsp', 'shader', 'json']) setProblems(source, path, [])
  return true
}

// --- changes made outside the editor ---------------------------------------------------------------------------------

function replaceContent(path: string, content: string, hash: string): void {
  const doc = documents.get(path)
  const buffer = buffers.get(path)
  if (!doc || !buffer) return
  const next = Text.of(content.split(/\r\n?|\n/))
  buffer.hash = hash
  buffer.saved = next
  buffer.eol = content.includes('\r\n') ? '\r\n' : '\n'
  doc.conflict = null
  doc.missing = false
  const old = buffer.state.doc
  if (old.eq(next)) { doc.dirty = false; return }
  // Replacing only the part that differs keeps the cursor and scroll position.
  dispatchTo(path, { changes: minimalChange(old, next) })
}

/** The change event of our own save can arrive before the save itself returns, so `afterSave` waits for it. */
async function checkDisk(path: string, afterSave = false): Promise<void> {
  if (afterSave) await saving.get(path)
  const doc = documents.get(path)
  const buffer = buffers.get(path)
  if (!doc || !buffer || doc.external) return
  let file
  try { file = await backend.readText(path) } catch (e) {
    if ((e as { code?: string }).code === 'not_found') await fileGone(path)
    else reportError(`Could not reload ${path}`, e)
    return
  }
  if (buffers.get(path) !== buffer) return
  if (file.hash === buffer.hash) { doc.missing = false; return }
  if (doc.dirty && file.content !== textOf(buffer)) doc.conflict = file
  else replaceContent(path, file.content, file.hash)
}

/** Recently created paths, for recognising a rename whose two halves arrive separately. */
let created: { path: string; at: number }[] = []

async function fileGone(path: string): Promise<void> {
  // The other half of a rename may still be on its way.
  await new Promise(resolve => setTimeout(resolve, 400))
  const doc = documents.get(path)
  const buffer = buffers.get(path)
  if (!doc || !buffer || project.files.some(f => f.path === path)) return
  const target = await renameTarget(path, buffer.hash)
  if (!documents.has(path)) return
  if (target) { await moveDocument(path, target); return }
  if (doc.dirty) doc.missing = true
  else await closeDocument(path, { force: true })
}

async function renameTarget(path: string, hash: string): Promise<string | null> {
  const extension = path.slice(path.lastIndexOf('.'))
  for (const entry of created) {
    if (documents.has(entry.path)) continue
    const isDir = project.files.some(f => f.path === entry.path && f.isDir)
    // A renamed folder keeps the file at the same place below it.
    const candidates = isDir ? path.split('/').map((_, i, parts) => `${entry.path}/${parts.slice(i).join('/')}`) : entry.path.endsWith(extension) ? [entry.path] : []
    for (const candidate of candidates) {
      if (!project.files.some(f => f.path === candidate && !f.isDir)) continue
      try { if ((await backend.readText(candidate)).hash === hash) return candidate } catch { /* gone again */ }
    }
  }
  return null
}

/** Follows a renamed file, keeping unsaved edits. The panel of the old path closes itself. */
async function moveDocument(from: string, to: string): Promise<void> {
  const old = buffers.get(from)
  if (!old) return
  const { state, saved, hash, eol, view } = old
  const doc = createDocument(to, state.doc.toString(), hash, false)
  const buffer = buffers.get(to)!
  Object.assign(buffer, { saved, eol, scroll: view?.scrollSnapshot() ?? old.scroll, state: buffer.state.update({ selection: state.selection }).state })
  doc.dirty = !buffer.state.doc.eq(saved)
  await closeDocument(from, { force: true })
  log('info', `${from} was renamed to ${to}`)
  if (view) (await import('@/layout')).showCodePanel(to)
}

onFilesChanged((changes: FileChange[]) => {
  const now = Date.now()
  created = created.filter(c => now - c.at < 5000)
  for (const change of changes) if (change.kind === 'created') created.push({ path: change.path, at: now })
  for (const change of changes) {
    const affected = change.isDir || change.kind === 'removed'
      ? [...documents.keys()].filter(p => p === change.path || p.startsWith(`${change.path}/`))
      : documents.has(change.path) ? [change.path] : []
    if (change.kind === 'removed') { for (const path of affected) void fileGone(path); dropProblems(change.path) }
    else if (!change.isDir) for (const path of affected) void checkDisk(path, true)
  }
})

/** Forgets everything; used when another project opens. Unsaved edits must have been handled before. */
export function closeAllDocuments(): void {
  for (const path of [...documents.keys()]) void closeDocument(path, { force: true })
  bySource.clear()
  problems.clear()
}

// --- problems --------------------------------------------------------------------------------------------------------

const bySource = new Map<string, Map<string, Diagnostic[]>>()

/** Replaces what one source ('lsp', 'compile', 'shader', 'json', ...) reports for a file. */
export function setProblems(source: string, path: string, list: Diagnostic[]): void {
  let sources = bySource.get(path)
  if (!sources) bySource.set(path, sources = new Map())
  if (list.length) sources.set(source, list); else sources.delete(source)
  const merged = mergeProblems(sources)
  if (merged.length) problems.set(path, merged)
  else { problems.delete(path); if (!sources.size) bySource.delete(path) }
}

/** Drops exact repeats, and compiler errors on lines where the language server already reports an error. */
export function mergeProblems(sources: ReadonlyMap<string, readonly Diagnostic[]>): Diagnostic[] {
  const lspErrorLines = new Set((sources.get('lsp') ?? []).filter(d => d.severity === 'error').map(d => d.line))
  const seen = new Set<string>()
  const merged: Diagnostic[] = []
  for (const [source, list] of sources) for (const d of list) {
    if (source !== 'lsp' && d.severity === 'error' && lspErrorLines.has(d.line)) continue
    const key = `${d.line}:${d.column}:${d.message}`
    if (!seen.has(key)) { seen.add(key); merged.push(d) }
  }
  return merged.sort((a, b) => a.line - b.line || a.column - b.column)
}

function dropProblems(path: string): void {
  for (const p of [...bySource.keys()]) if (p === path || p.startsWith(`${path}/`)) { bySource.delete(p); problems.delete(p) }
}
