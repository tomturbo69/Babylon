import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import { HDRCubeTexture } from '@babylonjs/core/Materials/Textures/hdrCubeTexture'
import { Matrix } from '@babylonjs/core/Maths/math.vector'
import { Scene } from '@babylonjs/core/scene'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssetSource } from '../src/assets'
import { defaultEnvironment } from '../src/defaults'
import { EnvironmentController } from '../src/environment'

let scene: Scene
let environment: EnvironmentController
let loaded: { path: string; texture: BaseTexture; disposed: number }[]

/** A stand-in: the null engine cannot decode panoramas. */
function photo(turned: boolean): BaseTexture {
  const texture = new BaseTexture(scene)
  Object.setPrototypeOf(texture, HDRCubeTexture.prototype)
  texture.getReflectionTextureMatrix = () => turned ? Matrix.RotationY(1) : Matrix.Identity()
  return texture
}
const use = (iblTexture: string) => environment.apply({ ...defaultEnvironment(), skybox: false, iblTexture })
const of = (path: string) => loaded.filter(l => l.path === path)

beforeEach(() => {
  loaded = []
  scene = new Scene(new NullEngine())
  environment = new EnvironmentController(scene, new AssetSource('http://x'), true, () => {})
  vi.spyOn(environment as unknown as { load(path: string): Promise<BaseTexture> }, 'load').mockImplementation(async path => {
    const entry = { path, texture: photo(path !== 'straight.hdr'), disposed: 0 }
    entry.texture.dispose = () => { entry.disposed++ }
    loaded.push(entry)
    return entry.texture
  })
})
afterEach(() => { scene.dispose(); scene.getEngine().dispose() })

describe('prepared environments', () => {
  it('are loaded once and survive being replaced', async () => {
    await use('day.hdr')
    await Promise.all([environment.prepare('day.hdr'), environment.prepare('rain.hdr')])
    for (const path of ['rain.hdr', 'day.hdr', 'rain.hdr']) await use(path)
    expect(scene.environmentTexture).toBe(of('rain.hdr')[0]!.texture)
    expect(loaded.map(l => [l.path, l.disposed])).toEqual([['day.hdr', 0], ['rain.hdr', 0]])
  })
  it('go with the scene, each exactly once', async () => {
    await use('day.hdr')
    await Promise.all([environment.prepare('day.hdr'), environment.prepare('rain.hdr')])
    environment.dispose()
    await Promise.resolve()
    expect(loaded.map(l => l.disposed)).toEqual([1, 1])
  })
  it('are loaded again after the graphics context was lost, and the old ones freed', async () => {
    await use('day.hdr')
    await Promise.all([environment.prepare('day.hdr'), environment.prepare('rain.hdr')])
    scene.getEngine().onContextRestoredObservable.notifyObservers(scene.getEngine())
    await new Promise(r => setTimeout(r))
    expect([of('day.hdr'), of('rain.hdr')].map(l => l.map(e => e.disposed))).toEqual([[1, 0], [1, 0]])
    expect(scene.environmentTexture).toBe(of('day.hdr')[1]!.texture)
  })
  it('take over without materials being examined, unless shaders could tell the difference', async () => {
    const dirty = vi.spyOn(scene, 'markAllMaterialsAsDirty')
    await use('day.hdr')
    const blocked: boolean[] = []
    dirty.mockImplementation(() => { blocked.push((scene as unknown as { _blockMaterialDirtyMechanism: boolean })._blockMaterialDirtyMechanism) })
    await use('rain.hdr')
    await use('straight.hdr')
    expect(blocked).toEqual([true, false])
    expect((scene as unknown as { _blockMaterialDirtyMechanism: boolean })._blockMaterialDirtyMechanism).toBe(false)
  })
  it('are freed when they are replaced and nobody prepared them', async () => {
    await use('day.hdr'); await use('rain.hdr')
    expect(loaded.map(l => l.disposed)).toEqual([1, 0])
  })
})
