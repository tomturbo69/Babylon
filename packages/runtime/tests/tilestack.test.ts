import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { Scene } from '@babylonjs/core/scene'
import { afterEach, describe, expect, it } from 'vitest'
import { AssetSource } from '../src/assets'
import { completeLayer, completeMaterial, defaultLayer, defaultMaterial, MAX_LAYERS } from '../src/defaults'
import { MaterialLibrary } from '../src/materials'
import { stackKey } from '../src/tilestack'

let engine: NullEngine | null = null
afterEach(() => { engine?.dispose(); engine = null })
const plugins = (m: unknown): string[] => ((m as { pluginManager?: { _plugins: { getClassName(): string }[] } }).pluginManager?._plugins ?? []).map(p => p.getClassName())

describe('tiling stackable material', () => {
  it('fills what a layer in a file leaves out', () => {
    expect(completeLayer({ albedo: 'a.jpg', size: 2 })).toEqual({ ...defaultLayer(), albedo: 'a.jpg', size: 2 })
  })
  it('loads pictures again only when a map or the number of layers changes', () => {
    const one = [{ albedo: 'a.jpg' }]
    expect(stackKey([{ albedo: 'a.jpg', size: 9, opacity: 0.2 }])).toBe(stackKey(one))
    expect(stackKey([{ albedo: 'b.jpg' }])).not.toBe(stackKey(one))
    expect(stackKey([...one, { albedo: '' }])).not.toBe(stackKey(one))
    expect(stackKey(Array(MAX_LAYERS + 2).fill(one[0]))).toBe(stackKey(Array(MAX_LAYERS).fill(one[0])))
  })
  it('turns a material into a stack and back', async () => {
    engine = new NullEngine()
    const library = new MaterialLibrary(new Scene(engine), new AssetSource('/game/'), () => {}, () => 0)
    const material = library.createInline('ground', defaultMaterial())
    await material.ready
    await material.apply(completeMaterial({ layers: [defaultLayer()] }))
    expect(plugins(material.pbr)).toContain('StudioTileStackPlugin')
    await material.apply(defaultMaterial())
    expect(plugins(material.pbr)).not.toContain('StudioTileStackPlugin')
  })
})
