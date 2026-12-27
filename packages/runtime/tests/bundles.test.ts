import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { Scene } from '@babylonjs/core/scene'
import { beforeEach, describe, expect, it } from 'vitest'
import { Bundles, type Bundleable, type Part } from '../src/bundles'
import type { ShadowController } from '../src/shadows'

let scene: Scene, bundles: Bundles, casters: Set<unknown>, shadows: ShadowController
beforeEach(() => {
  scene = new Scene(new NullEngine())
  casters = new Set()
  shadows = { setCaster: (mesh: unknown, casts: boolean) => { if (casts) casters.add(mesh); else casters.delete(mesh) } } as unknown as ShadowController
  bundles = new Bundles(scene, shadows, true)
})

/** A box that stands for a batch with the given copies. */
function batch(color: string, worlds: Matrix[], over: Partial<PBRMaterial> = {}) {
  const mesh = CreateBox('batch', { size: 1 }, scene), material = Object.assign(new PBRMaterial(color, scene), { metallic: 0, roughness: 0.8, ...over })
  material.albedoColor = Color3.FromHexString(color)
  mesh.thinInstanceCount = worlds.length
  casters.add(mesh)
  return { mesh, shared: material, castShadows: true, receiveShadows: true, drawDistance: 0, version: 0, isAtRest: () => true, parts: (): Part[] => worlds.map(world => ({ mesh, world, color: null })) } satisfies Bundleable
}
const at = (x: number, z = 0) => Matrix.Translation(x, 0, z)
async function settle(all: Bundleable[], frames = 400) { for (let i = 0; i < frames; i++) { bundles.update(all, new Vector3()); if (i % 40 === 0) await new Promise(r => setTimeout(r, 1)) } }
const result = () => scene.meshes.filter(m => m.name === '__bundle') as Mesh[]

describe('bundles', () => {
  it('keeps no second copy of the vertices in main memory, and starts again after a lost graphics context', async () => {
    bundles = new Bundles(scene, shadows)
    const all = [batch('#ff0000', [at(5)]), batch('#00ff00', [at(20)])]
    await settle(all)
    const mesh = result()[0]!
    expect(mesh.getVerticesData(VertexBuffer.PositionKind)).toBeNull()
    expect(mesh.getTotalVertices()).toBe(48)
    scene.getEngine().onContextRestoredObservable.notifyObservers(scene.getEngine())
    expect(result()).toHaveLength(0)
    expect(all.map(b => bundles.draws(b))).toEqual([false, false])
    expect(all.every(b => casters.has(b.mesh))).toBe(true)
    await settle(all)
    expect(result()).toHaveLength(1)
    expect(all.map(b => bundles.draws(b))).toEqual([true, true])
  })
  it('copies resting batches of a neighbourhood into one mesh, colours included', async () => {
    const all = [batch('#ff0000', [at(5), at(9)]), batch('#00ff00', [at(20)]), batch('#0000ff', [at(500)])]
    await settle(all)
    expect(result()).toHaveLength(1)
    const mesh = result()[0]!
    expect(mesh.getTotalVertices()).toBe(72)
    expect(all.map(b => bundles.draws(b))).toEqual([true, true, false])
    expect([casters.has(all[0]!.mesh), casters.has(mesh), casters.has(all[2]!.mesh)]).toEqual([false, true, true])
    const colors = [...mesh.getVerticesData(VertexBuffer.ColorKind)!]
    expect([...new Set(Array.from({ length: 72 }, (_, i) => colors.slice(i * 4, i * 4 + 3).map(Math.round).join()))].sort()).toEqual(['0,1,0', '1,0,0'])
    expect(mesh.getBoundingInfo().boundingBox.maximumWorld.x).toBeCloseTo(20.5)
  })
  it('takes over textures of what exists only once, without copying or losing them', async () => {
    const wall = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene), other = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene)
    for (const t of [wall, other]) t.isReady = () => true
    const all = [batch('#ff0000', [at(5)], { albedoTexture: wall }), batch('#00ff00', [at(20)], { albedoTexture: wall }), batch('#00ff00', [at(30)], { albedoTexture: other }), batch('#ffffff', [at(40), at(44)], { albedoTexture: wall })]
    const before = scene.textures.length
    await settle(all)
    expect(all.map(b => bundles.draws(b))).toEqual([true, true, false, false])
    const mesh = result()[0]!
    expect((mesh.material as PBRMaterial).albedoTexture).toBe(wall)
    expect(all[0]!.shared.albedoTexture).toBe(wall)
    expect(scene.textures).toHaveLength(before)
    expect([...mesh.getVerticesData(VertexBuffer.UVKind)!].slice(48)).toEqual([...all[1]!.mesh.getVerticesData(VertexBuffer.UVKind)!])
  })
  it('keeps the outside of mirrored copies outside', async () => {
    await settle([batch('#ff0000', [Matrix.Scaling(-2, 1, 1).multiply(at(3))]), batch('#00ff00', [at(9)])])
    const mesh = result()[0]!, p = mesh.getVerticesData('position')!, n = mesh.getVerticesData('normal')!, idx = mesh.getIndices()!
    const v = (a: ArrayLike<number>, i: number) => new Vector3(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]), signs = new Set<number>()
    for (let i = 0; i < idx.length; i += 3) signs.add(Math.sign(Vector3.Dot(Vector3.Cross(v(p, idx[i + 1]!).subtract(v(p, idx[i]!)), v(p, idx[i + 2]!).subtract(v(p, idx[i]!))), v(n, idx[i]!))))
    expect(signs.size).toBe(1)
  })
  it('gives a batch back as soon as it changes, and dissolves when nothing is left', async () => {
    const all = [batch('#ff0000', [at(5)]), batch('#00ff00', [at(20)])]
    await settle(all)
    bundles.release(all[0]!)
    expect(bundles.draws(all[0]!)).toBe(false)
    expect(casters.has(all[0]!.mesh)).toBe(true)
    expect([...result()[0]!.getIndices()!].filter(i => i).length).toBeLessThanOrEqual(36)
    bundles.release(all[1]!, true)
    expect(result()).toHaveLength(0)
  })
  it('notices when a script changes a material, and leaves special ones alone', async () => {
    const all = [batch('#ff0000', [at(5)]), batch('#00ff00', [at(20)]), batch('#00ff00', [at(20)], { alpha: 0.5 }), batch('#00ff00', [at(20)], { roughness: 0.2 })]
    await settle(all)
    expect(all.map(b => bundles.draws(b))).toEqual([true, true, false, false])
    all[0]!.shared.emissiveColor = new Color3(1, 0, 0)
    await settle(all, 12)
    expect(all.map(b => bundles.draws(b))).toEqual([false, true, false, false])
  })

  it('merges nothing while things are being created and everything in a few frames at the end of loading', async () => {
    const all = Array.from({ length: 40 }, (_, i) => batch('#ff0000', [at(i)]))
    bundles.pace = 'wait'
    await settle(all)
    expect(result()).toHaveLength(0)
    bundles.pace = 'hurry'
    bundles.update(all, new Vector3())
    expect(bundles.busy).toBe(true)
    for (let i = 0; i < 60 && bundles.busy; i++) { bundles.update(all, new Vector3()); await new Promise(r => setTimeout(r, 1)) }
    expect(bundles.busy).toBe(false)
    expect(all.every(b => bundles.draws(b))).toBe(true)
  })
  it('does not wait for a few that never come to rest', async () => {
    const all = Array.from({ length: 5 }, (_, i) => batch('#ff0000', [at(i)]))
    bundles.pace = 'hurry'
    for (let i = 0; i < 20; i++) { for (const b of all) b.version++; bundles.update(all, new Vector3()) }
    expect(bundles.busy).toBe(false)
  })
})
