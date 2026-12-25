import { Vector3 } from '@babylonjs/core'
import type { PhysicsBody } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { G } from './lib/state'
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

  onStart() {
    this.node.rotationQuaternion = null
    G.camera = this
  }
  onDestroy() { if (G.camera === this) G.camera = null }

  follow(car: Vehicle | null) { this.car = car; this.idle = 9 }
  shake(amount: number) { this.tremor = Math.min(1, Math.max(this.tremor, amount)) }
  kick(amount: number) { this.pitch += amount; this.yaw += (Math.random() - 0.5) * amount }

  get forward(): Vector3 { return direction.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch)) }
  /** What the crosshair points at. */
  target(out: Vector3, ignore?: PhysicsBody | null): Vector3 {
    const f = this.forward, p = this.node.position, player = G.player
    // Start level with the hero, so things between camera and hero do not catch the shot.
    const start = player ? Math.max(0, Vector3.Dot(a.copyFrom(player.position).subtractInPlace(p), f)) : 0
    a.copyFrom(p); f.scaleAndAddToRef(start, a)
    b.copyFrom(a); f.scaleAndAddToRef(300, b)
    const hit = cast(this.scene, a, b, ignore)
    return out.copyFrom(hit ? hit.point : b)
  }

  onLateUpdate(dt: number) {
    const player = G.player, { input, camera } = this
    if (!player || !camera) return
    const car = this.car, aiming = !car && player.aiming && input.mouseDown('right')
    if (G.started && dt > 0) {
      const k = this.mouseSensitivity * 0.01 * (player.scoped ? 0.16 : aiming ? 0.6 : 1), dx = input.mouseDelta.x * k + input.padAxis(2) * dt * 2.6, dy = input.mouseDelta.y * k + input.padAxis(3) * dt * 1.7
      this.yaw += dx
      this.pitch = clamp(this.pitch - dy, -1.2, 0.95)
      this.idle = Math.abs(dx) + Math.abs(dy) > 0.0005 || input.mouseDown() ? 0 : this.idle + dt
    } else if (!G.started) this.yaw += dt * 0.06

    const pilot = car && (car.spec.mode === 'heli' || car.spec.mode === 'plane' || car.spec.mode === 'tank')
    if (car && !pilot && this.idle > 1.1 && Math.abs(car.speed) > 2.5) {
      const behind = car.yaw + (car.speed < -2.5 ? Math.PI : 0)
      this.yaw += angleDelta(this.yaw, behind) * (1 - Math.exp(-2.8 * dt))
      this.pitch = damp(this.pitch, -0.2, 2, dt)
    }
    const f = this.forward
    this.zoom = damp(this.zoom, aiming ? 1 : 0, 12, dt)
    this.close = damp(this.close, player.brawling ? 1 : 0, 3, dt)
    this.shoulder = damp(this.shoulder, car ? 0 : aiming ? 0.62 : 0.35 + 0.35 * this.close, 10, dt)
    const p = player.position
    focus.set(p.x, p.y + (car ? car.spec.size[1] + 0.55 : player.state === 'dead' ? 0.6 : 1.62), p.z)
    const rx = Math.cos(this.yaw) * this.shoulder, rz = -Math.sin(this.yaw) * this.shoulder
    const ignore = car ? car.body : player.body
    if (this.shoulder > 0.05 && !cast(this.scene, focus, a.set(focus.x + rx * 1.4, focus.y, focus.z + rz * 1.4), ignore)) { focus.x += rx; focus.z += rz }

    const far = !G.started ? 9 : car ? (car.spec.view ?? this.carDistance + (car.spec.size[2] - 5) * 0.6) + Math.abs(car.speed) * 0.035 : player.scoped ? 0.05 : aiming ? 2 : this.walkDistance - 1.1 * this.close
    wanted.copyFrom(focus); f.scaleAndAddToRef(-far, wanted)
    const wall = cast(this.scene, focus, wanted, ignore)
    const free = wall && G.targets.get(wall.id ?? '') === undefined ? Math.max(0.5, wall.distance - 0.3) : far
    // Snaps in when something blocks the view, eases out again.
    this.distance = free < this.distance ? free : damp(this.distance, free, 6, dt)
    const node = this.node
    node.position.copyFrom(focus); f.scaleAndAddToRef(-this.distance, node.position)
    if (node.position.y < 0.3) node.position.y = 0.3

    this.tremor = Math.max(0, this.tremor - dt * 1.6)
    const s = this.tremor ** 2 * 0.12, t = this.time.elapsed * 40
    node.rotation.set(-this.pitch + Math.sin(t * 1.1) * s, this.yaw + Math.sin(t * 1.7) * s, Math.sin(t * 1.3) * s)
    if (player.scoped) { camera.fov = player.scoped * Math.PI / 180; return }
    camera.fov = (this.fieldOfView - this.zoom * 20 + (car ? Math.min(14, Math.abs(car.speed) * 0.3) : 0)) * Math.PI / 180
  }
}
