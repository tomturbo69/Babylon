import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssetSource } from '../src/assets'
import { createEntity, defaultCamera, defaultLight, defaultMaterial, defaultScene, defaultSettings } from '../src/defaults'
import { compileSurfaceShaderHarness, parseShaderLog } from '../src/shaderPlugin'
import type { CompiledShader, EntityDef, MaterialDef } from '../src/types'
import { World } from '../src/world'

const files = new Map<string, unknown>()
let delay = new Map<string, Promise<void>>()
let world: World
let logs: string[]

const box = (over: Partial<EntityDef> = {}, material: string | MaterialDef = { ...defaultMaterial(), clearCoat: 0 }) =>
  createEntity({ name: 'Box', components: { mesh: { kind: 'primitive', shape: 'box' }, material }, ...over })
const material = (id: string) => world.entities.get(id)!.node.material as PBRMaterial

beforeEach(async () => {
  files.clear(); delay = new Map(); logs = []
  vi.stubGlobal('fetch', async (url: string) => {
    const path = decodeURIComponent(url.replace('http://x/', '').replace(/\?.*/, ''))
    await delay.get(path)
    return files.has(path) ? new Response(JSON.stringify(files.get(path))) : new Response('', { status: 404 })
  })
  world = await World.create({ engine: new NullEngine(), canvas: {} as HTMLCanvasElement, assets: new AssetSource('http://x'), mode: 'edit', settings: defaultSettings('T'), onLog: (l, m) => logs.push(`${l}: ${m}`) })
})
afterEach(() => { world.dispose(); vi.unstubAllGlobals() })

describe('entities', () => {
  it('keeps node, geometry and material when transform, colour or light change', async () => {
    const e = box({ components: { ...box().components, light: defaultLight('point') } })
    await world.applyEntity(e)
    const { node, light } = world.entities.get(e.id)!
    const { geometry } = node, m = material(e.id)
    e.transform.position.x = 5
    ;(e.components.material as MaterialDef).color = '#ff0000'
    e.components.light!.intensity = 9
    await world.applyEntity(e)
    expect(world.getNode(e.id)).toBe(node)
    expect(node.geometry).toBe(geometry)
    expect(material(e.id)).toBe(m)
    expect(node.position.x).toBe(5)
    expect(m.albedoColor.r).toBeCloseTo(1)
    expect(world.entities.get(e.id)!.light).toBe(light)
    expect(light!.intensity).toBe(9)
  })
  it('changes geometry without replacing the node', async () => {
    const e = box(); await world.applyEntity(e)
    const node = world.getNode(e.id)!
    e.components.mesh = { kind: 'primitive', shape: 'sphere' }; await world.applyEntity(e)
    expect(world.getNode(e.id)).toBe(node)
    expect(world.entities.get(e.id)!.node.geometry!.id).toBe('primitive:sphere')
    delete e.components.mesh; await world.applyEntity(e)
    expect(world.entities.get(e.id)!.node.geometry).toBeNull()
    expect(world.scene.geometries).toHaveLength(0)
  })
  it('links children to parents that arrive later', async () => {
    const parent = box({ id: 'p' }), child = box({ id: 'c', parent: 'p' })
    await world.applyEntity(child); await world.applyEntity(parent)
    expect(world.getNode('c')!.parent).toBe(world.getNode('p'))
  })
  it('rejects parent cycles', async () => {
    const a = box({ id: 'a' }), b = box({ id: 'b', parent: 'a' })
    await world.applyEntity(a); await world.applyEntity(b)
    await world.applyEntity({ ...a, parent: 'b' })
    expect(world.getNode('a')!.parent).toBeNull()
    expect(logs.join()).toContain('descendant')
  })
  it('removes descendants', async () => {
    for (const e of [box({ id: 'a' }), box({ id: 'b', parent: 'a' }), box({ id: 'c', parent: 'b' }), box({ id: 'd' })]) await world.applyEntity(e)
    world.removeEntity('a')
    expect([...world.entities.keys()]).toEqual(['d'])
  })
  it('maps nested nodes back to their entity', async () => {
    await world.applyEntity(box({ id: 'a' }))
    expect(world.entityIdOf(world.getNode('a')!)).toBe('a')
    expect(world.entityIdOf(null)).toBeNull()
  })
})

describe('materials', () => {
  it('shares asset materials, updates them on invalidate and frees them with the last user', async () => {
    files.set('m.mat.json', { ...defaultMaterial(), metallic: 0.2 })
    await world.applyEntity(box({ id: 'a' }, 'm.mat.json')); await world.applyEntity(box({ id: 'b' }, 'm.mat.json'))
    const m = material('a')
    expect(material('b')).toBe(m)
    expect(m.metallic).toBe(0.2)
    files.set('m.mat.json', { ...defaultMaterial(), metallic: 0.9 })
    await world.invalidateAsset('m.mat.json')
    expect(material('a').metallic).toBe(0.9)
    world.removeEntity('a')
    expect(world.scene.materials).toContain(m)
    world.removeEntity('b')
    expect(world.scene.materials).not.toContain(m)
  })
  it('ignores a slow asset that has been replaced meanwhile', async () => {
    let release!: () => void
    delay.set('slow.tex.json', new Promise(r => { release = r }))
    files.set('slow.tex.json', { pattern: 'grid', primary: '#ffffff', secondary: '#000000' })
    const e = box({ id: 'a' }, { ...defaultMaterial(), albedoTexture: 'slow.tex.json' })
    const first = world.applyEntity(e)
    e.components.material = defaultMaterial()
    await world.applyEntity(e)
    release(); await first
    expect(material('a').albedoTexture).toBeNull()
  })
  it('logs a missing material and still shows the mesh', async () => {
    await world.applyEntity(box({ id: 'a' }, 'missing.mat.json'))
    expect(logs[0]).toContain('missing.mat.json')
    expect(material('a')).toBeTruthy()
  })
  it('replaces the Babylon material only when the shader changes', async () => {
    files.set('s.pbr.glsl', shader()); files.set('t.pbr.glsl', shader({ surface: 's.alpha = 0.5;' }))
    const e = box({ id: 'a' }, { ...defaultMaterial(), shader: 's.pbr.glsl', shaderParams: { amount: 2 } })
    await world.applyEntity(e)
    const m = material('a')
    ;(e.components.material as MaterialDef).shaderParams = { amount: 3 }
    await world.applyEntity(e)
    expect(material('a')).toBe(m)
    expect(m.needAlphaBlending()).toBe(false)
    ;(e.components.material as MaterialDef).shader = 't.pbr.glsl'
    await world.applyEntity(e)
    expect(material('a')).not.toBe(m)
    expect(material('a').needAlphaBlending()).toBe(true)
    expect(world.scene.materials).not.toContain(m)
  })
})

describe('scenes', () => {
  it('does not leak Babylon objects across loads', async () => {
    const doc = defaultScene()
    doc.entities.push(box({ id: 'a' }), box({ id: 'b', parent: 'a' }, { ...defaultMaterial(), texturePattern: 'grid' }))
    const count = () => { const s = world.scene; return [s.meshes, s.materials, s.lights, s.cameras, s.textures, s.geometries, s.transformNodes].map(l => l.length) }
    await world.load(doc)
    const before = count()
    for (let i = 0; i < 3; i++) await world.load(doc)
    expect(count()).toEqual(before)
  })
  it('gives Babylon the fog colour as chosen, since PBR materials convert it to linear', async () => {
    await world.load({ ...defaultScene(), environment: { fog: { enabled: true, color: '#b4cbdc', density: 0.01 } } } as never)
    const { r, g, b } = world.scene.fogColor
    for (const [got, want] of [[r, 0xb4], [g, 0xcb], [b, 0xdc]] as const) expect(got).toBeCloseTo(want / 255, 2)
  })
  it('fills in missing fields', async () => {
    await world.load({ formatVersion: 1, name: 'x', environment: {}, entities: [{ id: 'a', transform: {}, components: { mesh: { kind: 'primitive', shape: 'box' }, material: {}, light: { kind: 'point' }, camera: { fovDeg: 50 } } }] } as never)
    const a = world.entities.get('a')!, m = material('a')
    expect([world.scene.environmentIntensity, world.scene.fogDensity, a.light!.intensity, a.camera!.minZ, a.node.scaling.x, m.metallic!, m.roughness!, m.alpha].every(Number.isFinite)).toBe(true)
  })
  it('renders through the null engine', async () => {
    await world.load(defaultScene())
    world.scene.activeCamera = [...world.entities.values()].find(e => e.camera)!.camera
    world.tick()
    expect(world.stats().fps).toBeGreaterThanOrEqual(0)
  })
  it('keeps hierarchical camera settings', async () => {
    const e = createEntity({ id: 'cam', components: { camera: { ...defaultCamera(), fovDeg: 90 } } })
    await world.applyEntity(e)
    expect(world.entities.get('cam')!.camera!.fov).toBeCloseTo(Math.PI / 2)
  })
})

describe('surface shader harness', () => {
  it('renames user globals but not struct members', () => {
    const h = compileSurfaceShaderHarness(shader({ surface: 's.albedo *= albedo * wave(time);', uniforms: [{ name: 'albedo', type: 'color', label: '', default: '#ffffff' }] }))
    expect(h.fragment).toContain('s.albedo *= su_albedo * su_wave(su_time);')
    expect(h.fragment).toContain('#line 12 7')
  })
  it('maps driver errors to user lines', () => {
    expect(parseShaderLog("ERROR: 7:14: 'su_foo' : undeclared identifier\nERROR: 0:3: x")).toEqual([{ line: 14, message: "'foo' : undeclared identifier" }, { line: 0, message: 'x' }])
  })
})

function shader(over: Partial<CompiledShader> = {}): CompiledShader {
  return {
    name: 'T', uniforms: [{ name: 'amount', type: 'float', label: '', default: 1 }], textures: [], usesTime: true,
    definitions: 'float wave(float x) { return sin(x); }', vertex: '', surface: 's.emissive += vec3(amount);',
    lines: { definitions: 3, vertex: 1, surface: 12 }, ...over,
  }
}
