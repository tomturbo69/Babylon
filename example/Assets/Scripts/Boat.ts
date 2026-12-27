import { Quaternion, Vector3 } from '@babylonjs/core'
import { SEA } from './lib/layout'
import { G } from './lib/state'
import { clamp, damp, turn } from './lib/util'
import Vehicle from './Vehicle'

const v = new Vector3(), w = new Vector3(), f = new Vector3(), right = new Vector3(), at = new Vector3(), wanted = new Quaternion(), error = new Quaternion()

/** Floats at the height of the sea and planes when it goes fast. */
export default class Boat extends Vehicle {
  private wheel = 0
  protected override get upright(): boolean { return false }

  override onFixedUpdate(dt: number) {
    if (this.puppet) { this.glideOn(dt); this.grounded = 0; return }
    const { body, spec } = this, q = this.node.rotationQuaternion
    if (!body || !q) return
    const live = this.driver !== 'none' && !this.wrecked, t = this.time.elapsed, p = this.node.position
    turn(q, 0, 0, 1, f); turn(q, 1, 0, 0, right)
    body.getLinearVelocityToRef(v)
    // Along the water, not along the raised nose, or a little speed would be lost at every step.
    const flat = Math.hypot(f.x, f.z) || 1, side = Math.hypot(right.x, right.z) || 1
    const along = (v.x * f.x + v.z * f.z) / flat, across = (v.x * right.x + v.z * right.z) / side, fast = clamp(Math.abs(along) / spec.top, 0, 1)
    this.speed = along
    this.grounded = 0
    const wave = Math.sin(t * 0.9 + p.x * 0.09) * 0.1 + Math.sin(t * 1.4 + p.z * 0.13) * 0.07, level = SEA - 0.12 + wave * (1 + fast) + fast * 0.28 - (this.wrecked ? 1.6 : 0)
    body.setGravityFactor(0)
    const push = live ? this.throttle * (this.throttle < 0 ? 0.4 : 1) * spec.power * clamp(1.1 - fast ** 2 * 1.1, 0, 1) : 0
    const drag = 0.1 + fast * 0.04
    const next = along + (push - along * drag) * dt, slip = across * Math.exp(-2.2 * dt)
    v.set(f.x / flat * next + right.x / side * slip, damp(v.y, clamp((level - p.y) * 5, -4, 4), 6, dt), f.z / flat * next + right.z / side * slip)
    body.setLinearVelocity(v)
    this.wheel = damp(this.wheel, live ? this.steer : 0, 4, dt)
    const yaw = Math.atan2(f.x, f.z), turnRate = this.wheel * clamp(along / 9, -1, 1) * (1.05 - fast * 0.35)
    Quaternion.RotationYawPitchRollToRef(yaw, -(push / spec.power * 0.1 + fast * 0.05 + Math.sin(t * 1.1 + p.z * 0.1) * 0.022 * (1 + fast)), -this.wheel * fast * 0.42 + Math.sin(t * 0.8 + p.x * 0.1) * 0.03, wanted)
    wanted.multiplyToRef(Quaternion.InverseToRef(q, error), error)
    if (error.w < 0) error.scaleInPlace(-1)
    body.getAngularVelocityToRef(w)
    const k = 1 - Math.exp(-6 * dt)
    w.set(w.x + (error.x * 7 - w.x) * k, turnRate, w.z + (error.z * 7 - w.z) * k)
    body.setAngularVelocity(w)
  }
  override onUpdate(dt: number) {
    super.onUpdate(dt)
    if (dt <= 0 || Math.abs(this.speed) < 5 || !G.effects) return
    // Bow wave and wake.
    const n = Math.abs(this.speed) > 18 ? 2 : 1
    for (const s of [-1, 1]) G.effects.puff('spray', this.local(s * 0.9, 0.1, 1.5, at), n, 0.25, 0.5 + Math.abs(this.speed) / 30)
    G.effects.puff('spray', this.local(0, 0, -4.8, at), n, 0.5, 0.5 + Math.abs(this.speed) / 24)
  }
}
