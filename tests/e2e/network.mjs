// End-to-end check of network games in the editor: the component, playing with several players in windows of their own, the Network panel.
// Never clicks into a game, which could take the mouse away from the user.
// Usage: node tests/e2e/network.mjs <editor.exe> [screenshot dir] [MCP port]
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { launch } from './harness.mjs'

const [exe, shots, portArg] = process.argv.slice(2)
const port = Number(portArg ?? 39394), token = 'e2e2'.repeat(16)
const dir = await mkdtemp(join(tmpdir(), 'studio-e2e-')), config = join(dir, 'mcp.json')
if (shots) await mkdir(shots, { recursive: true })
await writeFile(config, JSON.stringify({ enabled: true, port, token }))
const app = await launch(exe, 9474, { STUDIO_MCP_CONFIG: config }), p = app.page
p.setDefaultTimeout(8000)
// Never leave an editor behind when something hangs.
setTimeout(async () => { console.log('ABORTED: over time'); await app.close(); process.exit(1) }, 150_000).unref()
let failed = 0, http
async function step(name, run) {
  const t = Date.now()
  try { const note = await run(); console.log(`ok    ${name}${note ? `: ${note}` : ''} (${Date.now() - t} ms)`) }
  catch (e) { failed++; console.log(`FAIL  ${name}: ${String(e.message).split('\n').slice(0, 4).join(' | ')}`); if (shots) await p.screenshot({ path: join(shots, `fail-${failed}.png`) }).catch(() => {}) }
}
const assert = (ok, message) => { if (!ok) throw new Error(message) }
async function until(what, probe, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await probe().catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await p.waitForTimeout(100) }
}
async function call(name, args = {}) {
  const result = await http.callTool({ name, arguments: args }), text = result.content.find(c => c.type === 'text')?.text ?? ''
  if (result.isError) throw new Error(`${name} failed: ${text}`)
  try { return JSON.parse(text) } catch { return text }
}
/** What a window thinks of the game. */
const view = page => page.evaluate(() => {
  const w = globalThis.__WORLD__
  if (!w) return null
  const { net } = w, node = w.getNode(globalThis.__BEACON__ ?? '')
  return { role: net.role, room: net.room, addresses: net.addresses, path: w.scenePath, players: [...net.players.values()].map(x => x.info.name), objects: net.objects.size, x: node?.position.x ?? null, time: net.time, stats: net.stats, latency: net.simulate.latency }
})
const others = () => app.browser.contexts().flatMap(c => c.pages()).filter(x => x !== p && !x.isClosed())
/** The windows of the players, once all of them are in the game. */
const joined = async (count, as = 'client') => { await until(`${count} players in their windows`, async () => { const v = await Promise.all(others().map(view)); return v.length === count && v.every(x => x && x.role === as) }); return others() }
const reachable = url => new Promise(resolve => { const [host, at] = url.split(':'), s = connect(Number(at), host); s.on('connect', () => { s.destroy(); resolve(true) }); s.on('error', () => resolve(false)) })
const players = p.getByLabel('Number of players'), role = p.getByLabel('Role of the main window')
const play = async () => { await p.getByRole('button', { name: /^Play/ }).click(); await until('the game to run', async () => (await call('get_editor_state')).playState === 'playing', 40000) }
const stop = async () => { await p.getByRole('button', { name: /^Stop/ }).click(); await until('the windows to close', async () => others().length === 0) }
const BEACON = `import { Behaviour } from '@studio/runtime'
export default class Beacon extends Behaviour {
  static synced = { count: 'u32' as const }
  count = 0
  onStart() { (globalThis as any).__BEACON__ = this.entity.id; this.log('beacon lit') }
  onUpdate() { if (this.entity.isMine) { this.count++; this.node.position.x = Math.sin(this.time.elapsed) * 3 } }
}
`
try {
  await step('create a project', async () => {
    await p.getByRole('button', { name: 'New project' }).click({ timeout: 15000 })
    await p.getByLabel('Name').fill('Netplay'); await p.getByPlaceholder('Choose a folder').fill(dir)
    await p.getByRole('button', { name: 'Create project' }).click()
    await p.getByText('Hero Crate').waitFor({ timeout: 15000 }); await p.waitForTimeout(1000)
    http = new Client({ name: 'studio-e2e', version: '1.0.0' })
    await http.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  })
  let id
  await step('the inspector adds the component and shows what fits', async () => {
    const written = await call('write_file', { path: 'Assets/Scripts/Beacon.ts', content: BEACON })
    assert(!written.diagnostics.length, JSON.stringify(written.diagnostics))
    id = (await call('create_entity', { name: 'Beacon', transform: { position: { y: 2 } }, components: { mesh: { kind: 'primitive', shape: 'sphere' }, scripts: [{ src: 'Assets/Scripts/Beacon.ts' }] } })).id
    await call('select_entities', { ids: [id] })
    await p.getByRole('button', { name: 'Add Component' }).click()
    await p.getByRole('button', { name: 'Network', exact: true }).click()
    await p.getByTitle('Speed limit in metres per second').waitFor()
    assert(!await p.getByText('Predict', { exact: true }).count(), 'Predict is offered to an owner')
    await p.getByLabel('Decided by').selectOption({ label: 'The server' })
    await p.getByText('Predict', { exact: true }).waitFor()
    if (shots) await p.screenshot({ path: join(shots, 'inspector.png') })
    const { network } = (await call('get_entities', { ids: [id] }))[0].components
    assert(network.authority === 'server' && network.transform === 'full', JSON.stringify(network))
  })
  let address
  await step('a second player joins the unsaved scene', async () => {
    assert((await call('get_editor_state')).scene.dirty, 'the scene should have unsaved changes')
    await players.selectOption('2'); await play()
    const [guest] = await joined(1)
    guest.on('pageerror', e => app.problems.push(`player: ${e.message}`))
    const a = await until('the host to see both', async () => { const v = await view(p); return v.players.length === 2 && v }), b = await view(guest)
    assert(a.role === 'host' && a.room === b.room && a.path === b.path, JSON.stringify([a, b]))
    assert(b.players.length === 2 && b.players.includes('Player 1') && b.players.includes('Player 2'), JSON.stringify(b.players))
    assert(a.objects === 1 && b.objects === 1, JSON.stringify([a, b]))
    const before = b.x; await p.waitForTimeout(600); const after = (await view(guest)).x
    assert(typeof before === 'number' && Math.abs(before - after) > 0.05, `the beacon stands still for the guest: ${before}, ${after}`)
    if (shots) await guest.screenshot({ path: join(shots, 'player-2.png') })
    const logs = await call('get_console', { limit: 100 })
    assert(logs.some(l => l.message === 'Player 2: beacon lit'), 'no message from player 2 in the console')
  })
  await step('the Network panel shows both, and makes the connection bad for all', async () => {
    await call('open_tool_window', { tool: 'network', docked: true })
    await p.getByText('Players (2)').waitFor(); await p.getByText('Objects (1)').waitFor()
    address = (await p.getByText(/^127\.0\.0\.1:\d+$/).first().textContent()).trim()
    assert(await reachable(address), `${address} does not answer`)
    const delay = p.getByRole('slider', { name: 'Delay (ms)' }); await delay.fill('100')
    await until('the delay to reach the guest', async () => (await view(others()[0])).latency === 0.1)
    const ping = await until('the ping to rise', async () => { const v = await p.getByText(/^\d+ ms$/).last().textContent(); return parseInt(v) >= 180 && v })
    if (shots) await p.screenshot({ path: join(shots, 'panel.png') })
    await delay.fill('0')
    return ping
  })
  await step('a window that gets no frames plays on', async () => {
    const [guest] = others()
    // What a browser does with a hidden window.
    await guest.evaluate(() => { window.requestAnimationFrame = () => 0 }); await p.waitForTimeout(300)
    const before = await view(guest); await p.waitForTimeout(1500); const after = await view(guest)
    assert(after.x !== before.x && after.role === 'client', JSON.stringify([before, after]))
  })
  await step('the host plays on behind another panel', async () => {
    await p.keyboard.press('Control+,'); await p.getByRole('heading', { name: 'Project settings' }).waitFor()
    await p.waitForTimeout(500)
    const [guest] = others(), before = await view(guest); await p.waitForTimeout(1000); const after = await view(guest)
    assert(after.x !== before.x, `the beacon stands still at ${before.x}`)
    await p.locator('.dv-default-tab, .dv-tab').filter({ hasText: 'Scene' }).first().click()
  })
  await step('stopping closes the windows and the server', async () => {
    await stop()
    await until('the server to close', async () => !await reachable(address))
  })
  await step('the main window as a server for two players', async () => {
    await role.selectOption('server'); await play()
    const guests = await joined(2)
    const [a, b] = await Promise.all(guests.map(g => g.evaluate(() => ({ x: screenX, y: screenY, w: outerWidth, h: outerHeight }))))
    // The invisible border of a window counts to its size.
    assert(a.x + a.w <= b.x + 20 || b.x + b.w <= a.x + 20 || a.y + a.h <= b.y + 20 || b.y + b.h <= a.y + 20, `the windows overlap: ${JSON.stringify([a, b])}`)
    const v = await until('both to be there', async () => { const x = await view(p); return x.players.length === 2 && x })
    assert(v.role === 'server' && v.players.sort().join() === 'Player 1,Player 2', JSON.stringify(v))
    await stop()
    return JSON.stringify([a, b])
  })
  await step('a script can host by itself', async () => {
    await role.selectOption('host'); await players.selectOption('1'); await play()
    assert(!others().length && (await view(p)).role === 'offline', 'a single player should be alone')
    const room = await p.evaluate(() => globalThis.__WORLD__.net.host()), v = await view(p)
    assert(room && v.role === 'host' && v.addresses.length === 1 && v.addresses[0].startsWith('127.0.0.1:'), JSON.stringify(v))
    assert(await reachable(v.addresses[0]), 'the server does not answer')
    await stop()
    await until('the server to close', async () => !await reachable(v.addresses[0]))
  })
  await step('project settings have a section for it', async () => {
    await p.keyboard.press('Control+,')
    await p.locator('select').filter({ hasText: 'are equals' }).selectOption('peer')
    const ice = p.getByPlaceholder('stun:stun.example.com:3478'); await ice.fill('nonsense'); await p.getByText(/is not such an address/).waitFor()
    await ice.fill('stun:stun.example.com:3478\n'); await ice.blur(); await p.getByText('Saved', { exact: true }).waitFor()
    const { content } = await call('read_file', { path: 'project.studio.json' }), { network } = JSON.parse(content)
    assert(network.topology === 'peer' && network.iceServers.join() === 'stun:stun.example.com:3478', JSON.stringify(network))
    if (shots) await p.screenshot({ path: join(shots, 'settings.png') })
    // The next step must ask nobody outside.
    await ice.fill(''); await ice.blur()
    await until('the servers to be gone', async () => !JSON.parse((await call('read_file', { path: 'project.studio.json' })).content).network.iceServers.length)
  })
  await step('among equals the windows connect directly', async () => {
    await players.selectOption('2'); await play()
    await joined(1, 'peer')
    await until('a direct connection', () => p.evaluate(() => { const { net } = globalThis.__WORLD__; return [...net.players.keys()].some(id => id !== net.id && net.isDirect(id)) }))
    await stop()
  })
  await step('no errors', async () => {
    const bad = (await call('get_console', { limit: 300, levels: ['error'] })).map(l => l.message)
    const other = app.problems.filter(x => !/glGetProgramiv: Program object expected/.test(x))
    assert(!bad.length && !other.length, [...bad, ...other].slice(0, 5).join(' / '))
  })
} finally {
  await http?.close().catch(() => {})
  // Only entries of this test, also of runs that were cut short.
  await p.evaluate(async () => { const { invoke } = window.__TAURI_INTERNALS__; for (const r of await invoke('recent_projects')) if (/[\\/]studio-e2e-[^\\/]+[\\/]Netplay$/.test(r.root)) await invoke('forget_recent', { root: r.root }) }).catch(e => console.log(`recent list: ${e.message}`))
  await app.close(); await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }).catch(() => {})
}
process.exit(failed ? 1 : 0)
