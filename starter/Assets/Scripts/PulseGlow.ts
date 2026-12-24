import { Color3, type PBRMaterial } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'

/** Pulses the emissive colour of the object's PBR material. */
export default class PulseGlow extends Behaviour {
  /** @color */
  color = '#38bdf8'
  /** @range 0 12 0.1 */
  speed = 3
  /** @range 0 4 0.05 */
  minGlow = 0.15
  /** @range 0 4 0.05 */
  maxGlow = 0.9

  private material: PBRMaterial | null = null
  private glow = new Color3()
  private elapsed = 0

  onStart() {
    const source = this.entity.meshes[0]?.material as PBRMaterial | null | undefined
    if (!source?.emissiveColor) {
      this.warn('PulseGlow needs a mesh with a PBR material')
      return
    }
    this.material = source
    this.glow = Color3.FromHexString(this.color).toLinearSpace()
  }

  onUpdate(dt: number) {
    if (!this.material) return
    this.elapsed += dt * this.speed
    const wave = 0.5 + 0.5 * Math.sin(this.elapsed)
    this.glow.scaleToRef(this.minGlow + (this.maxGlow - this.minGlow) * wave, this.material.emissiveColor)
  }
}
