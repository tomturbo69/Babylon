// Plays a tiny network game in several pages of a real browser: over a server, and directly from page to page (WebRTC, without any outside
// service). Checks what no unit test can: that direct connections open, that nothing is lost when one breaks, and that a hidden page goes on.
// Usage: node player/build.mjs && node tests/e2e/net.mjs [dist-player]      STUDIO_BROWSER = path of a Chromium browser
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { WebSocket, WebSocketServer } from 'ws'

const here = path => fileURLToPath(new URL(path, import.meta.url)), started = Date.now()
const dist = resolve(process.argv[2] ?? here('../../dist-player'))
const sleep = ms => new Promise(r => setTimeout(r, ms))
let failed = 0
const check = (ok, what, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'ok   ' : 'FAIL '} ${what}${detail === '' ? '' : ` (${detail})`}`); return ok }

// --- The meeting point: the relay that also runs inside games. It counts what goes through it. --------------------------------------------
const source = ts.transpileModule(await readFile(here('../../packages/runtime/src/net/relay.ts'), 'utf8'), { compilerOptions: { target: 'esnext', module: 'esnext' } }).outputText
const { Relay } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
const relay = new Relay(), passed = { reliable: 0 }

// --- The game -----------------------------------------------------------------------------------------------------------------------------
const vec = (x, y, z) => ({ x, y, z })
const entity = (id, at, components) => ({ id, name: id, parent: null, enabled: true, transform: { position: at, rotation: vec(0, 0, 0), scale: vec(1, 1, 1) }, components })
const network = { authority: 'owner', transform: 'full', rate: 0, range: 0, transfer: 'request', ownerLeft: 'destroy', maxSpeed: 0, predict: false }
const script = body => `const { Behaviour } = globalThis.__STUDIO__.runtime\n${body}`
const game = {
  'manifest.json': { settings: { formatVersion: 1, name: 'NetTest', version: '1', startScene: 'Assets/A.scene.json', window: { title: 'T', width: 320, height: 180, fullscreen: false, resizable: true }, rendering: { antialias: false, maxPixelRatio: 1 }, physics: { gravity: vec(0, -9.81, 0), fixedTimeStep: 1 / 60 }, build: { includeAllAssets: false, maxTextureSize: 4096 } }, builtAt: '', assets: [] },
  'Assets/A.scene.json': {
    formatVersion: 1, name: 'A',
    environment: { clearColor: '#171b24', ambientIntensity: 0.4, ambientColor: '#ffffff', iblIntensity: 1, iblTexture: '', skybox: false, fog: { enabled: false, color: '#000000', density: 0 } },
    entities: [entity('cam', vec(0, 2, -9), { camera: { fovDeg: 50, near: 0.1, far: 100, main: true } }), entity('game', vec(0, 0, 0), { scripts: [{ src: 'Assets/Game.ts' }] })],
  },
  'Assets/Pawn.prefab.json': { formatVersion: 1, name: 'Pawn', entities: [entity('pawn', vec(0, 0, 0), { mesh: { kind: 'primitive', shape: 'box', castShadows: false, receiveShadows: false }, network, scripts: [{ src: 'Assets/Pawn.ts' }] })] },
  // Everyone gets a pawn. `got` holds the numbered messages of every other player as they came in, `log` what happened.
  'Assets/Game.ts.js': script(`export default class Game extends Behaviour {
    onStart() {
      const { net } = this, log = [], got = {}
      globalThis.G = { log, got, frames: 0, ran: 0, mine: null }
      this.onCleanup(net.receive('n', (n, from) => { (got[from] ??= []).push(n) }))
      this.onCleanup(net.on('hostChanged', id => log.push('host ' + id)))
      this.onCleanup(net.on('playerJoined', p => log.push('joined ' + p.id)))
      this.onCleanup(net.on('playerLeft', p => log.push('left ' + p.id)))
      this.onCleanup(net.on('disconnected', code => log.push('disconnected ' + code)))
      this.onCleanup(net.on('connected', async () => { if (!net.isDedicated) G.mine = await net.spawn('Assets/Pawn.prefab.json', { position: { x: net.id, y: 0, z: 0 } }) }))
    }
    onUpdate(dt) { G.frames++; G.ran += dt }
  }`),
  'Assets/Pawn.ts.js': script(`export default class Pawn extends Behaviour {
    static synced = { health: 'u8' }
    static rpcs = { hit: 'owner' }
    health = 100
    onUpdate(dt) { if (this.entity.isMine) this.node.position.z += dt }
    hit(n) { this.health -= n }
  }`),
}

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' }
const server = createServer(async (q, r) => {
  const path = decodeURIComponent(q.url.split('?')[0]), asset = /^\/game\/(.+)$/.exec(path)
  const body = asset ? (typeof game[asset[1]] === 'string' ? game[asset[1]] : game[asset[1]] && JSON.stringify(game[asset[1]])) : await readFile(join(dist, 'lean', path)).catch(() => null)
  // The policy of the desktop build, see crates/studio-player/src/server.rs: what it forbids must not be needed.
  r.writeHead(body ? 200 : 404, { 'Content-Type': mime[extname(path)] ?? 'application/octet-stream', 'Content-Security-Policy': policy })
  r.end(body)
})
const rust = await readFile(here('../../crates/studio-player/src/server.rs'), 'utf8')
const policy = /const CSP: &str = "([^"]+)"/.exec(rust)[1].replace(/\\\s+/g, '')
await new Promise(done => server.listen(0, '127.0.0.1', done))
new WebSocketServer({ server }).on('connection', ws => {
  const end = relay.connect({ send: d => ws.send(d), close: (code, reason) => ws.close(code, reason), get buffered() { return ws.bufferedAmount } })
  ws.on('message', (data, binary) => { if (binary && data[2] === 0) passed.reliable++; end.receive(binary ? new Uint8Array(data) : data.toString()) })
  ws.on('close', () => end.closed())
  ws.on('error', () => {})
})
const { port } = server.address(), address = `ws://127.0.0.1:${port}`

// --- The browser. Spoken to directly, because Playwright makes every page believe that it is visible. ---------------------------------------
const programs = [process.env.STUDIO_BROWSER, ...['ProgramFiles(x86)', 'ProgramFiles', 'LocalAppData'].flatMap(v => ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map(p => process.env[v] && join(process.env[v], p))),
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
const program = programs.find(p => p && existsSync(p))
if (!program) throw new Error('No Chromium browser found. Set STUDIO_BROWSER to the path of one.')
const profile = await mkdtemp(join(tmpdir(), 'studio-net-'))
// Hidden pages keep their throttled timers, but not the low priority that would starve them on a computer that is busy with other things.
const browser = spawn(program, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--mute-audio', '--disable-renderer-backgrounding', '--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []), 'about:blank'], { stdio: 'ignore' })
const gone = new Promise(done => browser.on('exit', done)), pages = [], problems = []
let calls = 0, cdp
const waiting = new Map()
function call(method, params = {}, sessionId) {
  const id = ++calls
  return new Promise((done, fail) => { waiting.set(id, { done, fail }); cdp.send(JSON.stringify({ id, method, params, sessionId })) })
}
async function connect() {
  const file = join(profile, 'DevToolsActivePort')
  for (let i = 0; ; i++) {
    const [p, path] = (await readFile(file, 'utf8').catch(() => '')).split('\n')
    if (path) { cdp = new WebSocket(`ws://127.0.0.1:${p}${path}`); break }
    if (i > 200) throw new Error('The browser does not start')
    await sleep(50)
  }
  await new Promise((done, fail) => { cdp.on('open', done); cdp.on('error', fail) })
  cdp.on('message', text => {
    const m = JSON.parse(text), w = waiting.get(m.id)
    if (w) { waiting.delete(m.id); if (m.error) w.fail(new Error(m.error.message)); else w.done(m.result); return }
    const page = pages.find(p => p.session === m.sessionId)
    if (m.method === 'Runtime.exceptionThrown') page?.problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
    if (m.method === 'Runtime.consoleAPICalled' && /error|warning/.test(m.params.type)) page?.problems.push(m.params.args.map(a => a.value ?? a.description).join(' '))
  })
}
/** Opens the game in a window of its own. `early` runs before the page's own scripts. */
async function open(name, query = {}, hidden = false, early = '') {
  const { targetId } = await call('Target.createTarget', { url: 'about:blank', newWindow: true })
  const { sessionId: session } = await call('Target.attachToTarget', { targetId, flatten: true })
  const page = {
    name, session, problems: [],
    /** Runs a function in the page. */
    async do(fn, ...args) {
      const r = await call('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true }, session)
      if (r.exceptionDetails) throw new Error(`${name}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
      return r.result.value
    },
    async until(what, fn, ...args) {
      for (const end = Date.now() + 12000; Date.now() < end; await sleep(40)) if (await page.do(fn, ...args)) return true
      check(false, `${name}: ${what}`, `did not happen. ${page.problems.join(' | ')}`)
      return false
    },
    async show(visible) {
      const { windowId } = await call('Browser.getWindowForTarget', { targetId })
      await call('Browser.setWindowBounds', { windowId, bounds: { windowState: visible ? 'normal' : 'minimized' } })
      await page.until(visible ? 'is visible' : 'is hidden', v => document.hidden !== v, visible)
    },
    close: () => { problems.push(...page.problems.map(t => `${name}: ${t}`)); pages.splice(pages.indexOf(page), 1); return call('Target.closeTarget', { targetId }) },
  }
  pages.push(page)
  await call('Runtime.enable', {}, session)
  if (early) { await call('Page.enable', {}, session); await call('Page.addScriptToEvaluateOnNewDocument', { source: early }, session) }
  if (hidden) await page.show(false)
  await call('Page.navigate', { url: `http://127.0.0.1:${port}/index.html?${new URLSearchParams(query)}` }, session)
  page.ready = page.until('runs', () => !!globalThis.__WORLD__ && !!globalThis.G)
  return page
}

// --- Things to do in a page ----------------------------------------------------------------------------------------------------------------
const pawns = () => [...__WORLD__.net.objects.values()].filter(o => o.entity).map(o => o.owner).sort().join()
const online = (n) => __WORLD__.net.online && __WORLD__.net.players.size === n
const direct = ids => ids.every(id => __WORLD__.net.isDirect(id))
/** Numbers for everyone else, spread over `ms`; some are large, since those take another way. */
const count = (first, n, ms) => new Promise(done => {
  const { net } = __WORLD__, start = performance.now()
  let i = 0
  const timer = setInterval(() => {
    for (const due = Math.min(n, Math.ceil((performance.now() - start) / ms * n)); i < due; i++) net.send('n', i % 500 === 250 ? [first + i, 'x'.repeat(70000)] : first + i)
    if (i >= n) { clearInterval(timer); done() }
  }, 4)
})
/** How many of the numbers from a player are there, and whether each came once and in its turn. */
const counted = from => { const l = (G.got[from] ?? []).map(n => (Array.isArray(n) ? n[0] : n)); return { n: l.length, ordered: l.every((v, i) => v === i) } }

async function star() {
  const server = await open('server', { net: 'server', url: address, room: 'STAR', topology: 'server' }, true)
  await server.ready
  await server.until('has opened a room', () => __WORLD__.net.online)
  const ann = await open('ann', { net: 'join', url: address, room: 'star', name: 'Ann' }), bob = await open('bob')
  await Promise.all([ann.ready, bob.ready])
  check(await server.do(() => document.hidden && __WORLD__.net.role === 'server' && __WORLD__.net.room === 'STAR'), 'a dedicated server starts in a hidden window')
  check(await server.do(() => __WORLD__.options.engine.getRenderWidth() * 8 <= innerWidth + 8), 'a dedicated server draws small pictures', await server.do(() => `${__WORLD__.options.engine.getRenderWidth()} pixels wide`))
  await bob.do(url => __WORLD__.net.join({ url, room: 'STAR' }), address)
  await Promise.all([ann.until('sees two players', online, 2), bob.until('sees two players', online, 2)])
  await Promise.all([ann, bob, server].map(p => p.until('sees both pawns', `() => (${pawns})() === '2,3'`)))
  check(await ann.do(() => __WORLD__.net.role + __WORLD__.net.player.info.name) === 'clientAnn', 'the address of the page says where to join and as whom')
  check(!(await ann.do(() => [1, 3].some(id => __WORLD__.net.isDirect(id)))), 'with a server, everything goes over it')
  await Promise.all([ann.do(count, 0, 1000, 700), bob.do(count, 0, 1000, 700)])
  await Promise.all([ann.until('has all numbers of bob', `() => (${counted})(3).n >= 1000`), bob.until('has all numbers of ann', `() => (${counted})(2).n >= 1000`)])
  const both = [await ann.do(counted, 3), await bob.do(counted, 2)]
  check(both.every(c => c.n === 1000 && c.ordered), 'the server passes on every message once and in order', JSON.stringify(both))
  await bob.do(() => [...__WORLD__.net.objects.values()].find(o => o.owner === 2).call('hit', 30))
  if (await bob.until('sees the damage', () => [...__WORLD__.net.objects.values()].find(o => o.owner === 2).fields.find(f => f.name === 'health').value === 70)) check(true, 'a call reaches the owner, and the result everyone')
  await server.close()
  await Promise.all([ann, bob].map(p => p.until('hears that the server is gone', () => !__WORLD__.net.online && G.log.some(l => l.startsWith('disconnected')))))
  await Promise.all([ann.close(), bob.close()])
}

async function mesh() {
  const room = { url: address, room: 'MESH', topology: 'peer' }
  const [a, b, c] = await Promise.all(['a', 'b', 'c'].map(n => open(n)))
  await Promise.all([a, b, c].map(p => p.ready))
  await a.do(o => __WORLD__.net.host(o), room); await b.do(o => __WORLD__.net.join(o), room); await c.do(o => __WORLD__.net.join(o), room)
  const all = [[a, [2, 3]], [b, [1, 3]], [c, [1, 2]]]
  const opened = await Promise.all(all.map(([p, ids]) => p.until('is directly connected to both others', direct, ids)))
  check(opened.every(Boolean), 'three pages connect directly, without outside servers')
  check((await Promise.all(all.map(([p]) => p.do(() => [...__WORLD__.net.transport.ways.values()].every(w => w.connection.connectionState === 'connected'))))).every(Boolean), 'every one of these connections is open')
  await Promise.all(all.map(([p]) => p.until('sees three pawns', `() => (${pawns})() === '1,2,3'`)))

  // Directly. Large messages may take the way over the relay.
  const before = passed.reliable
  await Promise.all(all.map(([p]) => p.do(count, 0, 2000, 800)))
  const complete = async n => { await Promise.all(all.flatMap(([p, ids]) => ids.map(id => p.until(`has ${n} numbers of ${id}`, `(id, n) => (${counted})(id).n >= n`, id, n)))); return Promise.all(all.flatMap(([p, ids]) => ids.map(id => p.do(counted, id)))) }
  const say = list => `${list.map(l => l.n + (l.ordered ? '' : ' out of order')).join(', ')}`
  let list = await complete(2000)
  check(list.every(l => l.n === 2000 && l.ordered), 'thousands of messages arrive directly, once and in order', say(list))
  check(passed.reliable - before < 60, 'they do not go over the relay', `${passed.reliable - before} of 12000 did`)

  // In the middle of traffic one channel closes, and a whole connection somewhere else.
  const traffic = Promise.all(all.map(([p]) => p.do(count, 2000, 6000, 2500)))
  await sleep(700)
  const cut = passed.reliable
  await a.do(() => { __WORLD__.net.transport.ways.get(2).firm.close() })
  await sleep(300)
  await c.do(() => { __WORLD__.net.transport.lose(1) })
  // The next attempt to connect comes after four seconds.
  const apart = await Promise.all([[a, 2], [b, 1]].map(([p, id]) => p.until('notices that the channel has closed', id => !__WORLD__.net.isDirect(id), id)))
  check(apart.every(Boolean), 'both sides notice that a channel has closed')
  await traffic
  list = await complete(8000)
  check(list.every(l => l.n === 8000 && l.ordered), 'nothing is lost, doubled or overtaken when connections break', say(list))
  check(passed.reliable - cut > 2000, 'the relay takes over', `${passed.reliable - cut} messages`)
  const again = await Promise.all(all.map(([p, ids]) => p.until('is directly connected again', direct, ids)))
  check(again.every(Boolean), 'broken connections are made again')
  await Promise.all(all.map(([p]) => p.do(count, 8000, 500, 200)))
  list = await complete(8500)
  check(list.every(l => l.n === 8500 && l.ordered), 'and are used without a gap', say(list))

  // A hidden page: no frames, throttled timers.
  await c.show(false)
  await sleep(300)
  const look = () => ({ frames: G.frames, ran: G.ran, z: G.mine.position.z, at: performance.now(), paused: __WORLD__.paused })
  const seen = () => a.do(() => [...__WORLD__.net.objects.values()].find(o => o.owner === 3).pose.z)
  const rate = async (page, ms = 2500) => { const x = await page.do(look), s = await seen(); await sleep(ms); const y = await page.do(look), t = (y.at - x.at) / 1000; return { fps: (y.frames - x.frames) / t, speed: (y.ran - x.ran) / t, seen: ((await seen()) - s) / t, paused: y.paused } }
  const hidden = await rate(c), round = r => `${r.fps.toFixed(0)} steps a second, speed ${r.speed.toFixed(2)}, for others ${r.seen.toFixed(2)}`
  check(hidden.fps > 20 && hidden.fps < 40 && !hidden.paused, 'a hidden page plays on at a calm pace', round(hidden))
  // A step longer than 0.1 s is cut short, which happens on a busy computer.
  check(hidden.speed > 0.8 && hidden.speed < 1.1 && hidden.seen > 0.7 && hidden.seen < 1.3, 'and at the right speed', round(hidden))
  await c.show(true)
  await sleep(200)
  const shown = await rate(c)
  check(shown.fps > 40 && Math.abs(shown.speed - 1) < 0.2, 'visible again, it runs as before', round(shown))
  // Each frame of the page must be one step of the game.
  const steps = await c.do(() => new Promise(done => { const from = G.frames; let n = 0; const f = () => { if (++n < 60) requestAnimationFrame(f); else done((G.frames - from) / n) }; requestAnimationFrame(f) }))
  check(steps > 0.9 && steps < 1.1, 'with one step for each frame', steps.toFixed(2))

  // The host goes.
  await a.do(() => __WORLD__.net.setState('score', 7))
  await Promise.all([b, c].map(p => p.until('knows the score', () => __WORLD__.net.getState('score') === 7)))
  await a.close()
  await Promise.all([b, c].map(p => p.until('has a new host', () => __WORLD__.net.hostId === 2 && G.log.includes('host 2') && G.log.includes('left 1'))))
  await b.do(() => __WORLD__.net.setState('score', __WORLD__.net.getState('score') + 1))
  if (await c.until('hears from the new host', () => __WORLD__.net.getState('score') === 8)) check(true, 'when the host closes the page, another player takes over with the same state')
  await Promise.all([b, c].map(p => p.until('lost the pawn of the host', `() => (${pawns})() === '2,3'`)))
  check(await b.do(direct, [3]) && await c.do(direct, [2]), 'the others stay directly connected')

  // Alone again, there is no reason to go on in the background.
  await c.show(false)
  await sleep(200)
  await c.do(() => __WORLD__.net.leave())
  await c.until('pauses', () => __WORLD__.paused)
  const still = await stepsOf(c)
  check(still === 0, 'a hidden page that goes offline pauses', `${still} steps`)
  await c.show(true)
  check(await c.do(() => !__WORLD__.paused), 'and goes on when it is shown')
}

/** Two ways in which the end of a connection used to leave messages behind for good. */
async function gaps() {
  // As in the desktop build, where the program around the page opens the server.
  const host = `globalThis.studioHost = Object.freeze({ openServer: async port => { globalThis.asked = port; return { url: '${address}', addresses: ['10.0.0.1:' + port] } }, closeServer: () => { globalThis.ended = true } })`
  const [a, b] = await Promise.all([open('a', { net: 'host', room: 'GAPS', topology: 'peer' }, false, host), open('b')])
  await Promise.all([a.ready, b.ready])
  await a.until('has opened a room', () => __WORLD__.net.online)
  check(await a.do(() => asked === 7777 && __WORLD__.net.addresses[0] === '10.0.0.1:7777') && !(await b.do(() => __WORLD__.net.canOpenServer)), 'the program around the page opens a server')
  await b.do(o => __WORLD__.net.join(o), { url: address, room: 'GAPS' })
  await Promise.all([a.until('is directly connected', direct, [2]), b.until('is directly connected', direct, [1])])
  // A large message takes the way over the relay and is overtaken by very many small ones.
  await b.do(() => { const { net } = __WORLD__; net.send('n', [0, 'x'.repeat(200000)]); for (let i = 1; i < 9000; i++) net.send('n', i) })
  await a.until('has all numbers of b', () => (G.got[2] ?? []).length >= 9000)
  let l = await a.do(counted, 2)
  check(l.n === 9000 && l.ordered, 'a large message may be overtaken by thousands of small ones', `${l.n} of 9000`)
  // The network was away: one side still believes in the old connection when the other offers a new one, and what it has sent is lost.
  await a.do(() => {
    const w = __WORLD__.net.transport.ways.get(2)
    w.connection.onconnectionstatechange = w.firm.onclose = w.loose.onclose = null
    Object.defineProperty(w.firm, 'readyState', { get: () => 'open' })
    w.firm.send = () => {}
  })
  await b.do(() => { __WORLD__.net.transport.lose(1) })
  await a.do(count, 0, 1000, 500)
  await b.until('is directly connected again', direct, [1])
  await a.do(count, 1000, 1000, 300)
  await b.until('has all numbers of a', () => (G.got[1] ?? []).length >= 2000)
  l = await b.do(counted, 1)
  check(l.n === 2000 && l.ordered, 'a new connection brings what the old one has lost', `${l.n} of 2000`)
  check(await a.do(() => { __WORLD__.net.leave(); return globalThis.ended === true }), 'leaving closes the server of the program')
}
const stepsOf = async page => { const x = await page.do(() => G.frames); await sleep(700); return (await page.do(() => G.frames)) - x }

try {
  await connect()
  for (const part of [star, mesh, gaps]) {
    await part()
    await Promise.all([...pages].map(p => p.close()))
  }
  check(!problems.length, 'no errors in the pages', problems.slice(0, 5).join(' | '))
} catch (e) { check(false, 'the test itself', e.stack) } finally {
  if (cdp) call('Browser.close').catch(() => {}); else browser.kill()
  await Promise.race([gone, sleep(5000).then(() => browser.kill())])
  cdp?.terminate(); server.closeAllConnections(); server.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }).catch(e => console.log(`left ${profile}: ${e.message}`))
}
console.log(`${failed ? `${failed} failed` : 'All good'} after ${Math.round((Date.now() - started) / 1000)} s`)
process.exit(failed ? 1 : 0)
