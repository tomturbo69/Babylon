import { readFileSync } from 'node:fs'
import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Logger } from '@babylonjs/core/Misc/logger'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssetSource } from '../src/assets'
import { Behaviour, type Entity } from '../src/behaviour'
import { createEntity, defaultNetwork, defaultPhysics, defaultSettings } from '../src/defaults'
import { parseLaunch, serverUrl } from '../src/net/launch'
import { NetError, openTransport, registerNetTransport } from '../src/net/transport'
import type { NetObject } from '../src/net/object'
import type { NetHostOptions } from '../src/net/session'
import { NetReader, NetWriter, NET_TYPES, mixPose, poseCodec, restingPose } from '../src/net/wire'
import { loadHavok } from '../src/physics'
import type { EntityDef, NetworkComponent, NetworkSettings, SceneDoc } from '../src/types'
import { World } from '../src/world'

Logger.LogLevels = Logger.ErrorLogLevel
const calls: string[] = []
Object.assign(globalThis, { __NET_TEST__: { Behaviour, Vector3, calls } })

const SCRIPTS: Record<string, string> = {
  /** Belongs to a player and goes where it is told. */
  'Assets/Walker.ts': `export default class Walker extends Behaviour {
    static synced = { health: 'u8', label: 'string', lean: { type: 'f32', smooth: true } }
    static rpcs = { hit: 'owner', cheer: 'all', score: 'server' }
    health = 100; label = ''; lean = 0; go = new Vector3(0, 0, 0); hits = []; synced = []
    onStart() { this.startedWith = [this.health, this.label, this.entity.isMine] }
    onSynced(f) { this.synced.push(f) }
    onUpdate(dt) { if (this.entity.isMine) this.node.position.addInPlace(this.go.scale(dt)) }
    hit(n) { this.health -= n; this.hits.push([n, this.net.sender]) }
    cheer(who) { calls.push(this.net.id + ' hears ' + who) }
    score(n) { calls.push('server ' + this.net.id + ' counts ' + n + ' from ' + this.net.sender) }
  }`,
  'Assets/Aims.ts': `export default class Aims extends Behaviour { static synced = { aim: 'vec3', shots: 'u8' }; aim = new Vector3(0, 0, 0); shots = 0 }`,
  'Assets/Typo.ts': `export default class Typo extends Behaviour { static synced = { helth: 'u8' }; static rpcs = { fire: 'all' }; health = 1 }`,
  'Assets/Made.ts': `export default class Made extends Behaviour { static rpcs = { here: 'others' }; here() { calls.push(this.net.id + ' made here') } }`,
  'Assets/Match.ts': `export default class Match extends Behaviour {
    static rpcs = { begin: 'all' }
    onStart() {
      this.onCleanup(this.net.receive('count', n => calls.push(this.net.id + ' hears ' + n)))
      if (!this.net.isHost) return
      this.rpc('begin'); this.net.send('count', 3)
      void this.net.spawn('Assets/Made.prefab.json').then(e => e.net.call('here'))
    }
    begin() { calls.push(this.net.id + ' begins') }
  }`,
  /** Moved by the server, predicted by its player. */
  'Assets/Ball.ts': `export default class Ball extends Behaviour {
    static input = { x: 'signed', z: 'signed' }
    static synced = { power: { type: 'f32', smooth: true } }; power = 1
    want = { x: 0, z: 0 }; steps = 0
    onNetInput() { return this.want }
    onNetStep(i, dt) { this.steps++; const v = this.body.getLinearVelocity(); this.body.setLinearVelocity(new Vector3(i.x * 5, v.y, i.z * 5)) }
  }`,
}
const primitive = (shape: 'box' | 'sphere' | 'ground') => ({ kind: 'primitive', shape } as const)
const net = (o: Partial<NetworkComponent> = {}): NetworkComponent => ({ ...defaultNetwork(), ...o })
const at = (x: number, y: number, z: number) => ({ position: { x, y, z } })
const prefab = (e: EntityDef) => ({ formatVersion: 1, name: e.name, entities: [e] })
const FILES: Record<string, unknown> = {
  'Assets/Walker.prefab.json': prefab(createEntity({ id: 'w', name: 'Walker', components: { network: net(), scripts: [{ src: 'Assets/Walker.ts' }] } })),
  'Assets/Aims.prefab.json': prefab(createEntity({ id: 'a', name: 'Aims', components: { network: net(), scripts: [{ src: 'Assets/Aims.ts' }] } })),
  'Assets/Typo.prefab.json': prefab(createEntity({ id: 'y', name: 'Typo', components: { network: net(), scripts: [{ src: 'Assets/Typo.ts' }] } })),
  'Assets/Made.prefab.json': prefab(createEntity({ id: 'm', name: 'Made', components: { network: net(), scripts: [{ src: 'Assets/Made.ts' }] } })),
  'Assets/Match.scene.json': { formatVersion: 1, name: 'Match', entities: [createEntity({ id: 'match', name: 'Match', components: { network: net(), scripts: [{ src: 'Assets/Match.ts' }] } })] },
  'Assets/Fast.prefab.json': prefab(createEntity({ id: 'f', name: 'Fast', components: { network: net({ maxSpeed: 10 }), scripts: [{ src: 'Assets/Walker.ts' }] } })),
  'Assets/Near.prefab.json': prefab(createEntity({ id: 'n', name: 'Near', components: { network: net({ range: 50 }) } })),
  'Assets/Checked.prefab.json': prefab(createEntity({ id: 'c', name: 'Checked', components: { network: net({ maxSpeed: 10 }) } })),
  'Assets/Stays.prefab.json': prefab(createEntity({ id: 's', name: 'Stays', components: { network: net({ ownerLeft: 'keep' }) } })),
  'Assets/Truck.prefab.json': prefab(createEntity({ id: 't', name: 'Truck', components: { mesh: primitive('box'), physics: defaultPhysics(), network: net({}) } })),
  'Assets/Ball.prefab.json': prefab(createEntity({ id: 'b', name: 'Ball', components: { mesh: primitive('sphere'), physics: { ...defaultPhysics(), friction: 0 }, network: net({ authority: 'server', predict: true }), scripts: [{ src: 'Assets/Ball.ts' }] } })),
  'Assets/Second.scene.json': { formatVersion: 1, name: 'Second', entities: [createEntity({ id: 'only2', name: 'Lamp', components: { network: net() } })] },
}
const scene = (): SceneDoc => ({
  formatVersion: 1, name: 'Main', environment: undefined as never,
  entities: [
    createEntity({ id: 'floor', name: 'Floor', transform: { position: { x: 0, y: 0, z: 0 }, scale: { x: 100, y: 1, z: 100 } }, components: { mesh: primitive('ground'), physics: { ...defaultPhysics(), body: 'static' } } }),
    createEntity({ id: 'crate', name: 'Crate', transform: at(3, 5, 0), components: { mesh: primitive('box'), physics: defaultPhysics(), network: net({ authority: 'server' }) } }),
    createEntity({ id: 'box', name: 'Box', transform: at(-3, 0, 0), components: { network: net({ transfer: 'free' }) } }),
  ],
})

FILES['Assets/Main.scene.json'] = scene()
FILES['Assets/Third.scene.json'] = { ...scene(), name: 'Third' }

let clock = 1000, worlds: World[] = [], logs: string[] = []
/** Pages that stand still. */
const frozen = new Set<World>()
/** Milliseconds from one player to another on `lines:`, where every pair has a connection of its own and only that keeps the order. */
let way = (_from: number, _to: number): number => 0
const lines = new Map<string, { at: number; arrive: () => void }[]>()
const deliver = () => { for (const l of lines.values()) while (l.length && l[0]!.at <= clock) l.shift()!.arrive() }
registerNetTransport('lines', async o => {
  const t = await openTransport({ ...o, url: `local:${o.url}` }), listen = t.listen.bind(t)
  const later = (from: number, arrive: () => void) => { const key = `${o.url} ${from}>${t.id}`; (lines.get(key) ?? lines.set(key, []).get(key)!).push({ at: clock + way(from, t.id), arrive }) }
  t.listen = e => listen({ ...e, peer: id => later(id, () => e.peer(id)), left: id => later(id, () => e.left(id)), host: id => later(id, () => e.host(id)), data: (from, d) => { const copy = d.slice(); later(from, () => e.data(from, copy)) } })
  return t
})
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
/** Everybody plays for so many seconds. */
async function run(seconds: number, each?: () => void) {
  for (let t = 0; t < seconds * 60; t++) {
    clock += 1000 / 60
    deliver()
    for (const w of worlds) if (!frozen.has(w)) w.tick()
    each?.()
    await settle()
    // Prefabs are read and scripts are imported outside of the virtual time.
    if (t % 6 === 0) await new Promise(r => setImmediate(r))
  }
}
async function player(settings: Partial<NetworkSettings> = {}): Promise<World> {
  const engine = new NullEngine()
  engine.getDeltaTime = () => 1000 / 60
  const assets = new AssetSource('http://x')
  assets.url = path => 'data:text/javascript,' + encodeURIComponent(`const { Behaviour, Vector3, calls } = globalThis.__NET_TEST__;\n${SCRIPTS[path]}\n//# sourceURL=${path}`)
  assets.json = (async (path: string) => { const f = FILES[path]; if (!f) throw new Error(`no ${path}`); return f }) as never
  const world = await World.create({ engine, canvas: null as never, assets, mode: 'play', settings: { ...defaultSettings('T'), startScene: 'Assets/Main.scene.json', network: settings }, onLog: (l, m) => { if (l !== 'info' && !m.includes('no enabled camera')) logs.push(`${l}: ${m}`) } })
  await world.load(scene())
  await world.start()
  worlds.push(world)
  return world
}
let room = 0
/** A host and others who have joined. */
async function game(others: number, o: NetHostOptions = {}, settings: Partial<NetworkSettings> = {}, scheme = 'local'): Promise<World[]> {
  const url = `${scheme}:${++room}`, all: World[] = []
  for (let i = 0; i <= others; i++) all.push(await player(settings))
  await run(0.1)
  const code = await playing(all[0]!.net.host({ url, info: { name: 'P1' }, ...o }))
  for (const [i, w] of all.slice(1).entries()) await playing(w.net.join({ url, room: code.toLowerCase(), info: { name: `P${i + 2}` } }))
  await run(0.5)
  return all
}
/** The game goes on while something is awaited. */
async function playing<T>(p: Promise<T>): Promise<T> {
  let over = false
  const done = p.finally(() => { over = true })
  done.catch(() => {})
  for (let i = 0; i < 200 && !over; i++) await run(1 / 60)
  return done
}
const spawn = async (w: World, path: string, o: Parameters<World['net']['spawn']>[1] = {}) => playing(w.net.spawn(path, o))
const twin = (w: World, of: Entity | NetObject): NetObject | undefined => w.net.objects.get('session' in of ? of.id : of.net!.id)
const script = (o: NetObject | undefined): any => (o ? (o.session as any).stage.behaviours(o.entity!.id)[0] : undefined)

beforeAll(async () => {
  const wasm = readFileSync('node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm')
  await loadHavok(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer)
})
beforeEach(() => { frozen.clear(); lines.clear(); way = () => 0; calls.length = 0; logs = []; worlds = []; vi.spyOn(performance, 'now').mockImplementation(() => clock) })
afterEach(() => { for (const w of worlds) w.dispose(); vi.restoreAllMocks() })

describe('starting', () => {
  it('understands addresses and how the game was started', () => {
    expect(parseLaunch('?net=join&url=ws%3A%2F%2Fx%3A1&room=AB&name=Bo&topology=nonsense')).toEqual({ role: 'client', url: 'ws://x:1', room: 'AB', password: undefined, topology: undefined, info: { name: 'Bo' } })
    expect([parseLaunch('?a=1'), parseLaunch('?net=server')?.role]).toEqual([null, 'server'])
    expect(['192.168.0.5', ' a.b:70 ', 'wss://q.w/x', 'https://q.w/', 'local:', ''].map(a => serverUrl(a, 7777))).toEqual(['ws://192.168.0.5:7777', 'ws://a.b:70', 'wss://q.w/x', 'wss://q.w', 'local:', ''])
  })
  it('opens a server of its own where that is possible, and closes it again', async () => {
    const w = await player(), done: string[] = []
    w.net.program = { openServer: async port => { done.push(`open ${port}`); return { url: 'local:own', addresses: ['10.0.0.2:7777'] } }, closeServer: () => done.push('close') }
    await playing(w.net.host())
    expect([w.net.online, w.net.addresses]).toEqual([true, ['10.0.0.2:7777']])
    w.net.leave()
    expect([done, w.net.addresses]).toEqual([['open 7777', 'close'], []])
  })
})
describe('a script that opens the game itself', () => {
  it('opens the room that others were told to come to, and only once', async () => {
    const w = await player()
    w.net.launch = { role: 'host', room: 'PARTY', password: 'x', info: { name: 'Anna' } }
    // Two clicks in a row.
    const first = w.net.host({ url: 'local:' })
    await expect(w.net.host({ url: 'local:' })).rejects.toMatchObject({ code: 'busy' })
    expect(await playing(first)).toBe('PARTY')
    expect(w.net.players.get(1)!.info).toEqual({ name: 'Anna' })
    w.net.leave()
    // Later games are the player's own.
    expect(await playing(w.net.host({ url: 'local:', room: 'MINE' }))).toBe('MINE')
  })
  it('does not lose its server to a second click', async () => {
    const w = await player()
    let closed = 0
    w.net.program = { openServer: async () => ({ url: 'local:', addresses: [] }), closeServer: () => { closed++ } }
    const first = w.net.host()
    await expect(w.net.host()).rejects.toMatchObject({ code: 'busy' })
    await playing(first)
    expect(closed).toBe(0)
    w.net.leave()
    expect(closed).toBe(1)
  })
})

describe('encoding', () => {
  it('brings plain values back unchanged', () => {
    const value = { a: 1, b: -7, c: 1.5, d: 0.1, e: 'ä€😀', f: [true, false, null, undefined, [1, 2]], g: new Uint8Array([1, 2, 3]), h: 5e9, i: {} }
    expect(new NetReader(new NetWriter(1).value(value).done()).value()).toEqual(value)
    expect(new NetReader(new NetWriter().value(new Vector3(1, 2, 3)).done()).value()).toEqual({ x: 1, y: 2, z: 3 })
    for (const n of [0, 127, 128, 16384, 0xffffffff]) expect(new NetReader(new NetWriter().varint(n).done()).varint()).toBe(n)
    expect(() => new NetWriter().value(() => {})).toThrow(/cannot be sent/)
  })
  it('keeps angles and poses close enough', () => {
    const pass = (t: any, v: unknown) => { const w = new NetWriter(); t.write(w, v); return t.read(new NetReader(w.done())) }
    expect(pass(NET_TYPES.angle, -3)).toBeCloseTo(-3, 3)
    expect(NET_TYPES.angle.mix!(3.1, -3.1, 0.5)).toBeCloseTo(Math.PI, 1)
    for (let i = 0; i < 200; i++) {
      const q = Array.from({ length: 4 }, () => Math.random() * 2 - 1), l = Math.hypot(...q), [qx, qy, qz, qw] = q.map(v => v / l) as [number, number, number, number]
      const p = pass(poseCodec, { ...restingPose(), x: 5123.25, y: -3, z: 0.5, qx, qy, qz, qw, vx: -12.5, warp: 3 })
      expect(p).toMatchObject({ x: 5123.25, y: -3, z: 0.5, vx: -12.5, vy: 0, warp: 3 })
      expect(Math.abs(p.qx * qx + p.qy * qy + p.qz * qz + p.qw * qw)).toBeGreaterThan(0.99999)
    }
  })
  it('refuses what is broken or meant to do harm', () => {
    expect(() => new NetReader(new Uint8Array([7, 255, 255, 255, 255, 15])).value()).toThrow(RangeError)
    expect(() => new NetReader(new Uint8Array([1])).u32()).toThrow(RangeError)
    expect(() => new NetReader(new NetWriter().f32(NaN).done()).f32()).toThrow(RangeError)
    const evil = new NetReader(new NetWriter().u8(8).varint(1).string('__proto__').value({ x: 1 }).done()).value() as Record<string, unknown>
    expect(evil.x).toBeUndefined()
    const deep = new NetWriter(); for (let i = 0; i < 100; i++) deep.u8(7).varint(1)
    expect(() => new NetReader(deep.u8(0).done()).value()).toThrow(RangeError)
  })
  it('follows a curve between two places', () => {
    const a = { ...restingPose(), vx: 10 }, b = { ...restingPose(), x: 1, vx: 10 }, out = restingPose()
    expect(mixPose(a, b, 0.5, 0.1, out).x).toBeCloseTo(0.5)
    // Velocities that have nothing to do with the way must not throw it off.
    expect(mixPose({ ...a, vx: 300 }, b, 0.5, 0.1, out).x).toBeCloseTo(0.5)
  })
})

describe('alone', () => {
  it('runs the same scripts without a connection', async () => {
    const w = await player()
    await run(0.1)
    const e = await spawn(w, 'Assets/Walker.prefab.json'), s = script(e.net!)
    expect([e.isMine, w.net.isHost, w.net.online, s.startedWith]).toEqual([true, true, false, [100, '', true]])
    s.rpc('hit', 5); s.rpc('score', 2); s.rpc('cheer', 'me')
    expect(s.health).toBe(95)
    expect(calls).toEqual(['server 0 counts 2 from 0', '0 hears me'])
    const heard: unknown[] = []
    w.net.receive('x', d => heard.push(d))
    w.net.send('x', 1); w.net.send('x', 2, 'all'); w.net.send('x', 3, 'server')
    expect(heard).toEqual([2, 3])
    expect(logs).toEqual([])
  })
})

describe.each(['server', 'peer'] as const)('together, topology %s', topology => {
  it('introduces everyone to everyone', async () => {
    const [a, b, c] = await game(2, { topology }) as [World, World, World]
    for (const w of [a, b, c]) {
      expect([...w.net.players.values()].map(p => [p.id, p.info.name, p.isLocal, p.isHost]).sort()).toEqual([[1, 'P1', w === a, true], [2, 'P2', w === b, false], [3, 'P3', w === c, false]])
      expect(Math.abs(w.net.time - a.net.time)).toBeLessThan(0.02)
    }
    expect([a.net.role, b.net.role]).toEqual(topology === 'peer' ? ['peer', 'peer'] : ['host', 'client'])
    const left: number[] = []
    a.net.on('playerLeft', p => left.push(p.id)); b.net.on('playerLeft', p => left.push(p.id))
    c.net.leave()
    await run(0.2)
    expect(left).toEqual([3, 3])
    expect(b.net.players.size).toBe(2)
    expect(logs).toEqual([])
  })
  it('shows what others move, smoothly and a little later', async () => {
    const [a, b, c] = await game(2, { topology }) as [World, World, World]
    const e = await spawn(b, 'Assets/Walker.prefab.json', { position: { x: 0, y: 0, z: 10 }, prepare: e => { script(e.net!).label = 'Bee' } })
    await run(0.5)
    const mine = script(e.net!)
    for (const w of [a, c]) {
      const o = twin(w, e)!
      expect([o.isMine, o.owner, o.entity!.name, script(o).label, script(o).startedWith]).toEqual([false, 2, 'Walker', 'Bee', [100, 'Bee', false]])
      expect(o.node!.position.z).toBeCloseTo(10)
    }
    mine.go.x = 6
    const seen: number[] = []
    await run(1, () => { seen.push(twin(c, e)!.node!.position.x) })
    const steps = seen.slice(20).map((x, i) => x - (seen.slice(19)[i] ?? 0))
    expect(Math.min(...steps)).toBeGreaterThan(0.05)
    expect(Math.max(...steps)).toBeLessThan(0.15)
    expect(e.position.x - seen.at(-1)!).toBeLessThan(6 * 0.35)
    mine.go.x = 0; mine.health = 40; mine.lean = 1
    await run(0.6)
    expect(twin(c, e)!.node!.position.x).toBeCloseTo(e.position.x, 2)
    expect([script(twin(a, e)).health, script(twin(c, e)).health, script(twin(c, e)).lean]).toEqual([40, 40, 1])
    expect(script(twin(c, e)).synced).toContain('health')
    const { id } = e.net!
    e.destroy()
    await run(0.3)
    expect([a.net.objects.has(id), c.net.objects.has(id)]).toEqual([false, false])
    expect(c.net.objects.size).toBe(2)
    expect(logs).toEqual([])
  })
  it('jumps when something is put somewhere else', async () => {
    const [a, b] = await game(1, { topology }) as [World, World]
    const e = await spawn(a, 'Assets/Walker.prefab.json')
    await run(0.4)
    e.position.x = 500
    e.net!.warp()
    const seen = new Set<number>()
    await run(0.5, () => { seen.add(Math.round(twin(b, e)!.node!.position.x)) })
    expect([...seen]).toEqual([0, 500])
  })
  it('tells latecomers what there is', async () => {
    const [a, b] = await game(1, { topology }) as [World, World]
    const e = await spawn(b, 'Assets/Walker.prefab.json', { position: { x: 7, y: 0, z: 0 } })
    script(e.net!).health = 33
    a.net.setState('weather', { rain: 1 })
    ;[...a.net.objects.values()].find(o => o.inScene)!.destroy()
    await run(0.4)
    const late = await player()
    await run(0.1)
    await playing(late.net.join({ url: `local:${room}` }))
    await run(0.5)
    expect(twin(late, e)!.node!.position.x).toBeCloseTo(7)
    expect(script(twin(late, e)).health).toBe(33)
    expect(late.net.getState('weather')).toEqual({ rain: 1 })
    expect(late.entities.has('crate')).toBe(false)
    expect(b.entities.has('crate')).toBe(false)
    expect(logs).toEqual([])
  })
  it('carries calls and messages to whom they are meant for', async () => {
    const [a, b, c] = await game(2, { topology }) as [World, World, World]
    const e = await spawn(b, 'Assets/Walker.prefab.json'), mine = script(e.net!)
    await run(0.4)
    script(twin(c, e)).rpc('hit', 25)
    script(twin(c, e)).rpc('score', 3)
    mine.rpc('cheer', 'bee')
    // Only the owner may address everyone.
    script(twin(c, e)).rpc('cheer', 'cheat')
    const heard: string[] = []
    for (const w of [a, b, c]) w.net.receive('chat', (d, from) => heard.push(`${w.net.id}<${from} ${d}`))
    c.net.send('chat', 'hi'); c.net.send('chat', 'psst', 2); b.net.send('chat', 'all', 'all')
    await run(0.4)
    expect([mine.health, mine.hits]).toEqual([75, [[25, 3]]])
    expect(script(twin(a, e)).health).toBe(75)
    expect(calls.filter(x => !x.includes('cheat')).sort()).toEqual(['1 hears bee', '2 hears bee', '3 hears bee', 'server 1 counts 3 from 3'])
    expect(calls.filter(x => x.includes('cheat'))).toEqual(['3 hears cheat'])
    expect(heard.sort()).toEqual(['1<2 all', '1<3 hi', '2<2 all', '2<3 hi', '2<3 psst', '3<2 all'])
    expect(logs.every(l => l.includes('may not call "cheer"'))).toBe(true)
  })
  it('hands things over', async () => {
    const [a, b, c] = await game(2, { topology }) as [World, World, World]
    const e = await spawn(b, 'Assets/Walker.prefab.json')
    await run(0.4)
    const changes: string[] = []
    for (const w of [a, b, c]) w.net.on('ownerChanged', (o, before) => changes.push(`${w.net.id}: ${before}>${o.owner}`))
    expect(await playing(twin(c, e)!.requestOwnership())).toBe(true)
    await run(0.3)
    expect(changes.sort()).toEqual(['1: 2>3', '2: 2>3', '3: 2>3'])
    expect([e.isMine, twin(c, e)!.isMine]).toEqual([false, true])
    script(twin(c, e)).go.x = 4
    await run(1)
    expect(e.position.x).toBeGreaterThan(2)
    expect(twin(a, e)!.node!.position.x).toBeGreaterThan(2)
    // Back again, in full motion.
    expect(await playing(e.net!.requestOwnership())).toBe(true)
    script(e.net!).go.x = -4
    await run(1.5)
    expect(twin(c, e)!.node!.position.x).toBeLessThan(e.position.x + 1.5)
    script(e.net!).onOwnershipRequest = () => false
    script(twin(a, e)).onOwnershipRequest = () => false
    expect(await playing(twin(c, e)!.requestOwnership())).toBe(false)
    expect(logs).toEqual([])
  })
  it('only shows what is near', async () => {
    const [a, b] = await game(1, { topology }) as [World, World]
    let view = { x: 0, y: 0, z: 0 }
    b.net.setView(() => view)
    await run(0.2)
    const e = await spawn(a, 'Assets/Near.prefab.json', { position: { x: 200, y: 0, z: 0 } })
    await run(0.5)
    expect(twin(b, e)).toBeUndefined()
    view = { x: 180, y: 0, z: 0 }
    await run(0.5)
    expect(twin(b, e)!.node!.position.x).toBeCloseTo(200)
    view = { x: 0, y: 0, z: 0 }
    await run(0.5)
    expect(twin(b, e)).toBeUndefined()
    expect(a.net.objects.has(e.net!.id)).toBe(true)
  })
  it('clears up after players who leave', async () => {
    const [a, b, c] = await game(2, { topology }) as [World, World, World]
    const goes = await spawn(b, 'Assets/Walker.prefab.json'), stays = await spawn(b, 'Assets/Stays.prefab.json', { position: { x: 4, y: 0, z: 0 } })
    await run(0.4)
    const [g, s] = [goes.net!.id, stays.net!.id]
    b.net.leave()
    await run(0.5)
    for (const w of [a, c]) expect([w.net.objects.has(g), w.net.objects.has(s)]).toEqual([false, true])
    expect(a.net.objects.get(s)!.isAuthority).toBe(true)
    a.net.objects.get(s)!.node!.position.x = 9
    await run(6)
    expect(c.net.objects.get(s)!.node!.position.x).toBeCloseTo(9)
    // For the one who left, the game goes on alone.
    expect([b.net.online, goes.isMine, goes.destroyed, b.net.objects.size]).toEqual([false, true, false, 4])
    expect(logs).toEqual([])
  })
  it('follows the host into another scene', async () => {
    const [a, b] = await game(1, { topology }) as [World, World]
    await spawn(b, 'Assets/Walker.prefab.json')
    ;(a as any).session.loadScene('Assets/Second.scene.json')
    await run(1)
    for (const w of [a, b]) expect([w.scenePath, [...w.entities.keys()], w.net.objects.size]).toEqual(['Assets/Second.scene.json', ['only2'], 1])
    const e = await spawn(b, 'Assets/Walker.prefab.json', { position: { x: 3, y: 0, z: 0 } })
    await run(0.5)
    expect(twin(a, e)!.node!.position.x).toBeCloseTo(3)
    expect(logs).toEqual([])
  })
  it.each([1, 2, 3, 4, 5, 6])('survives a bad connection (%i)', async seed => {
    // Always the same accidents.
    vi.spyOn(Math, 'random').mockImplementation(() => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 })
    const [a, b] = await game(1, { topology }) as [World, World]
    for (const w of [a, b]) Object.assign(w.net.simulate, { latency: 0.06, jitter: 0.04, loss: 0.15 })
    const e = await spawn(b, 'Assets/Walker.prefab.json')
    await run(1)
    script(e.net!).go.x = 5
    const seen: number[] = []
    await run(2, () => { seen.push(twin(a, e)!.node!.position.x) })
    const steps = seen.slice(60).map((x, i) => x - seen[59 + i]!)
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(-0.001)
    expect(Math.max(...steps)).toBeLessThan(0.35)
    script(e.net!).go.x = 0; script(e.net!).health = 12
    await run(1.2)
    expect(twin(a, e)!.node!.position.x).toBeCloseTo(e.position.x, 1)
    expect(script(twin(a, e)).health).toBe(12)
    expect(b.net.stats.rtt).toBeGreaterThan(0.1)
  })
})

describe('server', () => {
  it('simulates the physics for everyone', async () => {
    const [a, b] = await game(1) as [World, World]
    const crate = (w: World) => w.entities.get('crate')!.node
    crate(a).position.set(3, 6, 0)
    const gap: number[] = []
    await run(1.6, () => gap.push(Math.abs(crate(a).position.y - crate(b).position.y)))
    expect(crate(a).position.y).toBeCloseTo(0.5, 1)
    expect(crate(b).position.y).toBeCloseTo(crate(a).position.y, 2)
    expect(Math.max(...gap.slice(5))).toBeLessThan(2.5)
    // What the server moves pushes what is simulated here.
    expect((b as any).session.physics.records.get('crate').remote).toBe(true)
  })
  it('lets players feel no delay, and is right in the end', async () => {
    const [a, b] = await game(1) as [World, World]
    for (const w of [a, b]) Object.assign(w.net.simulate, { latency: 0.05, jitter: 0.01 })
    const e = await spawn(a, 'Assets/Ball.prefab.json', { owner: 2, position: { x: 0, y: 0.5, z: 5 } })
    await run(1)
    const mine = twin(b, e)!
    expect([mine.isMine, mine.isAuthority, mine.remote]).toEqual([true, false, false])
    script(mine).want = { x: 1, z: 0 }
    await run(0.1)
    expect(mine.node!.position.x).toBeGreaterThan(0.3)
    expect(e.position.x).toBeLessThan(0.1)
    const seen: number[] = []
    await run(1.5, () => { seen.push(mine.node!.position.x) })
    const steps = seen.slice(1).map((x, i) => x - seen[i]!)
    expect(Math.min(...steps)).toBeGreaterThan(0.05)
    expect(Math.max(...steps)).toBeLessThan(0.12)
    script(mine).want = { x: 0, z: 0 }
    await run(1)
    expect(mine.node!.position.x).toBeGreaterThan(6)
    expect(mine.node!.position.x).toBeCloseTo(e.position.x, 1)
    // A cheat only fools itself, and not for long.
    mine.node!.position.x += 20
    await run(1)
    expect(mine.node!.position.x).toBeCloseTo(e.position.x, 1)
    expect(e.position.x).toBeLessThan(12)
  })
  it('does not believe everything', async () => {
    const [a, b] = await game(1) as [World, World]
    const e = await spawn(b, 'Assets/Checked.prefab.json')
    await run(1)
    e.position.x = 80
    await run(0.5)
    expect(twin(a, e)!.node!.position.x).toBeLessThan(1)
    expect(e.position.x).toBeLessThan(1)
    a.net.onSpawn = () => false
    const no = await spawn(b, 'Assets/Walker.prefab.json')
    await run(0.4)
    expect(no.destroyed).toBe(true)
    // Things of the server and of the scene are not the client's to change.
    b.net.objects.get([...b.net.objects.values()].find(o => o.inScene)!.id)!.destroy()
    await run(0.3)
    expect(a.entities.has('crate')).toBe(true)
  })
  it('decides who may come in', async () => {
    const [a] = await game(0, { maxPlayers: 2, password: 'pw' }) as [World]
    const url = `local:${room}`, b = await player(), c = await player()
    await run(0.1)
    await expect(playing(b.net.join({ url }))).rejects.toMatchObject({ code: 'password' })
    a.net.onJoin = info => (info.name === 'Troll' ? 'Not you' : undefined)
    await expect(playing(b.net.join({ url, password: 'pw', info: { name: 'Troll' } }))).rejects.toMatchObject({ code: 'kicked', message: 'Not you' })
    expect(b.net.online).toBe(false)
    await playing(b.net.join({ url, password: 'pw' }))
    await expect(playing(c.net.join({ url, password: 'pw' }))).rejects.toMatchObject({ code: 'full' })
    await expect(playing(c.net.join({ url, room: 'NOPE' }))).rejects.toMatchObject({ code: 'no-room' })
    expect(await playing(c.net.rooms(url))).toMatchObject([{ players: 2, max: 2, locked: true }])
    const end: string[] = []
    b.net.on('disconnected', code => end.push(code))
    a.net.kick(b.net.player!.id, 'Bye')
    await run(0.2)
    expect(end).toEqual(['kicked'])
    await playing(b.net.join({ url, password: 'pw' }))
    a.net.leave()
    await run(0.2)
    expect(end).toEqual(['kicked', 'closed'])
  })
  it('runs without a player of its own', async () => {
    const [a, b] = await game(1, { dedicated: true }) as [World, World]
    expect([a.net.role, a.net.isDedicated, [...a.net.players.keys()], [...b.net.players.keys()]]).toEqual(['server', true, [2], [2]])
    const e = await spawn(b, 'Assets/Walker.prefab.json', { position: { x: 2, y: 0, z: 0 } })
    await run(0.4)
    expect(twin(a, e)!.node!.position.x).toBeCloseTo(2)
  })
})

describe('equals', () => {
  it('go on when the host leaves', async () => {
    const [a, b, c] = await game(2, { topology: 'peer' }) as [World, World, World]
    const crate = (w: World) => w.net.objects.get([...w.net.objects.values()].find(o => o.inScene)!.id)!
    a.net.setState('round', 3)
    const stays = await spawn(a, 'Assets/Stays.prefab.json')
    await run(0.4)
    const hosts: number[] = [], id = stays.net!.id
    b.net.on('hostChanged', h => hosts.push(h)); c.net.on('hostChanged', h => hosts.push(h))
    a.net.leave()
    await run(0.4)
    expect(hosts).toEqual([2, 2])
    expect([b.net.isHost, crate(b).isAuthority, crate(c).isAuthority, crate(b).remote]).toEqual([true, true, false, false])
    crate(b).node!.position.y = 9
    await run(0.4)
    expect(crate(c).node!.position.y).toBeGreaterThan(3)
    await run(6)
    expect(c.net.objects.has(id)).toBe(true)
    b.net.setState('round', 4)
    await run(0.2)
    expect([c.net.getState('round'), Math.abs(b.net.time - c.net.time) < 0.02]).toEqual([4, true])
    // Somebody new finds the new host.
    const d = await player()
    await run(0.1)
    await playing(d.net.join({ url: `local:${room}` }))
    await run(0.3)
    expect([d.net.hostId, d.net.getState('round'), d.net.players.size]).toEqual([2, 4, 3])
    expect(logs).toEqual([])
  })
})

describe('what the review found', () => {
  const door = (w: World, o: object = {}) => w.net.register('door', { fields: { open: 'u8' }, create: () => ({ target: { open: 0 } }), ...o })
  /** Sends whatever a modified game could send. */
  const forge = (w: World, to: number, write: (w: NetWriter) => unknown) => { const n = new NetWriter(64); write(n); (w.net as any).post(to, true, n.done()) }
  it('counts only what a player has at the same time', async () => {
    const [a, b] = await game(1) as [World, World]
    door(a); door(b)
    for (let i = 0; i < 600; i++) { b.net.create('door', { open: 1 }).destroy(); if (i % 10 === 0) await run(1 / 60) }
    const list = Array.from({ length: 530 }, () => b.net.create('door', { open: 1 }))
    await run(0.5)
    expect([b.net.online, a.net.players.size]).toEqual([true, 2])
    // Those above the limit are gone on both sides.
    expect(list.filter(o => !o.removed).length).toBe(512)
  })
  it.each(['server', 'peer'] as const)('creates what is made for another player on their computer (%s)', async topology => {
    const [a, b, c] = await game(2, { topology }) as [World, World, World]
    const e = await spawn(a, 'Assets/Walker.prefab.json', { owner: 2, position: { x: 4, y: 0, z: 0 } })
    await run(0.5)
    expect([a, b, c].map(w => [twin(w, e)?.owner, twin(w, e)?.isMine])).toEqual([[2, false], [2, true], [2, false]])
    script(twin(b, e)).health = 12
    await run(0.4)
    expect([script(twin(a, e)).health, script(twin(c, e)).health]).toEqual([12, 12])
  })
  it('hands over what the new owner has never seen', async () => {
    const [a, b] = await game(1) as [World, World]
    b.net.setView(() => ({ x: 1000, y: 0, z: 0 }))
    await run(0.3)
    const e = await spawn(a, 'Assets/Near.prefab.json')
    await run(0.3)
    expect(twin(b, e)).toBeUndefined()
    e.net!.giveTo(2)
    await run(0.4)
    expect(twin(b, e)?.isMine).toBe(true)
  })
  it('lets the second driver steer at once', async () => {
    const [a, b, c] = await game(2) as [World, World, World]
    const e = await spawn(a, 'Assets/Ball.prefab.json', { owner: 2, position: { x: 0, y: 0.5, z: 0 } })
    await run(0.5)
    script(twin(b, e)).want = { x: 1, z: 0 }
    await run(3)
    e.net!.giveTo(3)
    await run(0.3)
    const from = e.node.position.z
    script(twin(c, e)).want = { x: 0, z: 1 }
    await run(1)
    expect(e.node.position.z - from).toBeGreaterThan(2)
  })
  it('brings state to a shared thing that appears late', async () => {
    const [a, b] = await game(1) as [World, World]
    door(a); door(b)
    const one = a.net.create('door', { open: 7 }, { key: 'k' })
    await run(0.5)
    const two = b.net.create('door', { open: 0 }, { key: 'k' })
    await run(0.4)
    expect([two.id, two.target!.open]).toEqual([one.id, 7])
  })
  it('gives nobody what belongs to somebody else', async () => {
    const [a, b, c] = await game(2, { topology: 'peer' }) as [World, World, World]
    const e = await spawn(b, 'Assets/Walker.prefab.json'), id = e.net!.id
    await run(0.4)
    for (const to of [1, 2]) forge(c, to, w => w.u8(5).u32(id).u16(3).u8(1).u16(e.net!.schema).f64(c.net.time).string('Assets/Walker.prefab.json').value(null).varint(0).u8(0))
    await run(0.4)
    expect([a, b].map(w => twin(w, e)!.owner)).toEqual([2, 2])
    // Handed over by its owner, it changes hands everywhere.
    e.net!.giveTo(3)
    await run(0.4)
    expect([a, b, c].map(w => twin(w, e)!.owner)).toEqual([3, 3, 3])
  })
  it('calls methods only where the scripts say', async () => {
    const [a, b, c] = await game(2) as [World, World, World]
    const e = await spawn(a, 'Assets/Walker.prefab.json')
    await run(0.4)
    forge(c, 1, w => w.u8(10).u16(3).u16(0xffff).u32(e.net!.id).string('score').value([5]))
    await run(0.4)
    expect(calls).toEqual(['server 1 counts 5 from 3'])
    expect(b.net.online).toBe(true)
  })
  it('lets nobody look on who has been refused or tells too much', async () => {
    const [a, b] = await game(1) as [World, World]
    a.net.onJoin = info => (info.name === 'P3' ? 'No' : undefined)
    const url = `local:${room}`, c = await player()
    await expect(playing(c.net.join({ url, info: { name: 'P3' } }))).rejects.toThrow()
    const d = await player()
    await playing(d.net.join({ url, info: { name: 'D', fill: 'x'.repeat(200_000) } }))
    await run(0.3)
    expect([a.net.players.get(4)?.info, b.net.online, a.net.online]).toEqual([{}, true, true])
  })
  it('watches the speed over time, and in every kind of message', async () => {
    const [a, b] = await game(1) as [World, World]
    const e = await spawn(b, 'Assets/Checked.prefab.json')
    await run(1)
    // Many small steps, each of which would be fine alone.
    await run(3, () => { e.node.position.x += 1 })
    expect(twin(a, e)!.pose.x).toBeLessThan(10 * 3 + 20)
    const x = twin(a, e)!.pose.x
    const n = new NetWriter(64)
    n.u8(5).u32(e.net!.id).u16(2).u8(e.net!.epoch).u16(e.net!.schema).f64(b.net.time).string('Assets/Checked.prefab.json').value(null)
    e.net!.pose.x = 9000
    e.net!.fields[0]!.value = { ...e.net!.pose, x: 9000 }
    e.net!.write(n, -1, b.net.time)
    ;(b.net as any).post(1, true, n.done())
    await run(1 / 60)
    expect(Math.abs(twin(a, e)!.pose.x - x)).toBeLessThan(20)
  })
  it('takes in what has waited for a page that stood still', async () => {
    const [a, b] = await game(1) as [World, World]
    door(a); door(b)
    const thing = (id: number, time: number) => forge(a, 2, w => { w.u8(5).u32(id).u16(0).u8(0).u16(door0.schema).f64(time).string('door').value(null).varint(2).u8(0).u8(3) })
    const door0 = a.net.create('door', { open: 1 })
    await run(0.3)
    thing(65600, a.net.time - 20)
    thing(65601, a.net.time + 500)
    await run(0.1)
    expect([65600, 65601].map(id => (b.net.objects.get(id)?.target as any)?.open)).toEqual([3, 3])
    // The wrong clock blocks nothing.
    expect(b.net.objects.get(65601)!.fields[1]!.time).toBeLessThan(b.net.time + 1.1)
  })
  it('sweeps nothing aside when something is suddenly elsewhere', async () => {
    const [a, b] = await game(1) as [World, World]
    const still = await spawn(a, 'Assets/Truck.prefab.json', { position: { x: 0, y: 0.5, z: -8 } }), other = await spawn(b, 'Assets/Truck.prefab.json', { position: { x: -12, y: 0.5, z: -8 } })
    await run(0.6)
    // Not announced as a jump, as after a pause.
    other.node.position.x = 12
    await run(0.6)
    expect(twin(a, other)!.node!.position.x).toBeCloseTo(12, 0)
    expect(still.node.position.x).toBeCloseTo(0, 1)
    expect(still.node.position.z).toBeCloseTo(-8, 1)
  })
  it('gives up an attempt to connect', async () => {
    const w = await player(), url = `local:${++room}`
    const p = w.net.host({ url })
    w.net.leave()
    await expect(p).rejects.toMatchObject({ code: 'left' })
    expect([w.net.online, w.net.busy, w.net.role]).toEqual([false, false, 'offline'])
    await playing(w.net.host({ url }))
    expect(w.net.online).toBe(true)
    w.dispose(); worlds.length = 0
    await expect(w.net.host({ url })).rejects.toMatchObject({ code: 'closed' })
  })
  it('tells the scripts why the start connection failed', async () => {
    const w = await player(), told: string[] = []
    w.net.on('failed', (code, message) => told.push(code, message))
    w.net.launch = { role: 'client', url: `local:${++room}`, room: 'NONE' }
    await w.load(scene())
    await w.start()
    await run(0.3)
    expect(told[0]).toBe('no-room')
    expect(told[1]).toMatch(/\w/)
    logs.length = 0
  })
  it('gives things back to whoever leaves, and to the next host', async () => {
    const [a, b, c] = await game(2, { topology: 'peer' }) as [World, World, World], told: string[] = []
    for (const [i, w] of [a, b, c].entries()) { door(w, { options: { ownerLeft: 'keep' }, owned: (o: NetObject) => told.push(`${i} ${o.isAuthority}`) }); w.net.create('door', { open: 0 }, { key: 'k' }) }
    await run(0.4)
    a.net.leave()
    await run(0.5)
    expect(told).toContain('1 true')
    const mine = b.net.create('door', { open: 2 })
    await run(0.3)
    told.length = 0
    b.net.leave()
    expect(told).toEqual(['1 true'])
    expect(mine.isMine).toBe(true)
  })
  it('keeps what was removed before others came', async () => {
    const url = `local:${++room}`, a = await player(), b = await player()
    await run(0.1)
    ;[...a.net.objects.values()].find(o => o.inScene)!.destroy()
    const code = await playing(a.net.host({ url }))
    await playing(b.net.join({ url, room: code }))
    await run(0.3)
    expect([a.entities.has('crate'), b.entities.has('crate')]).toEqual([false, false])
  })
})

describe('kinds made by scripts', () => {
  it('show up through what was registered', async () => {
    const [a, b] = await game(1) as [World, World]
    const made: string[] = []
    for (const w of [a, b]) w.net.register<{ hp: number; tag: string }>('drone', {
      fields: { hp: 'u8', tag: 'string' }, options: { transform: 'none' },
      create: o => { made.push(`${w.net.id} ${JSON.stringify(o.data)}`); return { target: { hp: 0, tag: '' } } },
      remove: o => { made.push(`${w.net.id} removes ${o.target!.tag}`) },
    })
    const target = { hp: 9, tag: 'x' }, o = b.net.create('drone', target, { data: { size: 2 } })
    await run(0.3)
    expect(a.net.objects.get(o.id)!.target).toEqual({ hp: 9, tag: 'x' })
    target.hp = 4
    await run(0.3)
    expect(a.net.objects.get(o.id)!.target).toEqual({ hp: 4, tag: 'x' })
    o.destroy()
    await run(0.3)
    expect(made).toEqual(['1 {"size":2}', '2 removes x', '1 removes x'])
    expect(logs).toEqual([])
  })
  it.each(['server', 'peer'] as const)('can be the same thing for everyone from the start (%s)', async topology => {
    const [a, b] = await game(1, { topology }) as [World, World]
    const doors = [a, b].map(w => {
      w.net.register<{ open: number }>('door', { fields: { open: 'u8' }, options: { transform: 'none', ownerLeft: 'keep', transfer: 'free' } })
      const target = { open: w === a ? 1 : 0 }
      return { target, object: w.net.create('door', target, { key: 'front' }) }
    })
    await run(0.4)
    expect(doors.map(d => [d.target.open, d.object.isMine])).toEqual([[1, true], [1, false]])
    expect(await playing(doors[1]!.object.requestOwnership())).toBe(true)
    doors[1]!.target.open = 7
    await run(0.4)
    expect(doors.map(d => [d.target.open, d.object.isMine])).toEqual([[7, false], [7, true]])
    b.net.leave()
    await run(0.4)
    expect(doors.map(d => [d.target.open, d.object.isMine])).toEqual([[7, true], [7, true]])
    expect(() => a.net.create('door', { open: 0 }, { key: 'front' })).toThrow(/already/)
    expect(logs).toEqual([])
  })
})

describe('what a second review has found', () => {
  const box = (w: World) => (w.net as any).byEntity.get('box') as NetObject | undefined
  const raw = (w: World, write: (w: NetWriter) => unknown) => (w.net as any).sendTo(w.net.hostId, write)
  /** Its next scene stands only once the returned function has been called. */
  const slow = (w: World) => { let go = () => {}; const wait = new Promise<void>(done => { go = done }), load = w.load.bind(w); (w as any).load = async (...x: Parameters<World['load']>) => { await wait; return load(...x) }; return () => go() }
  const again = (w: World) => (w as any).session.loadScene('Assets/Main.scene.json')

  it.each(['Ask', 'Hello'])('asking for everything again and again does not make the host talk itself out of the room (%s)', async kind => {
    const [a, b] = await game(2) as World[]
    a!.net.setState('long', 'x'.repeat(20000))
    await run(6)
    let out = 0
    const { post } = a!.net as any
    ;(a!.net as any).post = function (to: number, reliable: boolean, data: Uint8Array) { out += data.length; return post.call(this, to, reliable, data) }
    for (let i = 0; i < 1000; i++) raw(b!, w => kind === 'Ask' ? w.u8(18).u32(0) : w.u8(1).u8(1).string((b!.net as any).world.version).value({ name: 'x' }))
    await run(1)
    expect(a!.net.online).toBe(true)
    expect(out).toBeLessThan(300_000)
  })
  it('what one player makes is not put on the account of the others', async () => {
    const [a, b, c] = await game(2) as World[]
    let got = 0, n = 0, id = (2 << 16) + 500
    a!.net.receive('chat', () => { got++ })
    await run(16, () => {
      if (n % 12 === 0) { id++; raw(b!, w => w.u8(5).u32(id).u16(2).u8(0).u16(0).f64(b!.net.time).string('Assets/Near.prefab.json').value('y'.repeat(200000)).varint(0).u8(0)) }
      if (n++ % 12 === 6) raw(b!, w => w.u8(6).u32(id).u8(1))
    })
    for (let i = 0; i < 30; i++) { c!.net.send('chat', `hello ${i}`); await run(0.05) }
    expect(got).toBe(30)
    expect((a!.net as any).links.get(3).credit.left).toBeGreaterThan(3e6)
    expect((a!.net as any).links.get(2).credit.left).toBeLessThan(1e6)
  })
  it.each([1, 129, 131])('among equals, latecomers hear who has a thing of the scene (%i changes)', async changes => {
    const [a, b] = await game(1, { topology: 'peer' }) as [World, World], c = await player()
    for (let i = 0; i < changes; i++) { await playing(box(i % 2 ? a : b)!.requestOwnership()); await run(0.05) }
    box(b)!.node!.position.x = 20
    await run(0.5)
    await playing(c.net.join({ url: `local:${room}` }))
    await run(1)
    box(b)!.node!.position.x = 25
    await run(1)
    expect([a, b, c].map(w => [box(w)!.owner, Math.round(box(w)!.node!.position.x)])).toEqual([[2, 25], [2, 25], [2, 25]])
    expect(logs).toEqual([])
  })
  it('a shared value may be changed in place', async () => {
    const [a, b] = await game(1) as [World, World], heard: unknown[] = []
    b.net.on('state', (_, v) => heard.push(structuredClone(v)))
    a.net.setState('scores', { 1: 1 })
    await run(0.2)
    const scores = a.net.getState<Record<number, number>>('scores')!
    scores[1]!++
    a.net.setState('scores', scores)
    a.net.setState('scores', scores)
    await run(0.2)
    expect(heard).toEqual([{ 1: 1 }, { 1: 2 }])
  })
  it('who joins while the same scene starts anew does not miss what was removed from the old one', async () => {
    const [a, b] = await game(1) as [World, World], c = await player()
    box(a)!.destroy()
    await run(0.3)
    const go = slow(a)
    again(a)
    await run(0.3)
    await playing(c.net.join({ url: `local:${room}` }))
    await run(0.5)
    go()
    await run(2)
    expect([a, b, c].map(w => !!box(w))).toEqual([true, true, true])
    box(a)!.destroy()
    await run(0.3)
    expect([a, b, c].map(w => !!box(w))).toEqual([false, false, false])
  })
  it('among equals, who loads slowly hears what others have removed meanwhile', async () => {
    const [a, b, c] = await game(2, { topology: 'peer' }) as [World, World, World], go = slow(c)
    again(a)
    await run(1)
    expect(await playing(box(b)!.requestOwnership())).toBe(true)
    await run(0.2)
    box(b)!.destroy()
    await run(0.3)
    go()
    await run(2)
    expect([a, b, c].map(w => !!box(w))).toEqual([false, false, false])
  })
  it('too fast a move costs only the move', async () => {
    const [a, b, c] = await game(2) as [World, World, World], e = await spawn(b, 'Assets/Fast.prefab.json')
    await run(1)
    script(e.net!).health = 50
    e.node.position.x += 60
    await run(1)
    expect([script(e.net!), script(twin(a, e)), script(twin(c, e))].map(s => s.health)).toEqual([50, 50, 50])
    expect(e.node.position.x).toBeLessThan(20)
  })
  it.each(['server', 'peer'] as const)('only the host creates what the server decides about, and says so (%s)', async topology => {
    const alone = await player()
    const [a, b] = await game(1, { topology }) as [World, World]
    await expect(spawn(b, 'Assets/Ball.prefab.json')).rejects.toThrow(/only the host/)
    const ball = await spawn(a, 'Assets/Ball.prefab.json', { owner: 2 })
    await run(0.5)
    expect(twin(b, ball)).toBeTruthy()
    const mine = await spawn(alone, 'Assets/Ball.prefab.json')
    await playing(alone.net.join({ url: `local:${room}` }))
    expect(alone.net.ofEntity(mine.id)).toBeNull()
  })
  it.each([3, 5, 20])('no input gets lost however rarely messages are sent (%i a second)', async sendRate => {
    const [a, b] = await game(1, {}, { sendRate }) as [World, World]
    const ball = await spawn(a, 'Assets/Ball.prefab.json', { owner: 2, position: { x: 0, y: 1, z: 0 } })
    await run(2)
    expect(twin(b, ball)).toBeTruthy()
    const d = ball.net!.driver!, first = d.done
    let last = first, skipped = 0
    await run(4, () => { if (d.done > last + 1) skipped += d.done - last - 1; last = d.done })
    expect(last - first).toBeGreaterThan(200)
    expect(skipped).toBe(0)
  })
})

describe('what a third review has found', () => {
  const box = (w: World) => (w.net as any).byEntity.get('box') as NetObject | undefined
  const load = (w: World, name: string) => (w as any).session.loadScene(`Assets/${name}.scene.json`)
  /** Its files (or its next scene) only arrive once the returned function has been called. */
  const slowFiles = (w: World) => { let go = () => {}; const wait = new Promise<void>(done => { go = done }), { json } = w.assets; (w.assets as any).json = async (p: string) => { await wait; return json.call(w.assets, p) }; return go }
  const slowStart = (w: World) => { let go = () => {}; const wait = new Promise<void>(done => { go = done }), begin = w.start.bind(w); w.start = async () => { await wait; return begin() }; return go }
  const slowScene = (w: World) => { let go = () => {}; const wait = new Promise<void>(done => { go = done }), begin = w.load.bind(w); (w as any).load = async (...x: Parameters<World['load']>) => { await wait; return begin(...x) }; return go }

  it('who becomes the host while the scene changes goes on to the new one with everybody', async () => {
    const [a, b, c] = await game(2, { topology: 'peer' }) as [World, World, World], go = [slowFiles(b), slowFiles(c)]
    load(a, 'Second'); await run(0.2)
    a.net.leave(); await run(0.3)
    for (const f of go) f()
    await run(2)
    expect([b, c].map(w => w.scenePath)).toEqual(['Assets/Second.scene.json', 'Assets/Second.scene.json'])
  })
  it.each(['server', 'peer'] as const)('who misses a whole scene while loading still hears what was removed from the next (%s)', async topology => {
    const [a, b] = await game(1, { topology }) as [World, World], go = slowStart(b)
    load(a, 'Second'); await run(1)
    load(a, 'Third'); await run(1)
    box(a)!.destroy(); await run(0.3)
    go(); await run(3)
    expect([a, b].map(w => [w.scenePath, !!box(w)])).toEqual(Array(2).fill(['Assets/Third.scene.json', false]))
  })
  it.each([0, 2, 5, 8])('among equals, a thing may change hands just as somebody gets ready (%i frames later)', async delay => {
    const [a, b, c] = await game(2, { topology: 'peer' }) as [World, World, World], d = await player()
    await playing(d.net.join({ url: `local:${room}` })); await run(0.5)
    for (const w of [a, b, c, d]) w.net.simulate.latency = 0.1
    const go = slowScene(d), tell = (d.net as any).tellReady
    let ready = false
    load(a, 'Third'); await run(1.5)
    await playing(box(b)!.requestOwnership()); await run(1)
    ;(d.net as any).tellReady = function () { ready = true; return tell.call(this) }
    go()
    for (let i = 0; i < 200 && !ready; i++) await run(1 / 60)
    await run(delay / 60)
    box(b)!.giveTo(3); await run(1)
    box(c)!.node!.position.x = 40; await run(1.5)
    expect([a, b, c, d].map(w => [box(w)!.owner, Math.round(box(w)!.node!.position.x)])).toEqual(Array(4).fill([3, 40]))
  })
  it('a scene that does not exist changes nothing', async () => {
    const [a, b] = await game(1) as [World, World]
    load(a, 'Nope'); await run(1)
    box(a)!.node!.position.x = 30; await run(1)
    expect(box(b)!.node!.position.x).toBeCloseTo(30, 1)
    box(a)!.destroy(); await run(0.5)
    expect(box(b)).toBeUndefined()
    expect(logs.splice(0).join()).toContain('Cannot load scene Assets/Nope.scene.json')
  })
  it.each(['server', 'peer'] as const)('a call reaches everybody even if its object is brand-new (%s)', async topology => {
    const all = await game(2, { topology }) as [World, World, World], heard: string[] = []
    for (const [i, w] of all.entries()) w.net.register('horn', { create: () => ({ target: { toot: (n: number) => { heard.push(`${i + 1}:${n}`) } } }), rpcs: { toot: 'all' } })
    for (const w of [all[0], all[1]]) {
      calls.length = heard.length = 0
      // In the very moment in which it is there, and in order.
      await playing(w.net.spawn('Assets/Walker.prefab.json').then(e => { script(e.net!).rpc('cheer', 'one'); script(e.net!).rpc('cheer', 'two') }))
      await run(0.5)
      expect([...calls].sort()).toEqual([1, 2, 3].flatMap(i => [`${i} hears one`, `${i} hears two`]))
      for (const i of [1, 2, 3]) expect(calls.indexOf(`${i} hears one`)).toBeLessThan(calls.indexOf(`${i} hears two`))
      const o = w.net.create('horn', { toot: (n: number) => { heard.push(`me:${n}`) } })
      o.call('toot', 7)
      await run(0.3)
      expect(heard.length).toBe(3)
    }
  })
  it('scripts have begun before the first call reaches them', async () => {
    const [a, b] = await game(1) as [World, World]
    const e = await playing(a.net.spawn('Assets/Walker.prefab.json', { owner: 2 }).then(e => { script(e.net!).rpc('hit', 5); return e }))
    await run(0.5)
    expect(script(twin(b, e))).toMatchObject({ health: 95, hits: [[5, 1]], startedWith: [100, '', true] })
  })
  it('one change is told once, however long its confirmation takes', async () => {
    const [a, b] = await game(1) as [World, World], e = await spawn(b, 'Assets/Walker.prefab.json')
    for (const w of [a, b]) w.net.simulate.latency = 0.05
    script(e.net!).go.x = 3; await run(1)
    const there = script(twin(a, e))
    there.synced.length = 0
    script(e.net!).health = 90; await run(1)
    expect(there.synced).toEqual(['health'])
    // What was changed here by mistake is still put right.
    there.health = 1; script(e.net!).health = 80; await run(0.5)
    expect([there.health, there.synced]).toEqual([80, ['health', 'health']])
  })
  it('a way to connect that a game has added can be used', async () => {
    const seen: string[] = [], w = await player()
    registerNetTransport('shop', async o => { seen.push(o.url); throw new NetError('no-room', 'Nothing here') })
    await expect(playing(w.net.join({ url: 'shop:ABC' }))).rejects.toMatchObject({ code: 'no-room' })
    expect(seen).toEqual(['shop:ABC'])
    expect(serverUrl('play.example.com', 7777)).toBe('ws://play.example.com:7777')
  })
  it('what is sent less often than usual still moves evenly', async () => {
    const [a, b] = await game(1) as [World, World], e = await spawn(b, 'Assets/Walker.prefab.json')
    // Only its owner knows.
    e.net!.options.rate = 10
    for (const w of [a, b]) Object.assign(w.net.simulate, { latency: 0.025, jitter: 0.005 })
    const s = script(e.net!)
    s.go.x = 5
    // A turn that never ends, sent as a smooth field.
    await run(4, () => { s.lean += 1 / 60 })
    const there = twin(a, e)!
    let last = there.node!.position.x, lean = script(there).lean, still = 0, most = 0
    await run(3, () => {
      s.lean += 1 / 60
      const x = there.node!.position.x, l = script(there).lean
      if (l - lean < 1e-4) still++
      most = Math.max(most, Math.abs(x - last - 5 / 60)); last = x; lean = l
    })
    expect(still).toBe(0)
    expect(most).toBeLessThan(0.03)
  })
  it.each([0.3, 1, 2])('after standing still for %f seconds, others are not shown late for long', async stall => {
    const [a, b] = await game(1) as [World, World], e = await spawn(b, 'Assets/Walker.prefab.json')
    for (const w of [a, b]) Object.assign(w.net.simulate, { latency: 0.03, jitter: 0.005 })
    script(e.net!).go.x = 5; await run(3)
    const there = twin(a, e)!, late = () => (e.node.position.x - there.node!.position.x) / 5, usual = late(), tick = a.tick.bind(a)
    a.tick = () => {}; await run(stall)
    a.tick = tick; await run(0.5)
    expect(late()).toBeLessThan(usual + 0.06)
  })
  it('one long pause does not count as the delay of the connection', async () => {
    const [a, b] = await game(1) as [World, World]
    for (const w of [a, b]) w.net.simulate.latency = 0.03
    await run(5)
    const tick = b.tick.bind(b), usual = a.net.players.get(2)!.rtt
    expect(usual).toBeGreaterThan(0.05)
    b.tick = () => {}; await run(1.2)
    b.tick = tick; await run(0.6)
    expect(a.net.players.get(2)!.rtt).toBeLessThan(usual + 0.03)
  })
})

const named = (w: World, name: string) => [...w.net.objects.values()].find(o => o.entity?.name === name)
const state = (w: World, name: string) => { const o = named(w, name); return o ? [o.owner, o.epoch, Math.round(o.node!.position.x)] : null }
describe('what comes late or out of turn', () => {
  it.each(['server', 'peer'] as const)('the last words of a player who leaves are heard (%s)', async topology => {
    const [a, b] = await game(1, { topology }) as [World, World], heard: unknown[] = []
    a.net.receive('m', d => heard.push(d))
    b.net.send('m', 1); await run(0.2)
    b.net.send('m', 2); await settle(); b.net.leave(); await settle(); await run(0.3)
    expect(heard).toEqual([1, 2])
    expect([...a.net.players.keys()]).toEqual([1])
  })
  it('something given away with the last breath arrives, even at a page that stood still', async () => {
    const [a, b, c] = await game(2, { topology: 'peer' }) as [World, World, World]
    // For a while the host repeats to newcomers what belongs to whom.
    await run(6)
    await playing(named(b, 'Box')!.requestOwnership()); await run(0.5)
    frozen.add(c); await run(0.05)
    named(b, 'Box')!.giveTo(3); await run(0.1); b.net.leave(); await run(0.3)
    frozen.clear(); await run(6)
    expect([a, c].map(w => state(w, 'Box'))).toEqual([[3, 2, -3], [3, 2, -3]])
    expect(named(c, 'Box')!.isMine).toBe(true)
  })
  it('among equals the word of a new owner counts, even if it is quicker than that of the one before', async () => {
    way = (from, to) => (from === 1 && to === 2 ? 400 : 50)
    const all = await game(2, { topology: 'peer' }, {}, 'lines')
    await run(3)
    expect(await playing(named(all[2]!, 'Box')!.requestOwnership())).toBe(true)
    script(named(all[2]!, 'Box')); named(all[2]!, 'Box')!.destroy(); await run(3)
    expect(all.map(w => state(w, 'Box'))).toEqual([null, null, null])
  })
  it('two quick changes of owner end in the same way everywhere', async () => {
    way = (from, to) => (from === 1 && to === 4 ? 400 : 50)
    const all = await game(3, { topology: 'peer' }, {}, 'lines')
    await run(6)
    await playing(named(all[1]!, 'Box')!.requestOwnership()); named(all[1]!, 'Box')!.giveTo(3); await run(2)
    named(all[2]!, 'Box')!.node!.position.x = 33; await run(3)
    expect(all.map(w => state(w, 'Box'))).toEqual(Array(4).fill([3, 2, 33]))
  })
  it('a call right after taking something over is carried out by everybody', async () => {
    way = (from, to) => (from === 1 && to === 2 ? 400 : 50)
    const all = await game(2, { topology: 'peer' }, {}, 'lines')
    const e = await spawn(all[0]!, 'Assets/Walker.prefab.json'); await run(3)
    ;(e.net as any).options.transfer = 'free'
    expect(await playing(twin(all[2]!, e)!.requestOwnership())).toBe(true)
    twin(all[2]!, e)!.call('cheer', 'x'); await run(2)
    expect([...calls].sort()).toEqual(['1 hears x', '2 hears x', '3 hears x'])
    expect(logs).toEqual([])
  })
  it('what a client removes while the server gives it to somebody else is gone for everyone', async () => {
    way = () => 150
    const all = await game(2, { topology: 'server' }, {}, 'lines')
    await run(2)
    const e = await spawn(all[1]!, 'Assets/Stays.prefab.json'); await run(1)
    void twin(all[2]!, e)!.requestOwnership(); await run(0.25)
    const { id } = e.net!
    expect(e.isMine).toBe(true)
    e.destroy(); await run(3)
    expect(all.map(w => w.net.objects.has(id))).toEqual([false, false, false])
  })
  it('what somebody gets who has just been cut off does not stay behind', async () => {
    way = (from, to) => (from === 2 || to === 2 ? 170 : 40)
    const all = await game(3, { topology: 'peer' }, {}, 'lines')
    await run(3)
    const e = await spawn(all[1]!, 'Assets/Walker.prefab.json'); await run(1)
    void twin(all[3]!, e)!.requestOwnership(); await run(0.19)
    const { id } = e.net!
    all[3]!.net.leave(); await run(8)
    expect(all.slice(0, 3).map(w => w.net.objects.has(id))).toEqual([false, false, false])
  })
  it.each(['server', 'peer'] as const)('giving something away does not undo where it was put just before (%s)', async topology => {
    const all = await game(2, { topology }) as World[]
    await run(3)
    const o = named(all[0]!, 'Crate')!
    o.node!.position.x = 14; o.warp()
    ;(all[0]!.net as any).stage.teleport(o.entity!.id, { ...o.pose, x: 14, y: o.node!.position.y }, false)
    await run(0.06); o.giveTo(2); await run(2)
    expect(all.map(w => state(w, 'Crate')![2])).toEqual([14, 14, 14])
  })
  it('the count of owners begins anew in the next game', async () => {
    const [a, b] = await game(1, { topology: 'peer' }) as [World, World]
    for (let i = 0; i < 4; i++) { await playing(named(i % 2 ? a : b, 'Box')!.requestOwnership()); await run(0.3) }
    b.net.leave(); a.net.leave(); await run(0.3)
    const [x, y] = await game(1, { topology: 'peer' }) as [World, World]
    await playing(named(y, 'Box')!.requestOwnership()); await run(0.5)
    await playing(b.net.join({ url: `local:${room}`, room: x.net.room })); await run(1)
    named(y, 'Box')!.node!.position.x = 30; await run(2)
    expect([x, y, b].map(w => state(w, 'Box'))).toEqual(Array(3).fill([2, 1, 30]))
  })
  it('everybody ends in the same scene when the host leaves while changing it', async () => {
    const [a, b, c] = await game(2, { topology: 'peer' }) as [World, World, World], json = (c as any).assets.json
    let go!: () => void
    const gate = new Promise<void>(r => { go = r })
    ;(c as any).assets.json = async (p: string) => { if (p.includes('Second')) await gate; return json(p) }
    // The next host leaves right behind the old one as well: whoever is left has another scene than the one who decides.
    const follow = (b.net as any).follow
    ;(b.net as any).follow = () => {}
    ;(a as any).session.loadScene('Assets/Second.scene.json'); await run(0.3)
    a.net.leave(); await run(0.3)
    ;(b.net as any).follow = follow
    go(); await run(3)
    expect(c.scenePath).toBe(b.scenePath)
    expect([...c.net.objects.keys()].sort()).toEqual([...b.net.objects.keys()].sort())
  })
  it('a refused request does not answer the next one', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const [a, b] = await game(1) as [World, World], tick = () => { vi.advanceTimersByTime(1000 / 60) }
      a.net.simulate.latency = b.net.simulate.latency = 0.3; await run(1, tick)
      const e = await spawn(a, 'Assets/Walker.prefab.json'); await run(1.5, tick)
      let yes = false
      const out: boolean[] = []
      ;(e.net as any).options.transfer = 'request'; (e.net as any).definition.allow = () => yes
      void twin(b, e)!.requestOwnership().then(r => out.push(r)); await run(2.7, tick)
      yes = true
      void twin(b, e)!.requestOwnership().then(r => out.push(r)); await run(1.5, tick)
      expect(out).toEqual([false, true])
    } finally { vi.useRealTimers() }
  })
})
describe('at the very moment', () => {
  it('a client can remove what it was given just now', async () => {
    const [a, b] = await game(1, { topology: 'server' }) as [World, World]
    const e = await spawn(a, 'Assets/Stays.prefab.json'); await run(0.5)
    const { id } = e.net!
    ;(e.net as any).options.transfer = 'free'
    expect(await playing(twin(b, e)!.requestOwnership())).toBe(true)
    b.net.objects.get(id)!.destroy(); await run(1)
    expect([a, b].map(w => w.net.objects.has(id))).toEqual([false, false])
  })
  it('what somebody moves while it is taken from them goes back to where it is for the others', async () => {
    way = () => 100
    const all = await game(2, { topology: 'server' }, {}, 'lines'); await run(1)
    const e = await spawn(all[0]!, 'Assets/Stays.prefab.json', { position: { x: 2, y: 0, z: 0 } }); await run(1)
    e.net!.giveTo(2); await run(1)
    e.net!.giveTo(1); await run(0.05)
    twin(all[1]!, e)!.node!.position.x = 50; await run(2)
    expect(all.map(w => twin(w, e)!.node!.position.x)).toEqual([2, 2, 2])
  })
  it('a new owner goes on from the latest place, even if it has not been shown yet', async () => {
    const [a, b] = await game(1, { topology: 'peer' }) as [World, World]; await run(3)
    const e = await spawn(a, 'Assets/Stays.prefab.json'); await run(1)
    e.node.position.x = 30; await run(0.06); e.net!.giveTo(2); await run(1)
    expect([e.node.position.x, twin(b, e)!.node!.position.x]).toEqual([30, 30])
  })
  it('a predicted thing shows smooth values to its player, and corrections after a warp stay small', async () => {
    const [a, b] = await game(1) as [World, World]; await run(2)
    const e = await spawn(a, 'Assets/Ball.prefab.json', { owner: 2, position: { x: 0, y: 0.5, z: 0 } }); await run(1)
    script(e.net!).power = 8
    ;(a.net as any).stage.teleport(e.id, { ...e.net!.pose, x: -20, y: 0.5 }, false); e.net!.warp(); await run(3)
    const mine = twin(b, e)!
    expect([script(mine).power, Math.round(mine.node!.position.x)]).toEqual([8, -20])
    ;(a.net as any).stage.teleport(e.id, { ...e.net!.pose, x: -20.3, y: 0.5 }, true)
    let { x } = mine.node!.position, most = 0
    await run(1.5, () => { most = Math.max(most, Math.abs(mine.node!.position.x - x)); ({ x } = mine.node!.position) })
    expect(most).toBeLessThan(0.15)
    expect(x).toBeCloseTo(-20.3, 1)
  })
  it('news counts even after the clock of its sender was set back', async () => {
    const [a, b] = await game(1) as [World, World]; await run(3)
    const e = await spawn(b, 'Assets/Walker.prefab.json'); await run(0.02)
    ;(b.net as any).pong = () => {}
    ;(b.net as any).offset -= 0.4
    script(e.net!).health = 7; e.node.position.x = 5; await run(0.3)
    expect([script(twin(a, e)).health, twin(a, e)!.node!.position.x]).toEqual([7, 5])
  })
  it('a message sent during a scene that is skipped still arrives', async () => {
    const [a, b] = await game(1) as [World, World], json = (b as any).assets.json, heard: unknown[] = []
    b.net.receive('m', d => heard.push(d))
    let go!: () => void
    const gate = new Promise<void>(r => { go = r })
    ;(b as any).assets.json = async (p: string) => { if (p.includes('Second')) await gate; return json(p) }
    ;(a as any).session.loadScene('Assets/Second.scene.json'); await run(0.3)
    a.net.send('m', 1); await run(0.3)
    ;(a as any).session.loadScene('Assets/Main.scene.json'); await run(0.3)
    go(); await run(1)
    expect([heard, b.scenePath]).toEqual([[1], 'Assets/Main.scene.json'])
  })
})
describe('handing over', () => {
  it.each(['server', 'peer'] as const)('takes along what has only just changed (%s)', async topology => {
    const [a, b] = await game(1, { topology }) as [World, World]; await run(1)
    const e = await spawn(a, 'Assets/Walker.prefab.json'); await run(0.5)
    script(e.net!).health = 77; script(e.net!).lean = 9; e.net!.giveTo(2); await run(1)
    expect([e.net!, twin(b, e)!].map(o => [script(o).health, script(o).lean])).toEqual([[77, 9], [77, 9]])
  })
  it.each(['server', 'peer'] as const)('of something in motion shows no jump to those who watch (%s)', async topology => {
    const all = await game(2, { topology }) as World[]
    for (const w of all) w.net.simulate.latency = 0.05
    await run(3)
    const e = await spawn(all[0]!, 'Assets/Walker.prefab.json'); await run(0.5)
    script(e.net!).go = new Vector3(10, 0, 0); await run(2)
    const seen = twin(all[2]!, e)!.node!, steps: number[] = []
    let x = seen.position.x
    const watch = () => { steps.push(seen.position.x - x); x = seen.position.x; const o = twin(all[1]!, e)!; if (o.isMine) script(o).go = new Vector3(10, 0, 0) }
    script(e.net!).lean = 50; await run(0.05, watch)
    e.net!.giveTo(2); await run(2, watch)
    expect(Math.max(...steps)).toBeLessThan(0.7)
    expect(Math.min(...steps)).toBeGreaterThan(-0.4)
    expect(all.map(w => script(twin(w, e)).lean)).toEqual([50, 50, 50])
    script(twin(all[1]!, e)).go = new Vector3(0, 0, 0); all[1]!.net.objects.get(e.net!.id)!.giveTo(2); script(twin(all[1]!, e)).go.set(0, 0, 0)
    await run(2)
    expect(seen.position.x).toBeCloseTo(twin(all[1]!, e)!.node!.position.x, 1)
  })
  it('of something with a range does not make it appear far away', async () => {
    const all = await game(2, { topology: 'peer' }) as World[], far = all[2]!
    far.net.setView(() => ({ x: 900, y: 0, z: 0 })); for (const w of all.slice(0, 2)) w.net.setView(() => ({ x: 0, y: 0, z: 0 }))
    await run(1)
    let seen = 0
    far.net.on('spawned', () => seen++)
    const e = await spawn(all[0]!, 'Assets/Near.prefab.json'); await run(1)
    for (let i = 0; i < 4; i++) { twin(all[i % 2]!, e)!.giveTo(2 - i % 2); await run(0.5) }
    expect([seen, twin(all[1]!, e)!.owner]).toEqual([0, 1])
  })
})
describe('what one player must not be able to do', () => {
  it.each(['server', 'peer'] as const)('keep others out with deeply nested words about themselves (%s)', async topology => {
    const [a] = await game(0, { topology }) as [World], bad = await player(), good = await player()
    let info: any = {}
    for (let i = 0; i < 15; i++) info = { info }
    const at = { url: `local:${room}`, room: a.net.room }
    await playing(bad.net.join({ ...at, info })); await playing(good.net.join(at))
    expect(a.net.players.size).toBe(3)
  })
  it('wipe the shared values with a name', async () => {
    const [a, b] = await game(1) as [World, World]
    a.net.setState('score', 3); a.net.setState('\0all', []); await run(0.3)
    expect(b.net.getState('score')).toBe(3)
  })
})
describe('mistakes and bad moments in scripts', () => {
  it.each(['server', 'peer'] as const)('a field that cannot be sent holds nothing else up (%s)', async topology => {
    const [a, b] = await game(1, { topology }) as [World, World]
    const bad = await spawn(a, 'Assets/Aims.prefab.json'), good = await spawn(a, 'Assets/Walker.prefab.json'); await run(0.4)
    script(bad.net!).aim = null; script(bad.net!).shots = 3
    script(good.net!).health = 7; good.node.position.x = 9; await run(0.5)
    expect([script(twin(b, good)).health, twin(b, good)!.node!.position.x, script(twin(b, bad)).shots]).toEqual([7, 9, 3])
    expect(logs.filter(l => l.includes('"aim" of "Aims" cannot be sent'))).toHaveLength(1)
  })
  it('names in `synced` and `rpcs` that do not exist are told once', async () => {
    const [a] = await game(1) as [World, World]
    await spawn(a, 'Assets/Typo.prefab.json'); await spawn(a, 'Assets/Typo.prefab.json'); await run(0.3)
    expect(logs.filter(l => l.includes('"helth"')).length).toBe(2) // once at each player
    expect(logs.filter(l => l.includes('"fire"')).length).toBe(2)
  })
  it('something made for a player who leaves meanwhile does not stay', async () => {
    const [a, , c] = await game(2) as [World, World, World], json = (a as any).assets.json
    let go!: () => void
    const gate = new Promise<void>(r => { go = r })
    ;(a as any).assets.json = async (p: string) => { await gate; return json(p) }
    const made = a.net.spawn('Assets/Walker.prefab.json', { owner: 3 }), kept = a.net.spawn('Assets/Stays.prefab.json', { owner: 3 })
    made.catch(() => {})
    await run(0.1); c.net.leave(); await run(0.2); go()
    await expect(playing(made)).rejects.toThrow('Player 3 is not in the game')
    expect((await playing(kept)).net!.owner).toBe(0)
    expect([...a.net.objects.values()].filter(o => o.kind.includes('Walker'))).toEqual([])
  })
  it.each([['server', false], ['peer', false], ['peer', true], ['server', true]] as const)('everybody is announced once, after `connected` (%s, dedicated: %s)', async (topology, dedicated) => {
    const all = [await player(), await player(), await player(), await player()], events: string[][] = all.map(() => []), url = `local:${++room}`
    all.forEach((w, i) => { w.net.on('connected', () => events[i]!.push('connected')); w.net.on('playerJoined', p => events[i]!.push(String(p.id))) })
    await run(0.1)
    await playing(all[0]!.net.host({ url, room: 'Z', topology, dedicated }))
    await playing(Promise.all(all.slice(1).map(w => w.net.join({ url, room: 'Z' })))); await run(0.5)
    for (const [i, e] of events.entries()) {
      expect(e[0]).toBe('connected')
      expect(e.slice(1).sort()).toEqual(['1', '2', '3', '4'].filter(id => id !== String(i + 1) && !(dedicated && id === '1')))
      expect(all[i]!.net.players.size).toBe(dedicated ? 3 : 4)
    }
    expect(all[1]!.net.stats.rtt).toBeGreaterThan(0)
  })
  it.each(['server', 'peer'] as const)('what the host says at the start of a scene reaches those who are still loading it (%s)', async topology => {
    const all = await game(2, { topology }); await run(0.5)
    ;(all[0] as any).session.loadScene('Assets/Match.scene.json'); await run(2)
    expect([...calls].sort()).toEqual(['1 begins', '2 begins', '2 hears 3', '2 made here', '3 begins', '3 hears 3', '3 made here'])
  })
})

