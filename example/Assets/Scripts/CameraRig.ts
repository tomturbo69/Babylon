import { Vector3 } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { G } from './lib/state'
import { trace, type Shooter } from './lib/trace'
import { town } from './lib/town'
import { angleDelta, cast, clamp, damp } from './lib/util'
import type Vehicle from './Vehicle'

const direction = new Vector3(), focus = new Vector3(), wanted = new Vector3(), a = new Vector3(), b = new Vector3()

/** Third-person camera: over the shoulder on foot, chasing behind a car, and never inside a wall. */
export default class CameraRig extends Behaviour {
  /** @range 0.05 1 0.01 */
  mouseSensitivity = 0.24
  /** Distance on foot. @range 2 10 0.1 */
  walkDistance = 4.4
  /** Distance behind a car. @range 4 15 0.1 */
  carDistance = 7.2
  /** Vertical field of view in degrees. @range 40 90 1 */
  fieldOfView = 62

  /** Radians; 0 looks along +Z. */
  yaw = 0
  /** Radians; positive looks up. */
  pitch = -0.12
  private car: Vehicle | null = null
  private distance = 4
  private shoulder = 0.3
  private idle = 9
  private tremor = 0
  private zoom = 0
  private close = 0
  /** The point the camera follows. It trails the hero a little, so that steps, kerbs and jumps are not passed on to the picture. */
  private readonly anchor = new Vector3(0, -1e4, 0)
  private lastYaw = 0
  private roll = 0
  private rush = 0
  /** Metres the picture sinks when the hero lands, and how fast. */
  private dip = 0
  private dipSpeed = 0

  onStart() {
    this.node.rotationQuaternion = null
    G.camera = this
  }
  onDestroy() { if (G.camera === this) G.camera = null }

  follow(car: Vehicle | null) { this.car = car; this.idle = 9 }
  shake(amount: number) { this.tremor = Math.min(1, Math.max(this.tremor, amount)) }
  /** Gives way under a landing. */
  sink(amount: number) { this.dipSpeed -= amount }
  kick(amount: number) { this.pitch += amount; this.yaw += (Math.random() - 0.5) * amount }

  get forward(): Vector3 { return direction.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch)) }
  /** What the crosshair points at. */
  target(out: Vector3, shooter: Shooter): Vector3 {
    const f = this.forward, p = this.node.position, player = G.player
    // Start level with the hero, so things between camera and hero do not catch the shot.
    const start = player ? Math.max(0, Vector3.Dot(a.copyFrom(player.position).subtractInPlace(p), f)) : 0
    a.copyFrom(p); f.scaleAndAddToRef(start, a)
    const hit = trace(this.scene, a, f, 300, shooter)
    return hit ? out.copyFrom(hit.point) : f.scaleToRef(300, out).addInPlace(a)
  }

  onLateUpdate(dt: number) {
    const player = G.player, { input, camera } = this
    if (!player || !camera) return
    const car = this.car, aiming = !car && player.aiming && input.mouseDown('right')
    if (G.started && dt > 0 && G.hud?.away) this.idle = 0
    else if (G.started && dt > 0) {
      const k = this.mouseSensitivity * 0.01 * (player.scoped ? 0.16 : aiming ? 0.6 : 1), dx = input.mouseDelta.x * k + input.padAxis(2) * dt * 2.6, dy = input.mouseDelta.y * k + input.padAxis(3) * dt * 1.7
      this.yaw += dx
      this.pitch = clamp(this.pitch - dy, -1.2, 0.95)
      // On a motorbike a hand that rests on the mouse must not keep the view from following.
      this.idle = Math.abs(dx) + Math.abs(dy) > (this.car?.spec.bike ? 0.006 : 0.0005) || input.mouseDown() ? 0 : this.idle + dt
    } else if (!G.started) this.yaw += dt * 0.06

    const pilot = car && (car.spec.mode === 'heli' || car.spec.mode === 'plane' || car.spec.mode === 'tank')
    if (car && !pilot && this.idle > (car.spec.bike ? 0.45 : 1.1) && Math.abs(car.speed) > 2.5) {
      // The rider looks to where the bend leads.
      const behind = car.yaw + (car.speed < -2.5 ? Math.PI : car.leaning * 0.24)
      this.yaw += angleDelta(this.yaw, behind) * (1 - Math.exp(-(car.spec.bike ? 5.5 : 2.8) * dt))
      this.pitch = damp(this.pitch, -0.2, 2, dt)
    }
    const f = this.forward
    this.zoom = damp(this.zoom, aiming ? 1 : 0, 12, dt)
    this.close = damp(this.close, player.brawling ? 1 : 0, 3, dt)
    this.shoulder = damp(this.shoulder, car || player.train ? 0 : aiming ? 0.62 : 0.35 + 0.35 * this.close, 10, dt)
    const at = player.position, p = this.anchor, tight = player.scoped || aiming
    if (!G.started || Vector3.DistanceSquared(at, p) > 64) p.copyFrom(at)
    else {
      const speed = car ? Math.abs(car.speed) : 0, side = player.train ? 400 : tight ? 45 : car ? 16 + speed * 0.5 : 13, height = player.train ? 400 : tight ? 30 : car ? 11 : 9
      p.set(damp(p.x, at.x, side, dt), damp(p.y, at.y, height, dt), damp(p.z, at.z, side, dt))
    }
    this.dipSpeed += (-this.dip * 190 - this.dipSpeed * 19) * Math.min(dt, 0.033)
    this.dip += this.dipSpeed * Math.min(dt, 0.033)
    focus.set(p.x, p.y + this.dip + (car ? car.spec.size[1] + 0.55 : player.state === 'dead' ? 0.6 : 1.62), p.z)
    const rx = Math.cos(this.yaw) * this.shoulder, rz = -Math.sin(this.yaw) * this.shoulder
    const ignore = car ? car.body : player.body
    if (this.shoulder > 0.05 && !cast(this.scene, focus, a.set(focus.x + rx * 1.4, focus.y, focus.z + rz * 1.4), ignore)) { focus.x += rx; focus.z += rz }

    const far = !G.started ? 9 : player.train ? 0.05 : car ? (car.spec.view ?? this.carDistance + (car.spec.size[2] - 5) * 0.6) + Math.abs(car.speed) * 0.035 : player.scoped ? 0.05 : aiming ? 2 : (player.parachuting ? 11 : this.walkDistance) - 1.1 * this.close
    wanted.copyFrom(focus); f.scaleAndAddToRef(-far, wanted)
    const wall = player.train ? null : cast(this.scene, focus, wanted, ignore)
    const free = wall && G.targets.get(wall.id ?? '') === undefined ? Math.max(0.5, wall.distance - 0.3) : far
    // Snaps in when something blocks the view, eases out again.
    this.distance = free < this.distance ? free : damp(this.distance, free, 6, dt)
    const node = this.node
    node.position.copyFrom(focus); f.scaleAndAddToRef(-this.distance, node.position)
    if (node.position.y < -0.9) node.position.y = -0.9
    // From high up one sees over the roofs: then everything is drawn from further away.
    this.world.sight = town().bangkok ? Math.round(clamp(1 + (node.position.y - 24) / 45, 1, 5) * 4) / 4 : 1
    // Far away things need the depth buffer more than the bonnet does.
    camera.minZ = pilot ? 0.7 : car ? 0.3 : 0.15

    this.tremor = Math.max(0, this.tremor - dt * 1.6)
    const s = this.tremor ** 2 * 0.12, t = this.time.elapsed * 40
    // Leans into bends, and is never quite still in the hand.
    const turned = angleDelta(this.lastYaw, car ? car.yaw : this.yaw) / Math.max(dt, 0.004)
    this.lastYaw = car ? car.yaw : this.yaw
    this.roll = damp(this.roll, car && !pilot ? clamp(-turned * car.speed * 0.0016, -0.035, 0.035) : 0, 4, dt)
    this.rush = damp(this.rush, !car && !tight ? clamp((player.pace - 4.5) / 4, 0, 1) : 0, 4, dt)
    const slow = this.time.elapsed, sway = tight ? 0.0006 : 0.0011 + 0.0016 * this.rush
    node.rotation.set(
      -this.pitch + Math.sin(t * 1.1) * s + (Math.sin(slow * 0.83) + Math.sin(slow * 1.91) * 0.6) * sway,
      this.yaw + Math.sin(t * 1.7) * s + (Math.sin(slow * 0.61 + 1) + Math.sin(slow * 1.47) * 0.6) * sway,
      Math.sin(t * 1.3) * s + this.roll)
    if (player.scoped) { camera.fov = player.scoped * Math.PI / 180; return }
    camera.fov = (this.fieldOfView - this.zoom * 20 + this.rush * 6 + (car ? Math.min(14, Math.abs(car.speed) * 0.3) : 0)) * Math.PI / 180
  }
}
