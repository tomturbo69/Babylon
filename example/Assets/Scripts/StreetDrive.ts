import { Quaternion, Vector3, type TransformNode } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { cast, clamp, damp } from './lib/util'

const from = new Vector3(), to = new Vector3(), eye = new Vector3(), look = new Vector3()

/**
 * A car to try out streets with, in any scene. It needs nothing else from the game.
 * WASD or arrows: drive. Space: handbrake. C: own car, a car of the traffic, or a flight over the town. Mouse wheel: distance.
 */
export default class StreetDrive extends Behaviour {
  /** Highest speed in km/h. @range 40 300 10 */
  topSpeed = 170
  /** 0 = own car, 1 = a car of the traffic, 2 = from the air. @range 0 2 1 */
  view = 0
  /** Middle of the flight. */
  centerX = 0
  centerZ = 0

  speed = 0
  private heading = 0
  private steer = 0
  private lift = 0
  private pitch = 0
  private roll = 0
  private falling = 0
  private distance = 7.5
  private clock = 0
  private readonly wheels: { node: TransformNode; rest: Quaternion; front: boolean; side: number }[] = []
  private turned = 0

  onStart() {
    const { node } = this
    this.heading = node.rotationQuaternion ? node.rotationQuaternion.toEulerAngles().y : node.rotation.y
    this.lift = node.position.y
    for (const n of node.getChildTransformNodes(false)) {
      if (!/^Wheel_/i.test(n.name)) continue
      n.rotationQuaternion ??= Quaternion.FromEulerVector(n.rotation)
      this.wheels.push({ node: n, rest: n.rotationQuaternion.clone(), front: /_F/i.test(n.name), side: /L$/i.test(n.name) ? -1 : 1 })
    }
  }

  private ground(ahead: number, side: number): number | null {
    const { x, z } = this.node.position, s = Math.sin(this.heading), c = Math.cos(this.heading)
    from.set(x + s * ahead + c * side, this.lift + 1.6, z + c * ahead - s * side)
    to.copyFrom(from); to.y -= 4 + Math.max(0, this.falling)
    return cast(this.scene, from, to, this.body)?.point.y ?? null
  }
  /** Metres free in the direction of travel, up to `reach`. */
  private room(reach: number, way: number): number {
    const { x, z } = this.node.position, s = Math.sin(this.heading) * way, c = Math.cos(this.heading) * way, climb = Math.sin(-this.pitch) * way
    let free = reach
    for (const side of [-0.75, 0, 0.75]) {
      from.set(x + c * side * way, this.lift + 0.75, z - s * side * way)
      to.set(from.x + s * (reach + 2.3), from.y + climb * (reach + 2.3), from.z + c * (reach + 2.3))
      const hit = cast(this.scene, from, to, this.body)
      // A slope ahead is no wall.
      if (hit && hit.normal.y < 0.6) free = Math.min(free, hit.distance - 2.3)
    }
    return free
  }

  onUpdate(dt: number) {
    const { input, node } = this
    this.clock += dt
    if (input.pressed('KeyC')) this.view = (Math.round(this.view) + 1) % 3
    const on = (a: string, b: string) => (input.isDown(a) || input.isDown(b) ? 1 : 0), gas = on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown'), turn = on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft'), brake = input.isDown('Space'), top = this.topSpeed / 3.6

    // Engine, brakes and air.
    if (brake) this.speed = damp(this.speed, 0, 2.6, dt)
    else if (gas && gas * this.speed < -0.5) this.speed += gas * 14 * dt
    else this.speed += gas * (gas > 0 ? 7.5 * (1 - Math.max(0, this.speed / top) ** 1.5) : this.speed > -9 ? 4 : 0) * dt
    this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), (gas ? 0 : 1.2) * dt) + Math.sin(-this.pitch) * 4 * dt * (Math.abs(this.speed) > 0.3 ? 1 : 0)
    if (Math.abs(this.speed) > 0.2) { const way = Math.sign(this.speed), step = Math.abs(this.speed * dt), free = this.room(step + 0.4, way); if (free < step + 0.3) this.speed = -this.speed * 0.18 }
    this.steer = damp(this.steer, turn * 0.56 / (1 + Math.abs(this.speed) * 0.055), 6, dt)
    this.heading += Math.tan(this.steer) * this.speed / 2.7 * dt
    node.position.x += Math.sin(this.heading) * this.speed * dt
    node.position.z += Math.cos(this.heading) * this.speed * dt

    // Four wheels on whatever is below them.
    const h = [this.ground(1.35, -0.75), this.ground(1.35, 0.75), this.ground(-1.35, -0.75), this.ground(-1.35, 0.75)], known = h.filter((v): v is number => v !== null)
    const floor = known.length ? known.reduce((a, b) => a + b, 0) / known.length : -Infinity
    if (this.lift > floor + 0.06) { this.falling += 9.81 * dt; this.lift = Math.max(floor, this.lift - this.falling * dt) } else { this.falling = 0; this.lift = damp(this.lift, floor, 18, dt) }
    const [a, b, c, d] = h
    if (a != null && b != null && c != null && d != null) {
      this.pitch = damp(this.pitch, -Math.atan2((a + b - c - d) / 2, 2.7) - clamp((gas || 0) * 0.012, -0.02, 0.02), 10, dt)
      this.roll = damp(this.roll, Math.atan2((b + d - a - c) / 2, 1.5) + clamp(this.steer * this.speed * 0.006, -0.05, 0.05), 10, dt)
    }
    // Lost in the water: back to the start.
    if (this.lift < -12) { this.speed = 0; this.lift = 40; node.position.x = this.centerX; node.position.z = this.centerZ }
    node.position.y = this.lift
    node.rotationQuaternion = Quaternion.RotationYawPitchRoll(this.heading, this.pitch, this.roll)
    this.turned += this.speed * dt / 0.33
    for (const w of this.wheels) {
      const spin = Quaternion.RotationAxis(Vector3.Right(), this.turned % (Math.PI * 2)), swing = w.front ? Quaternion.RotationAxis(Vector3.Up(), this.steer) : Quaternion.Identity()
      w.node.rotationQuaternion = swing.multiply(w.rest).multiply(spin)
    }
  }

  onLateUpdate(dt: number) {
    const camera = this.scene.activeCamera
    if (!camera) return
    const rig = (camera.parent ?? camera) as TransformNode
    this.distance = clamp(this.distance + this.input.wheel * 0.004, 4, 30)
    let at = this.node.position, yaw = this.heading, back = this.distance, up = 2.5
    if (Math.round(this.view) === 1) {
      const cars = this.world.streets[0]?.vehicles ?? [], v = cars[Math.floor(this.clock / 25) % Math.max(1, cars.length)], n = v && this.world.getNode(v.id)
      if (n?.rotationQuaternion) { at = n.position; const q = n.rotationQuaternion; yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.x * q.x + q.y * q.y)); back = 9; up = 3 }
    }
    if (Math.round(this.view) === 2) {
      const t = this.clock * 0.05
      eye.set(this.centerX + Math.sin(t) * 210, 75, this.centerZ + Math.cos(t) * 210)
      look.set(this.centerX, 5, this.centerZ)
    } else {
      eye.set(at.x - Math.sin(yaw) * back, at.y + up, at.z - Math.cos(yaw) * back)
      look.set(at.x + Math.sin(yaw) * 4, at.y + 1.1, at.z + Math.cos(yaw) * 4)
      // Not through the ground or a wall.
      from.set(at.x, at.y + 1.6, at.z)
      const hit = cast(this.scene, from, eye, this.body)
      if (hit && this.view === 0) { eye.copyFrom(hit.point); eye.addInPlace(hit.normal.scale(0.25)) }
    }
    const far = Vector3.DistanceSquared(rig.position, eye) > 3600, k = far ? 1 : 1 - Math.exp(-9 * dt)
    rig.position.addInPlace(eye.subtract(rig.position).scaleInPlace(k))
    const dir = look.subtract(rig.position)
    rig.rotationQuaternion = null
    rig.rotation.set(-Math.atan2(dir.y, Math.hypot(dir.x, dir.z)), Math.atan2(dir.x, dir.z), 0)
  }
}
