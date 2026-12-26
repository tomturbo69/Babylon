import type { AssetContainer, InstantiatedEntries } from '@babylonjs/core/assetContainer'
import type { Scene } from '@babylonjs/core/scene'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import type { AssetSource } from './assets'
import { speedUpCloning } from './cloning'
import type { DetailLibrary } from './details'

interface Entry { container: Promise<AssetContainer>; users: number; dropped: boolean }

/** Loads each model once; entities get clones that share geometry and materials. */
export class ModelLibrary {
  private readonly entries = new Map<string, Entry>()
  private missing: PBRMaterial | null = null
  private disposed = false
  constructor(private readonly scene: Scene, private readonly assets: AssetSource, private readonly details?: DetailLibrary) { speedUpCloning() }

  private entry(path: string): Entry {
    const known = this.entries.get(path)
    if (known) return known
    const container = (async () => {
      const gltf = await import('./gltf')
      const model = await gltf.loadModel(this.assets.url(path), path.toLowerCase().endsWith('.gltf') ? '.gltf' : '.glb', this.scene)
      this.details?.dress(model.materials, path)
      return model
    })()
    const entry: Entry = { container, users: 0, dropped: false }
    this.entries.set(path, entry)
    container.catch(() => { if (this.entries.get(path) === entry) this.entries.delete(path) })
    return entry
  }
  /** Dispose the result to give the model back. */
  async instantiate(path: string): Promise<InstantiatedEntries> {
    const entry = this.entry(path)
    entry.users++
    let released = false
    const release = () => { if (!released) { released = true; entry.users--; this.freeIfDropped(entry) } }
    try {
      const container = await entry.container
      if (this.disposed) throw new Error('disposed')
      const model = container.instantiateModelsToScene(name => name, false, { doNotInstantiate: true })
      const dispose = model.dispose.bind(model)
      model.dispose = () => { if (!released) { dispose(); release() } }
      return model
    } catch (e) { release(); throw e }
  }
  /** A bright 1 m box that stands in for a model that could not be loaded. */
  placeholder(): InstantiatedEntries {
    if (!this.missing) {
      this.missing = new PBRMaterial('__missing-model', this.scene)
      this.missing.unlit = true
      this.missing.albedoColor = new Color3(1, 0, 1)
    }
    const box = CreateBox('__missing-model', { size: 1 }, this.scene)
    box.material = this.missing
    return { rootNodes: [box], skeletons: [], animationGroups: [], dispose: () => box.dispose() } as unknown as InstantiatedEntries
  }
  /** Forgets a changed file. Its data stays until the last clone made from it is gone. */
  drop(path: string): void {
    const entry = this.entries.get(path)
    if (!entry) return
    this.entries.delete(path)
    entry.dropped = true
    this.freeIfDropped(entry)
  }
  /** Frees every model without clones. Call after a scene has loaded, so models used by both scenes are kept. */
  releaseUnused(): void { for (const [path, entry] of [...this.entries]) if (entry.users === 0) this.drop(path) }
  private freeIfDropped(entry: Entry): void {
    if (entry.dropped && entry.users === 0) entry.container.then(c => c.dispose(), () => {})
  }
  dispose(): void {
    this.disposed = true
    for (const entry of this.entries.values()) entry.container.then(c => c.dispose(), () => {})
    this.entries.clear()
    this.missing?.dispose()
  }
}
