import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { TestBackend } from './testBackend'

const main = `import { Color3 } from "@babylonjs/core"
import { helper } from "./util"

const wrong: number = helper(1)
export const tint = new Color3(1, 0, 0)
`
const test = new TestBackend({
  'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'ESNext', module: 'ESNext', moduleResolution: 'bundler', noEmit: true, skipLibCheck: true, types: [], lib: ['ESNext', 'DOM'] }, include: ['Assets', '.studio/types'] }),
  '.studio/types/shim.d.ts': `/// <reference path="${path.resolve('node_modules/babylonjs/babylon.d.ts').replaceAll('\\', '/')}" />\ndeclare module "@babylonjs/core" { export = BABYLON }\n`,
  'Assets/main.ts': main,
  'Assets/util.ts': 'export function helper(a: number): string { return String(a) }\nexport function extraThing(): void {}\n',
  'Assets/other file.ts': 'import { helper } from "./util"\r\nexport const y = helper(2)\r\n',
})
vi.mock('@/lib/backend', async original => ({ ...await original<object>(), backend: new Proxy({}, { get: (_t, key) => Reflect.get(test.backend, key) }) }))
vi.mock('@/layout', () => ({ showCodePanel: vi.fn(), codePathOf: () => null, layoutState: { activePanel: '' } }))

const docs = await import('@/stores/documents')
const project = await import('@/stores/project')
const lsp = await import('./lsp')
const features = await import('./lspFeatures')
await import('./services')

const until = (check: () => unknown) => vi.waitFor(() => { if (!check()) throw new Error('not yet') }, { timeout: 25_000, interval: 25 })
const problems = (p: string) => docs.problems.get(p) ?? []
const at = (p: string, text: string) => { const i = docs.bufferOf(p)!.state.doc.toString().indexOf(text); if (i < 0) throw new Error(`no ${text}`); return i }

beforeAll(async () => { await project.openProject(test.root); await docs.openFile('Assets/main.ts'); await until(() => lsp.lspState.status === 'ready') }, 40_000)
afterAll(async () => { await lsp.stopLsp(); test.dispose() })

describe('native TypeScript server through the editor code', () => {
  it('reports type errors with positions, and Babylon types resolve', async () => {
    await until(() => problems('Assets/main.ts').length)
    expect(problems('Assets/main.ts')).toMatchObject([{ line: 4, column: 7, severity: 'error', source: 'ts(2322)' }])
  }, 30_000)

  it('completes members of Babylon classes and auto-imports from other files', async () => {
    docs.dispatchTo('Assets/main.ts', { changes: { from: docs.bufferOf('Assets/main.ts')!.state.doc.length, insert: 'tint.toH\nextraTh' } })
    const members = await features.requestCompletions('Assets/main.ts', at('Assets/main.ts', 'tint.toH') + 8, null)
    expect(members!.items.map(i => i.label)).toContain('toHexString')
    const list = await features.requestCompletions('Assets/main.ts', docs.bufferOf('Assets/main.ts')!.state.doc.length, null)
    const item = list!.items.find(i => i.label === 'extraThing')!
    const resolved = await features.resolveCompletion({ data: list!.itemDefaults?.data, ...item })
    expect(resolved.additionalTextEdits?.map(e => e.newText).join('')).toContain('extraThing')
    docs.dispatchTo('Assets/main.ts', { changes: { from: main.length, to: docs.bufferOf('Assets/main.ts')!.state.doc.length } })
    expect(docs.isDirty('Assets/main.ts')).toBe(false)
  })

  it('goes to definitions in project files and in read-only declarations', async () => {
    expect(await features.goToDefinition('Assets/main.ts', at('Assets/main.ts', 'helper(1)'))).toBe(true)
    expect(docs.bufferOf('Assets/util.ts')!.reveal).toEqual({ line: 1, column: 17 })
    expect(await features.goToDefinition('Assets/main.ts', at('Assets/main.ts', 'Color3(1'))).toBe(true)
    const external = [...docs.documents.values()].find(d => d.external)!
    expect(external.path).toMatch(/babylonjs\/babylon\.d\.ts$/)
    expect(docs.bufferOf(external.path)!.state.readOnly).toBe(true)
    await docs.closeDocument(external.path)
  }, 20_000)

  it('finds references in open and closed files', async () => {
    const hits = await features.findReferences('Assets/util.ts', at('Assets/util.ts', 'helper'))
    expect(new Set(hits.map(h => h.path))).toEqual(new Set(['Assets/main.ts', 'Assets/other file.ts', 'Assets/util.ts']))
    expect(hits.find(h => h.path === 'Assets/other file.ts' && h.line === 2)!.preview).toContain('helper(2)')
  })

  it('renames across open and closed files, keeping line endings', async () => {
    const result = await features.renameSymbol('Assets/util.ts', at('Assets/util.ts', 'helper'), 'assist')
    expect(result.written).toEqual(['Assets/other file.ts'])
    expect(new Set(result.edited)).toEqual(new Set(['Assets/util.ts', 'Assets/main.ts']))
    expect(docs.bufferOf('Assets/util.ts')!.state.doc.toString()).toContain('function assist(')
    expect(test.text('Assets/other file.ts')).toMatch(/assist/)
    expect(test.text('Assets/other file.ts')).toContain('\r\n')
    expect(await docs.saveAll()).toBe(true)
    expect(test.text('Assets/util.ts')).toContain('function assist(')
  })

  it('re-checks open files after an unsaved edit elsewhere', async () => {
    docs.dispatchTo('Assets/util.ts', { changes: { from: at('Assets/util.ts', 'string'), to: at('Assets/util.ts', 'string') + 'string { return String(a)'.length, insert: 'number { return a' } })
    await until(() => !problems('Assets/main.ts').some(p => p.source === 'ts(2322)'))
  }, 30_000)

  it('formats', async () => {
    docs.dispatchTo('Assets/util.ts', { changes: { from: 0, insert: 'export const   a={b:1}\n' } })
    expect(await features.formatScript('Assets/util.ts')).toBe(true)
    expect(docs.bufferOf('Assets/util.ts')!.state.doc.line(1).text).toBe('export const a = { b: 1 }')
    await docs.saveDocument('Assets/util.ts')
  })

  it('sees files changed outside the editor, and checks closed files on request', async () => {
    test.put('Assets/late.ts', 'export const bad: string = 5\n')
    test.changed(['created', 'Assets/late.ts'])
    await until(() => project.project.files.some(f => f.path === 'Assets/late.ts'))
    await lsp.checkAllScripts()
    expect(problems('Assets/late.ts')).toMatchObject([{ line: 1, source: 'ts(2322)' }])
    test.put('Assets/late.ts', 'export const bad: string = "5"\n')
    test.changed(['modified', 'Assets/late.ts'])
    await until(() => !problems('Assets/late.ts').length)
  }, 30_000)

  it('restarts after a crash and keeps working', async () => {
    test.processes.at(-1)!.kill()
    await until(() => lsp.lspState.status === 'restarting')
    await until(() => lsp.lspState.status === 'ready')
    docs.dispatchTo('Assets/main.ts', { changes: { from: 0, insert: 'const oops: string = 1\n' } })
    await until(() => problems('Assets/main.ts').some(p => p.line === 1 && p.source === 'ts(2322)'))
  }, 40_000)
})

describe('documents and changes on disk', () => {
  it('reloads clean files, and reports a conflict for edited ones', async () => {
    const p = 'Assets/util.ts'
    test.put(p, '// new\n'); test.changed(['modified', p])
    await until(() => docs.bufferOf(p)!.state.doc.toString() === '// new\n')
    expect(docs.isDirty(p)).toBe(false)
    docs.dispatchTo(p, { changes: { from: 0, insert: '// mine\n' } })
    test.put(p, '// theirs\n'); test.changed(['modified', p])
    await until(() => docs.documents.get(p)!.conflict)
    expect(await docs.saveDocument(p)).toBe(false)
    expect(test.text(p)).toBe('// theirs\n')
    await docs.resolveConflict(p, 'mine')
    expect(test.text(p)).toBe('// mine\n// new\n')
  })
  it('never overwrites a change it has not seen yet', async () => {
    const p = 'Assets/util.ts'
    docs.dispatchTo(p, { changes: { from: 0, insert: 'x' } })
    test.put(p, '// unseen\n')
    expect(await docs.saveDocument(p)).toBe(false)
    expect(test.text(p)).toBe('// unseen\n')
    await docs.resolveConflict(p, 'disk')
    expect(docs.bufferOf(p)!.state.doc.toString()).toBe('// unseen\n')
  })
  it('follows a rename with unsaved edits, and keeps edits when the file is deleted', async () => {
    const from = 'Assets/util.ts', to = 'Assets/tools/util2.ts'
    docs.dispatchTo(from, { changes: { from: 0, insert: '// edit\n' } })
    test.put(to, test.text(from)); (await import('node:fs')).rmSync(test.abs(from))
    test.changed(['removed', from], ['created', to])
    await until(() => docs.documents.has(to))
    expect(docs.documents.has(from)).toBe(false)
    expect(docs.isDirty(to)).toBe(true)
    ;(await import('node:fs')).rmSync(test.abs(to))
    test.changed(['removed', to])
    await until(() => docs.documents.get(to)?.missing)
    expect(await docs.saveDocument(to)).toBe(true)
    expect(test.text(to)).toMatch(/^\/\/ edit/)
  })
})
