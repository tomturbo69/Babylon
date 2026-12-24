import { Scalar, Vector3 } from '@babylonjs/core'
import { Behaviour, type Entity } from '@studio/runtime'

/** Smooth third-person camera. Drag with the mouse to orbit, wheel to zoom. */
export default class FollowCamera extends Behaviour {
  /** Name of the entity to follow. */
  targetName = 'Player'
  /** @range 2 30 0.5 */
  distance = 9
  /** Height of the look-at point above the target. @range 0 5 0.1 */
  lookHeight = 0.8
  /** Higher follows more tightly. @range 1 30 0.5 */
  sharpness = 8
  /** @range 0.05 1 0.05 */
  mouseSensitivity = 0.3

  private target: Entity | null = null
  private yaw = 0
  private pitch = 0.42
  private focus = new Vector3()
  private look = new Vector3()

  onStart() {
    this.target = this.find(this.targetName)
    if (!this.target) {
      this.warn(`No entity named "${this.targetName}" to follow`)
      return
    }
    this.focus.copyFrom(this.target.node.absolutePosition)
  }

  onLateUpdate(dt: number) {
    if (!this.target || this.target.destroyed) return
    const { input } = this
    if (input.mouseDown('left') || input.mouseDown('right')) {
      this.yaw += input.mouseDelta.x * this.mouseSensitivity * 0.01
      this.pitch += input.mouseDelta.y * this.mouseSensitivity * 0.01
    }
    this.yaw += input.padAxis(2) * dt * 2.5
    this.pitch = Scalar.Clamp(this.pitch + input.padAxis(3) * dt * 1.5, 0.08, 1.35)
    this.distance = Scalar.Clamp(this.distance * (1 + input.wheel * 0.001), 3, 25)

    // Exponential smoothing gives the same motion at any frame rate.
    Vector3.LerpToRef(this.focus, this.target.node.absolutePosition, 1 - Math.exp(-this.sharpness * dt), this.focus)
    this.look.copyFrom(this.focus)
    this.look.y += this.lookHeight
    const flat = Math.cos(this.pitch) * this.distance
    this.node.position.set(
      this.look.x - Math.sin(this.yaw) * flat,
      this.look.y + Math.sin(this.pitch) * this.distance,
      this.look.z - Math.cos(this.yaw) * flat,
    )
    this.node.lookAt(this.look)
  }
}
