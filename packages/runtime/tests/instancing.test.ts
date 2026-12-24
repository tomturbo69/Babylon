import { Animation } from '@babylonjs/core/Animations/animation'
import '@babylonjs/core/Animations/animatable'
import { Ray } from '@babylonjs/core/Culling/ray'
import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { PointLight } from '@babylonjs/core/Lights/pointLight'
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { CreateBoxVertexData } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { PrecisionDate } from '@babylonjs/core/Misc/precisionDate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssetSource } from '../src/assets'
import { createEntity, defaultCamera, defaultMaterial, defaultSettings } from '../src/defaults'
import type { EntityDef, MaterialDef, SceneDoc } from '../src/types'
import { World } from '../src/world'

const files = new Map<string, unknown>()
let world: World
let logs: string[]
let now = 0

const mat = (over: Partial<MaterialDef> = {}): MaterialDef => ({ ...defaultMaterial(), clearCoat: 0, ...over })
const box = (id: string, material: string | MaterialDef = mat(), over: Partial<EntityDef> = {}) =>
  createEntity({ id, name: id, components: { mesh: { kind: 'primitive', shape: 'box' }, material }, ...over })
const camera = createEntity({ id: 'cam', components: { camera: defaultCamera() } })
const doc = (...entities: EntityDef[]): SceneDoc => ({ formatVersion: 1, name: 't', environment: {} as never, entities: [camera, ...entities] })
const node = (id: string) => world.entities.get(id)!.node
const batches = () => world.scene.meshes.filter(m => m.hasThinInstances) as Mesh[]
/** Babylon makes a fallback of its own whenever it meets a mesh without a material. */
const materials = () => world.scene.materials.filter(m => m.name !== 'default material')
const drawn = () => batches().map(b => b.thinInstanceCount).sort()
/** Entities Babylon draws by themselves. */
const alone = () => { const c = world.scene.getActiveMeshCandidates(); return c.data.slice(0, c.length).map(m => world.entityIdOf(m)).filter(id => id && id !== 'cam') }

/** Shaders arrive asynchronously, and what they replace stays until then. */
async function frames(until = () => !world.scene.meshes.some(m => m.name !== '__batch' && m.subMeshes?.length && alone().includes(world.entityIdOf(m)) && !m.isReady(true))) {
  let settled = 0
  for (let i = 0; i < 400 && settled < 5; i++) { world.tick(); if (until()) settled++; await new Promise(r => setTimeout(r, 2)) }
}

async function create(mode: 'edit' | 'play', scene: SceneDoc) {
  const engine = new NullEngine()
  engine.getDeltaTime = () => 100
  world = await World.create({ engine, canvas: {} as HTMLCanvasElement, assets: new AssetSource('http://x'), mode, settings: defaultSettings('T'), onLog: (l, m) => logs.push(`${l}: ${m}`) })
  await world.load(scene)
  if (mode === 'play') { await world.start(); await frames(() => world.scene.animationsEnabled) }
  else world.scene.activeCamera = world.entities.get('cam')!.camera
}

beforeEach(() => {
  files.clear(); logs = []
  vi.stubGlobal('fetch', async (url: string) => {
    const path = decodeURIComponent(url.replace('http://x/', '').replace(/\?.*/, ''))
    return files.has(path) ? new Response(JSON.stringify(files.get(path))) : new Response('', { status: 404 })
  })
})
afterEach(() => { world.dispose(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('instancing', () => {
  it('draws equal looks together, whatever their colour, and keeps every mesh usable', async () => {
    await create('edit', doc(box('a'), box('b', mat({ color: '#ff0000' })), box('c'), box('rough', mat({ roughness: 0.123 }))))
    node('b').position.x = 5
    world.tick()
    expect(drawn()).toEqual([3])
    expect(alone()).toEqual(['rough'])
    expect(world.scene.materials).toHaveLength(2)
    expect(node('a').getTotalVertices()).toBe(24)
    const hit = world.scene.pickWithRay(new Ray(new Vector3(5, 0, -10), new Vector3(0, 0, 1), 100), m => m.isEnabled() && m.isVisible && !!world.entityIdOf(m))
    expect(world.entityIdOf(hit!.pickedMesh)).toBe('b')
    expect(batches()[0]!.getBoundingInfo().boundingBox.maximumWorld.x).toBeCloseTo(5.5)
  })
  it('separates meshes that need their own draw and takes them back afterwards', async () => {
    await create('edit', doc(box('a'), box('b'), box('c'), box('glass', mat({ alpha: 0.5 })), box('glass2', mat({ alpha: 0.5 }))))
    world.tick()
    expect(alone()).toEqual(['glass', 'glass2'])
    node('a').renderOverlay = true
    await frames()
    expect(alone()).toContain('a')
    expect(drawn()).toEqual([2])
    node('a').renderOverlay = false
    await frames()
    expect(drawn()).toEqual([3])
    expect(alone()).not.toContain('a')
  })
  it('draws the meshes of each layer together, so that lights and cameras can tell them apart', async () => {
    await create('edit', doc(box('a'), box('b'), box('c'), box('d')))
    await frames()
    expect(drawn()).toEqual([4])
    const layer = 0x1fffffff
    for (const id of ['a', 'b']) (node(id) as Mesh).layerMask = layer
    await frames()
    expect(drawn()).toEqual([2, 2])
    expect(alone()).toEqual([])
    const lamp = new PointLight('lamp', Vector3.Zero(), world.scene)
    lamp.includeOnlyWithLayerMask = 0x10000000
    expect(batches().filter(b => lamp.canAffectMesh(b)).map(b => b.layerMask)).toEqual([layer])
    for (const id of ['a', 'b']) (node(id) as Mesh).layerMask = 0x0fffffff
    await frames()
    expect(drawn()).toEqual([4])
  })
  it('follows visibility, disabled parents and mirroring', async () => {
    await create('edit', doc(box('a'), box('b'), box('c'), box('d', mat(), { parent: 'c' })))
    world.tick()
    node('a').isVisible = false; node('c').setEnabled(false); world.tick()
    expect(drawn()).toEqual([1])
    node('a').isVisible = true; node('c').setEnabled(true); world.tick()
    expect(drawn()).toEqual([4])
    node('c').scaling.x = -1
    await frames()
    expect(drawn()).toEqual([2, 2])
    expect(batches().map(b => Math.sign(b.getWorldMatrix().determinant())).sort()).toEqual([-1, 1])
  })
  it('sees mirroring by a parent on the first frame', async () => {
    const parent = box('p', mat({ roughness: 0.3 })); parent.transform.scale.x = -1
    await create('edit', doc(box('a'), box('b'), box('c', mat(), { parent: 'p' }), box('d', mat(), { parent: 'p' }), parent))
    world.tick()
    expect(batches().map(b => Math.sign(b.getWorldMatrix().determinant())).sort()).toEqual([-1, 1])
  })
  it('updates colour and moves an edited entity to where it belongs', async () => {
    await create('edit', doc(box('a'), box('b'), box('c')))
    await world.applyEntity(box('b', mat({ color: '#00ff00' }))); world.tick()
    expect(drawn()).toEqual([3])
    await world.applyEntity(box('b', mat({ metallic: 1 })))
    await frames()
    expect(drawn()).toEqual([2])
    expect((node('b').material as PBRMaterial).metallic).toBe(1)
  })
  it('gives a script its own material and leaves the others alone', async () => {
    await create('play', doc(box('a', mat({ color: '#ff0000' })), box('b'), box('c')))
    expect(drawn()).toEqual([3])
    const m = node('a').material as PBRMaterial
    expect(m.albedoColor.r).toBeCloseTo(1)
    expect(m.albedoColor.g).toBeCloseTo(0)
    m.emissiveColor.r = 1
    await frames()
    expect(node('a').material).toBe(m)
    expect(drawn()).toEqual([2])
    expect((node('b').material as PBRMaterial).emissiveColor.r).toBe(0)
    await world.applyEntity(box('late', mat({ color: '#ff0000' }))); world.tick()
    expect((node('late').material as PBRMaterial).emissiveColor.r).toBe(0)
  })
  it('does not mistake checks by the engine for a script reading materials', async () => {
    await create('play', doc(box('a'), box('b'), box('x', mat({ alpha: 0.5 }))))
    world.scene.isReady(); world.scene.markAllMaterialsAsDirty(127); world.removeEntity('x'); world.tick()
    expect(drawn()).toEqual([2])
  })
  it('batches things spawned one after another', async () => {
    await create('play', doc())
    for (let i = 0; i < 5; i++) { await world.applyEntity(box(`s${i}`)); world.tick() }
    await frames()
    expect(drawn()).toEqual([5])
    for (let i = 0; i < 5; i++) world.removeEntity(`s${i}`)
    expect(batches()).toHaveLength(0)
    expect(world.scene.materials).toHaveLength(0)
    expect(world.scene.geometries).toHaveLength(0)
  })
  it('picks without changing what is batched', async () => {
    for (const mode of ['edit', 'play'] as const) {
      await create(mode, doc(...[0, 1, 2, 3].map(i => { const b = box(`p${i}`); b.transform.position.z = i * 2; return b }), box('lone', mat({ roughness: 0.3 }))))
      await frames()
      const hits = world.scene.multiPickWithRay(new Ray(new Vector3(0, 0, -10), new Vector3(0, 0, 1), 100), m => !!world.entityIdOf(m))
      expect(hits!.map(h => world.entityIdOf(h.pickedMesh)).sort()).toEqual(['lone', 'p0', 'p1', 'p2', 'p3'])
      await frames()
      expect(drawn()).toEqual([4])
      expect(materials()).toHaveLength(2)
      if (mode === 'edit') world.dispose()
    }
  })
  it('takes a mesh back in the editor after its material was read', async () => {
    await create('edit', doc(box('a'), box('b')))
    expect((node('a').material as PBRMaterial).metallic).toBe(mat().metallic)
    await frames()
    expect(drawn()).toEqual([2])
  })
  it('keeps what a script did to the material of a mesh that was drawn alone', async () => {
    await create('play', doc(box('a')))
    const m = node('a').material as PBRMaterial
    m.metallic = 0.77
    await world.applyEntity(box('b')); await world.applyEntity(box('c')); await frames()
    expect(node('a').material).toBe(m)
    expect(drawn()).toEqual([2])
  })
  it('hands out thousands of private materials without visiting every mesh for each', async () => {
    await create('play', doc(...Array.from({ length: 2000 }, (_, i) => box(`e${i}`))))
    const start = performance.now()
    for (let i = 0; i < 2000; i++) (node(`e${i}`).material as PBRMaterial).emissiveColor.r = 1
    // Used to take several seconds.
    expect(performance.now() - start).toBeLessThan(1500)
    expect(new Set(Array.from({ length: 2000 }, (_, i) => node(`e${i}`).material)).size).toBe(2000)
  })
  it('batches static meshes by area and only moves them once they are released', async () => {
    const fixed = (id: string, x: number) => box(id, mat(), { static: true, transform: { position: { x, y: 0, z: 1 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } } })
    await create('play', doc(fixed('a', 1), fixed('b', 5), fixed('c', 1001), fixed('d', 1005), box('free'), box('free2')))
    await frames()
    expect(drawn()).toEqual([2, 2, 2])
    const right = () => Math.max(...batches().filter(b => b.thinInstanceCount).map(b => b.getBoundingInfo().boundingBox.maximumWorld.x))
    expect(right()).toBeCloseTo(1005.5)
    node('d').position.x = 1010
    world.tick()
    expect(right()).toBeCloseTo(1005.5)
    world.entities.get('d')!.setStatic(false)
    await frames()
    expect(node('d').getWorldMatrix().m[12]).toBeCloseTo(1010)
    // It joins the other movable meshes.
    expect(drawn()).toEqual([1, 2, 3])
    node('a').setEnabled(false)
    world.tick()
    expect(drawn()).toEqual([1, 1, 3])
    node('a').setEnabled(true)
    world.tick()
    expect(drawn()).toEqual([1, 2, 3])
  })
  it('leaves out what is beyond its draw distance, but not in the editor', async () => {
    const thing = (id: string, x: number) => box(id, mat(), { static: true, components: { mesh: { kind: 'primitive', shape: 'box', drawDistance: 50 }, material: mat() }, transform: { position: { x, y: 0, z: 1 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } } })
    const seen = () => batches().filter(b => b.isVisible).map(b => b.thinInstanceCount)
    const scene = doc(thing('a', 10), thing('b', 12), thing('lonely', 300))
    await create('play', scene)
    await frames()
    expect(alone()).toEqual([])
    expect(seen()).toEqual([2])
    node('cam').position.x = 290
    for (let i = 0; i < 3; i++) world.tick()
    expect(seen()).toEqual([1])
    node('cam').position.x = 150
    for (let i = 0; i < 3; i++) world.tick()
    expect(seen()).toEqual([])
    world.dispose()
    await create('edit', scene)
    await frames()
    expect(seen()).toEqual([3])
  })
  it('leaves meshes without geometry out until they get some', async () => {
    await create('edit', doc(box('a')))
    const late = new Mesh('late', world.scene), seen = () => { const c = world.scene.getActiveMeshCandidates(); return c.data.slice(0, c.length).includes(late) }
    world.tick()
    expect(seen()).toBe(false)
    CreateBoxVertexData({ size: 1 }).applyToMesh(late)
    world.tick()
    expect(seen()).toBe(true)
  })
  it('notices within a few frames that a resting mesh of a large scene was hidden', async () => {
    const at = (x: number) => ({ position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } })
    await create('play', doc(...Array.from({ length: 1100 }, (_, i) => box(`s${i}`, mat(), { static: true, transform: at(i % 100) }))))
    expect(drawn()).toEqual([1100])
    node('s7').setEnabled(false)
    for (let i = 0; i < 5; i++) world.tick()
    expect(drawn()).toEqual([1099])
  })
  it('hands Babylon only the batches in view', async () => {
    await create('play', doc(box('a'), box('b'), box('c', mat(), { components: { mesh: { kind: 'primitive', shape: 'box' }, material: mat() } })))
    const seen = () => { const c = world.scene.getActiveMeshCandidates(); return c.data.slice(0, c.length).includes(batches()[0]!) }
    for (const id of ['a', 'b', 'c']) node(id).position.set(0, 0, 20)
    world.tick()
    expect(seen()).toBe(true)
    for (const id of ['a', 'b', 'c']) node(id).position.z = -20
    world.tick()
    expect(seen()).toBe(false)
    node('b').position.z = 20
    world.tick()
    expect(seen()).toBe(true)
    expect(world.scene.getActiveMeshes().data).toContain(batches()[0])
  })
  it('finds what happened to a mesh while it was hidden', async () => {
    await create('play', doc(box('a'), box('b'), box('c')))
    node('a').isVisible = false
    world.tick()
    expect(drawn()).toEqual([2])
    node('a').renderOverlay = true
    world.tick()
    node('a').isVisible = true
    await frames(() => drawn()[0] === 2 && alone().includes('a'))
    expect(drawn()).toEqual([2])
    expect(alone()).toEqual(['a'])
  })
  it('ignores the static flag while editing', async () => {
    await create('edit', doc(box('a', mat(), { static: true }), box('b')))
    await frames()
    expect(drawn()).toEqual([2])
    node('a').position.x = 7
    world.tick()
    expect(batches()[0]!.getBoundingInfo().boundingBox.maximumWorld.x).toBeCloseTo(7.5)
  })
  it('lets go of the private material when an asset material takes over', async () => {
    files.set('m.mat.json', mat({ metallic: 0.4 })); files.set('t.tex.json', { pattern: 'grid', primary: '#ffffff', secondary: '#000000' })
    await create('edit', doc(box('a', mat({ albedoTexture: 't.tex.json' }))))
    for (let i = 0; i < 4; i++) {
      await world.applyEntity(box('a', 'm.mat.json'))
      expect(materials()).toHaveLength(1)
      await world.applyEntity(box('a', mat({ albedoTexture: 't.tex.json' })))
      expect(materials()).toHaveLength(1)
    }
    world.removeEntity('a')
    expect(materials()).toHaveLength(0)
  })
  it('gives a mesh its own vertices when a script edits them', async () => {
    await create('play', doc(box('a'), box('b'), box('c')))
    const half = (node('a').getVerticesData('position') as Float32Array).map(v => v / 2)
    node('a').setVerticesData('position', half, true)
    await world.applyEntity(box('late')); await frames()
    expect(node('a').getBoundingInfo().boundingBox.extendSize.x).toBeCloseTo(0.25)
    for (const id of ['b', 'c', 'late']) expect(node(id).getBoundingInfo().boundingBox.extendSize.x).toBeCloseTo(0.5)
    expect(alone()).toEqual(['a'])
    expect(drawn()).toEqual([3])
  })
  it('respects fog and front side of each mesh', async () => {
    await create('edit', doc(box('a'), box('b'), box('c'), box('d')))
    node('a').applyFog = false; node('b').sideOrientation = 0
    await frames()
    expect(alone().sort()).toEqual(['a', 'b'])
    node('a').applyFog = true; node('c').sideOrientation = 0
    await frames()
    expect(drawn()).toEqual([2, 2])
  })
  it('takes a mesh back once it is no longer sheared', async () => {
    const parent = box('p', mat({ roughness: 0.3 })); parent.transform.scale.x = 3
    await create('edit', doc(box('a'), box('b'), box('c', mat(), { parent: 'p' }), parent))
    for (const [angle, count] of [[0, 3], [0.5, 2], [0, 3]] as const) {
      node('c').rotation.z = angle; await frames()
      expect(drawn()).toEqual([count])
    }
  })
  it('lets a script replace an asset material on one mesh', async () => {
    files.set('m.mat.json', mat())
    await create('play', doc(box('a', 'm.mat.json'), box('b', 'm.mat.json'), box('c', 'm.mat.json')))
    expect(drawn()).toEqual([3])
    node('a').material = (node('b').material as PBRMaterial).clone('other')
    await frames()
    expect(alone()).toEqual(['a'])
    expect(drawn()).toEqual([2])
  })
  it('loads thousands of entities without visiting every pair', async () => {
    await create('edit', doc())
    const many = Array.from({ length: 4000 }, (_, i) => box(`e${i}`, mat({ color: `#${(i * 997).toString(16).padStart(6, '0')}` }), { parent: i % 10 ? `e${i - (i % 10)}` : null }))
    const get = vi.spyOn(world.entities, 'values')
    const start = performance.now()
    await world.load(doc(...many))
    // Used to take half a minute.
    expect(performance.now() - start).toBeLessThan(5000)
    expect(get.mock.calls.length).toBeLessThan(20)
    expect(world.scene.materials).toHaveLength(1)
    expect(node('e11').parent).toBe(node('e10'))
  })
})

describe('running', () => {
  it('survives an observer that throws and reports it once', async () => {
    await create('play', doc(box('a')))
    let calls = 0
    world.scene.onBeforeRenderObservable.add(() => { calls++; throw new Error('boom') })
    for (let i = 0; i < 5; i++) world.tick()
    expect(calls).toBe(5)
    expect(logs.filter(l => l.includes('boom'))).toHaveLength(1)
  })
  it('drops everything scripts made when another scene is loaded', async () => {
    await create('play', doc(box('a')))
    const old = world.scene, observer = vi.fn()
    new Mesh('bullet', old)
    old.onBeforeRenderObservable.add(observer)
    await world.load(doc(box('b')))
    await world.start(); world.tick()
    expect(old.isDisposed).toBe(true)
    expect(world.scene.getMeshByName('bullet')).toBeNull()
    expect(observer).not.toHaveBeenCalled()
    expect(world.entities.has('b')).toBe(true)
  })
  it('stops animations and input while paused and slows them with time.scale', async () => {
    now = 1000
    await create('play', doc(box('a')))
    vi.spyOn(PrecisionDate, 'Now', 'get').mockImplementation(() => now)
    const step = (ms: number) => { now += ms; world.tick() }
    const slide = new Animation('x', 'position.x', 1, Animation.ANIMATIONTYPE_FLOAT)
    slide.setKeys([{ frame: 0, value: 0 }, { frame: 100, value: 100 }])
    step(100); world.scene.beginDirectAnimation(node('a'), [slide], 0, 100, false); step(0); step(1000)
    const x = node('a').position.x
    expect(x).toBeCloseTo(1)
    const session = (world as unknown as { session: { input: { endFrame(): void }; time: { scale: number } } }).session
    const endFrame = vi.spyOn(session.input, 'endFrame')
    world.paused = true
    for (let i = 0; i < 5; i++) step(1000)
    expect(endFrame).toHaveBeenCalledTimes(5)
    world.paused = false
    step(1000)
    expect(node('a').position.x - x).toBeCloseTo(1)
    session.time.scale = 0.5; step(0); step(1000)
    expect(node('a').position.x - x).toBeCloseTo(1.5)
  })
})

it('lets go of a mesh whose batch is still compiling', async () => {
  await create('edit', doc(box('a'), box('b')))
  const mesh = node('a') as Mesh
  const { batcher } = (world.entities.get('a') as unknown as { services: { batcher: { items: Map<unknown, { batch: unknown; previous: unknown }> } } }).services
  const item = batcher.items.get(mesh)!
  expect(item.batch).toBeTruthy()
  item.previous = 'self' // what joining a batch leaves until its shaders are ready, which NullEngine never reaches
  await world.applyEntity(createEntity({ id: 'a', name: 'a', components: {} })) // the mesh goes, the node stays
  expect(batcher.items.has(mesh)).toBe(false)
  expect(Object.hasOwn(mesh, 'material')).toBe(false) // a left-over accessor recurses for ever
  expect(() => mesh.material).not.toThrow()
})
