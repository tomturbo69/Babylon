import { Color3, PointLight, Vector3, type AbstractMesh, type Scene } from '@babylonjs/core'
import { BLOCKS, CURB, FLOODS, PIER_LAMPS, blockCenter } from './layout'

/** Streets, houses and the airfield work out the light of all lamps in their shaders. Meshes on this layer get it from the light below. */
const LAYER = 0x10000000
export function lampLit(meshes: readonly AbstractMesh[]): void { for (const m of meshes) m.layerMask |= LAYER }

interface Lamp { x: number; y: number; z: number; flood: boolean; /** To the player. */ far: number }
const CORNERS = [38.4, -38.4].flatMap(a => [20, -20].flatMap(b => [[a, b], [b, a]] as const))
const SODIUM = new Color3(1, 0.56, 0.235), FLOOD = new Color3(0.86, 1, 0.9)
const lamp = (): Lamp => ({ x: 0, y: 0, z: 0, flood: false, far: Infinity })

/** Two real lights in the two lamps nearest to the player. Each is dark at the moment it moves on to another lamp. */
export class LampLight {
  private readonly lights: PointLight[]
  /** Sorted by distance. The last one only tells when it will take over. */
  private readonly nearest = [lamp(), lamp(), lamp()]
  constructor(scene: Scene) {
    this.lights = ['lamp', 'lamp 2'].map(name => {
      const light = new PointLight(name, Vector3.Zero(), scene)
      light.includeOnlyWithLayerMask = LAYER
      light.intensity = 0
      return light
    })
  }
  private consider(at: Vector3, x: number, y: number, z: number, flood: boolean): void {
    // Floodlights reach further, so they count as nearer.
    const far = Math.hypot(x - at.x, z - at.z) * (flood ? 0.5 : 1), list = this.nearest, k = list.findIndex(l => far < l.far)
    if (k < 0) return
    const spare = list.pop()!
    spare.x = x; spare.y = y; spare.z = z; spare.flood = flood; spare.far = far
    list.splice(k, 0, spare)
  }
  update(at: Vector3, night: number): void {
    for (const l of this.nearest) l.far = Infinity
    if (night > 0) {
      const i = Math.round((at.x - blockCenter(0)) / 90), j = Math.round((at.z - blockCenter(0)) / 90)
      for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) {
        if (a < 0 || b < 0 || a >= BLOCKS || b >= BLOCKS) continue
        for (const [x, z] of CORNERS) this.consider(at, blockCenter(a) + x, CURB + 6.1, blockCenter(b) + z, false)
      }
      for (const [x, z] of FLOODS) this.consider(at, x, 13.6, z, true)
      for (const [x, z] of PIER_LAMPS) this.consider(at, x, 6.1, z, false)
    }
    const limit = Math.min(60, this.nearest[2]!.far)
    this.lights.forEach((light, k) => {
      const { x, y, z, flood, far } = this.nearest[k]!
      light.intensity = far < limit ? night * (flood ? 950 : 150) * Math.min(1, (limit - far) / 4) : 0
      if (!light.intensity) return
      light.position.set(x, y, z)
      light.diffuse = light.specular = flood ? FLOOD : SODIUM
      light.range = flood ? 90 : 30
    })
  }
}
