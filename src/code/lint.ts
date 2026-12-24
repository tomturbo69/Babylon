/** Checks open documents as they change: the Rust compiler, the real GPU driver for shaders, and JSON syntax. */
import { setDiagnostics, type Diagnostic as EditorDiagnostic } from '@codemirror/lint'
import type { Text } from '@codemirror/state'
import type { CompiledShader } from '@studio/runtime/types'
import { backend, errorMessage, type Diagnostic } from '@/lib/backend'
import { bufferOf, documents, onDocumentEvent, problems, setProblems } from '@/stores/documents'
import { onFilesChanged, project } from '@/stores/project'
import { reactive } from 'vue'
import { checkAllScripts } from './lsp'
import { isScript } from './setup'

// --- GPU check -------------------------------------------------------------------------------------------------------

let gl: WebGL2RenderingContext | null = null
function context(): WebGL2RenderingContext | null {
  if (!gl || gl.isContextLost()) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    gl = canvas.getContext('webgl2', { antialias: false, depth: false, powerPreference: 'low-power' })
  }
  return gl
}

/** Compiles the shader with the graphics driver and reports errors at their line in the user's file. */
export async function driverDiagnostics(path: string, shader: CompiledShader): Promise<Diagnostic[]> {
  const { compileSurfaceShaderHarness, parseShaderLog } = await import('@studio/runtime/shaderPlugin')
  const g = context()
  if (!g) return []
  const source = compileSurfaceShaderHarness(shader)
  const found = new Map<string, Diagnostic>()
  for (const [type, stage, code] of [[g.VERTEX_SHADER, 'vertex', source.vertex], [g.FRAGMENT_SHADER, 'surface', source.fragment]] as const) {
    const object = g.createShader(type)
    // A lost context returns null or fails without a log; that says nothing about the code.
    if (!object) continue
    g.shaderSource(object, code)
    g.compileShader(object)
    if (!g.getShaderParameter(object, g.COMPILE_STATUS) && !g.isContextLost()) {
      for (const error of parseShaderLog(g.getShaderInfoLog(object) ?? '')) {
        const line = error.line || shader.lines[stage] || 1
        // Shared helpers fail in both stages; report them once.
        found.set(`${line}:${error.message}`, { path, line, column: 1, severity: 'error', message: error.message, source: 'glsl' })
      }
    }
    g.deleteShader(object)
  }
  return [...found.values()]
}

/** Points at the quoted name in "'foo' : undeclared identifier" when it occurs on the line. */
function locate(doc: Text, d: Diagnostic): Diagnostic {
  if (d.line > doc.lines) return d
  const text = doc.line(d.line).text
  const name = /^'([^']+)'/.exec(d.message)?.[1]
  const at = name ? text.search(new RegExp(`(?<!\\w)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`)) : -1
  return at >= 0 ? { ...d, column: at + 1, endLine: d.line, endColumn: at + 1 + name!.length } : { ...d, column: text.search(/\S|$/) + 1, endLine: d.line, endColumn: text.length + 1 }
}

// --- JSON ------------------------------------------------------------------------------------------------------------

export function jsonDiagnostics(path: string, source: string): Diagnostic[] {
  if (!source.trim()) return [{ path, line: 1, column: 1, severity: 'error', message: 'The file is empty', source: 'json' }]
  try { JSON.parse(source); return [] } catch (e) {
    const message = errorMessage(e)
    const at = /position (\d+)/.exec(message)
    const before = source.slice(0, at ? Number(at[1]) : source.length)
    const line = before.split('\n').length
    return [{ path, line, column: before.length - before.lastIndexOf('\n'), severity: 'error', message: message.replace(/\s*(in JSON )?at position \d+.*$/s, ''), source: 'json' }]
  }
}

// --- scheduling ------------------------------------------------------------------------------------------------------

const timers = new Map<string, ReturnType<typeof setTimeout>>()
function schedule(path: string, delay: number): void {
  clearTimeout(timers.get(path))
  timers.set(path, setTimeout(() => { timers.delete(path); void lint(path) }, delay))
}

async function lint(path: string): Promise<void> {
  const doc = documents.get(path)
  const text = bufferOf(path)?.state.doc
  if (!doc || !text || doc.external) return
  const source = text.toString()
  const current = (): boolean => bufferOf(path)?.state.doc === text
  try {
    if (doc.language === 'json') setProblems('json', path, jsonDiagnostics(path, source))
    else if (isScript(path)) {
      const list = await backend.checkSource(path, source)
      if (current()) setProblems('compile', path, list)
    } else if (path.endsWith('.pbr.glsl')) {
      const { shader, diagnostics } = await backend.shaderCompile(path, source)
      if (!current()) return
      setProblems('compile', path, diagnostics)
      const driver = shader ? await driverDiagnostics(path, shader) : []
      if (current()) setProblems('shader', path, driver.map(d => locate(text, d)))
    }
  } catch (e) { console.warn(`Could not check ${path}:`, errorMessage(e)) }
}

export const checkState = reactive({ running: false })
/** Checks every script and shader in the project, open or not. */
export async function checkProject(): Promise<void> {
  if (!project.info || checkState.running) return
  checkState.running = true
  const root = project.info.root
  try {
    const [compiled] = await Promise.all([backend.checkProject(), checkAllScripts()])
    if (project.info?.root !== root) return
    const byPath = new Map<string, Diagnostic[]>()
    for (const d of compiled) byPath.set(d.path, [...byPath.get(d.path) ?? [], d])
    for (const file of project.files) {
      // Open documents are checked live, including their unsaved edits.
      if (!file.isDir && (file.assetType === 'script' || file.assetType === 'shader') && !documents.has(file.path)) setProblems('compile', file.path, byPath.get(file.path) ?? [])
    }
  } finally { checkState.running = false }
}

// --- showing problems in the editor ----------------------------------------------------------------------------------

/** Pushes the merged problems of a document into its view. */
export function showProblems(path: string): void {
  const view = bufferOf(path)?.view
  if (!view) return
  const doc = view.state.doc
  const list = (problems.get(path) ?? []).filter(d => d.line <= doc.lines).map((d): EditorDiagnostic => {
    const line = doc.line(d.line)
    const from = Math.min(line.to, line.from + d.column - 1)
    let to = from
    if (d.endLine && d.endColumn && d.endLine <= doc.lines) { const end = doc.line(d.endLine); to = Math.min(end.to, end.from + d.endColumn - 1) }
    else to = view.state.wordAt(from)?.to ?? Math.min(line.to, from + 1)
    return { from, to: Math.max(from, to), severity: d.severity, message: d.message, source: d.source }
  })
  view.dispatch(setDiagnostics(view.state, list.sort((a, b) => a.from - b.from)))
}

export function startLintService(): void {
  for (const path of documents.keys()) schedule(path, 0)
  onDocumentEvent(event => {
    if (event.type === 'opened') schedule(event.path, 0)
    else if (event.type === 'changed') schedule(event.path, 350)
    else if (event.type === 'closed') { clearTimeout(timers.get(event.path)); timers.delete(event.path) }
  })
  // A script's relative imports may have appeared or gone.
  onFilesChanged(changes => {
    if (changes.some(c => c.kind !== 'modified')) for (const path of documents.keys()) if (isScript(path)) schedule(path, 200)
  })
}
