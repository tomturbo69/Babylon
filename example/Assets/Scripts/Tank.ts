import { Vector3 } from '@babylonjs/core'
import type { TransformNode } from '@babylonjs/core'
import type { Input } from '@studio/runtime'
import type { CarState } from './lib/links'
import { Sound } from './lib/sound'
import { G, type Attacker } from './lib/state'
import { angleDelta, clamp, turn } from './lib/util'
import Vehicle from './Vehicle'

const muzzle = new Vector3(), dir = new Vector3(), at = new Vector3()

/** Steers with its tracks, aims the turret where the camera looks and flattens cars. */
export default class Tank extends Vehicle {
  private turret: TransformNode | null = null
  private barrel: TransformNode | null = null
  private load = 0
  private burst = 0
  private look = 0
  /** Where the crew aims, in the world. */
  private aimYaw = 0
  private aimPitch = 0
  private kick = 0

  override onStart() {
    super.onStart()
    const nodes = this.node.getChildTransformNodes(false)
    this.turret = nodes.find(n => n.name === 'Turret') ?? null
    this.barrel = nodes.find(n => n.name === 'Barrel') ?? null
    if (this.turret && this.barrel) { this.barrel.position.subtractInPlace(this.turret.position); this.barrel.parent = this.turret; this.turret.rotationQuaternion = this.barrel.rotationQuaternion = null }
  }
  override control(input: Input, dt: number) {
    super.control(input, dt)
    this.aimYaw = G.camera?.yaw ?? this.yaw
    this.aimPitch = clamp((G.camera?.pitch ?? 0) + 0.13, -0.15, 0.45)
    if (input.mouseDown() || input.padDown(5)) this.fire('player')
    if (input.mouseDown('right') || input.padDown(4)) this.strafe('player')
  }
  override describe(s: CarState) { super.describe(s); s.extra = this.turret?.rotation.y ?? 0; s.raise = this.pitchNow }
  private muzzleAt(): Vector3 {
    const yaw = this.aimLocal(), c = Math.cos(this.pitchNow)
    turn(this.node.rotationQuaternion!, Math.sin(yaw) * c, Math.sin(this.pitchNow), Math.cos(yaw) * c, dir)
    this.local(Math.sin(yaw) * 5.2, 2 + Math.sin(this.pitchNow) * 4, -0.25 + Math.cos(yaw) * 5.2, muzzle)
    return muzzle
  }
  private pitchNow = 0
  private aimLocal(): number { return this.turret ? -this.turret.rotation.y : 0 }

  private fire(by: Attacker) {
    if (this.load > 0) return
    this.load = by === 'player' ? 1.9 : 4.5
    this.kick = 1
    this.muzzleAt()
    G.effects?.rocket(muzzle, dir.clone(), by, this.body, 130, 9)
    G.effects?.puff('fire', muzzle, 14, 0.3, 1.5)
    G.effects?.puff('smoke', muzzle, 12, 0.5, 1.4)
    Sound.explosion(0.5 * this.nearness(160))
    if (by === 'player') G.camera?.shake(0.7)
    this.body?.applyImpulse(dir.scale(-26000), this.local(0, 1.2, 0, at))
  }
  private strafe(by: Attacker) {
    if (this.burst > 0) return
    this.burst = 0.09
    this.muzzleAt()
    G.effects?.flash(muzzle)
    G.effects?.bullet(muzzle, muzzle, dir.add(new Vector3((Math.random() - 0.5) * 0.02, (Math.random() - 0.5) * 0.02, (Math.random() - 0.5) * 0.02)).normalize(), 220, 36, by, { body: this.body, car: this })
    Sound.shot('rifle', 0.5 * this.nearness(120))
  }

  override onUpdate(dt: number) {
    super.onUpdate(dt)
    if (dt <= 0 || !this.turret || !this.barrel || this.wrecked) return
    if (this.puppet) { const s = this.puppet.state; this.turret.rotation.y = s.extra; this.pitchNow = s.raise; this.barrel.rotation.x = -s.raise; return }
    this.load -= dt
    this.burst -= dt
    this.kick = Math.max(0, this.kick - dt * 2.2)
    if (this.driver === 'cop' && G.player) {
      const p = G.player.position, q = this.node.position
      this.aimYaw = Math.atan2(p.x - q.x, p.z - q.z)
      this.aimPitch = Math.atan2(p.y - q.y - 1, Math.hypot(p.x - q.x, p.z - q.z))
      if ((this.look -= dt) < 0 && Math.abs(angleDelta(this.yaw - this.turret.rotation.y, this.aimYaw)) < 0.04 && Math.hypot(p.x - q.x, p.z - q.z) < 90) { this.look = 1; this.fire('npc') }
    }
    if (this.driver !== 'none') {
      // The turret turns at 45 degrees a second. glTF turns the other way round.
      const now = -this.turret.rotation.y, to = angleDelta(now, this.aimYaw - this.yaw)
      this.turret.rotation.y = -(now + clamp(to, -0.8 * dt, 0.8 * dt))
      this.pitchNow += clamp(this.aimPitch - this.pitchNow, -0.5 * dt, 0.5 * dt)
      this.barrel.rotation.x = -this.pitchNow
    }
    this.barrel.position.z = 1.4 - this.kick * 0.35
  }
}
