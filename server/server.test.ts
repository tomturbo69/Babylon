// Starts the built server with a small game in a process of its own and joins it from here.
import { spawn, type ChildProcess } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as babylon from '@babylonjs/core'
import { AssetSource, installHostGlobals, World } from '@studio/runtime'
import { createEntity, defaultNetworkSettings, defaultPhysics, defaultScene, defaultSettings } from '@studio/runtime/defaults'
import { listRooms } from '@studio/runtime/net/transport'
import { loadHavok } from '@studio/runtime/physics'
import type { GameManifest, NetworkComponent, SceneDoc } from '@studio/runtime/types'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { FetchRequest, fileFetch } from './files'

const built = fileURLToPath(new URL('../dist-player/server', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'studio-server-')), game = join(root, 'game'), base = pathToFileURL(`${game}/`).href
const APP = 'Server Test'
const running: { child: ChildProcess; done: Promise<number | null> }[] = []
const worlds: { world: World; timer: ReturnType<typeof setInterval> }[] = []

const until = async (what: string, test: () => unknown, seconds = 10) => {
  for (const end = performance.now() + seconds * 1000; !test();) { if (performance.now() > end) throw new Error(`Waited in vain for: ${what}`); await new Promise(r => setTimeout(r, 20)) }
}
const put = (path: string, data: unknown) => { const file = join(root, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data)) }

/** A floor of 20 by 20 m whose picture was left out of the build. */
function floor(): unknown {
  const points = new Float32Array([-10, 0, -10, 10, 0, -10, 10, 0, 10, -10, 0, 10]), triangles = new Uint16Array([0, 2, 1, 0, 3, 2])
  const data = Buffer.concat([Buffer.from(points.buffer), Buffer.from(triangles.buffer)])
  return {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }], images: [{ uri: 'Floor.png' }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-10, 0, -10], max: [10, 0, 10] }, { bufferView: 1, componentType: 5123, count: 6, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 12 }], buffers: [{ byteLength: data.length, uri: `data:application/octet-stream;base64,${data.toString('base64')}` }],
  }
}

beforeAll(async () => {
  if (!existsSync(join(built, 'server.mjs'))) throw new Error('dist-player/server is missing. Run "pnpm build:server" first.')
  cpSync(built, root, { recursive: true })
  put('package.json', { type: 'module' })
  const settings = { ...defaultSettings(APP), startScene: 'Assets/Main.scene.json', network: { ...defaultNetworkSettings(), maxPlayers: 3 } }
  put('game/manifest.json', { settings, builtAt: '', assets: [] } satisfies GameManifest)
  const network = (o: Partial<NetworkComponent>) => ({ authority: 'owner', transform: 'full', rate: 0, range: 0, transfer: 'request', ownerLeft: 'destroy', maxSpeed: 0, predict: false, ...o }) as NetworkComponent
  const prefab = (name: string, src: string, more: object) => put(`game/Assets/${name}.prefab.json`, { formatVersion: 1, name, entities: [createEntity({ id: name, name, components: { mesh: { kind: 'primitive', shape: 'box' }, material: 'Assets/Paint.mat.json', scripts: [{ src }], ...more } })] })
  prefab('Ball', 'Assets/Thing.ts', { network: network({ authority: 'server' }), physics: { ...defaultPhysics(), body: 'dynamic', shape: 'box' } })
  prefab('Hero', 'Assets/Thing.ts', { network: network({}) })
  put('game/Assets/Paint.mat.json', { color: '#ff0000', albedoTexture: 'Assets/None.png' })
  put('game/Assets/Floor.gltf', floor())
  put('game/Assets/Main.scene.json', {
    ...defaultScene('Main'), entities: [
      createEntity({ id: 'floor', name: 'Floor', components: { mesh: { kind: 'model', src: 'Assets/Floor.gltf' }, physics: { ...defaultPhysics(), body: 'static', shape: 'mesh' } } }),
      createEntity({ id: 'rules', name: 'Rules', components: { scripts: [{ src: 'Assets/Rules.ts' }, { src: 'Assets/Broken.ts' }, { src: 'Assets/Hud.ts' }] } }),
      createEntity({ id: 'radio', name: 'Radio', components: { audio: { src: 'Assets/None.mp3', volume: 1, loop: true, autoplay: true, spatial: true, maxDistance: 10 } } }),
    ],
  } satisfies SceneDoc)
  put('game/Assets/Thing.ts.js', `import { HEIGHT } from './lib/numbers.ts.js'
    const { Behaviour } = globalThis.__STUDIO__.runtime
    export default class Thing extends Behaviour {
      static synced = { label: 'string', hits: 'u16' }
      static rpcs = { hit: 'server' }
      label = ''; hits = 0; height = HEIGHT
      hit(n) { this.hits += n; this.log('hit by ' + this.net.sender) }
    }`)
  put('game/Assets/lib/numbers.ts.js', 'export const HEIGHT = 5')
  put('game/Assets/Rules.ts.js', `const { Behaviour } = globalThis.__STUDIO__.runtime
    export default class Rules extends Behaviour {
      onStart() {
        if (!this.net.isDedicated && this.net.launch?.role !== 'server') return
        this.net.onJoin = info => info.name === 'Banned' ? 'Not you' : undefined
        this.net.on('connected', () => { this.net.setState('mode', 'arena'); void this.net.spawn('Assets/Ball.prefab.json', { position: { x: 1, y: 5, z: 2 }, prepare: e => { this.scripts(e).label = 'from the server' } }) })
        this.net.receive('end', () => this.net.leave())
        this.net.receive('tell', (_, from) => {
          const hero = [...this.net.objects.values()].find(o => o.owner === from)
          this.net.send('told', { x: hero?.pose.x, label: hero?.target?.label, ticks: this.time.frame }, from)
        })
      }
      scripts(e) { return this.net.stage.behaviours(e.id)[0] }
    }`)
  put('game/Assets/Broken.ts.js', `const { Behaviour } = globalThis.__STUDIO__.runtime
    export default class Broken extends Behaviour {
      onStart() { if (this.net.launch?.role !== 'server') return; setTimeout(() => { throw new Error('thrown later') }); void Promise.reject(new Error('nobody waits')) }
      onUpdate() { if (this.net.isDedicated) null.x }
    }`)
  put('game/Assets/Hud.ts.js', `const { Behaviour } = globalThis.__STUDIO__.runtime
    export default class Hud extends Behaviour {
      async onStart() {
        if (this.net.launch?.role !== 'server') return
        const box = document.createElement('div'), canvas = document.createElement('canvas'), g = canvas.getContext('2d')
        box.style.cssText = 'color: red'; box.innerHTML = '<b class="score">0</b>'; box.querySelector('.score').textContent = '1'; box.classList.add('hud')
        document.body.appendChild(box); while (box.firstChild) box.removeChild(box.firstChild)
        g.fillStyle = 'red'; g.fillRect(0, 0, 10, 10); const w = g.measureText('x').width, p = g.getImageData(0, 0, 2, 2).data.length
        const audio = new AudioContext(), gain = audio.createGain(); gain.gain.setValueAtTime(1, audio.currentTime); audio.createOscillator().connect(gain).connect(audio.destination); await audio.resume()
        localStorage.setItem('a', '1'); window.addEventListener('keydown', () => {}); requestAnimationFrame(() => this.log('a frame'))
        await new Promise(r => { const i = new Image(); i.onload = r; i.src = 'x.png' })
        this.input.lockPointer(); await this.playSound('Assets/None.mp3')
        this.log(['hud', w, p, localStorage.getItem('a'), document.querySelector('.hud') === box, box instanceof HTMLElement].join(' '))
      }
    }`)
  // This side plays the part of the browser.
  globalThis.fetch = fileFetch(game, base)
  globalThis.XMLHttpRequest = FetchRequest as unknown as typeof XMLHttpRequest
  installHostGlobals(babylon)
  const wasm = readFileSync(join(built, 'HavokPhysics.wasm'))
  await loadHavok(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer)
})
afterEach(async () => {
  for (const { world, timer } of worlds.splice(0)) { clearInterval(timer); world.dispose() }
  for (const { child, done } of running.splice(0)) { child.kill(); await done }
})
afterAll(() => { rmSync(root, { recursive: true, force: true, maxRetries: 5 }) })

async function start(...args: string[]) {
  const child = spawn(process.execPath, ['server.mjs', '--bind', '127.0.0.1', '--port', '0', ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true, env: { ...process.env, PORT: '' } })
  const out = { text: '' }, done = new Promise<number | null>(r => child.on('exit', r))
  let over = false
  void done.then(() => { over = true })
  for (const s of [child.stdout!, child.stderr!]) s.on('data', d => { out.text += String(d) })
  running.push({ child, done })
  await until('the start message', () => over || /Listening on 127\.0\.0\.1:\d+/.test(out.text), 20)
  const port = /Listening on 127\.0\.0\.1:(\d+)/.exec(out.text)?.[1]
  if (!port) throw new Error(`The server ended: ${out.text}`)
  return { child, done, out, url: `ws://127.0.0.1:${port}` }
}
async function player() {
  babylon.Logger.LogLevels = babylon.Logger.ErrorLogLevel
  const { settings } = JSON.parse(readFileSync(join(game, 'manifest.json'), 'utf8')) as GameManifest, log: string[] = []
  const world = await World.create({ engine: new babylon.NullEngine(), canvas: {} as HTMLCanvasElement, assets: new AssetSource(base, { builtScripts: true }), mode: 'play', settings, onLog: (level, m) => log.push(`${level}: ${m}`) })
  await world.load(await world.assets.json<SceneDoc>(settings.startScene))
  await world.start()
  worlds.push({ world, timer: setInterval(() => world.tick(), 16) })
  return { world, net: world.net, log }
}
const things = (net: World['net'], kind: string) => [...net.objects.values()].filter(o => o.kind.includes(kind)) as { owner: number; pose: { x: number; y: number }; target: { label: string; hits: number } | null; entity: { id: string } | null }[]

it('runs the game, shares its objects with players and stops when asked', async () => {
  const server = await start('--max', '2', '--room', 'arena', '--meta', '{"name":"Test"}')
  expect(server.out.text).toContain('Room ARENA, up to 2 players')
  expect(await listRooms(server.url, APP)).toMatchObject([{ room: 'ARENA', locked: false, meta: { name: 'Test' } }])

  const a = await player(), b = await player()
  await a.net.join({ url: server.url, info: { name: 'Ann\nforged' } })
  await b.net.join({ url: server.url, room: 'arena' })
  expect([a.net.role, a.net.getState('mode'), a.net.hostId]).toEqual(['client', 'arena', 1])
  expect(a.net.players.has(1)).toBe(false)

  // The ball falls on the server, onto a floor made from a model.
  await until('the ball', () => things(a.net, 'Ball')[0]?.target)
  const ball = things(a.net, 'Ball')[0]!
  expect(ball.target!.label).toBe('from the server')
  await until('the ball to rest on the floor', () => Math.abs(ball.pose.y - 0.5) < 0.05)
  await new Promise(r => setTimeout(r, 300))
  expect(ball.pose.y).toBeCloseTo(0.5, 1)

  // What a player makes arrives on the server and at the other player.
  const hero = await a.net.spawn('Assets/Hero.prefab.json', { position: { x: 3, y: 0, z: 0 } })
  hero.node.position.x = 7
  const mine = things(a.net, 'Hero')[0]!
  mine.target!.label = 'Ann'
  await until('the hero at the other player', () => things(b.net, 'Hero').some(o => Math.abs(o.pose.x - 7) < 0.01 && o.target?.label === 'Ann'))
  let told: { x: number; label: string; ticks: number } | null = null
  a.net.receive('told', t => { told = t })
  await until('the answer of the server', () => { a.net.send('tell', null, 'server'); return told?.label === 'Ann' })
  expect(told!.x).toBeCloseTo(7)

  // 60 steps per second.
  const before = told!.ticks, since = performance.now()
  await new Promise(r => setTimeout(r, 2000))
  told = null
  a.net.send('tell', null, 'server')
  await until('the second answer', () => told)
  const pace = (told!.ticks - before) / (performance.now() - since) * 1000
  expect(pace).toBeGreaterThan(55); expect(pace).toBeLessThan(65)

  // Full, turned away, and gone.
  const c = await player()
  await expect(c.net.join({ url: server.url })).rejects.toMatchObject({ code: 'full' })
  b.net.leave()
  await until('the farewell', () => a.net.players.size === 1)
  await expect(c.net.join({ url: server.url, info: { name: 'Banned' } })).rejects.toThrow()

  expect(server.out.text).toMatch(/"Ann\s+forged" \(player 2\) has joined/)
  expect(server.out.text).not.toMatch(/^forged/m)
  expect(server.out.text).toMatch(/Player 3 has left/)
  // Mistakes in scripts were reported and nothing else happened.
  for (const word of ['Broken.ts', 'thrown later', 'nobody waits', 'hud 0 16 1 true true', 'a frame']) expect(server.out.text).toContain(word)
  expect(server.out.text.split('\n').filter(l => / ERROR /.test(l)).filter(l => !/Broken|thrown later|nobody waits/.test(l))).toEqual([])

  const ended: string[] = []
  a.net.on('disconnected', code => ended.push(code))
  server.child.send('shutdown')
  expect(await server.done).toBe(0)
  await until('the news of the end', () => ended.length)
  expect(ended).toEqual(['closed'])
})

it.each(['server', 'peer'])('keeps strangers from opening rooms and opens its own again (%s)', async topology => {
  const server = await start('--password', 'secret', '--topology', topology)
  const a = await player()
  await expect(a.net.host({ url: server.url })).rejects.toMatchObject({ code: 'full' })
  await expect(a.net.join({ url: server.url })).rejects.toMatchObject({ code: 'password' })
  await a.net.join({ url: server.url, password: 'secret' })
  const { room } = a.net
  a.net.send('end', null, 'server')
  await until('the end of the room', () => !a.net.online)
  await until('the room again', () => server.out.text.includes('It opens again'))
  await new Promise(r => setTimeout(r, 1300))
  await a.net.join({ url: server.url, password: 'secret', room })
  expect(a.net.online).toBe(true)
})

it('takes part among equals', async () => {
  const server = await start('--topology', 'peer')
  expect(server.out.text).toContain('players decide about what is theirs')
  const a = await player(), b = await player()
  await a.net.join({ url: server.url }); await b.net.join({ url: server.url })
  expect([a.net.role, a.net.hostId, a.net.isHost]).toEqual(['peer', 1, false])
  const hero = await a.net.spawn('Assets/Hero.prefab.json', { position: { x: 7, y: 0, z: 0 } })
  hero.node.position.x = 8
  await until('the hero at the other player', () => things(b.net, 'Hero').some(o => Math.abs(o.pose.x - 8) < 0.01))
  await until('the ball of the server', () => things(b.net, 'Ball')[0]?.target?.label === 'from the server')
  let x: number | undefined
  a.net.receive('told', t => { x = t.x })
  await until('the hero on the server', () => { a.net.send('tell', null, 1); return x === 8 })
})

it('lets the hosts at a meeting point say more than others', async () => {
  const relay = await start('--relay-only'), open = async (o: object) => { const ws = new WebSocket(relay.url); ws.binaryType = 'arraybuffer'; await new Promise(r => { ws.onopen = r }); ws.send(JSON.stringify({ t: 'join', v: 1, app: 'x', room: 'BIG', ...o })); await new Promise(r => { ws.onmessage = r }); return ws }
  const host = await open({ create: true, max: 12 }), others = await Promise.all(Array.from({ length: 11 }, () => open({})))
  let got = 0, over = false
  host.onclose = () => { over = true }
  for (const o of others) o.onmessage = e => { if (typeof e.data !== 'string') got += (e.data as ArrayBuffer).byteLength }
  // His share grows with the number of players, and fills up with time.
  await new Promise(r => setTimeout(r, 1000))
  for (let i = 0; i < 44; i++) { const d = new Uint8Array(120_000); d[0] = i % 11 + 2; host.send(d) }
  await until('everything at the others', () => got === 44 * 120_000 || over)
  expect(over).toBe(false)
  for (const ws of [host, ...others]) ws.close()
})

it('is only a meeting point when asked', async () => {
  const server = await start('--relay-only')
  const a = await player(), b = await player()
  const room = await a.net.host({ url: server.url, info: { name: 'Host' } })
  await b.net.join({ url: server.url, room })
  await a.net.spawn('Assets/Hero.prefab.json', { position: { x: 4, y: 0, z: 0 } })
  await until('the hero', () => things(b.net, 'Hero').some(o => Math.abs(o.pose.x - 4) < 0.01))
  expect(server.out.text).toContain(`has entered room ${room}`)
})

it('makes colliders from models with compressed shapes', async () => {
  // The simplest Draco file there is, written by hand: header, 2 triangles, 4 points, plain indices, one attribute (position, float32, 3 values, number 0) with plain values.
  const data = Buffer.concat([Buffer.from('DRACO'), Buffer.from([2, 2, 1, 0, 0, 0, 2, 4, 1, 0, 2, 1, 0, 3, 2, 1, 1, 0, 9, 3, 0, 0, 0]), Buffer.from(new Float32Array([-10, 0, -10, 10, 0, -10, 10, 0, 10, -10, 0, 10]).buffer)])
  const { images: _, textures: __, materials: ___, ...plain } = floor() as Record<string, any>
  const compressed = {
    ...plain, extensionsUsed: ['KHR_draco_mesh_compression'], extensionsRequired: ['KHR_draco_mesh_compression'], accessors: plain.accessors.map(({ bufferView: _, ...a }: any) => a),
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } } }] }],
    bufferViews: [{ buffer: 0, byteLength: data.length }], buffers: [{ byteLength: data.length, uri: `data:application/octet-stream;base64,${data.toString('base64')}` }],
  }
  cpSync(game, join(root, 'draco'), { recursive: true })
  put('draco/Assets/Floor.gltf', compressed)
  const server = await start('--game', 'draco'), a = await player()
  await a.net.join({ url: server.url })
  await until('the ball', () => things(a.net, 'Ball')[0]?.target)
  await new Promise(r => setTimeout(r, 2500))
  expect(things(a.net, 'Ball')[0]!.pose.y).toBeCloseTo(0.5, 1)
  expect(server.out.text).not.toContain('Floor.gltf')
})

it('says plainly why it cannot start', async () => {
  const first = await start('--relay-only'), port = first.url.split(':').at(-1)!
  await expect(start('--port', port)).rejects.toThrow(`Port ${port} is already in use`)
  await expect(start('--game', join(root, 'nowhere'))).rejects.toThrow('manifest.json is missing')
})
