import { PhysicsShapeBox, PhysicsShapeContainer, Quaternion, Vector3 } from '@babylonjs/core'
import type { AbstractMesh, TransformNode } from '@babylonjs/core'
import { Behaviour, type CollisionInfo, type Entity } from '@studio/runtime'
import { Sound, type Loop } from './lib/sound'
import { G, type Attacker, type Target } from './lib/state'
import { cast, clamp, damp, pick, tint, turn } from './lib/util'

interface Spec {
  /** Full-throttle acceleration in m/s² and top speed in m/s. */
  power: number; top: number
  /** Tyre friction. */
  grip: number
  health: number; size: [width: number, height: number, length: number]; colors: readonly string[]
}
const COLORS = ['#b3261e', '#1d4e89', '#e8e8e4', '#22252a', '#2e7d5b', '#d69a1f', '#8c96a3', '#6b2f7a', '#3a8fb7'] as const
export const SPECS: Record<string, Spec> = {
  Sedan: { power: 7.5, top: 38, grip: 1.25, health: 700, size: [1.86, 1.43, 4.6], colors: COLORS },
  Taxi: { power: 7.5, top: 38, grip: 1.25, health: 700, size: [1.86, 1.43, 4.6], colors: ['#f2b705'] },
  Police: { power: 10.5, top: 48, grip: 1.5, health: 900, size: [1.86, 1.43, 4.6], colors: ['#14171c'] },
  Sports: { power: 13, top: 60, grip: 1.6, health: 600, size: [1.94, 1.2, 4.5], colors: ['#e01e2b', '#f5c400', '#12a37a', '#f4f4f4', '#ff6a13'] },
  Suv: { power: 8, top: 40, grip: 1.25, health: 950, size: [2.0, 1.8, 4.7], colors: COLORS },
  Pickup: { power: 8, top: 38, grip: 1.15, health: 950, size: [2.0, 1.75, 5.2], colors: COLORS },
  Van: { power: 6, top: 32, grip: 1.1, health: 1000, size: [2.04, 2.1, 5.0], colors: ['#f4f4f4', '#c9ced6', '#3a6ea5', '#d9822b'] },
}
export type Driver = 'none' | 'player' | 'traffic' | 'cop'
const WHEELS = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'] as const
/** Suspension rays start this far above the ground line and reach this far below it. */
const RAY_TOP = 0.75, DROOP = 0.16
const COM = 0.42

const up = new Vector3(), forward = new Vector3(), right = new Vector3(), centre = new Vector3(), velocity = new Vector3(), spin = new Vector3()
const from = new Vector3(), to = new Vector3(), arm = new Vector3(), at = new Vector3(), push = new Vector3(), heading = new Vector3(), side = new Vector3()

/** Arcade car: one rigid box on four suspension rays, with tyre forces at the wheels. Whoever drives sets the controls. */
export default class Vehicle extends Behaviour implements Target {
  kind = 'Sedan'

  /** -1 to 1. Negative brakes first, then reverses. */
  throttle = 0
  /** -1 (left) to 1 (right). */
  steer = 0
  handbrake = false
  siren = false
  driver: Driver = 'none'
  /** Forward speed in m/s. */
  speed = 0
  health = 100
  wrecked = false
  /** Seconds until a burning car blows up. */
  fuse = 0
  grounded = 0
  color = '#ffffff'
  /** Never recycled by Traffic.ts while set, for example a mission car. */
  keep = false
  readonly bleeds = false

  private wheels: { node: TransformNode; rest: Vector3; radius: number; drop: number }[] = []
  private lights: TransformNode[] = []
  private meshes: readonly AbstractMesh[] = []
  private angle = 0
  private roll = 0
  private flipped = 0
  private skid = 0
  private smoke = 0
  private lastHitBy: Attacker = 'world'
  private engine: Loop | null = null
  private wail: Loop | null = null

  /** Name on the dashboard. */
  get title(): string { return this.kind }
  get spec(): Spec { return SPECS[this.kind] ?? SPECS.Sedan! }

  onStart() {
    this.meshes = this.entity.meshes
    const nodes = this.node.getChildTransformNodes(false)
    for (const name of WHEELS) {
      const node = nodes.find(n => n.name === name)
      if (!node) continue
      node.rotationQuaternion = null
      // glTF X is mirrored.
      this.wheels.push({ node, rest: new Vector3(-node.position.x, node.position.y, node.position.z), radius: node.position.y, drop: 0 })
    }
    this.lights = ['SirenL', 'SirenR'].flatMap(n => nodes.find(x => x.name === n) ?? [])
    this.reset()
    G.cars.add(this)
    G.targets.set(this.entity.id, this)
  }
  onDestroy() {
    G.cars.delete(this)
    G.targets.delete(this.entity.id)
    this.engine?.stop()
    this.wail?.stop()
  }

  /** Good as new, with another colour. */
  reset(color = pick(this.spec.colors)) {
    this.health = this.spec.health
    this.wrecked = false
    this.fuse = this.throttle = this.steer = this.flipped = 0
    this.handbrake = true
    this.siren = false
    this.driver = 'none'
    this.paint(color)
    this.setBody()
  }
  repair() {
    this.health = this.spec.health
    this.fuse = 0
    this.paint(pick(this.spec.colors))
  }
  paint(color: string) {
    this.color = color
    for (const m of this.meshes) if (m.name.endsWith(':Paint')) tint(m, color)
  }
  private setBody() {
    const { body, scene, spec: { size: [w, h, l] } } = this
    if (!body || body.shape instanceof PhysicsShapeContainer) return
    const container = new PhysicsShapeContainer(scene)
    const add = (y: number, z: number, x: number, height: number, length: number) => {
      const s = new PhysicsShapeBox(new Vector3(0, y, z), Quaternion.Identity(), new Vector3(x, height, length), scene)
      s.material = { friction: 0.25, restitution: 0.12 }
      container.addChild(s)
    }
    add(0.66, 0, w, 0.62, l)
    add((0.95 + h) / 2, -0.3, w * 0.78, h - 0.95, l * 0.45)
    body.shape = container
    const m = body.getMassProperties().mass ?? 1300
    body.setMassProperties({ mass: m, centerOfMass: new Vector3(0, COM, 0), inertia: new Vector3(m * 2.1, m * 2.3, m * 0.9), inertiaOrientation: Quaternion.Identity() })
  }

  place(x: number, y: number, z: number, yaw: number) {
    this.node.position.set(x, y, z)
    this.node.rotationQuaternion = Quaternion.RotationYawPitchRoll(yaw, 0, 0)
    this.body?.setLinearVelocity(Vector3.Zero())
    this.body?.setAngularVelocity(Vector3.Zero())
    this.speed = 0
  }
  get yaw(): number { turn(this.node.rotationQuaternion!, 0, 0, 1, heading); return Math.atan2(heading.x, heading.z) }
  /** A point given in the car's own axes. */
  local(x: number, y: number, z: number, out = new Vector3()): Vector3 { return turn(this.node.rotationQuaternion!, x, y, z, out).addInPlace(this.node.position) }

  onFixedUpdate(dt: number) {
    const { body, scene, spec } = this, q = this.node.rotationQuaternion
    if (!body || !q) return
    const mass = body.getMassProperties().mass ?? 1300, quarter = mass / 4
    turn(q, 0, 1, 0, up); turn(q, 0, 0, 1, forward); turn(q, 1, 0, 0, right)
    turn(q, 0, COM, 0, centre).addInPlace(this.node.position)
    body.getLinearVelocityToRef(velocity)
    body.getAngularVelocityToRef(spin)
    this.speed = Vector3.Dot(velocity, forward)
    const live = !this.wrecked && this.driver !== 'none', throttle = live ? this.throttle : 0
    const fast = Math.abs(this.speed)
    // Less lock at speed keeps the car controllable.
    this.angle = damp(this.angle, (live ? this.steer : 0) * (0.62 / (1 + fast * 0.055)), 9, dt)

    this.grounded = 0
    let slide = 0
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i]!, front = i < 2
      turn(q, w.rest.x, RAY_TOP, w.rest.z, from).addInPlace(this.node.position)
      turn(q, w.rest.x, -DROOP, w.rest.z, to).addInPlace(this.node.position)
      const hit = cast(scene, from, to, body)
      if (!hit) { w.drop = damp(w.drop, DROOP, 12, dt); continue }
      this.grounded++
      const squeeze = RAY_TOP + DROOP - hit.distance
      w.drop = DROOP - squeeze
      at.copyFrom(hit.point)
      at.subtractToRef(centre, arm)
      Vector3.CrossToRef(spin, arm, push)
      push.addInPlace(velocity)
      const sink = Vector3.Dot(push, up)
      const load = clamp(quarter * (9.81 / DROOP) * squeeze - quarter * 9 * sink, 0, quarter * 45)
      // Wheel axes on the ground.
      const a = front ? this.angle : 0
      forward.scaleToRef(Math.cos(a), heading); right.scaleAndAddToRef(Math.sin(a), heading)
      Vector3.CrossToRef(hit.normal, heading, side); side.normalize()
      Vector3.CrossToRef(side, hit.normal, heading)
      const across = Vector3.Dot(push, side), along = Vector3.Dot(push, heading)
      let grip = spec.grip * (front ? 1.05 : 1)
      if (this.handbrake && !front) grip *= 0.42
      const limit = grip * Math.min(load, quarter * 16) * dt
      const wanted = -across * quarter * 0.62
      const lateral = clamp(wanted, -limit, limit)
      if (Math.abs(wanted) > limit) slide += Math.abs(across)

      let drive = 0
      const braking = throttle !== 0 && Math.sign(throttle) !== Math.sign(along) && Math.abs(along) > 0.8
      if (braking) drive = -Math.sign(along) * quarter * 13 * Math.abs(throttle) * dt
      else if (throttle !== 0) {
        const top = throttle > 0 ? spec.top : 11
        drive = throttle * quarter * spec.power * clamp(1.15 - (fast / top) ** 2 * 1.15, 0, 1) * dt
      } else drive = -clamp(along, -1, 1) * quarter * (live ? 0.9 : 2.5) * dt
      if (this.handbrake) drive = -clamp(along * quarter * 0.5, -quarter * (front && live ? 1 : 9) * dt, quarter * (front && live ? 1 : 9) * dt)
      drive = clamp(drive, -limit * 1.4, limit * 1.4)

      hit.normal.scaleToRef(load * dt, push)
      side.scaleAndAddToRef(lateral, push)
      heading.scaleAndAddToRef(drive, push)
      // Pushing nearer the centre of mass keeps it from rolling over in corners.
      up.scaleAndAddToRef(0.24, at)
      body.applyImpulse(push, at)
    }
    this.skid = this.grounded ? slide : 0

    // Air drag, a little downforce, and help against tipping over.
    velocity.scaleToRef(-0.00055 * mass * fast * dt, push)
    if (this.grounded) up.scaleAndAddToRef(-0.012 * mass * fast * dt, push)
    body.applyImpulse(push, centre)
    Vector3.CrossToRef(up, Vector3.UpReadOnly, push)
    const calm = this.grounded ? 1.5 : 3
    push.scaleInPlace(mass * (this.grounded ? 2 : 5) * dt)
    push.x -= spin.x * mass * calm * dt; push.z -= spin.z * mass * calm * dt
    if (!this.grounded && live) push.y += this.steer * mass * 2 * dt
    body.applyAngularImpulse(push)
  }

  onUpdate(dt: number) {
    if (dt <= 0) return
    this.roll += this.speed * dt / 0.36
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i]!
      w.node.rotation.set(this.roll, i < 2 ? -this.angle : 0, 0)
      w.node.position.y = damp(w.node.position.y, w.rest.y - clamp(w.drop, -0.12, DROOP), 25, dt)
    }
    const p = this.node.position, fx = G.effects
    if (this.siren) {
      const on = this.time.elapsed * 5 % 2 < 1
      this.lights[0]?.setEnabled(on); this.lights[1]?.setEnabled(!on)
    } else for (const l of this.lights) if (!l.isEnabled(false)) l.setEnabled(true)

    turn(this.node.rotationQuaternion!, 0, 1, 0, up)
    this.flipped = up.y < 0.35 && Math.abs(this.speed) < 3 ? this.flipped + dt : 0
    if (this.flipped > 2 && this.driver !== 'none') { this.place(p.x, p.y + 1, p.z, this.yaw); this.flipped = 0 }
    if (this.skid > 5 && fx && (this.smoke -= dt) < 0) { this.smoke = 0.05; for (const s of [-0.8, 0.8]) fx.puff('dust', this.local(s, 0.15, -1.4, at), 1) }

    const share = this.health / this.spec.health
    if (!this.wrecked && share < 0.4 && fx && (this.smoke -= dt) < 0) { this.smoke = 0.09; fx.puff(this.fuse > 0 ? 'fire' : 'smoke', this.local(0, 0.95, 1.6, at), this.fuse > 0 ? 3 : 1) }
    if (this.wrecked && fx && (this.smoke -= dt) < 0) { this.smoke = 0.16; fx.puff('smoke', this.local(0, 1, 0.5, at), 1) }
    if (this.fuse > 0 && (this.fuse -= dt) <= 0) this.explode()
    if (p.y < -2 && !this.wrecked && this.driver !== 'player') { this.wrecked = true; this.driver = 'none' }
    this.updateSound()
  }

  private updateSound() {
    const listener = G.camera?.node.position, near = listener ? Vector3.Distance(listener, this.node.position) : 999
    const running = !this.wrecked && this.driver !== 'none' && near < 60
    if (running && !this.engine) this.engine = Sound.engine()
    if (!running && this.engine) { this.engine.stop(); this.engine = null }
    if (this.engine) {
      const fast = Math.abs(this.speed), gear = Math.min(4, Math.floor(fast / 11)), revs = (fast - gear * 11) / 11
      this.engine.set((this.driver === 'player' ? 0.16 : 0.09) * Sound.falloff(near, 60), 0.75 + revs * 0.75 + gear * 0.08 + Math.abs(this.throttle) * 0.12, clamp(this.skid / 14, 0, 0.5) * Sound.falloff(near, 60))
    }
    const wail = this.siren && !this.wrecked && near < 170
    if (wail && !this.wail) this.wail = Sound.siren()
    if (!wail && this.wail) { this.wail.stop(); this.wail = null }
    this.wail?.set(0.07 * Sound.falloff(near, 170), 1, 0)
  }

  onCollisionEnter(other: Entity, info: CollisionInfo) {
    const hard = info.impulse / 1300
    if (G.npcs.size && G.targets.get(other.id)?.bleeds) return
    if (hard < 2.5) return
    const near = G.camera ? Vector3.Distance(G.camera.node.position, info.point) : 99
    Sound.crash(clamp(hard / 14, 0.1, 1) * Sound.falloff(near, 80))
    if (hard > 4) G.effects?.puff('spark', info.point, Math.min(14, hard))
    const player = G.player?.car
    const by: Attacker = this === player || (player && other.id === player.entity.id) ? 'player' : 'world'
    if (this === player) G.camera?.shake(clamp(hard / 30, 0, 0.5))
    this.damage((hard - 2) * (this === player ? 7 : 11), by)
    if (by === 'player' && this !== player && this.driver === 'cop') G.wanted?.crime(18)
  }

  damage(amount: number, by: Attacker, shove?: Vector3) {
    if (shove) this.body?.applyImpulse(shove, this.local(0, 0.5, 0, at))
    if (this.wrecked) return
    this.health -= amount
    this.lastHitBy = by
    if (this.health <= 0 && this.fuse <= 0) { this.health = 0; this.fuse = by === 'player' && amount > 400 ? 0.05 : 4 }
  }
  private explode() {
    this.wrecked = true
    this.siren = false
    this.fuse = 0
    const driver = this.driver, p = this.node.position.clone()
    this.driver = 'none'
    this.paint('#17130f')
    this.body?.setLinearVelocity(new Vector3(0, 6.5, 0))
    this.body?.setAngularVelocity(new Vector3(1.6, 0.4, 1.3))
    G.effects?.explode(p.add(new Vector3(0, 0.8, 0)), 7, this.lastHitBy, this)
    G.missions?.carDestroyed(this, this.lastHitBy)
    if (driver === 'player') G.player?.damage(500, 'world')
    if (this.lastHitBy === 'player') G.wanted?.crime(driver === 'cop' ? 70 : 28)
  }
}
