// Collects everything the editor ships besides its own binary into src-tauri/resources.
// Rebuilds the web and native players and the dedicated server only when their sources changed.
import { execFileSync, execSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { releaseEnv } from './release-env.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'src-tauri', 'resources')
const exe = process.platform === 'win32' ? '.exe' : ''
const require = createRequire(join(root, 'package.json'))

function files(path) {
  if (!existsSync(path)) return []
  if (!statSync(path).isDirectory()) return [path]
  return readdirSync(path, { withFileTypes: true }).flatMap(e => (e.name === 'node_modules' ? [] : files(join(path, e.name))))
}
const newest = paths => Math.max(0, ...paths.flatMap(files).map(f => statSync(f).mtimeMs))

/** Mirrors a file or folder, skipping it when nothing differs in size or is newer. */
function mirror(from, to) {
  if (!existsSync(from)) throw new Error(`Missing ${from}`)
  if (statSync(from).isDirectory()) {
    const names = new Set(readdirSync(from))
    mkdirSync(to, { recursive: true })
    for (const old of readdirSync(to)) if (!names.has(old) && old !== '.keep') rmSync(join(to, old), { recursive: true, force: true })
    for (const name of names) mirror(join(from, name), join(to, name))
    return
  }
  const a = statSync(from)
  const b = statSync(to, { throwIfNoEntry: false })
  if (b && b.size === a.size && b.mtimeMs >= a.mtimeMs - 10) return // copied timestamps lose precision
  mkdirSync(dirname(to), { recursive: true })
  cpSync(from, to, { preserveTimestamps: true })
  console.log(`  ${to.slice(root.length + 1)}`)
}

/** Removes files from `copy` that `original` no longer has. */
function prune(copy, original) {
  if (!existsSync(copy)) return 0
  let gone = 0
  for (const e of readdirSync(copy, { withFileTypes: true })) {
    const at = join(copy, e.name), from = join(original, e.name)
    if (e.isDirectory() && existsSync(from)) gone += prune(at, from)
    else if (!existsSync(from)) { rmSync(at, { recursive: true, force: true }); gone++ }
  }
  return gone
}

console.log('Preparing editor resources')

// Web player (lean and full), dedicated server and the script API typings.
const dist = join(root, 'dist-player')
const stamp = join(dist, 'lean-names.json')
const sources = ['packages', 'player', 'server', 'package.json', 'pnpm-lock.yaml'].map(p => join(root, p))
if (!existsSync(stamp) || !existsSync(join(dist, 'types/studio.d.ts')) || !existsSync(join(dist, 'server/server.mjs')) || newest(sources) > statSync(stamp).mtimeMs) {
  execSync('pnpm run build:player', { cwd: root, stdio: 'inherit' })
}
for (const part of ['lean', 'full', 'server', 'lean-names.json']) mirror(join(dist, part), join(out, 'web-player', part))
mirror(join(dist, 'types/studio.d.ts'), join(out, 'types/studio.d.ts'))
mirror(join(root, 'node_modules/babylonjs/babylon.d.ts'), join(out, 'types/babylon.d.ts'))

// Native TypeScript compiler, used as the language server. It finds its lib.*.d.ts files next to itself.
const wrapper = createRequire(require.resolve('typescript-native/package.json'))
const native = dirname(wrapper.resolve(`@typescript/typescript-${process.platform}-${process.arch}/package.json`))
mirror(join(native, 'lib'), join(out, 'tsc'))
for (const notice of ['LICENSE', 'NOTICE.txt']) if (existsSync(join(native, notice))) cpSync(join(native, notice), join(out, 'tsc', notice), { preserveTimestamps: true })

// Standalone game player. Cargo decides whether it is up to date and reports where the binary is.
const log = execFileSync('cargo', ['build', '--release', '-p', 'studio-player', '--message-format=json-render-diagnostics'], { cwd: root, env: releaseEnv(), stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28, encoding: 'utf8' })
const player = log.split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l)).findLast(m => m.reason === 'compiler-artifact' && m.executable && m.target.name === 'studio-player')
if (!player) throw new Error('cargo did not report a studio-player executable')
mirror(player.executable, join(out, 'player', `studio-player${exe}`))

// Tauri copies the web player next to the editor but never removes chunks of older builds, which every exported game would then carry.
const stale = prune(join(dirname(player.executable), 'web-player'), join(out, 'web-player'))
if (stale) console.log(`  removed ${stale} outdated web player files`)
if (!exe) for (const file of ['tsc/tsc', 'player/studio-player']) chmodSync(join(out, file), 0o755)

const { version } = JSON.parse(readFileSync(join(native, 'package.json'), 'utf8'))
console.log(`Resources ready (TypeScript ${version}).`)
