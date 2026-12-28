import { readFileSync } from 'node:fs'
import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { Logger } from '@babylonjs/core/Misc/logger'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssetSource } from '../src/assets'
import { Behaviour } from '../src/behaviour'
import { createEntity, defaultNetwork, defaultPhysics, defaultSettings } from '../src/defaults'
import { DirectTransport } from '../src/net/rtc'
import { RelayTransport, localRelay, memorySocket, registerNetTransport } from '../src/net/transport'
import type { NetObject } from '../src/net/object'
import { loadHavok } from '../src/physics'
import type { EntityDef, NetworkComponent, SceneDoc } from '../src/types'
import { World } from '../src/world'

/*
 * Four players do whatever comes to mind over bad connections: make things, take, give, move and remove them, change the scene, stand still,
 * leave and come back. Afterwards everybody has to see the same. The seeds for equals have all found a mistake once; for a longer search:
 *   NET_GAMES=2000 NET_FIRST=1 pnpm exec vitest run packages/runtime/tests/net-random.test.ts
 */
const FOUND = { server: [1, 2, 3, 4], peer: [47, 118, 221, 247, 506, 513, 614, 669, 685, 784, 971, 975, 239, 10065, 12115, 32141, 200738, 201160, 201876, 203299, 301947] }

Logger.LogLevels = Logger.ErrorLogLevel
Object.assign(globalThis, { __NET_TEST__: { Behaviour } })
const WALKER = 'export default class Walker extends Behaviour { static synced = { health: "u8" }; static rpcs = { note: "all" }; health = 100; notes = []; note(n) { this.notes.push(n) } }'
const net = (o: Partial<NetworkComponent> = {}): NetworkComponent => ({ ...defaultNetwork(), ...o })
const prefab = (e: EntityDef) => ({ formatVersion: 1, name: e.name, entities: [e] })
const primitive = (shape: 'box' | 'ground') => ({ kind: 'primitive', shape } as const)
const scene = (name: string): SceneDoc => ({
  formatVersion: 1, name, environment: undefined as never,
  entities: [
    createEntity({ id: 'floor', name: 'Floor', transform: { position: { x: 0, y: 0, z: 0 }, scale: { x: 100, y: 1, z: 100 } }, components: { mesh: primitive('ground'), physics: { ...defaultPhysics(), body: 'static' } } }),
    createEntity({ id: 'crate', name: 'Crate', transform: { position: { x: 3, y: 5, z: 0 } }, components: { mesh: primitive('box'), physics: defaultPhysics(), network: net({ authority: 'server' }) } }),
    createEntity({ id: 'box', name: 'Box', transform: { position: { x: -3, y: 0, z: 0 } }, components: { network: net({ transfer: 'free' }) } }),
  ],
})
const PREFABS = ['Assets/Walker.prefab.json', 'Assets/Stays.prefab.json', 'Assets/Near.prefab.json', 'Assets/Judged.prefab.json'], SCENES = ['Assets/Main.scene.json', 'Assets/Third.scene.json']
const FILES: Record<string, unknown> = {
  [PREFABS[0]!]: prefab(createEntity({ id: 'w', name: 'Walker', components: { network: net(), scripts: [{ src: 'Assets/Walker.ts' }] } })),
  [PREFABS[1]!]: prefab(createEntity({ id: 's', name: 'Stays', components: { network: net({ ownerLeft: 'keep' }) } })),
  // Those far away do not know it.
  [PREFABS[2]!]: prefab(createEntity({ id: 'n', name: 'Near', components: { network: net({ range: 200, ownerLeft: 'keep' }), scripts: [{ src: 'Assets/Walker.ts' }] } })),
  [PREFABS[3]!]: prefab(createEntity({ id: 'j', name: 'Judged', components: { network: net({ authority: 'server', ownerLeft: 'keep' }), scripts: [{ src: 'Assets/Walker.ts' }] } })),
  [SCENES[0]!]: scene('Main'), [SCENES[1]!]: scene('Third'),
}

let clock = 0, worlds: World[] = [], opened = 0
const frozen = new Set<World>()
/** Everything that is under way, with the moment of its arrival. */
const lines: { at: number; arrive: () => void }[] = []
/** Milliseconds between a player and the relay, and between two players directly. */
let line = (_player: number): number => 0
let pair: ((from: number, to: number) => number) | null = null
registerNetTransport('random', async o => {
  const me = ++opened, inner = memorySocket(localRelay(o.url)), queue = { up: 0, down: 0 }
  const put = (way: 'up' | 'down', arrive: () => void) => { const at = queue[way] = Math.max(queue[way], clock + line(me)); lines.push({ at, arrive }) }
  const socket: typeof inner = {
    send: d => { const copy = typeof d === 'string' ? d : d.slice(); put('up', () => inner.send(copy)) },
    close: () => put('up', () => inner.close()), buffered: 0, onMessage: () => {}, onClose: () => {},
  }
  inner.onMessage = d => put('down', () => socket.onMessage(d))
  inner.onClose = reason => put('down', () => socket.onClose(reason))
  const transport = await RelayTransport.join(socket, o)
  if (!transport.mesh) return transport
  const direct = new DirectTransport(transport, [], false), listen = direct.listen.bind(direct), last = new Map<number, number>()
  direct.listen = e => listen({ ...e, data: (from, data) => {
    if (!pair) { e.data(from, data); return }
    const copy = data.slice(), at = Math.max(last.get(from) ?? 0, clock + pair(from, transport.id))
    last.set(from, at)
    lines.push({ at, arrive: () => e.data(from, copy) })
  } })
  return direct
})
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
async function run(seconds: number) {
  for (let t = 0; t < seconds * 60; t++) {
    clock += 1000 / 60
    for (let i = 0; i < lines.length;) if (lines[i]!.at <= clock) lines.splice(i, 1)[0]!.arrive(); else i++
    await settle()
    for (const w of worlds) if (!frozen.has(w)) w.tick()
    await settle()
    // Prefabs are read and scripts are imported outside of the virtual time.
    if (t % 6 === 0) await new Promise(r => setImmediate(r))
  }
}
async function playing<T>(p: Promise<T>): Promise<T> {
  let over = false
  p.then(() => { over = true }, () => { over = true })
  for (let i = 0; i < 1200 && !over; i++) await run(1 / 60)
  return p
}
async function player(): Promise<World> {
  const engine = new NullEngine(), assets = new AssetSource('http://x')
  engine.getDeltaTime = () => 1000 / 60
  assets.url = path => 'data:text/javascript,' + encodeURIComponent(`const { Behaviour } = globalThis.__NET_TEST__;\n${WALKER}\n//# sourceURL=${path}`)
  assets.json = (async (path: string) => FILES[path]) as never
  const world = await World.create({ engine, canvas: null as never, assets, mode: 'play', settings: { ...defaultSettings('T'), startScene: SCENES[0]! }, onLog: () => {} })
  await world.load(scene('Main'))
  await world.start()
  worlds.push(world)
  return world
}
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 }
const script = (o: NetObject): any => (o.session as any).stage?.behaviours(o.entity?.id)[0]
const view = (w: World) => [
  `${w.scenePath}, players ${[...w.net.players.keys()].sort()}, host ${w.net.hostId}, value ${JSON.stringify(w.net.getState('value'))}`,
  ...[...w.net.objects.values()].filter(o => !o.removed).sort((a, b) => a.id - b.id).map(o => `${o.id} of ${o.owner} (${o.epoch}) at ${((o.node?.position.x ?? 0) + 0.001).toFixed(1)}, ${script(o)?.health}`),
]

beforeAll(async () => {
  const wasm = readFileSync('node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm')
  await loadHavok(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer)
})
beforeEach(() => { clock = 1000; worlds = []; opened = 0; lines.length = 0; pair = null; frozen.clear(); vi.spyOn(performance, 'now').mockImplementation(() => clock) })
afterEach(() => { for (const w of worlds) w.dispose(); vi.restoreAllMocks() })

const games = +(process.env.NET_GAMES ?? 0), first = +(process.env.NET_FIRST ?? 1)
describe.each(['server', 'peer'] as const)('whatever happens, everybody ends up with the same (%s)', topology => {
  it.each(games ? Array.from({ length: games }, (_, i) => first + i) : FOUND[topology])('game %i', async seed => {
    const next = random(seed), peer = topology === 'peer', calm = seed % 3 === 0, url = `random:${topology}${seed}`
    vi.spyOn(Math, 'random').mockImplementation(random(seed + 1000))
    line = p => 60 + (p * 37 + seed * 13) % 160
    if (peer && seed % 2) pair = (a, b) => 20 + ((a * 97 + b * 61 + seed * 29) % 9) * ((a + b * 3 + seed) % 4 ? 15 : 60)
    const heard = new Map<World, number[]>(), sent: number[] = [], left = new Set<World>(), all: World[] = [], places = new Map<World, number>()
    const connection = (w: World) => Object.assign(w.net.simulate, calm ? { latency: 0, jitter: 0, loss: 0 } : { latency: 0.05, jitter: 0.15, loss: 0.1 })
    for (let i = 0; i < 4; i++) {
      const w = await player(), list: number[] = []
      all.push(w); connection(w); heard.set(w, list)
      w.net.receive<number>('n', n => list.push(n))
      w.net.setView(() => ({ x: places.get(w) ?? 0, y: 0, z: 0 }))
    }
    const room = await playing(all[0]!.net.host({ url, topology }))
    for (const w of all.slice(1)) await playing(w.net.join({ url, room }))
    await run(1)
    const pick = <T>(list: T[]): T => list[Math.floor(next() * list.length)]!, thaw = new Map<World, number>()
    for (let k = 0; k < 40; k++) {
      for (const [w, at] of thaw) if (at < clock) { frozen.delete(w); thaw.delete(w) }
      const w = pick(all), what = next(), o = pick([...w.net.objects.values()])
      if (frozen.has(w)) { await run(next() * 0.3); continue }
      if (next() < 0.1) places.set(w, pick([0, 0, 1000]))
      if (next() < 0.2 && o?.isMine && script(o)) o.call('note', k)
      if (what < 0.25) void w.net.spawn(pick(PREFABS), { position: { x: k, y: 0, z: 0 } }).catch(() => {})
      else if (what < 0.45) void o?.requestOwnership()
      else if (what < 0.55) { const to = pick([...w.net.players.keys()]); if (o && (peer ? o.isAuthority : w.net.isHost)) o.giveTo(to) }
      else if (what < 0.65) { if (o && !o.raw && o.isAuthority) o.destroy() }
      else if (what < 0.82) {
        for (const x of w.net.objects.values()) if (x.isMine && x.entity && x.isAuthority) { x.node!.position.x = k; const s = script(x); if (s) s.health = k }
        if (w === all[0]) { sent.push(k); w.net.send('n', k) }
        if (w.net.isHost) w.net.setState('value', k)
      } else if (what < 0.86) { const host = all.find(x => x.net.isHost && x.net.online); if (host && !frozen.has(host)) (host as any).session.loadScene(pick(SCENES)) }
      else if (what < 0.93) { frozen.add(w); thaw.set(w, clock + 100 + next() * 1500) }
      else if (w !== all[0] || peer) {
        left.add(w); w.net.leave(); await run(next() * 0.5); frozen.clear()
        await playing(w.net.join({ url, room }))
        connection(w)
      }
      await run(next() * 0.5)
    }
    frozen.clear()
    places.clear()
    await run(14)
    for (const w of all.slice(1)) expect(view(w)).toEqual(view(all[0]!))
    // Calls of the same thing arrive in order, too.
    for (const w of all) for (const o of w.net.objects.values()) { const notes: number[] = script(o)?.notes ?? []; expect(notes).toEqual([...new Set(notes)].sort((a, b) => a - b)) }
    // Messages arrive in order, and all of them where nobody has been away.
    for (const [w, list] of heard) expect(list).toEqual(w === all[0] ? [] : left.has(w) || left.has(all[0]!) ? sent.filter(n => list.includes(n)) : sent)
  }, 60000)
})
