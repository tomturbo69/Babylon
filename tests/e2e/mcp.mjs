// End-to-end check of the MCP server with the official MCP client, over HTTP and over `--mcp-stdio`.
// Usage: node tests/e2e/mcp.mjs <editor.exe> [screenshot dir] [port]
// Uses its own mcp.json (STUDIO_MCP_CONFIG) and a temporary project; the recent list entry is removed at the end.
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { launch } from './harness.mjs'

const [exe, shots, portArg] = process.argv.slice(2)
const port = Number(portArg ?? 39391), token = 'e2e0'.repeat(16), url = `http://127.0.0.1:${port}/mcp`
const dir = await mkdtemp(join(tmpdir(), 'studio-e2e-'))
const root = join(dir, 'Mcp'), config = join(dir, 'mcp.json')
await writeFile(config, JSON.stringify({ enabled: true, port, token }))
const env = { STUDIO_MCP_CONFIG: config }
const app = await launch(exe, 9470, env)
const p = app.page
let failed = 0
async function step(name, run) {
  const t = Date.now()
  try { const note = await run(); console.log(`ok    ${name}${note ? `: ${note}` : ''} (${Date.now() - t} ms)`) }
  catch (e) { failed++; console.log(`FAIL  ${name}: ${String(e.message).split('\n').slice(0, 4).join(' | ')}`); if (shots) await p.screenshot({ path: join(shots, `fail-${failed}.png`) }).catch(() => {}) }
}
const assert = (ok, message) => { if (!ok) throw new Error(message) }
const post = (body, headers = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })

const TOOLS = ['list_files', 'read_file', 'write_file', 'edit_file', 'create_folder', 'rename_path', 'delete_path', 'search_files', 'check_project', 'get_scripting_reference', 'build_game',
  'get_editor_state', 'get_scene', 'get_entities', 'create_entity', 'update_entity', 'delete_entities', 'duplicate_entities', 'instantiate_prefab', 'set_environment', 'select_entities',
  'open_scene', 'save_all', 'undo', 'redo', 'set_play_state', 'get_console', 'screenshot',
  'get_streets', 'create_street', 'update_streets', 'delete_streets', 'generate_buildings', 'open_tool_window', 'viewport_input']
let http, stdio
/** Parsed JSON of a successful call. */
async function call(name, args = {}, client = http) {
  const result = await client.callTool({ name, arguments: args })
  const text = result.content.find(c => c.type === 'text')?.text ?? ''
  if (result.isError) throw new Error(`${name} failed: ${text}`)
  try { return JSON.parse(text) } catch { return text }
}
/** The sentence of a call that must fail. */
async function refused(name, args = {}, client = http) {
  const result = await client.callTool({ name, arguments: args })
  assert(result.isError === true, `${name} should have failed: ${JSON.stringify(result.content).slice(0, 200)}`)
  return result.content[0].text
}
/** Share of pixels that differ from the first one: a blank picture gives 0. */
const variety = base64 => p.evaluate(async b => {
  const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${b}`)).blob())
  const canvas = new OffscreenCanvas(image.width, image.height), g = canvas.getContext('2d')
  g.drawImage(image, 0, 0)
  const d = g.getImageData(0, 0, image.width, image.height).data
  let other = 0
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 24) other++
  return { width: image.width, height: image.height, share: other / (d.length / 4) }
}, base64)
const SCRIPT = `import { Behaviour } from '@studio/runtime'\n\nexport default class McpProbe extends Behaviour {\n  speed = 2\n  onStart() { this.log('mcp probe started ' + this.speed) }\n}\n`

try {
  await step('create project', async () => {
    await p.getByRole('button', { name: 'New project' }).click({ timeout: 15000 })
    await p.getByLabel('Name').fill('Mcp'); await p.getByPlaceholder('Choose a folder').fill(dir)
    await p.getByRole('button', { name: 'Create project' }).click()
    await p.getByText('Hero Crate').waitFor({ timeout: 15000 }); await p.waitForTimeout(1500)
  })
  await step('requests without the token, from a web page or for another host are refused', async () => {
    const status = async (headers, method = 'POST') => (await fetch(url, { method, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: method === 'POST' ? '{"jsonrpc":"2.0","id":1,"method":"ping"}' : undefined })).status
    const auth = { authorization: `Bearer ${token}` }
    const got = [await status({}), await status({ authorization: 'Bearer wrong' }), await status({ ...auth, origin: 'https://example.com' }), await status(auth, 'GET'), await status(auth)]
    assert(got.join() === '401,401,403,405,200', got.join())
    assert((await fetch(`http://localhost:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', ...auth, host: 'evil.example' }, body: '{}' }).catch(() => ({ status: 403 }))).status >= 400, 'foreign host accepted')
    return got.join(' ')
  })
  await step('protocol faults are JSON-RPC errors', async () => {
    const bad = await (await post('{not json')).json()
    const unknown = await (await post({ jsonrpc: '2.0', id: 7, method: 'no/such' })).json()
    assert(bad.error?.code === -32700 && unknown.error?.code === -32601 && unknown.id === 7, JSON.stringify([bad, unknown]))
    assert((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status === 202, 'notification not accepted')
  })
  await step('the official client connects over HTTP and lists the tools', async () => {
    http = new Client({ name: 'studio-e2e', version: '1.0.0' })
    await http.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
    const { tools } = await http.listTools()
    const names = tools.map(t => t.name)
    assert(TOOLS.every(t => names.includes(t)) && names.length === TOOLS.length, `tools differ: missing ${TOOLS.filter(t => !names.includes(t))}, extra ${names.filter(t => !TOOLS.includes(t))}`)
    assert(tools.every(t => t.description?.length > 30 && t.inputSchema?.type === 'object'), 'a tool lacks a description or schema')
    assert((http.getInstructions() ?? '').length > 50, 'no server instructions')
    return `${names.length} tools, protocol ${http.transport.protocolVersion ?? '?'}, server ${JSON.stringify(http.getServerVersion())}`
  })
  let crate, ball
  await step('reads the editor state and the scene', async () => {
    const state = await call('get_editor_state')
    assert(state.project?.name === 'Mcp' && state.scene?.path?.endsWith('.scene.json') && state.playState === 'stopped', JSON.stringify(state))
    const tree = await call('get_scene')
    crate = tree.entities.find(e => e.name === 'Hero Crate')
    assert(crate && Array.isArray(crate.components) && !tree.entities[0].transform, 'tree view is wrong')
    const [full] = await call('get_entities', { ids: [crate.id] })
    assert(full.transform && full.components.mesh, 'get_entities lacks the definition')
    assert((await call('get_scene', { detail: 'full' })).entities.length === tree.entities.length, 'full scene differs')
    return `${tree.entities.length} entities`
  })
  await step('creates an entity that appears in the editor, with defaults filled in', async () => {
    ball = await call('create_entity', { name: 'MCP Ball', transform: { position: { x: 0, y: 3, z: 0 } }, components: { mesh: { kind: 'primitive', shape: 'sphere' }, material: { color: '#ff0000' }, physics: { body: 'dynamic' } } })
    assert(ball.id && ball.transform.scale.x === 1 && ball.transform.position.y === 3 && ball.components.material.color === '#ff0000' && typeof ball.components.material.roughness === 'number' && ball.components.physics.mass > 0, JSON.stringify(ball))
    await p.getByText('MCP Ball', { exact: true }).first().waitFor({ timeout: 5000 })
    assert((await call('get_editor_state')).scene.dirty === true, 'scene not marked as changed')
  })
  await step('updates, reparents and removes components', async () => {
    // The new parent moves and scales its children: the untouched height keeps its place in the world.
    const [crateDef] = await call('get_entities', { ids: [crate.id] })
    const moved = await call('update_entity', { id: ball.id, name: 'MCP Sphere', parent: crate.id, transform: { position: { x: 1.5 } }, components: { physics: null, light: { kind: 'point', color: '#00ff00', intensity: 2 } } })
    assert(moved.name === 'MCP Sphere' && moved.parent === crate.id && moved.transform.position.x === 1.5 && Math.abs(moved.transform.position.y * crateDef.transform.scale.y + crateDef.transform.position.y - 3) < 0.01 && !moved.components.physics && moved.components.light.kind === 'point' && moved.components.mesh, JSON.stringify(moved))
    await p.getByText('MCP Sphere', { exact: true }).first().waitFor({ timeout: 5000 })
    const env = await call('set_environment', { fog: { enabled: true, color: '#223344', density: 0.01 } })
    assert(env.fog.enabled === true && typeof env.clearColor === 'string', JSON.stringify(env))
    await call('select_entities', { ids: [ball.id] })
    assert((await call('get_editor_state')).selection.join() === ball.id, 'selection not set')
  })
  await step('bad arguments get a sentence, not a crash', async () => {
    const messages = [
      await refused('update_entity', { id: 'nope', name: 'x' }),
      await refused('update_entity', { id: crate.id, parent: ball.id }),
      await refused('create_entity', { name: 'Bad', components: { mesh: { kind: 'primitive', shape: 'pyramid' } } }),
      await refused('create_entity', { name: 'Bad', transform: { position: { x: 'left' } } }),
      await refused('read_file', { path: '../outside.txt' }),
      await http.callTool({ name: 'no_such_tool', arguments: {} }).then(() => '', e => e.code === -32602 ? e.message : ''),
    ]
    assert(messages.every(m => m.length > 10 && !m.includes('undefined')), messages.join(' | '))
    assert((await call('get_scene')).entities.every(e => e.name !== 'Bad'), 'a refused entity was created')
    return messages[1]
  })
  await step('every change is one undo step', async () => {
    const count = async () => (await call('get_scene')).entities.length
    const before = await count()
    const { ids } = await call('duplicate_entities', { ids: [crate.id] })
    assert(ids.length === 1 && await count() > before, 'nothing duplicated')
    const undone = await call('undo'); assert(await count() === before, `undo "${undone.label}" did not remove the copy`)
    await call('redo'); assert(await count() > before, 'redo did not bring it back')
    const { removed } = await call('delete_entities', { ids })
    assert(removed.includes(ids[0]) && await count() === before, 'not deleted')
  })
  await step('screenshot shows the edit view', async () => {
    const result = await http.callTool({ name: 'screenshot', arguments: { maxSize: 512 } })
    const image = result.content.find(c => c.type === 'image')
    assert(image?.mimeType === 'image/png', JSON.stringify(result.content).slice(0, 200))
    const v = await variety(image.data)
    assert(Math.max(v.width, v.height) <= 512 && v.width > 100 && v.share > 0.02, JSON.stringify(v))
    if (shots) await writeFile(join(shots, 'mcp-edit.png'), Buffer.from(image.data, 'base64'))
    return `${v.width}x${v.height}, ${(v.share * 100).toFixed(0)} % not background`
  })
  await step('writes a script, sees its errors and fixes them', async () => {
    const path = 'Assets/Scripts/McpProbe.ts'
    const broken = await call('write_file', { path, content: SCRIPT.replace('speed = 2', 'speed = ;'), expectedHash: '' })
    assert(broken.diagnostics.some(d => d.severity === 'error'), 'no diagnostic for a syntax error')
    assert((await refused('write_file', { path, content: 'x', expectedHash: '' })).length > 10, 'overwrote an existing file')
    assert((await refused('edit_file', { path, oldText: 'not in the file', newText: 'x' })).length > 10)
    const fixed = await call('edit_file', { path, oldText: 'speed = ;', newText: 'speed = 2' })
    assert(fixed.replacements === 1 && fixed.diagnostics.length === 0, JSON.stringify(fixed))
    const read = await call('read_file', { path })
    assert(read.content === SCRIPT && read.hash === fixed.hash && read.totalLines >= 6, 'read differs from what was written')
    assert((await call('read_file', { path, offset: 3, limit: 1 })).content.includes('class McpProbe'), 'offset and limit are wrong')
    assert((await call('list_files', { type: 'script' })).some(f => f.path === path), 'not listed')
    assert((await call('search_files', { query: 'mcp probe started' })).some(h => h.path === path), 'not found by search')
    assert((await call('get_scripting_reference')).includes('Behaviour'), 'no scripting reference')
    assert((await call('check_project')).every(d => d.severity !== 'error'), 'project has errors')
  })
  await step('play runs the new script and reports to the console', async () => {
    await call('update_entity', { id: ball.id, components: { scripts: [{ src: 'Assets/Scripts/McpProbe.ts', props: { speed: 5 } }] } })
    const last = (await call('get_console', { limit: 1 }))[0]?.id ?? 0
    assert((await call('set_play_state', { state: 'playing' })).playState === 'playing', 'not playing')
    let lines = []
    for (let i = 0; i < 40 && !lines.some(l => l.message.includes('mcp probe started 5')); i++) { await p.waitForTimeout(150); lines = await call('get_console', { afterId: last }) }
    assert(lines.some(l => l.message.includes('mcp probe started 5')), `console: ${lines.map(l => l.message).join(' / ').slice(0, 300)}`)
    assert((await refused('create_entity', { name: 'During play' })).toLowerCase().includes('play'), 'edit allowed during play')
    const shot = (await http.callTool({ name: 'screenshot', arguments: {} })).content.find(c => c.type === 'image')
    assert((await variety(shot.data)).share > 0.02, 'blank screenshot during play')
    assert((await call('set_play_state', { state: 'paused' })).playState === 'paused', 'not paused')
    assert((await call('set_play_state', { state: 'stopped' })).playState === 'stopped', 'not stopped')
  })
  await step('starting with a broken script says what is wrong and runs the rest', async () => {
    await call('write_file', { path: 'Assets/Scripts/McpProbe.ts', content: SCRIPT.replace("this.log('mcp probe started ' + this.speed)", 'const = 1') })
    const { playState, errors: reason } = await call('set_play_state', { state: 'playing' })
    await call('set_play_state', { state: 'stopped' })
    assert(playState === 'playing' && /McpProbe/.test(reason), JSON.stringify([playState, reason]))
    await call('write_file', { path: 'Assets/Scripts/McpProbe.ts', content: SCRIPT })
    return reason.slice(0, 120)
  })
  await step('save_all writes the scene; rename updates it', async () => {
    assert((await call('save_all')).saved === true, 'not saved')
    const state = await call('get_editor_state')
    assert(state.scene.dirty === false && state.unsavedFiles.length === 0, JSON.stringify(state))
    const onDisk = async () => readFile(join(root, state.scene.path), 'utf8')
    assert((await onDisk()).includes('MCP Sphere'), 'scene file lacks the new entity')
    await call('create_folder', { path: 'Assets/Scripts/Probes' })
    const { updated } = await call('rename_path', { from: 'Assets/Scripts/McpProbe.ts', to: 'Assets/Scripts/Probes/Probe.ts' })
    assert(updated.includes(state.scene.path), `scene not updated: ${updated}`)
    let entity
    for (let i = 0; i < 30 && !entity?.components.scripts?.[0]?.src.endsWith('Probes/Probe.ts'); i++) { await p.waitForTimeout(150); [entity] = await call('get_entities', { ids: [ball.id] }) }
    assert(entity.components.scripts[0].src === 'Assets/Scripts/Probes/Probe.ts', 'the open scene still uses the old path')
  })
  await step('open_scene refuses to drop unsaved changes', async () => {
    const { scene } = await call('get_editor_state')
    await call('update_entity', { id: ball.id, name: 'Unsaved' })
    assert((await refused('open_scene', { path: scene.path })).toLowerCase().includes('unsaved'), 'no warning')
    assert((await call('open_scene', { path: scene.path, discardChanges: true })).path === scene.path, 'not opened')
    assert((await call('get_scene')).entities.some(e => e.name === 'MCP Sphere'), 'saved state not restored')
  })
  await step('builds the game for the web', async () => {
    const result = await call('build_game', { target: 'web' })
    assert(result.ok && existsSync(result.entry) && result.outDir.includes('Builds'), JSON.stringify(result).slice(0, 300))
    return `${result.files} files, ${(result.totalBytes / 1e6).toFixed(1)} MB, ${result.durationMs} ms`
  })
  await step('--mcp-stdio forwards to the running editor', async () => {
    stdio = new Client({ name: 'studio-e2e-stdio', version: '1.0.0' })
    await stdio.connect(new StdioClientTransport({ command: app.child.spawnfile, args: ['--mcp-stdio'], env: { ...process.env, ...env }, stderr: 'pipe' }))
    const names = (await stdio.listTools()).tools.map(t => t.name)
    assert(names.length === TOOLS.length, `${names.length} tools`)
    assert((await call('get_editor_state', {}, stdio)).project.name === 'Mcp', 'wrong state over stdio')
    assert((await stdio.callTool({ name: 'screenshot', arguments: { maxSize: 256 } })).content.some(c => c.type === 'image'), 'no image over stdio')
    assert((await refused('get_entities', { ids: ['nope'] }, stdio)).length > 10)
  })
  console.log(app.problems.length ? `console problems:\n${app.problems.join('\n')}` : 'no console problems')
} finally {
  await http?.close().catch(() => {})
  await p.evaluate(r => window.__TAURI_INTERNALS__.invoke('forget_recent', { root: r }), root).catch(() => {})
  if (stdio) {
    // The proxy outlives the editor and must say so.
    app.child.kill(); await new Promise(r => setTimeout(r, 1500))
    await step('--mcp-stdio explains itself when the editor is not running', async () => {
      const message = await refused('get_editor_state', {}, stdio)
      assert(/running|start/i.test(message), message)
      assert((await stdio.listTools()).tools.length === TOOLS.length, 'tools not listed offline')
      return message.slice(0, 120)
    })
    await stdio.close().catch(() => {})
  }
  await app.close(); await new Promise(r => setTimeout(r, 500)); await rm(dir, { recursive: true, force: true }).catch(e => console.log(`left ${dir}: ${e.message}`))
}
process.exit(failed ? 1 : 0)
