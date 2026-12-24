import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { DracoDecoder } from '@babylonjs/core/Meshes/Compression/dracoDecoder'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AssetSource } from '../src/assets'
import { createEntity, defaultSettings } from '../src/defaults'
import { dracoLimits } from '../src/draco'
import * as gltf from '../src/gltf'
import { rejectKtx2 } from '../src/gltf'
import { Input } from '../src/input'
import { ModelLibrary } from '../src/models'
import { World } from '../src/world'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('KTX2 textures', () => {
  const image = { mimeType: 'image/ktx2' }
  it('are refused, however the file refers to them', () => {
    expect(() => rejectKtx2({ extensionsRequired: ['KHR_texture_basisu'] })).toThrow(/KTX2/)
    expect(() => rejectKtx2({ images: [image], textures: [{ extensions: { KHR_texture_basisu: { source: 0 } } }] })).toThrow(/KTX2/)
    expect(() => rejectKtx2({ images: [{ uri: 'a.KTX2' }], textures: [{ source: 0 }] })).toThrow(/KTX2/)
  })
  it('are ignored when the file has a fallback', () => {
    expect(() => rejectKtx2({ images: [image, { mimeType: 'image/png' }], textures: [{ source: 1, extensions: { KHR_texture_basisu: { source: 0 } } }] })).not.toThrow()
    expect(() => rejectKtx2({})).not.toThrow()
  })
})

it('gives up on a Draco worker that never answers', async () => {
  vi.useFakeTimers()
  const decoder = new DracoDecoder({ workerPool: { push() {}, dispose() {} } as never })
  const result = expect(decoder.decodeMeshToMeshDataAsync(new Uint8Array(4), {})).rejects.toThrow(/no progress/)
  await vi.advanceTimersByTimeAsync(dracoLimits.stall)
  await result
})

it('shows a placeholder for a model that cannot be loaded and removes it with the entity', async () => {
  const logs: string[] = []
  const world = await World.create({ engine: new NullEngine(), canvas: {} as HTMLCanvasElement, assets: new AssetSource('http://127.0.0.1:1/'), mode: 'edit', settings: defaultSettings('T'), onLog: (_, m) => logs.push(m) })
  const missing = () => world.scene.meshes.filter(m => m.name === '__missing-model')
  await world.applyEntity(createEntity({ id: 'm', components: { mesh: { kind: 'model', src: 'none.glb' } } }))
  expect(logs.join()).toContain('none.glb')
  expect(missing()).toHaveLength(1)
  expect(world.entityIdOf(missing()[0]!)).toBe('m')
  world.removeEntity('m')
  expect(missing()).toHaveLength(0)
  world.dispose()
})

it('releases held gamepad buttons when the gamepad is unplugged', () => {
  const pad = { index: 0, connected: true, axes: [], buttons: [{ pressed: true }] }
  let pads: unknown[] = [pad]
  vi.stubGlobal('navigator', { getGamepads: () => pads })
  const input = new Input(null)
  const frame = () => { input.beginFrame(); const pressed = input.padPressed(0); input.endFrame(); return pressed }
  expect([frame(), frame()]).toEqual([true, false])
  pads = [null]; frame()
  pads = [pad]
  expect(frame()).toBe(true)
})

describe('model library', () => {
  const setup = () => {
    const made: { disposed: boolean }[] = []
    const load = vi.spyOn(gltf, 'loadModel')
    load.mockImplementation(async () => { const c = { disposed: false, dispose() { c.disposed = true }, instantiateModelsToScene: () => ({ rootNodes: [], dispose() {} }) }; made.push(c); return c as never })
    return { made, load, library: new ModelLibrary({} as never, new AssetSource('x')) }
  }
  it('frees models nobody uses and keeps shared ones', async () => {
    const { made, load, library } = setup()
    const [a, b1, b2] = await Promise.all([library.instantiate('a.glb'), library.instantiate('b.glb'), library.instantiate('b.glb')])
    a!.dispose(); b1!.dispose(); b1!.dispose() // a repeated dispose counts once
    library.releaseUnused(); await Promise.resolve()
    expect(made.map(c => c.disposed)).toEqual([true, false])
    b2!.dispose(); library.releaseUnused(); await Promise.resolve()
    expect(made[1]!.disposed).toBe(true)
    await library.instantiate('a.glb')
    expect(load).toHaveBeenCalledTimes(3)
  })
  it('keeps a changed model until its last clone is gone', async () => {
    const { made, library } = setup()
    const old = await library.instantiate('a.glb')
    library.drop('a.glb'); const fresh = await library.instantiate('a.glb')
    expect(made.map(c => c.disposed)).toEqual([false, false])
    old.dispose(); await Promise.resolve()
    expect(made.map(c => c.disposed)).toEqual([true, false])
    fresh.dispose()
  })
})
