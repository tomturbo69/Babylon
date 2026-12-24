/** Test double for the Tauri commands the code editor uses: a temp folder plus the real native TypeScript server. Node only. */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { FileChange, FileEntry } from '@/lib/backend'

export function nativeServerPath(): string {
  const native = createRequire(path.resolve('package.json')).resolve('typescript-native/package.json')
  const exe = process.platform === 'win32' ? 'tsc.exe' : 'tsc'
  return path.join(path.dirname(createRequire(native).resolve(`@typescript/typescript-${process.platform}-${process.arch}/package.json`)), 'lib', exe)
}

export class TestBackend {
  readonly root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio lsp #')))
  readonly processes: ChildProcess[] = []
  private notify: (changes: FileChange[]) => void = () => {}

  constructor(files: Record<string, string>) { for (const [p, content] of Object.entries(files)) this.put(p, content) }
  put(p: string, content: string): void { const file = this.abs(p); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content) }
  text(p: string): string { return fs.readFileSync(this.abs(p), 'utf8') }
  abs(p: string): string { return path.join(this.root, p) }
  changed(...changes: [FileChange['kind'], string, boolean?][]): void { this.notify(changes.map(([kind, p, isDir]) => ({ kind, path: p, isDir: isDir ?? false }))) }
  dispose(): void { for (const p of this.processes) p.kill(); try { fs.rmSync(this.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* temp folder */ } }

  private list(dir = 'Assets'): FileEntry[] {
    return fs.readdirSync(this.abs(dir), { withFileTypes: true }).flatMap(e => {
      const p = `${dir}/${e.name}`
      const entry: FileEntry = { path: p, name: e.name, isDir: e.isDirectory(), size: 0, modified: 0, assetType: e.isDirectory() ? 'folder' : 'script' }
      return e.isDirectory() ? [entry, ...this.list(p)] : [entry]
    })
  }
  private read(file: string) {
    if (!fs.existsSync(file)) throw { code: 'not_found', message: `not found: ${file}` }
    const content = fs.readFileSync(file, 'utf8')
    return { content, hash: createHash('sha1').update(content).digest('hex') }
  }

  readonly backend = {
    projectOpen: async () => ({ root: this.root, settings: {}, files: this.list(), assetOrigin: '' }),
    projectClose: async () => {},
    list: async () => this.list(),
    readText: async (p: string) => this.read(this.abs(p)),
    readDeclaration: async (p: string) => this.read(p),
    writeText: async (p: string, content: string, expected?: string) => {
      if (expected && fs.existsSync(this.abs(p)) && this.read(this.abs(p)).hash !== expected) throw { code: 'conflict', message: 'changed on disk' }
      this.put(p, content)
      return { hash: this.read(this.abs(p)).hash }
    },
    checkSource: async () => [], checkProject: async () => [],
    onFilesChanged: async (cb: (changes: FileChange[]) => void) => { this.notify = cb; return () => {} },
    lspStart: async (onMessage: (json: string) => void) => {
      const child = spawn(nativeServerPath(), ['--lsp', '--stdio'], { cwd: this.root })
      this.processes.push(child)
      let buffer = Buffer.alloc(0)
      child.stdout.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk])
        for (;;) {
          const head = buffer.indexOf('\r\n\r\n')
          if (head < 0) return
          const length = Number(/Content-Length: (\d+)/i.exec(buffer.toString('utf8', 0, head))![1])
          if (buffer.length < head + 4 + length) return
          onMessage(buffer.toString('utf8', head + 4, head + 4 + length))
          buffer = buffer.subarray(head + 4 + length)
        }
      })
      child.on('exit', () => onMessage('{"jsonrpc":"2.0","method":"$/studio/exited"}'))
      return { sessionId: this.processes.length, rootUri: pathToFileURL(this.root).href }
    },
    lspSend: async (id: number, message: string) => {
      const child = this.processes[id - 1]!
      if (child.exitCode !== null || child.killed) throw { code: 'internal', message: 'server is not running' }
      child.stdin!.write(`Content-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`)
    },
    lspStop: async (id: number) => { this.processes[id - 1]!.kill() },
  }
}
