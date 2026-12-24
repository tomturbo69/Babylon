import { Vector3 } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'

/** Sweeps a directional light across the sky and varies its intensity. */
export default class SunCycle extends Behaviour {
  /** @range 0 3 0.01 */
  speed = 0.45
  /** @range 0 20 0.1 */
  minIntensity = 1.4
  /** @range 0 20 0.1 */
  maxIntensity = 3.2

  private angle = 0
  private direction = new Vector3()

  onUpdate(dt: number) {
    this.angle += dt * this.speed
    const height = Math.abs(Math.sin(this.angle))
    this.direction.set(Math.cos(this.angle) * 0.75, -Math.max(0.25, height), Math.sin(this.angle) * 0.65)
    // The light shines along the entity's forward axis.
    this.node.setDirection(this.direction.normalize())
    if (this.light) this.light.intensity = this.minIntensity + (this.maxIntensity - this.minIntensity) * height
  }
}
