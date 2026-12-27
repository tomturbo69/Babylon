import { readFileSync } from 'node:fs'
import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera'
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import { Scene } from '@babylonjs/core/scene'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { AssetSource } from './assets'
import { AudioWorld } from './audio'
import { Behaviour, type Entity } from './behaviour'
import { createEntity, defaultPhysics, defaultSettings } from './defaults'
import { NetSession } from './net/session'
import { completeNetworkSettings } from './defaults'
import { loadHavok } from './physics'
import { PlaySession } from './play'
import { applyProps, Coroutines, describeError } from './scripts'
import type { EntityDef } from './types'
import type { World } from './world'

type Log = { level: string; message: string; source?: { path?: string; entityId?: string } }
const calls: string[] = []
Object.assign(globalThis, { __TEST__: { Behaviour, calls, Vector3 }, __STUDIO__: { babylon: { Vector3 }, runtime: {} } })

/** The parts of World that PlaySession uses, without rendering. Scripts are data: modules. */
function fakeWorld(defs: EntityDef[], scripts: Record<string, string> = {}, json: Record<string, unknown> = {}) {
  const logs: Log[] = []
  const scene = new Scene(new NullEngine())
  let session: PlaySession | null = null
  const world = {
    scene, entities: new Map(), pipeline: null, net: new NetSession({ app: 't', version: '1', settings: completeNetworkSettings(null), scenePath: '', openScene: () => {}, log: () => {} }),
    options: { canvas: null, settings: defaultSettings('t'), onLog: (level: string, message: string, source?: Log['source']) => logs.push({ level, message, source }) },
    assets: {
      url: (p: string) => 'data:text/javascript,' + encodeURIComponent(`const {Behaviour, calls, Vector3} = globalThis.__TEST__;\n${scripts[p] ?? 'throw new Error("missing")'}\n//# sourceURL=${p}`),
      json: async (p: string) => json[p],
    },
    async applyEntity(def: EntityDef) {
      const shape = def.components.mesh?.kind === 'primitive' ? def.components.mesh.shape : null
      const node = shape === 'sphere' ? MeshBuilder.CreateSphere(def.id, {}, scene) : shape ? MeshBuilder.CreateBox(def.id, {}, scene) : new TransformNode(def.id, scene)
      const { position: p, scale: s } = def.transform
      node.position.set(p.x, p.y, p.z); node.scaling.set(s.x, s.y, s.z)
      node.parent = def.parent ? world.entities.get(def.parent).node : null
      node.setEnabled(def.enabled)
      world.entities.set(def.id, { def, node, meshes: shape ? [node] : [] })
      session?.entityAdded(def.id)
    },
    removeEntity(id: string) { world.entities.get(id)?.node.dispose(true); world.entities.delete(id); session?.entityRemoved(id) },
  }
  return {
    logs, world,
    async start() { for (const d of defs) await world.applyEntity(d); return session = await PlaySession.start(world as unknown as World) },
  }
}
const at = (y: number, x = 0) => ({ position: { x, y, z: 0 } })
const box = { kind: 'primitive', shape: 'box' } as const

beforeAll(async () => {
  const wasm = readFileSync('node_modules/@babylonjs/havok/lib/esm/HavokPhysics.wasm')
  await loadHavok(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer)
})

describe('scripts', () => {
  it('applies props before onStart and runs hooks in order', async () => {
    calls.length = 0
    const w = fakeWorld([createEntity({ id: 'a', components: { scripts: [{ src: 'Assets/S.ts', props: { speed: 7 } }] } })], {
      'Assets/S.ts': `export default class S extends Behaviour { speed = 1; onStart(){ calls.push('start'+this.speed+this.entity.id) } onUpdate(){ calls.push('update') } onLateUpdate(){ calls.push('late') } onDestroy(){ calls.push('destroy') } }`,
    })
    const s = await w.start()
    s.update(0.016)
    s.dispose()
    expect(calls).toEqual(['start7a', 'update', 'late', 'destroy'])
    expect(w.logs).toEqual([])
  })

  it('logs a throwing hook once with its line and keeps other scripts running', async () => {
    calls.length = 0
    const w = fakeWorld([createEntity({ id: 'a', components: { scripts: [{ src: 'Assets/Bad.ts' }, { src: 'Assets/Good.ts' }] } })], {
      'Assets/Bad.ts': `export default class Bad extends Behaviour {\n  onUpdate(){\n    null.x\n  }\n}`,
      'Assets/Good.ts': `export default class Good extends Behaviour { onUpdate(){ calls.push('good') } }`,
    })
    const s = await w.start()
    s.update(0.016); s.update(0.016)
    expect(calls).toEqual(['good', 'good'])
    expect(w.logs).toHaveLength(1)
    expect(w.logs[0]).toMatchObject({ level: 'error', source: { path: 'Assets/Bad.ts', entityId: 'a' } })
    s.dispose()
  })

  it('runs legacy scripts with the template arguments', async () => {
    const w = fakeWorld([createEntity({ id: 'a', name: 'Crate', components: { scripts: [{ src: 'Assets/Old.js' }] } })], {
      'Assets/Old.js': `export default function __legacy(BABYLON){ let t = 0
        function onStart(target, scene, api){ api.log(api.entity.name + ' ' + (api.node === target)); api.registerCleanup(() => api.log('clean')) }
        function onUpdate(target, dt, scene, api){ t += dt; target.rotation.y = t; target.position = new BABYLON.Vector3(0, t, 0) }
        return { onStart, onUpdate } }`,
    })
    const s = await w.start()
    s.update(0.5)
    const node = w.world.entities.get('a').node as TransformNode
    expect([node.rotation.y, node.position.y]).toEqual([0.5, 0.5])
    s.dispose()
    expect(w.logs.map(l => l.message)).toEqual(['Crate true', 'clean'])
  })

  it('instantiates prefabs with fresh ids and destroys hierarchies', async () => {
    const prefab = { formatVersion: 1, name: 'P', entities: [createEntity({ id: 'child', name: 'Child', parent: 'root' }), createEntity({ id: 'root', name: 'Root' })] }
    const w = fakeWorld([createEntity({ id: 'a', components: { scripts: [{ src: 'Assets/S.ts' }] } })],
      { 'Assets/S.ts': `export default class S extends Behaviour { onStart(){ return this.instantiate('p', {x:1,y:2,z:3}).then(e => { this.made = e }) } }` }, { p: prefab })
    const s = await w.start()
    await new Promise(r => setTimeout(r, 20))
    const made = (s.behaviours('a')[0] as unknown as { made: Entity }).made
    expect(made.name).toBe('Root')
    expect(made.id).not.toBe('root')
    expect(made.position.asArray()).toEqual([1, 2, 3])
    expect(made.children.map(c => c.name)).toEqual(['Child'])
    made.destroy()
    s.update(0.016)
    expect([...w.world.entities.keys()]).toEqual(['a'])
    s.dispose()
  })

  it('reports fields that no longer exist and keeps vector classes', () => {
    const t = { size: 1, dir: new Vector3() }
    expect(applyProps(t, { size: 2, dir: { x: 1, y: 2, z: 3 }, gone: 1, node: 1 })).toEqual(['gone', 'node'])
    expect(t.size).toBe(2)
    expect(t.dir).toBeInstanceOf(Vector3)
    expect(t.dir.z).toBe(3)
  })

  it('finds the project file in a browser stack', () => {
    const e = Object.assign(new Error('boom'), { stack: 'Error: boom\n at x (http://project.localhost/asset/7/Assets/My%20Scripts/A.ts?v=2:12:5)' })
    expect(describeError(e, 'f')).toBe('Assets/My Scripts/A.ts:12: boom')
    const built = Object.assign(new Error('boom'), { stack: 'Error: boom\n at x (https://x.io/game/Assets/A.ts.js:7:5)' })
    expect(describeError(built, 'f')).toBe('Assets/A.ts:7: boom')
  })

  it('adds .js to TypeScript URLs in builds only', () => {
    const build = new AssetSource('https://x.io/game', { builtScripts: true })
    expect(build.url('Assets/A.ts')).toBe('https://x.io/game/Assets/A.ts.js')
    expect(['Assets/Old.js', 'Assets/a.mat.json'].map(p => build.url(p))).toEqual(['https://x.io/game/Assets/Old.js', 'https://x.io/game/Assets/a.mat.json'])
    build.invalidate('Assets/A.ts')
    expect(build.url('Assets/A.ts')).toBe('https://x.io/game/Assets/A.ts.js?v=1')
    expect(new AssetSource('http://project.localhost/asset/3/').url('Assets/A.ts')).toBe('http://project.localhost/asset/3/Assets/A.ts')
  })
})

const S = (body: string) => `export default class S extends Behaviour { ${body} }`
const wait = (ms = 20) => new Promise(r => setTimeout(r, ms))

describe('session', () => {
  it('leaves a disabled script alone when another entity uses the same file', async () => {
    calls.length = 0
    const w = fakeWorld([createEntity({ id: 'a', components: { scripts: [{ src: 'S.ts' }] } }), createEntity({ id: 'b', components: { scripts: [{ src: 'S.ts', enabled: false }] } })],
      { 'S.ts': S('onStart(){ calls.push(this.entity.id) }') })
    const s = await w.start()
    s.update(0.016)
    expect(calls).toEqual(['a'])
    s.dispose()
  })

  it('stops creating a prefab when play ends, and removes what it had created', async () => {
    const prefab = { formatVersion: 1, name: 'P', entities: [createEntity({ id: 'root' }), createEntity({ id: 'child', parent: 'root' })] }
    const w = fakeWorld([createEntity({ id: 'a' })], {}, { p: prefab })
    const s = await w.start()
    const apply = w.world.applyEntity
    let finish!: () => void
    w.world.applyEntity = async def => { await apply(def); await new Promise<void>(r => { finish = r }) }
    const made = s.instantiate('p')
    await wait()
    expect(w.world.entities.size).toBe(2)
    s.dispose()
    finish()
    await expect(made).rejects.toThrow('Play stopped')
    expect([...w.world.entities.keys()]).toEqual(['a'])
  })

  it('leaves nothing of a prefab that is destroyed while it loads', async () => {
    const e = (id: string, parent: string | null) => createEntity({ id, name: id, parent })
    const prefab = { formatVersion: 1, name: 'P', entities: [e('root', null), e('arm', 'root'), e('hand', 'arm'), e('leg', 'root')] }
    const load = async (victim: string) => {
      const w = fakeWorld([], {}, { p: prefab }), s = await w.start(), apply = w.world.applyEntity
      w.world.applyEntity = async def => {
        await apply(def)
        if (def.name !== 'arm') return
        for (const e of s.entities()) if (e.name === victim) e.destroy()
        s.update(0.016)
      }
      const result = await s.instantiate('p').then(e => e.name, (e: Error) => e.message)
      return [result, ...[...w.world.entities.values()].map(e => e.def.name)]
    }
    expect(await load('root')).toEqual(['p was destroyed while loading'])
    expect(await load('arm')).toEqual(['root', 'root', 'leg'])
  })

  it('cannot reach the next scene from a script of the previous one', async () => {
    const w = fakeWorld([createEntity({ id: 'door' })])
    const old = await w.start(), door = old.entity('door')!
    old.dispose()
    w.world.entities.clear()
    const s = await w.start()
    door.enabled = false
    door.destroy()
    expect([old.entity('door'), [...old.entities()], door.light, [...door.meshes]]).toEqual([null, [], null, []])
    s.update(0.016)
    expect(s.entity('door')?.enabled).toBe(true)
    s.dispose()
  })

  it('honours destroy() called from onDestroy', async () => {
    const w = fakeWorld([createEntity({ id: 'a', components: { scripts: [{ src: 'S.ts' }] } }), createEntity({ id: 'b', name: 'b' })],
      { 'S.ts': S("onUpdate(){ this.destroy() } onDestroy(){ this.destroy(this.find('b')) }") })
    const s = await w.start()
    s.update(0.016)
    expect(w.world.entities.size).toBe(0)
    s.dispose()
  })

  it('resumes a coroutine in the next frame, wherever it was started', async () => {
    calls.length = 0
    const hook = (name: string) => `${name}(){ if (this.time.frame !== 1) return; const f = this.time; this.startCoroutine((function*(){ yield; calls.push('${name} '+f.frame) })()) }`
    const w = fakeWorld([createEntity({ id: 'a', components: { scripts: [{ src: 'S.ts' }] } })], { 'S.ts': S(hook('onUpdate') + hook('onLateUpdate')) })
    const s = await w.start()
    for (let i = 0; i < 4; i++) s.update(0.016)
    expect(calls).toEqual(['onUpdate 2', 'onLateUpdate 2'])
    s.dispose()
  })

  it('holds the game back while scripts create prefabs at the start', async () => {
    calls.length = 0
    const w = fakeWorld([createEntity({ id: 'a', components: { scripts: [{ src: 'S.ts' }] } })],
      { 'S.ts': S("async onStart(){ for (const k of [1, 2]) { if (k > 1) await new Promise(r => setTimeout(r, 30)); await this.instantiate('p'); calls.push('made ' + k) } } onUpdate(){ calls.push('update') }") }, { p: { entities: [createEntity({ id: 'e' })] } })
    const scene = w.world.scene as Scene
    scene.activeCamera = new FreeCamera('c', Vector3.Zero(), scene)
    const s = await w.start(), end = performance.now() + 5000
    // The 30 ms between the two are no reason to begin.
    while (!s.warm && performance.now() < end) { s.update(0.016); scene.render(); await new Promise(r => setTimeout(r, 5)) }
    expect(s.warm).toBe(true)
    expect(calls.slice(0, 2)).toEqual(['made 1', 'made 2'])
    s.dispose()
  })

  it('retires an async hook that rejects', async () => {
    const w = fakeWorld([createEntity({ id: 'a', components: { scripts: [{ src: 'S.ts' }] } })], { 'S.ts': S("async onUpdate(){ throw new Error('no') }") })
    const s = await w.start()
    s.update(0.016); s.update(0.016)
    await wait()
    s.update(0.016)
    await wait()
    expect(w.logs).toHaveLength(1)
    s.dispose()
  })

  it('keeps disabled entities silent and hears through the current camera', async () => {
    const enabled = vi.spyOn(AudioWorld.prototype, 'setEnabled'), add = vi.spyOn(AudioWorld.prototype, 'addEntity').mockResolvedValue(), camera = vi.spyOn(AudioWorld.prototype, 'setCamera')
    const sound = { audio: { src: 's.wav', volume: 1, loop: true, autoplay: true, spatial: false } }
    const w = fakeWorld([createEntity({ id: 'off', enabled: false }), createEntity({ id: 'child', parent: 'off', components: sound })])
    const s = await w.start()
    expect(enabled).toHaveBeenLastCalledWith('child', false)
    expect(enabled.mock.invocationCallOrder.at(-1)).toBeLessThan(add.mock.invocationCallOrder[0]!)
    s.setEnabled('off', true)
    expect(enabled).toHaveBeenLastCalledWith('child', true)
    const next = new FreeCamera('next', Vector3.Zero(), w.world.scene)
    w.world.scene.activeCamera = next
    // Lets the warm-up end at once: nothing renders here.
    Object.assign(s, { warmUp: null })
    s.update(0.016); s.update(0.016)
    expect(camera.mock.calls).toEqual([[next]])
    s.dispose()
    vi.restoreAllMocks()
  })
})

describe('coroutines', () => {
  it('waits for time, predicates, promises and nested routines', async () => {
    const out: string[] = [], errors: unknown[] = []
    let open = false
    const owner = {} as Behaviour
    const c = new Coroutines((_, e) => errors.push(e))
    c.start(owner, (function* () {
      out.push('a'); yield 1; out.push('b'); yield () => open; out.push('c')
      yield (function* () { yield; out.push('nested') })()
      yield Promise.resolve(); out.push('d')
      try { yield Promise.reject(new Error('x')) } catch { out.push('caught') }
      throw new Error('end')
    })())
    const tick = (dt = 0) => c.update(dt, () => true)
    tick(0.5); expect(out).toEqual(['a'])
    tick(0.5); expect(out).toEqual(['a', 'b'])
    tick(); expect(out).toHaveLength(2)
    open = true; tick(); tick()
    expect(out).toEqual(['a', 'b', 'c', 'nested'])
    await Promise.resolve(); await Promise.resolve(); tick()
    await Promise.resolve(); await Promise.resolve(); tick()
    expect(out.slice(4)).toEqual(['d', 'caught'])
    expect(errors).toHaveLength(1)
  })
  it('runs finally blocks when stopped', () => {
    let cleaned = false
    const c = new Coroutines(() => {})
    c.start({} as Behaviour, (function* () { try { yield 100 } finally { cleaned = true } })())()
    expect(cleaned).toBe(true)
  })
})

describe('physics', () => {
  const run = (s: PlaySession, seconds: number, fps = 60) => { for (let i = 0; i < seconds * fps; i++) s.update(1 / fps) }
  const script = `export default class C extends Behaviour { onCollisionEnter(o,i){ calls.push('hit '+this.entity.id+' '+o.id+' '+Math.round(i.normal.y)) } onTriggerEnter(o){ calls.push('trigger '+this.entity.id+' '+o.id) } }`
  const ground = createEntity({ id: 'ground', transform: { ...at(-0.5), scale: { x: 20, y: 1, z: 20 } }, components: { mesh: box, physics: { ...defaultPhysics(), body: 'static' } } })

  it('drops a box onto the ground, reporting the collision to both sides with opposite normals', async () => {
    calls.length = 0
    const scripts = [{ src: 'Assets/C.ts' }]
    const w = fakeWorld([{ ...ground, components: { ...ground.components, scripts } }, createEntity({ id: 'crate', transform: at(3), components: { mesh: box, physics: defaultPhysics(), scripts } })], { 'Assets/C.ts': script })
    const s = await w.start()
    run(s, 2, 144)
    expect(w.world.entities.get('crate').node.position.y).toBeCloseTo(0.5, 1)
    const up = calls.find(c => c.startsWith('hit crate ground')), down = calls.find(c => c.startsWith('hit ground crate'))
    expect([up, down]).toEqual(['hit crate ground 1', 'hit ground crate -1'])
    expect(s.raycast(new Vector3(0, 10, 0), new Vector3(0, -10, 0))?.entity.id).toBe('crate')
    s.dispose()
  })

  it('fires triggers, honours teleports and uses child meshes as a compound body', async () => {
    calls.length = 0
    const w = fakeWorld([
      ground,
      createEntity({ id: 'zone', transform: at(5, 5), components: { mesh: box, physics: { ...defaultPhysics(), body: 'static', trigger: true } } }),
      createEntity({ id: 'pole', transform: at(4), components: { physics: defaultPhysics(), scripts: [{ src: 'Assets/C.ts' }] } }),
      createEntity({ id: 'foot', parent: 'pole', transform: at(-1), components: { mesh: box } }),
    ], { 'Assets/C.ts': script })
    const s = await w.start()
    run(s, 2)
    const pole = w.world.entities.get('pole').node as TransformNode
    expect(pole.position.y).toBeCloseTo(1.5, 1)
    pole.position.set(5, 6.5, 0)
    run(s, 0.3)
    expect(calls).toContain('trigger pole zone')
    expect(pole.position.x).toBeCloseTo(5, 1)
    s.dispose()
  })

  it('gives the same result at different frame rates and moves nothing while disabled', async () => {
    const land = async (fps: number) => {
      const w = fakeWorld([createEntity({ id: 'b', transform: at(100), components: { mesh: { kind: 'primitive', shape: 'sphere' }, physics: defaultPhysics() } }),
        createEntity({ id: 'off', enabled: false, transform: at(50, 9), components: { mesh: box, physics: defaultPhysics() } })])
      const s = await w.start()
      run(s, 1, fps)
      expect(w.world.entities.get('off').node.position.y).toBe(50)
      const y = w.world.entities.get('b').node.position.y as number
      s.dispose()
      return y
    }
    const [slow, fast] = [await land(30), await land(240)]
    expect(Math.abs(slow - fast)).toBeLessThan(0.2)
    expect(slow).toBeGreaterThan(94); expect(slow).toBeLessThan(96)
  })

  it('shares one simulation between prefabs that arrive together', async () => {
    const crate = { formatVersion: 1, name: 'P', entities: [createEntity({ id: 'crate', name: 'Crate', components: { mesh: box, physics: defaultPhysics() } })] }
    const w = fakeWorld([createEntity({ id: 'a' })], {}, { p: crate })
    const s = await w.start()
    const made = await Promise.all([0, 3, 6].map(x => s.instantiate('p', { x, y: 10, z: 0 })))
    run(s, 0.5)
    expect(made.map(e => s.body(e.id) !== null)).toEqual([true, true, true])
    for (const e of made) expect(e.position.y).toBeCloseTo(made[0]!.position.y, 3)
    expect(made[0]!.position.y).toBeLessThan(9.5)
    s.dispose()
  })

  it('keeps the body and its velocity when a child is toggled', async () => {
    const w = fakeWorld([
      createEntity({ id: 'p', transform: at(100), components: { mesh: box, physics: defaultPhysics() } }),
      createEntity({ id: 'light', parent: 'p' }), createEntity({ id: 'arm', parent: 'p', transform: at(0, 1), components: { mesh: box } }),
    ])
    const s = await w.start()
    run(s, 0.5)
    const body = s.body('p')!, { shape } = body, speed = body.getLinearVelocity().y
    expect(speed).toBeLessThan(-4)
    s.setEnabled('light', false)
    expect(s.body('p')).toBe(body)
    expect(body.shape).toBe(shape)
    s.setEnabled('arm', false)
    expect(s.body('p')).toBe(body)
    expect(body.shape).not.toBe(shape)
    expect(body.getLinearVelocity().y).toBeCloseTo(speed, 3)
    expect(body.getMassProperties().mass).toBeCloseTo(1)
    run(s, 0.1)
    expect(body.getLinearVelocity().y).toBeLessThan(speed)
    s.dispose()
  })

  const contacts = S("onCollisionEnter(o){ calls.push('+'+o.id) } onCollisionExit(o){ calls.push('-'+o.id) } onTriggerEnter(o){ calls.push('t+'+o.id) } onTriggerExit(o){ calls.push('t-'+o.id) }")
  it('reports one enter and one exit per pair, whatever the number of contact points', async () => {
    calls.length = 0
    const w = fakeWorld([ground, createEntity({ id: 'crate', transform: at(0.6), components: { physics: { ...defaultPhysics(), restitution: 0 }, scripts: [{ src: 'C.ts' }] } }),
      ...[-1, 1].map(x => createEntity({ id: `foot${x}`, parent: 'crate', transform: at(0, x), components: { mesh: box } }))], { 'C.ts': contacts })
    const s = await w.start()
    run(s, 1)
    expect(calls).toEqual(['+ground'])
    // Losing one foot leaves the other on the ground, so nothing ended.
    s.setEnabled('foot1', false)
    run(s, 2 / 60)
    expect(calls).toEqual(['+ground'])
    s.body('crate')!.setLinearVelocity(new Vector3(0, 5, 0))
    run(s, 0.3)
    expect(calls).toEqual(['+ground', '-ground'])
    s.dispose()
  })

  // Havok used to hang here, so a regression shows as a test run that never ends.
  it('changes the collider of a body inside a trigger', async () => {
    calls.length = 0
    const w = fakeWorld([ground, createEntity({ id: 'zone', transform: { ...at(0.5), scale: { x: 9, y: 1, z: 9 } }, components: { mesh: box, physics: { ...defaultPhysics(), body: 'static', trigger: true } } }),
      createEntity({ id: 'crate', transform: at(0.5), components: { physics: defaultPhysics(), scripts: [{ src: 'C.ts' }] } }),
      ...[-1, 1].map(x => createEntity({ id: `foot${x}`, parent: 'crate', transform: at(0, x), components: { mesh: box } })),
      createEntity({ id: 'hook', transform: at(5, 20), components: { mesh: box, physics: { ...defaultPhysics(), body: 'kinematic', trigger: true }, scripts: [{ src: 'C.ts' }] } }),
      createEntity({ id: 'chain', parent: 'hook', transform: at(-3), components: { mesh: box } }),
      createEntity({ id: 'cargo', transform: at(2, 20), components: { mesh: box, physics: { ...defaultPhysics(), body: 'kinematic' } } }),
    ], { 'C.ts': contacts })
    const s = await w.start()
    run(s, 0.5)
    expect([...calls].sort()).toEqual(['+ground', 't+cargo', 't+zone'])
    calls.length = 0
    s.setEnabled('foot1', false); run(s, 0.2)
    expect(calls).toEqual([])
    s.setEnabled('chain', false); run(s, 0.2)
    expect(calls).toEqual(['t-cargo'])
    s.setEnabled('chain', true); run(s, 0.2)
    expect(calls).toEqual(['t-cargo', 't+cargo'])
    s.dispose()
  })

  it('ends contacts of bodies that are disabled or destroyed', async () => {
    calls.length = 0
    const scripts = [{ src: 'C.ts' }]
    const zone = (id: string, x: number) => createEntity({ id, transform: at(0.5, x), components: { mesh: box, physics: { ...defaultPhysics(), body: 'static', trigger: true }, scripts } })
    const w = fakeWorld([{ ...ground, components: { ...ground.components, scripts } }, createEntity({ id: 'crate', transform: at(0.5), components: { mesh: box, physics: defaultPhysics(), scripts } }), zone('z1', 0), zone('z2', 0.2)], { 'C.ts': contacts })
    const s = await w.start()
    run(s, 0.5)
    expect([...calls].sort()).toEqual(['+crate', '+ground', 't+crate', 't+crate', 't+z1', 't+z2'])
    calls.length = 0
    s.setEnabled('z1', false); run(s, 0.1)
    // Both sides hear about it, so a script on the zone can keep count.
    expect([...calls].sort()).toEqual(['t-crate', 't-z1'])
    calls.length = 0
    s.destroy('crate'); run(s, 0.1)
    expect([...calls].sort()).toEqual(['-crate', 't-crate'])
    s.dispose()
  })

  it('removes the collider of a destroyed child', async () => {
    const w = fakeWorld([createEntity({ id: 'p', components: { mesh: box, physics: { ...defaultPhysics(), body: 'static' } } }), createEntity({ id: 'arm', parent: 'p', transform: at(0, 3), components: { mesh: box } })])
    const s = await w.start()
    const hit = () => s.raycast(new Vector3(3, 5, 0), new Vector3(3, -5, 0))?.entity.id
    run(s, 0.1); expect(hit()).toBe('p')
    s.destroy('arm'); run(s, 0.1)
    expect(hit()).toBeUndefined()
    s.dispose()
  })

  it('moves static bodies and triggers along with their parent', async () => {
    calls.length = 0
    const w = fakeWorld([
      createEntity({ id: 'lift' }), createEntity({ id: 'cabin', parent: 'lift' }),
      createEntity({ id: 'floor', parent: 'cabin', components: { mesh: box, physics: { ...defaultPhysics(), body: 'static' } } }),
      createEntity({ id: 'ship', transform: at(50, 30), components: { mesh: box, physics: defaultPhysics() } }),
      createEntity({ id: 'zone', parent: 'ship', transform: at(0, 2), components: { mesh: box, physics: { ...defaultPhysics(), body: 'static', trigger: true }, scripts: [{ src: 'C.ts' }] } }),
      createEntity({ id: 'post', transform: at(45, 32), components: { mesh: box, physics: { ...defaultPhysics(), body: 'kinematic' } } }),
    ], { 'C.ts': contacts })
    const s = await w.start()
    run(s, 0.1)
    ;(w.world.entities.get('lift').node as TransformNode).position.set(10, 5, 0)
    run(s, 0.1)
    expect(s.raycast(new Vector3(10, 20, 0), new Vector3(10, 0, 0))?.point.y).toBeCloseTo(5.5, 2)
    expect(s.raycast(new Vector3(0, 20, 0), new Vector3(0, -5, 0))).toBeNull()
    run(s, 1.5)
    expect(calls).toEqual(['t+post', 't-post'])
    s.dispose()
  })

  it('notices a teleport out of a contact, but not one along the ground', async () => {
    calls.length = 0
    const crate = createEntity({ id: 'crate', transform: at(0.5), components: { physics: { ...defaultPhysics(), restitution: 0 }, scripts: [{ src: 'C.ts' }] } })
    const w = fakeWorld([{ ...ground, components: { ...ground.components, physics: { ...ground.components.physics!, restitution: 0 } } }, crate,
      ...[-0.5, 0.5].map(x => createEntity({ id: `half${x}`, parent: 'crate', transform: at(0, x), components: { mesh: box } })),
      createEntity({ id: 'zone', transform: { ...at(0.5, -5), scale: { x: 3, y: 1, z: 3 } }, components: { mesh: box, physics: { ...defaultPhysics(), body: 'static', trigger: true } } })], { 'C.ts': contacts })
    const s = await w.start(), node = w.world.entities.get('crate').node as TransformNode
    const move = (x: number, y: number, seconds: number) => { calls.length = 0; node.position.set(x, y, 0); run(s, seconds); return [...calls] }
    run(s, 0.5)
    expect(calls).toEqual(['+ground'])
    expect(move(0.01, 0.5, 0.2)).toEqual([])
    expect(move(3, 0.5, 0.2)).toEqual([])
    expect(move(3, 4, 0.2)).toEqual(['-ground'])
    calls.length = 0; run(s, 2)
    expect(calls).toEqual(['+ground'])
    calls.length = 0; s.body('crate')!.setLinearVelocity(new Vector3(0, 5, 0)); run(s, 0.3)
    expect(calls).toEqual(['-ground'])
    // The same for a trigger.
    expect(move(-5, 0.5, 0.5).sort()).toEqual(['+ground', 't+zone'])
    expect(move(5, 9, 0.2).sort()).toEqual(['-ground', 't-zone'])
    run(s, 2)
    // And when the floor goes instead.
    calls.length = 0; (w.world.entities.get('ground').node as TransformNode).position.set(500, 0, 0); run(s, 0.2)
    expect(calls).toEqual(['-ground'])
    s.dispose()
  })

  it('moves what another computer controls at a steady speed when frames contain several steps', async () => {
    const w = fakeWorld([createEntity({ id: 'car', components: { mesh: box, physics: defaultPhysics(), scripts: [{ src: 'S.ts' }] } })],
      { 'S.ts': S('onFixedUpdate(){ calls.push(this.body.getLinearVelocity().x) }') })
    const s = await w.start(), scene = w.world.scene as Scene, node = w.world.entities.get('car').node as TransformNode
    scene.activeCamera = new FreeCamera('c', Vector3.Zero(), scene)
    Object.assign(s, { warmUp: null })
    s.drive('car', true, null)
    s.update(1 / 12); node.position.x += 14 / 12; s.update(1 / 12)
    calls.length = 0
    for (let i = 0; i < 12; i++) { node.position.x += 14 / 12; s.update(1 / 12); expect(node.position.x).toBeCloseTo(14 / 12 * (i + 2)); scene.render() }
    expect(calls.length).toBeGreaterThan(40)
    expect(Math.min(...calls as unknown as number[])).toBeGreaterThan(13)
    expect(Math.max(...calls as unknown as number[])).toBeLessThan(15)
    s.dispose()
  })

  it('moves a kinematic body at a steady speed when frames contain several steps', async () => {
    const w = fakeWorld([createEntity({ id: 'lift', components: { mesh: box, physics: { ...defaultPhysics(), body: 'kinematic' }, scripts: [{ src: 'S.ts' }] } })],
      { 'S.ts': S('onFixedUpdate(dt){ if (this.time.frame > 2) calls.push(this.body.getLinearVelocity().x.toFixed(2)); this.node.position.x += 2 * dt }') })
    const s = await w.start(), scene = w.world.scene as Scene
    calls.length = 0
    scene.activeCamera = new FreeCamera('c', Vector3.Zero(), scene)
    Object.assign(s, { warmUp: null })
    // Rendering is what makes Babylon cache world matrices.
    for (let i = 0; i < 8; i++) { s.update(1 / 30); scene.render() }
    expect(calls.length).toBeGreaterThan(9)
    expect(new Set(calls)).toEqual(new Set(['2.00']))
    s.dispose()
  })

  it('reports a sleeping body to a static trigger that appears around it', async () => {
    calls.length = 0
    const w = fakeWorld([ground, createEntity({ id: 'crate', transform: at(0.5), components: { mesh: box, physics: defaultPhysics(), scripts: [{ src: 'C.ts' }] } }),
      createEntity({ id: 'far', transform: at(0.5, 7), components: { mesh: box, physics: defaultPhysics(), scripts: [{ src: 'C.ts' }] } }),
      createEntity({ id: 'zone', enabled: false, transform: { ...at(0.5), scale: { x: 3, y: 3, z: 3 } }, components: { mesh: box, physics: { ...defaultPhysics(), body: 'static', trigger: true } } })], { 'C.ts': contacts })
    const s = await w.start()
    run(s, 4)
    calls.length = 0
    s.setEnabled('zone', true); run(s, 0.1)
    expect(calls).toEqual(['t+zone'])
    s.setEnabled('zone', false); run(s, 0.1)
    expect(calls).toEqual(['t+zone', 't-zone'])
    s.dispose()
  })

  it('fits round shapes that a parent stretches', async () => {
    const w = fakeWorld([createEntity({ id: 'p', transform: { ...at(0), scale: { x: 1, y: 4, z: 1 } } }),
      createEntity({ id: 'ball', parent: 'p', components: { mesh: { kind: 'primitive', shape: 'sphere' }, physics: { ...defaultPhysics(), body: 'static' } } })])
    const s = await w.start()
    run(s, 0.1)
    expect(s.raycast(new Vector3(9, 0, 0), new Vector3(0, 0, 0))?.point.x).toBeCloseTo(0.5, 1)
    expect(s.raycast(new Vector3(0, 9, 0), new Vector3(0, 0, 0))?.point.y).toBeCloseTo(2, 1)
    s.dispose()
  })

  it('keeps up at low frame rates and high time scales', async () => {
    const w = fakeWorld([createEntity({ id: 'a', components: { physics: defaultPhysics(), scripts: [{ src: 'S.ts' }] } })], { 'S.ts': S('steps = 0; onFixedUpdate(){ this.steps++ }') })
    const s = await w.start(), counter = s.behaviours('a')[0] as unknown as { steps: number }
    run(s, 2, 10)
    expect(Math.abs(counter.steps - 120)).toBeLessThanOrEqual(1)
    s.time.scale = 4; counter.steps = 0
    run(s, 1, 30)
    expect(Math.abs(counter.steps - 240)).toBeLessThanOrEqual(1)
    // A stall must not be followed by minutes of simulation.
    counter.steps = 0; s.update(1000)
    expect(counter.steps).toBeLessThanOrEqual(60)
    s.dispose()
  })
})
