import { Space, Vector3 } from '@babylonjs/core'
import { Behaviour, type Entity } from '@studio/runtime'
import { emit } from './events'

/** Collectible. Needs a physics body marked as trigger. */
export default class Pickup extends Behaviour {
  /** Score awarded when collected. @range 1 100 1 */
  value = 1
  /** Turn rate in radians per second. @range 0 10 0.1 */
  spinSpeed = 2.5
  /** Only entities with this tag can collect it. */
  collectorTag = 'player'

  private collected = false

  onUpdate(dt: number) {
    this.node.rotate(Vector3.UpReadOnly, dt * this.spinSpeed, Space.WORLD)
  }

  onTriggerEnter(other: Entity) {
    if (this.collected || !other.hasTag(this.collectorTag)) return
    this.collected = true
    emit('pickup', { value: this.value })
    this.destroy()
  }
}
