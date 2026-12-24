import { Vector3 } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { emit } from './events'

/** Rolling-ball player. WASD, arrows or left stick to roll, Space or pad A to jump. Needs a dynamic sphere body. */
export default class PlayerController extends Behaviour {
  /** Push force in newtons. @range 1 60 0.5 */
  force = 14
  /** @range 1 30 0.5 */
  maxSpeed = 9
  /** Upward speed of a jump in m/s. @range 0 15 0.1 */
  jumpSpeed = 5.5
  /** Falling below this height respawns the player. */
  killHeight = -10

  private spawn = new Vector3()
  private velocity = new Vector3()
  private forward = new Vector3()
  private push = new Vector3()
  private jumpQueued = 0

  onStart() {
    this.spawn.copyFrom(this.node.position)
    if (!this.body) this.warn('PlayerController needs a dynamic physics body')
  }

  onUpdate(dt: number) {
    // Remember the press briefly, so it works just before landing and is never lost between physics steps.
    this.jumpQueued = this.input.pressed('Space') || this.input.padPressed(0) ? 0.12 : Math.max(0, this.jumpQueued - dt)
    if (this.node.position.y < this.killHeight) this.respawn()
  }

  onFixedUpdate() {
    const { body } = this
    const camera = this.scene.activeCamera
    if (!body || !camera) return
    body.getLinearVelocityToRef(this.velocity)

    // Steer relative to where the camera looks, flattened onto the ground.
    camera.getDirectionToRef(Vector3.Forward(), this.forward)
    this.forward.y = 0
    this.forward.normalize()
    const x = this.input.axis('horizontal')
    const z = this.input.axis('vertical')
    this.push.set(this.forward.z * x + this.forward.x * z, 0, -this.forward.x * x + this.forward.z * z)
    if (this.push.lengthSquared() > 1) this.push.normalize()
    // Above top speed only allow pushes that slow down or turn.
    const tooFast = Math.hypot(this.velocity.x, this.velocity.z) > this.maxSpeed && Vector3.Dot(this.velocity, this.push) > 0
    if (!tooFast && this.push.lengthSquared() > 0) body.applyForce(this.push.scaleInPlace(this.force), this.node.absolutePosition)

    if (this.jumpQueued > 0 && this.grounded()) {
      this.jumpQueued = 0
      this.velocity.y = this.jumpSpeed
      body.setLinearVelocity(this.velocity)
    }
  }

  /** Casts down from the centre: rays do not hit a convex body they start in, so this only finds what is below. */
  private grounded(): boolean {
    const from = this.node.absolutePosition
    const to = from.clone()
    to.y -= this.node.scaling.y * 0.5 + 0.12
    const hit = this.raycast(from, to)
    return hit !== null && hit.entity !== this.entity
  }

  private respawn() {
    this.node.position.copyFrom(this.spawn)
    this.body?.setLinearVelocity(Vector3.Zero())
    this.body?.setAngularVelocity(Vector3.Zero())
    emit('playerFell', undefined)
  }
}
