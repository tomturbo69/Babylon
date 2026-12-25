// End-to-end check of the street tools: real mouse in the 3D view, the panel in a second Tauri window, and MCP.
// Usage: node tests/e2e/streets.mjs <editor.exe> [screenshot dir] [port]
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { launch } from './harness.mjs'

const [exe, shots, portArg] = process.argv.slice(2)
const port = Number(portArg ?? 39392), token = 'e2e1'.repeat(16)
const dir = await mkdtemp(join(tmpdir(), 'studio-e2e-')), config = join(dir, 'mcp.json')
await writeFile(config, JSON.stringify({ enabled: true, port, token }))
const app = await launch(exe, 9471, { STUDIO_MCP_CONFIG: config }), p = app.page
let failed = 0, http
async function step(name, run) {
  const t = Date.now()
  try { const note = await run(); console.log(`ok    ${name}${note ? `: ${note}` : ''} (${Date.now() - t} ms${app.problems.length ? `, ${app.problems.length} problems so far` : ''})`) }
  catch (e) { failed++; console.log(`FAIL  ${name}: ${String(e.message).split('\n').slice(0, 4).join(' | ')}`); if (shots) await p.screenshot({ path: join(shots, `fail-${failed}.png`) }).catch(() => {}) }
}
const assert = (ok, message) => { if (!ok) throw new Error(message) }
async function call(name, args = {}) {
  const result = await http.callTool({ name, arguments: args }), text = result.content.find(c => c.type === 'text')?.text ?? ''
  if (result.isError) throw new Error(`${name} failed: ${text}`)
  try { return JSON.parse(text) } catch { return text }
}
const picture = async name => { if (!shots) return; const r = await http.callTool({ name: 'screenshot', arguments: { maxSize: 1600 } }); await writeFile(join(shots, `${name}.png`), Buffer.from(r.content.find(c => c.type === 'image').data, 'base64')) }
const net = () => call('get_streets')
const junctions = n => n.nodes.filter(x => x.kind === 'junction')

try {
  await step('create project', async () => {
    await p.getByRole('button', { name: 'New project' }).click({ timeout: 15000 })
    await p.getByLabel('Name').fill('Streets'); await p.getByPlaceholder('Choose a folder').fill(dir)
    await p.getByRole('button', { name: 'Create project' }).click()
    await p.getByText('Hero Crate').waitFor({ timeout: 15000 }); await p.waitForTimeout(1500)
    http = new Client({ name: 'studio-e2e', version: '1.0.0' })
    await http.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  })
  const box = () => p.locator('canvas').first().boundingBox()
  const at = async (x, y) => { const b = await box(); return [b.x + b.width * x, b.y + b.height * y] }
  const click = async (x, y, options) => { const q = await at(x, y); await p.mouse.move(...q); await p.mouse.click(...q, options) }
  // Chromium warns "Program object expected" when a shader is deleted while it still compiles in the background, which does no harm.
  await p.evaluate(() => {
    const P = WebGL2RenderingContext.prototype, compiling = new WeakSet(), seen = window.__programs = { early: 0, dead: 0 }, { linkProgram, deleteProgram, getProgramParameter } = P
    P.linkProgram = function (x) { compiling.add(x); return linkProgram.call(this, x) }
    P.deleteProgram = function (x) { if (x && compiling.has(x)) { compiling.delete(x); seen.early++ } return deleteProgram.call(this, x) }
    P.getProgramParameter = function (x, name) { if (!this.isContextLost() && !this.isProgram(x)) seen.dead++; const value = getProgramParameter.call(this, x, name); if (value && (name === 0x91B1 || name === this.LINK_STATUS)) compiling.delete(x); return value }
  })
  await step('the mouse draws a street and a second one across it', async () => {
    await p.getByRole('button', { name: /Streets Tool/ }).click()
    await click(0.15, 0.6); await click(0.85, 0.6); await p.keyboard.press('Escape')
    await click(0.5, 0.45); await click(0.5, 0.9); await click(0.5, 0.9, { button: 'right' })
    await p.waitForTimeout(300)
    const n = await net()
    assert(junctions(n).length === 1 && n.streets.length === 4, `${junctions(n).length} junctions, ${n.streets.length} streets`)
    assert(n.nodes.every(x => Math.abs(x.aboveGround) < 0.05), JSON.stringify(n.nodes))
    await picture('drawn')
    return `${n.streets.map(s => s.length).join(', ')} m`
  })
  await step('moving the mouse compiles no shaders', async () => {
    await p.evaluate(() => { const P = WebGL2RenderingContext.prototype, link = P.linkProgram; window.__linked = 0; P.linkProgram = function (x) { window.__linked++; return link.call(this, x) } })
    await click(0.3, 0.7)
    for (let i = 0; i < 40; i++) await p.mouse.move(...await at(0.3 + i / 100, 0.7 + (i % 5) / 50))
    const linked = await p.evaluate(() => window.__linked)
    await p.keyboard.press('Escape')
    assert(linked <= 4, `${linked} programs`)
    return `${linked} programs`
  })
  await step('press and drag bends a curve', async () => {
    await p.keyboard.press('2')
    await click(0.2, 0.75)
    const a = await at(0.35, 0.8), b = await at(0.4, 0.7)
    await p.mouse.move(...a); await p.mouse.down(); await p.mouse.move(a[0] + 8, a[1] - 5); await p.mouse.move(...b, { steps: 5 }); await p.mouse.up(); await p.keyboard.press('Escape')
    await p.waitForTimeout(200)
    const s = (await net()).streets.at(-1)
    assert(s.curve === 'curve' && s.handles?.length === 1, JSON.stringify(s))
  })
  await step('shift and drag lifts a point, and one undo puts it back', async () => {
    const before = await net(), node = before.nodes.find(n => n.kind === 'end')
    await p.keyboard.press('Tab')
    const { mode } = await call('viewport_input', { events: [{ type: 'move', at: node.position }, { type: 'down', at: node.position }, { type: 'move', x: 0.5, y: 0.01, shift: true }, { type: 'up', x: 0.5, y: 0.01, shift: true }] })
    const lifted = (await net()).nodes.find(n => n.id === node.id)
    assert(mode === 'edit' && lifted.aboveGround > 1 && Math.abs(lifted.position.x - node.position.x) < 0.01, JSON.stringify([mode, node, lifted]))
    await p.keyboard.press('Control+z'); await p.waitForTimeout(200)
    const back = (await net()).nodes.find(n => n.id === node.id)
    assert(Math.abs(back.position.y - node.position.y) < 0.02, JSON.stringify(back))
    return `${lifted.aboveGround} m`
  })
  let win
  await step('the panel opens as a window of its own and drives the editor', async () => {
    await call('open_tool_window', { tool: 'streets' })
    for (let i = 0; i < 60 && !win; i++) { win = app.browser.contexts().flatMap(c => c.pages()).find(x => x !== p); if (!win) await p.waitForTimeout(150) }
    assert(win, 'no second window')
    win.on('pageerror', e => app.problems.push(`tool window: ${e.message}`)); win.on('console', m => { if (m.type() === 'error') app.problems.push(`tool window: ${m.text()}`) })
    await win.getByRole('button', { name: 'Avenue', exact: true }).waitFor({ timeout: 10000 })
    await win.getByRole('button', { name: 'Draw', exact: true }).click()
    await win.getByRole('button', { name: 'Avenue', exact: true }).click()
    await win.getByRole('button', { name: 'Bezier', exact: true }).click()
    await p.waitForTimeout(300)
    const { mode } = await call('viewport_input', { events: [{ type: 'click', x: 0.1, y: 0.95 }, { type: 'click', x: 0.35, y: 0.95 }, { type: 'key', key: 'Escape' }] })
    const s = (await net()).streets.at(-1)
    assert(mode === 'draw' && s.curve === 'bezier' && s.forward === 2 && s.sidewalk === 3, JSON.stringify([mode, s]))
    await win.getByText(/\d+ streets ·/).waitFor()
    if (shots) await win.screenshot({ path: join(shots, 'window.png') })
  })
  await step('the same panel docks in the editor', async () => {
    await call('open_tool_window', { tool: 'streets', docked: true })
    await p.getByRole('button', { name: 'Open in its own window' }).waitFor({ timeout: 5000 })
    await p.waitForTimeout(300)
    if (shots) await p.screenshot({ path: join(shots, 'docked.png') })
  })
  await step('bridges, junctions and buildings by MCP', async () => {
    const old = await net()
    await call('delete_streets', { streets: old.streets.map(s => s.id) })
    const ground = (await call('get_scene', { detail: 'full' })).entities.filter(e => e.components.mesh?.shape === 'ground' || /floor|ground/i.test(e.name)).map(e => [e.name, e.transform.scale])
    await call('create_entity', { name: 'Terrain', tags: ['ground'], static: true, transform: { position: { y: -0.02 }, scale: { x: 60, y: 1, z: 60 } }, components: { mesh: { kind: 'primitive', shape: 'ground' }, material: { color: '#5d6b45', roughness: 1 } } })
    await p.waitForTimeout(400)
    await call('create_street', { style: 'avenue', points: [{ x: -200, z: 0 }, { x: 200, z: 0 }] })
    for (const x of [-120, 0, 120]) await call('create_street', { points: [{ x, z: -160 }, { x, z: 160 }] })
    const over = await call('create_street', { style: 'highway', curve: 'bezier', points: [{ x: -200, z: 60, height: 7 }, { x: -60, z: 70, height: 7 }, { x: 60, z: 50, height: 7 }, { x: 200, z: 60, height: 7 }] })
    assert(over.junctions.length === 0 && over.streets.every(s => s.bridge > 50), JSON.stringify(over))
    const n = await net(), made = await call('generate_buildings', { maxFloors: 8, seed: 3 })
    assert(junctions(n).length === 3 && made.made > 20, `${junctions(n).length} junctions, ${made.made} buildings`)
    return `${made.made} buildings, ground was ${JSON.stringify(ground)}`
  })
  await step('traffic drives in play mode', async () => {
    const main = (await call('get_scene', { detail: 'full' })).entities.find(e => e.components.camera)
    await call('update_entity', { id: main.id, transform: { position: { x: -70, y: 26, z: -50 }, rotation: { x: 20, y: 45, z: 0 } }, components: { scripts: null } })
    await call('update_streets', { settings: { traffic: { count: 24, radius: 0 } } })
    const last = (await call('get_console', { limit: 1 }))[0]?.id ?? 0
    await call('set_play_state', { state: 'playing' }); await p.waitForTimeout(6000)
    await picture('play')
    const { stats } = await call('get_editor_state'), errors = await call('get_console', { afterId: last, levels: ['error', 'warn'] })
    await call('set_play_state', { state: 'stopped' })
    assert(!errors.length, errors.map(e => e.message).join(' / ').slice(0, 400))
    return JSON.stringify(stats)
  })
  await step('saves, and builds the game', async () => {
    assert((await call('save_all')).saved, 'not saved')
    const problems = await call('check_project'); assert(!problems.length, JSON.stringify(problems).slice(0, 300))
    const built = await call('build_game', { target: 'web' }); assert(built.ok, JSON.stringify(built.diagnostics))
  })
  await step('no errors in either window', async () => {
    const { early, dead } = await p.evaluate(() => window.__programs), known = app.problems.filter(x => /glGetProgramiv: Program object expected/.test(x)), other = app.problems.filter(x => !known.includes(x))
    assert(!other.length, other.slice(0, 5).join(' / '))
    assert(!dead, `${dead} queries for deleted shaders`)
    assert(!known.length || early, `${known.length} warnings about shaders, but none was deleted early`)
    return `${early} shaders deleted while compiling, ${known.length} warnings about it`
  })
} finally {
  await http?.close().catch(() => {})
  // Only entries of this test, also of runs that were cut short.
  await p.evaluate(async () => { const { invoke } = window.__TAURI_INTERNALS__; for (const r of await invoke('recent_projects')) if (/[\\/]studio-e2e-[^\\/]+[\\/]Streets$/.test(r.root)) await invoke('forget_recent', { root: r.root }) }).catch(e => console.log(`recent list: ${e.message}`))
  await app.close(); await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }).catch(() => {})
}
process.exit(failed ? 1 : 0)
