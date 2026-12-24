/** Language features that reach beyond the current view: completion with auto-import, navigation, rename, formatting. */
import { insertCompletionText, snippet, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { LSPPlugin } from '@codemirror/lsp-client'
import { EditorState, Text, type ChangeSpec, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { backend, type SearchHit } from '@/lib/backend'
import { bufferOf, dispatchTo, documents, openFile } from '@/stores/documents'
import { openPanel, promptDialog, reportError, toast } from '@/stores/ui'
import { currentSession, setEditorExtensions, type LspLocation, type LspRange } from './lsp'
import { showHits } from './searchResults'
import { joinUri, pathOfUri } from './uri'

interface TextEdit { range: LspRange; newText: string }
const toPosition = (doc: Text, offset: number) => { const line = doc.lineAt(offset); return { line: line.number - 1, character: offset - line.from } }
const toOffset = (doc: Text, p: { line: number; character: number }): number => {
  if (p.line >= doc.lines) return doc.length
  const line = doc.line(p.line + 1)
  return Math.min(line.to, line.from + p.character)
}
const toChanges = (doc: Text, edits: TextEdit[]): ChangeSpec[] => edits.map(e => ({ from: toOffset(doc, e.range.start), to: toOffset(doc, e.range.end), insert: e.newText }))

/** Sends a position-based request for an open document, with the server up to date. */
function requestAt<T>(path: string, offset: number, method: string, extra: object = {}): Promise<T | null> {
  const session = currentSession()
  const buffer = bufferOf(path)
  if (!session || !buffer) return Promise.resolve(null)
  session.client.sync()
  return session.client.request<unknown, T | null>(method, { textDocument: { uri: joinUri(session.rootUri, path) }, position: toPosition(buffer.state.doc, offset), ...extra })
}

// --- completion ------------------------------------------------------------------------------------------------------

interface CompletionItem {
  label: string; kind?: number; detail?: string; documentation?: string | { kind: 'markdown' | 'plaintext'; value: string }; sortText?: string; filterText?: string
  insertText?: string; insertTextFormat?: number; textEdit?: { newText: string; range?: LspRange; insert?: LspRange }; textEditText?: string
  additionalTextEdits?: TextEdit[]; labelDetails?: { detail?: string; description?: string }; data?: unknown
}
interface CompletionList { items: CompletionItem[]; isIncomplete?: boolean; itemDefaults?: { editRange?: LspRange | { insert: LspRange; replace: LspRange }; insertTextFormat?: number; data?: unknown } }
const KINDS: Record<number, string> = { 2: 'method', 3: 'function', 4: 'class', 5: 'property', 6: 'variable', 7: 'class', 8: 'interface', 9: 'namespace', 10: 'property', 13: 'enum', 14: 'keyword', 15: 'text', 17: 'text', 20: 'constant', 21: 'constant', 22: 'class', 25: 'type' }

export async function requestCompletions(path: string, offset: number, trigger: string | null): Promise<CompletionList | null> {
  const result = await requestAt<CompletionList | CompletionItem[]>(path, offset, 'textDocument/completion', { context: trigger ? { triggerKind: 2, triggerCharacter: trigger } : { triggerKind: 1 } })
  return Array.isArray(result) ? { items: result } : result
}
export async function resolveCompletion(item: CompletionItem): Promise<CompletionItem> {
  const session = currentSession()
  if (!session || item.data === undefined) return item
  try { return await session.client.request<CompletionItem, CompletionItem>('completionItem/resolve', item) ?? item } catch { return item }
}

function pathOfView(view: EditorView): string | null {
  for (const path of documents.keys()) if (bufferOf(path)?.view === view) return path
  return null
}

const TRIGGERS = '."\'`/@<#'
async function completionSource(context: CompletionContext): Promise<CompletionResult | null> {
  const path = context.view && pathOfView(context.view)
  if (!path) return null
  const previous = context.state.sliceDoc(context.pos - 1, context.pos)
  const trigger = !context.explicit && previous && TRIGGERS.includes(previous) ? previous : null
  if (!context.explicit && !trigger && !/[\w$]/.test(previous)) return null
  const list = await requestCompletions(path, context.pos, trigger)
  if (!list?.items.length || context.aborted) return null
  const doc = context.state.doc
  const defaults = list.itemDefaults
  const word = context.matchBefore(/[\w$]*$/)
  const range = defaults?.editRange && ('insert' in defaults.editRange ? defaults.editRange.replace : defaults.editRange)
  return {
    from: range ? toOffset(doc, range.start) : word?.from ?? context.pos,
    validFor: list.isIncomplete ? undefined : /^[\w$]*$/,
    options: list.items.map(raw => toOption({ data: defaults?.data, insertTextFormat: defaults?.insertTextFormat, ...raw }, path)),
  }
}

function toOption(item: CompletionItem, path: string): Completion {
  let resolved: Promise<CompletionItem> | null = null
  const resolve = (): Promise<CompletionItem> => resolved ??= resolveCompletion(item)
  const text = item.textEdit?.newText ?? item.textEditText ?? item.insertText ?? item.label
  return {
    label: item.filterText ?? item.label, displayLabel: item.label, type: KINDS[item.kind ?? 0], sortText: item.sortText,
    detail: item.labelDetails?.description ?? item.labelDetails?.detail ?? item.detail,
    info: async () => {
      const full = await resolve()
      const plugin = bufferOf(path)?.view && LSPPlugin.get(bufferOf(path)!.view!)
      if (!plugin || (!full.detail && !full.documentation)) return null
      const dom = document.createElement('div')
      dom.className = 'cm-lsp-documentation'
      if (full.detail) dom.appendChild(document.createElement('pre')).textContent = full.detail
      // docToHTML runs our sanitizer.
      if (full.documentation) dom.appendChild(document.createElement('div')).innerHTML = plugin.docToHTML(full.documentation, 'markdown')
      return dom
    },
    apply: (view, completion, from, to) => {
      const before = view.state.doc
      const own = item.textEdit?.range ?? item.textEdit?.insert
      // The user may have typed on since the request, so only the start of the server's range still holds.
      const start = own ? Math.min(toOffset(before, own.start), from) : from
      if (item.insertTextFormat === 2) snippet(text.replace(/\$(\d+)/g, '$${$1}'))(view, completion, start, to)
      else view.dispatch(insertCompletionText(view.state, text, start, to))
      void addImports(path, resolve)
    },
  }
}

/** Auto-import edits arrive when the item is resolved, after the word itself has been inserted. */
async function addImports(path: string, resolve: () => Promise<CompletionItem>): Promise<void> {
  const inserted = bufferOf(path)?.state.doc
  const item = await resolve()
  const now = bufferOf(path)?.state.doc
  if (!inserted || !now || !item.additionalTextEdits?.length) return
  // These edits sit in the import block above the cursor; if that part changed meanwhile, they no longer apply.
  for (const edit of item.additionalTextEdits) {
    const end = toOffset(now, edit.range.end)
    if (!inserted.slice(0, Math.min(end, inserted.length)).eq(now.slice(0, end))) return
  }
  dispatchTo(path, { changes: toChanges(now, item.additionalTextEdits), userEvent: 'input.complete' })
}

// --- navigation ------------------------------------------------------------------------------------------------------

export async function goToDefinition(path: string, offset: number, method = 'textDocument/definition'): Promise<boolean> {
  const session = currentSession()
  if (!session) return false
  const result = await requestAt<LspLocation | LspLocation[]>(path, offset, method)
  const location = Array.isArray(result) ? result[0] : result
  const target = location && pathOfUri(session.rootUri, location.uri)
  if (!location || !target) return false
  await openFile(target.path, { line: location.range.start.line + 1, column: location.range.start.character + 1 }, { external: target.external })
  return true
}

export async function findReferences(path: string, offset: number): Promise<SearchHit[]> {
  const session = currentSession()
  if (!session) return []
  const locations = await requestAt<LspLocation[]>(path, offset, 'textDocument/references', { context: { includeDeclaration: true } }) ?? []
  const texts = new Map<string, Promise<Text>>()
  const hits = await Promise.all(locations.map(async ({ uri, range }): Promise<SearchHit | null> => {
    const target = pathOfUri(session.rootUri, uri)
    // The engine's own declarations are not interesting results.
    if (!target || target.external) return null
    if (!texts.has(target.path)) texts.set(target.path, currentText(target.path))
    const doc = await texts.get(target.path)!
    const preview = range.start.line < doc.lines ? doc.line(range.start.line + 1).text : ''
    return { path: target.path, line: range.start.line + 1, column: range.start.character + 1, length: range.end.line === range.start.line ? range.end.character - range.start.character : 0, preview }
  }))
  return hits.filter(h => h !== null).sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column)
}
async function currentText(path: string): Promise<Text> {
  return bufferOf(path)?.state.doc ?? Text.of((await backend.readText(path)).content.split(/\r\n?|\n/))
}

// --- rename and format -----------------------------------------------------------------------------------------------

interface WorkspaceEdit { changes?: Record<string, TextEdit[]>; documentChanges?: { textDocument: { uri: string }; edits: TextEdit[] }[] }

/** Renames everywhere. Open files are edited in place (undoable, unsaved); closed files are rewritten on disk. */
export async function renameSymbol(path: string, offset: number, newName: string): Promise<{ edited: string[]; written: string[] }> {
  const session = currentSession()
  const edited: string[] = [], written: string[] = []
  if (!session) return { edited, written }
  const edit = await requestAt<WorkspaceEdit>(path, offset, 'textDocument/rename', { newName })
  const files = [...Object.entries(edit?.changes ?? {}), ...(edit?.documentChanges ?? []).map(d => [d.textDocument.uri, d.edits] as const)]
    .map(([uri, edits]) => ({ target: pathOfUri(session.rootUri, uri), edits })).filter(f => f.edits.length)
  if (files.some(f => !f.target || f.target.external)) throw new Error('This name is defined outside the project and cannot be renamed.')
  // Read everything first, so a failure leaves all files untouched.
  const closed = await Promise.all(files.filter(f => !documents.has(f.target!.path)).map(async f => ({ path: f.target!.path, edits: f.edits, file: await backend.readText(f.target!.path) })))
  for (const { path: target, edits, file } of closed) {
    const eol = file.content.includes('\r\n') ? '\r\n' : '\n'
    const state = EditorState.create({ doc: file.content })
    const next = state.update({ changes: toChanges(state.doc, edits) }).state.doc
    await backend.writeText(target, next.sliceString(0, undefined, eol), file.hash)
    written.push(target)
  }
  for (const { target, edits } of files) {
    const buffer = bufferOf(target!.path)
    if (!buffer) continue
    dispatchTo(target!.path, { changes: toChanges(buffer.state.doc, edits), userEvent: 'rename' })
    edited.push(target!.path)
  }
  return { edited, written }
}

export async function formatScript(path: string): Promise<boolean> {
  const session = currentSession()
  const buffer = bufferOf(path)
  if (!session || !buffer) return false
  session.client.sync()
  const doc = buffer.state.doc
  const edits = await session.client.request<unknown, TextEdit[] | null>('textDocument/formatting', { textDocument: { uri: joinUri(session.rootUri, path) }, options: { tabSize: 2, insertSpaces: true } })
  if (bufferOf(path)?.state.doc !== doc) return false
  if (edits?.length) dispatchTo(path, { changes: toChanges(doc, edits), userEvent: 'format' })
  return true
}

// --- commands on the current view ------------------------------------------------------------------------------------

const run = (label: string, action: (path: string, view: EditorView) => Promise<unknown>) => (view: EditorView): boolean => {
  const path = pathOfView(view)
  if (!path || !currentSession()) return false
  action(path, view).catch(e => reportError(label, e))
  return true
}
const cursor = (view: EditorView): number => view.state.selection.main.head

export const definitionCommand = run('Go to definition', async (path, view) => { if (!await goToDefinition(path, cursor(view))) toast('No definition found') })
export const typeDefinitionCommand = run('Go to type definition', async (path, view) => { if (!await goToDefinition(path, cursor(view), 'textDocument/typeDefinition')) toast('No type definition found') })
export const referencesCommand = run('Find references', async (path, view) => {
  const word = view.state.wordAt(cursor(view))
  const hits = await findReferences(path, cursor(view))
  if (!hits.length) { toast('No references found'); return }
  showHits(`References to ${word ? view.state.sliceDoc(word.from, word.to) : 'symbol'}`, hits)
  openPanel('search')
})
export const renameCommand = run('Rename', async (path, view) => {
  const offset = cursor(view)
  const prepared = await requestAt<LspRange | { range: LspRange; placeholder: string }>(path, offset, 'textDocument/prepareRename').catch(() => null)
  if (!prepared) { toast('This cannot be renamed', 'warn'); return }
  const range = 'range' in prepared ? prepared.range : prepared
  const doc = view.state.doc
  const old = doc.sliceString(toOffset(doc, range.start), toOffset(doc, range.end))
  const name = await promptDialog({ title: 'Rename symbol', message: `New name for "${old}":`, value: old, validate: v => /^[A-Za-z_$][\w$]*$/.test(v) ? null : 'Not a valid identifier' })
  if (!name || name === old) return
  if (view.state.doc !== doc) { toast('The file changed. Try again.', 'warn'); return }
  const { edited, written } = await renameSymbol(path, offset, name)
  toast(`Renamed in ${edited.length + written.length} file${edited.length + written.length === 1 ? '' : 's'}`)
})

export function installLspFeatures(): void {
  setEditorExtensions([
    EditorState.languageData.of(() => [{ autocomplete: completionSource }]),
    keymap.of([
      { key: 'F12', run: definitionCommand, preventDefault: true }, { key: 'Ctrl-F12', run: typeDefinitionCommand, preventDefault: true },
      { key: 'Shift-F12', run: referencesCommand, preventDefault: true }, { key: 'F2', run: renameCommand, preventDefault: true },
    ]),
    EditorView.domEventHandlers({
      mousedown: (event, view) => {
        if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (pos === null || !view.state.wordAt(pos)) return false
        view.dispatch({ selection: { anchor: pos } })
        return definitionCommand(view)
      },
    }),
  ] satisfies Extension)
}

