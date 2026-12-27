import { Quaternion, Vector3 } from '@babylonjs/core'
import type { TransformNode } from '@babylonjs/core'
import type { CollisionInfo, Entity, Input } from '@studio/runtime'
import { Sound, type Loop } from './lib/sound'
import type { CarState } from './lib/links'
import { G, type Attacker } from './lib/state'
import { angleDelta, cast, clamp, damp, rand, turn } from './lib/util'
import Vehicle from './Vehicle'

const v = new Vector3(), w = new Vector3(), f = new Vector3(), up = new Vector3(), goal = new Vector3(), a = new Vector3(), dir = new Vector3(), gun = new Vector3()
const wanted = new Quaternion(), error = new Quaternion()

/** Helicopters and aeroplanes. Both turn towards where the pilot looks, so the mouse is the stick. */
export default class Aircraft extends Vehicle {
  /** -1 to 1, helicopters only. */
  climb = 0
  /** Direction to turn to, in radians. */
  heading = 0
  pitchTo = 0
  /** 0 = engine off, 1 = full revolutions. */
  revs = 0
  airborne = false

  private rotors: TransformNode[] = []
  private props: TransformNode[] = []
  private tail: TransformNode | null = null
  private shotWait = 0
  private rocketWait = 0
  private side = 1
  private hum: Loop | null = null

  override onStart() {
    super.onStart()
    const nodes = this.node.getChildTransformNodes(false), named = (n: string) => nodes.find(x => x.name === n)
    this.rotors = [named('Rotor')].flatMap(n => n ?? [])
    this.props = ['Prop', 'Prop2'].flatMap(n => named(n) ?? [])
    this.tail = named('TailRotor') ?? null
    for (const n of [...this.rotors, ...this.props, this.tail]) if (n) n.rotationQuaternion = null
  }
  override onDestroy() { super.onDestroy(); this.hum?.stop() }
  private get heli(): boolean { return this.spec.mode === 'heli' }

  /** Levels out, or a dive would go on until the ground ends it. */
  override release() { super.release(); this.climb = 0; this.pitchTo = 0; this.heading = this.yaw; this.handbrake = !this.heli && !this.airborne }
  override control(input: Input, dt: number) {
    super.control(input, dt)
    this.handbrake = !this.heli && input.isDown('Space')
    this.climb = (input.isDown('Space') || input.padDown(0) ? 1 : 0) - (input.isDown('ShiftLeft') || input.isDown('ControlLeft') || input.padDown(1) ? 1 : 0)
    if (G.camera) { this.heading = G.camera.yaw; this.pitchTo = G.camera.pitch + 0.16 }
    if (!this.spec.armed) return
    if (input.mouseDown() || input.padDown(5)) this.shoot('player', G.camera?.target(goal, { body: this.body, car: this, person: G.player }) ?? null)
    if (input.mouseDown('right') || input.padDown(4)) this.launch('player')
  }
  private nose(): Vector3 { return turn(this.node.rotationQuaternion!, 0, 0, 1, dir) }
  /** Fixed machine gun under the nose. */
  shoot(by: Attacker, target: Vector3 | null, wide = 0.012) {
    if (this.shotWait > 0) return
    this.shotWait = by === 'player' ? 0.07 : 0.13
    this.side = -this.side
    this.local(this.side * 0.5, 0.6, 2.4, gun)
    if (target) target.subtractToRef(gun, dir).normalize(); else this.nose()
    // It only swings a little.
    turn(this.node.rotationQuaternion!, 0, 0, 1, f)
    if (by === 'player' && Vector3.Dot(dir, f) < 0.5) dir.copyFrom(f)
    dir.addInPlaceFromFloats(rand(-wide, wide), rand(-wide, wide), rand(-wide, wide)).normalize()
    G.effects?.flash(gun)
    G.effects?.bullet(gun, gun, dir.clone(), 320, by === 'player' ? 30 : 9, by, { body: this.body, car: this })
    Sound.shot('rifle', 0.4 * this.nearness(170))
  }
  private launch(by: Attacker) {
    if (this.rocketWait > 0) return
    this.rocketWait = 0.8
    this.side = -this.side
    this.local(this.side * 1.2, 0.7, 1.8, gun)
    const target = G.camera?.target(goal, { body: this.body, car: this, person: G.player })
    if (target) target.subtractToRef(gun, dir).normalize(); else this.nose()
    G.effects?.rocket(gun, dir.clone(), by, this.body, 95)
    Sound.shot('launcher', 0.5)
  }

  protected override get upright(): boolean { return !this.airborne }

  override describe(s: CarState) { super.describe(s); s.extra = this.revs * 3 }
  override onFixedUpdate(dt: number) {
    if (this.puppet) { this.revs = clamp(this.puppet.state.extra / 3, 0, 1); this.airborne = !this.grounded; this.glideOn(dt); return }
    const { body } = this, q = this.node.rotationQuaternion
    if (!body || !q) return
    const on = this.driver !== 'none' && !this.wrecked
    this.revs = clamp(this.revs + dt * (on ? 0.45 : -0.25), 0, 1)
    if (this.heli) this.hover(dt, on, q); else this.fly(dt, on, q)
  }
  /** Turns the body towards `wanted`. */
  private turnTo(rate: number, share: number, dt: number) {
    const q = this.node.rotationQuaternion!
    wanted.multiplyToRef(Quaternion.InverseToRef(q, error), error)
    if (error.w < 0) error.scaleInPlace(-1)
    this.body!.getAngularVelocityToRef(w)
    const k = 1 - Math.exp(-7 * share * dt), s = 2 * rate
    w.set(w.x + (error.x * s - w.x) * k, w.y + (error.y * s - w.y) * k, w.z + (error.z * s - w.z) * k)
    this.body!.setAngularVelocity(w)
  }
  private hover(dt: number, on: boolean, q: Quaternion) {
    const body = this.body!
    body.getLinearVelocityToRef(v)
    const p = this.node.position, hit = cast(this.scene, a.set(p.x, p.y + 0.5, p.z), goal.set(p.x, p.y - 0.35, p.z), body), ground = !!hit
    this.grounded = ground ? 4 : 0
    const lift = on ? clamp((this.revs - 0.55) / 0.35, 0, 1) : this.revs * 0.4
    const flying = on && lift > 0.6 && (!ground || this.climb > 0)
    this.airborne = !ground
    body.setGravityFactor(flying ? 0 : 1 - lift * 0.75)
    turn(q, 0, 0, 1, f)
    this.speed = v.x * f.x + v.y * f.y + v.z * f.z
    if (!flying) { if (ground) { v.x *= 0.9; v.z *= 0.9; body.setLinearVelocity(v) } return }
    const yaw = Math.atan2(f.x, f.z), s = Math.sin(yaw), c = Math.cos(yaw), top = this.spec.top
    // Low over a roof it does not matter; high up the air gets too thin.
    const rise = this.climb * 11 - Math.max(0, p.y - 1300) * 0.4
    goal.set((s * this.throttle * top) + c * this.steer * 16, rise, (c * this.throttle * top) - s * this.steer * 16)
    const k = 1 - Math.exp(-0.75 * dt), ky = 1 - Math.exp(-2.4 * dt)
    v.set(v.x + (goal.x - v.x) * k, v.y + (goal.y - v.y) * ky, v.z + (goal.z - v.z) * k)
    body.setLinearVelocity(v)
    const ahead = (v.x * s + v.z * c) / top, across = (v.x * c - v.z * s) / 16
    const spin = clamp(angleDelta(yaw, this.heading), -0.6, 0.6)
    Quaternion.RotationYawPitchRollToRef(yaw + spin, clamp(this.throttle * 0.2 + ahead * 0.14, -0.3, 0.34), clamp(-across * 0.16 - this.steer * 0.12 - spin * 0.35 * Math.abs(ahead), -0.5, 0.5), wanted)
    this.turnTo(2.6, 1, dt)
  }
  private fly(dt: number, on: boolean, q: Quaternion) {
    const body = this.body!, mass = this.mass
    super.onFixedUpdate(dt)
    body.getLinearVelocityToRef(v)
    turn(q, 0, 0, 1, f); turn(q, 0, 1, 0, up)
    const takeOff = this.spec.top * 0.42, share = clamp((this.speed / takeOff) ** 2, 0, 1)
    this.airborne = this.grounded === 0
    if (on && this.airborne) {
      // Without wheels on the ground the propeller has to do the work; W is full power, S is idle.
      const push = this.spec.power * (0.55 + 0.45 * this.throttle) * clamp(1.1 - (this.speed / this.spec.top) ** 2 * 1.1, 0, 1)
      v.addInPlaceFromFloats(f.x * push * dt, f.y * push * dt, f.z * push * dt)
    }
    if (share > 0.2) {
      v.y += 9.81 * share * dt
      // Climbing costs speed and diving gives it back.
      const slope = -9.81 * 0.75 * f.y * share * dt
      v.addInPlaceFromFloats(f.x * slope, f.y * slope, f.z * slope)
      // Air flows along the body.
      const along = Vector3.Dot(v, f), k = 1 - Math.exp(-2.6 * share * dt)
      v.set(v.x + (f.x * along - v.x) * k, v.y + (f.y * along - v.y) * k, v.z + (f.z * along - v.z) * k)
    }
    body.setLinearVelocity(v)
    if (!on || share < 0.55) return
    const yaw = Math.atan2(f.x, f.z), bend = clamp(angleDelta(yaw, this.heading) + this.steer * 0.7, -1.2, 1.2)
    let pitch = clamp(this.pitchTo, -0.9, 0.6)
    if (this.node.position.y > 1500) pitch = Math.min(pitch, -0.05)
    if (share < 0.95) pitch = Math.min(pitch, -0.12 + share * 0.2)
    if (!this.airborne) { if (pitch < 0.03 || share < 0.95) return; pitch = Math.max(pitch, 0.16) }
    Quaternion.RotationYawPitchRollToRef(yaw + bend * 0.5, -pitch, this.airborne ? -bend * 0.95 : 0, wanted)
    this.turnTo(2.2, share * 0.6, dt)
    void mass; void up
  }

  override onUpdate(dt: number) {
    super.onUpdate(dt)
    if (dt <= 0) return
    this.shotWait -= dt
    this.rocketWait -= dt
    const spin = this.revs ** 2 * 34 * dt
    for (const r of this.rotors) r.rotation.y += spin
    if (this.tail) this.tail.rotation.x += spin * 1.7
    for (const p of this.props) p.rotation.z += spin * 1.3
    const near = this.nearness(this.heli ? 190 : 230)
    if (this.revs > 0.05 && near > 0 && !this.hum) this.hum = this.heli ? Sound.rotor() : Sound.propeller()
    if (this.hum && (this.revs <= 0.05 || near <= 0)) { this.hum.stop(); this.hum = null }
    this.hum?.set((this.driver === 'player' ? 0.3 : 0.5) * near * this.revs, 0.6 + this.revs * 0.5 + Math.abs(this.speed) / 160, 0)
    if (this.wrecked) this.body?.setGravityFactor(1)
  }
  protected override updateSound() {}
  override onCollisionEnter(other: Entity, info: CollisionInfo) {
    super.onCollisionEnter(other, info)
    // Wings and rotors do not forgive.
    const hard = info.impulse / this.mass
    if (hard > 7) this.damage(hard * 70, this.driver === 'player' ? 'player' : 'world')
  }
  /** For computer pilots. */
  steerTo(x: number, y: number, z: number, faceX: number, faceZ: number) {
    const p = this.node.position, dx = x - p.x, dz = z - p.z, yaw = this.yaw, s = Math.sin(yaw), c = Math.cos(yaw)
    this.heading = Math.atan2(faceX - p.x, faceZ - p.z)
    this.throttle = clamp((dx * s + dz * c) / 40, -0.7, 1)
    this.steer = clamp((dx * c - dz * s) / 22, -1, 1)
    this.climb = damp(this.climb, clamp((y - p.y) / 9, -1, 1), 3, 0.02)
  }
}
