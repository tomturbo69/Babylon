import { Space, Vector3 } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'

/** Rotates an object and bobs it up and down. */
export default class SpinFloat extends Behaviour {
  /** Turn rate in radians per second. @range -6 6 0.1 */
  spinSpeed = 1.1
  /** Bob distance in metres. @range 0 2 0.01 */
  floatHeight = 0.25
  /** @range 0 10 0.1 */
  floatSpeed = 2.2

  private baseY = 0
  private elapsed = 0

  onStart() {
    this.baseY = this.node.position.y
  }

  onUpdate(dt: number) {
    this.elapsed += dt
    this.node.rotate(Vector3.UpReadOnly, dt * this.spinSpeed, Space.WORLD)
    this.node.position.y = this.baseY + Math.sin(this.elapsed * this.floatSpeed) * this.floatHeight
  }
}
