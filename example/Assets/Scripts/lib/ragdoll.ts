import { Vector3, type Scene } from '@babylonjs/core'
import type { HumanRig } from './human'
import { G } from './state'
import { WORLD, cast, clamp } from './util'

const COUNT = 14, STEP = 1 / 90
/** In the order of JOINT_POINTS in human.ts. */
const WAIST = 0, HIP_L = 1, HIP_R = 2, SHOULDER_L = 3, SHOULDER_R = 4, HEAD = 5, ELBOW_L = 6, HAND_L = 7, ELBOW_R = 8, HAND_R = 9, KNEE_L = 10, FOOT_L = 11, KNEE_R = 12, FOOT_R = 13
const RADIUS = [0.115, 0.1, 0.1, 0.085, 0.085, 0.105, 0.05, 0.045, 0.05, 0.045, 0.06, 0.075, 0.06, 0.075]
/** One over the mass: the trunk is heavy, hands and feet are light. */
const LIGHT = [0.5, 0.55, 0.55, 0.6, 0.6, 1, 1.7, 2.2, 1.7, 2.2, 1.1, 1.5, 1.1, 1.5]
/** Two points, and between which shares of their first distance they stay. */
const LINKS: readonly (readonly [number, number, number, number])[] = [
  [HIP_L, HIP_R, 1, 1], [SHOULDER_L, SHOULDER_R, 1, 1], [WAIST, HIP_L, 1, 1], [WAIST, HIP_R, 1, 1], [WAIST, SHOULDER_L, 1, 1], [WAIST, SHOULDER_R, 1, 1],
  [HIP_L, SHOULDER_L, 0.82, 1.02], [HIP_R, SHOULDER_R, 0.82, 1.02], [HIP_L, SHOULDER_R, 0.84, 1.03], [HIP_R, SHOULDER_L, 0.84, 1.03],
  [HEAD, SHOULDER_L, 0.86, 1.1], [HEAD, SHOULDER_R, 0.86, 1.1], [HEAD, WAIST, 0.87, 1.0],
  [SHOULDER_L, ELBOW_L, 1, 1], [ELBOW_L, HAND_L, 1, 1], [SHOULDER_R, ELBOW_R, 1, 1], [ELBOW_R, HAND_R, 1, 1],
  [HIP_L, KNEE_L, 1, 1], [KNEE_L, FOOT_L, 1, 1], [HIP_R, KNEE_R, 1, 1], [KNEE_R, FOOT_R, 1, 1],
]
/** Two points that never come closer than this, in metres. */
const APART: readonly (readonly [number, number, number])[] = [
  [KNEE_L, KNEE_R, 0.15], [FOOT_L, FOOT_R, 0.12], [HIP_L, FOOT_L, 0.36], [HIP_R, FOOT_R, 0.36], [SHOULDER_L, HAND_L, 0.2], [SHOULDER_R, HAND_R, 0.2],
  [WAIST, HAND_L, 0.2], [WAIST, HAND_R, 0.2], [WAIST, ELBOW_L, 0.19], [WAIST, ELBOW_R, 0.19], [HEAD, HAND_L, 0.16], [HEAD, HAND_R, 0.16], [WAIST, KNEE_L, 0.3], [WAIST, KNEE_R, 0.3],
]
const LIMBS = [[HIP_L, KNEE_L], [KNEE_L, FOOT_L], [HIP_R, KNEE_R], [KNEE_R, FOOT_R], [SHOULDER_L, ELBOW_L], [ELBOW_L, HAND_L], [SHOULDER_R, ELBOW_R], [ELBOW_R, HAND_R]] as const
const a = new Vector3(), b = new Vector3(), up = new Vector3(), across = new Vector3(), front = new Vector3(), thigh = new Vector3(), shin = new Vector3()

/**
 * A body without strength in it. Fourteen points fall, are held together by bones and stopped by ground, walls and cars. The engine's
 * physics only answers the question where these are, so a body at rest costs nothing.
 */
export class Ragdoll {
  active = false
  /** Seconds since the fall began. */
  age = 0
  /** Height of the ground below. */
  floor = 0
  private readonly at = new Float32Array(COUNT * 3)
  private readonly was = new Float32Array(COUNT * 3)
  private readonly rest = new Float32Array(LINKS.length)
  /** Per point: ground (x, y, z and height along the normal) and wall. */
  private readonly ground = new Float32Array(COUNT * 4)
  private readonly wall = new Float32Array(COUNT * 4)
  private readonly touching = new Uint8Array(COUNT)
  private spare = 0
  private quiet = 0
  /** Strength left in the legs, from 1 to 0. */
  private tone = 0

  constructor(private readonly rig: HumanRig, private readonly scene: Scene) {}

  /** Lets go of everything. `speed` is what the body moves at, `tone` how much the legs still resist. */
  start(speed: Vector3, tone = 0): void {
    const { at, was, rest } = this
    this.rig.letGo(at)
    LINKS.forEach(([p, q], k) => { rest[k] = Math.hypot(at[p * 3]! - at[q * 3]!, at[p * 3 + 1]! - at[q * 3 + 1]!, at[p * 3 + 2]! - at[q * 3 + 2]!) })
    // The trunk may have been bent when it began; its true lengths follow from the bones that cannot stretch.
    for (let k = 0; k < COUNT; k++) { was[k * 3] = at[k * 3]! - speed.x * STEP; was[k * 3 + 1] = at[k * 3 + 1]! - speed.y * STEP; was[k * 3 + 2] = at[k * 3 + 2]! - speed.z * STEP }
    // No two people fall alike: one knee gives first, the arms swing out, the trunk turns.
    const side = Math.random() < 0.5 ? 1 : -1, yaw = this.rig.yaw, s = Math.sin(yaw), c = Math.cos(yaw)
    const kick = (k: number, right: number, high: number, ahead: number) => { was[k * 3]! -= (right * c + ahead * s) * STEP; was[k * 3 + 1]! -= high * STEP; was[k * 3 + 2]! -= (ahead * c - right * s) * STEP }
    kick(side > 0 ? KNEE_L : KNEE_R, side * -0.5, 0.2, 1.5 + Math.random())
    kick(side > 0 ? KNEE_R : KNEE_L, side * 0.4, 0, 0.5 + Math.random() * 0.8)
    kick(HAND_L, -0.4 - Math.random() * 2.2, Math.random() * 1.8, Math.random() * 1.6 - 0.4)
    kick(HAND_R, 0.4 + Math.random() * 2.2, Math.random() * 1.8, Math.random() * 1.6 - 0.4)
    const turn = side * (0.25 + Math.random() * 0.75)
    kick(SHOULDER_L, 0, 0, turn); kick(SHOULDER_R, 0, 0, -turn); kick(HEAD, turn * 0.5, 0, 0)
    this.active = true
    this.age = this.spare = this.quiet = 0
    this.tone = tone
    this.floor = this.rig.nodeAt.y
    this.look()
  }
  stop(): void { this.active = false }

  point(k: number, out: Vector3): Vector3 { return out.set(this.at[k * 3]!, this.at[k * 3 + 1]!, this.at[k * 3 + 2]!) }
  /** Changes the speed around a spot; further away less and less. */
  push(where: Vector3, speed: Vector3, spread = 0.22): void {
    const { at, was } = this
    this.quiet = 0
    for (let k = 0; k < COUNT; k++) {
      const d = ((at[k * 3]! - where.x) ** 2 + (at[k * 3 + 1]! - where.y) ** 2 + (at[k * 3 + 2]! - where.z) ** 2) / (spread * spread), w = Math.exp(-d) * STEP
      was[k * 3]! -= speed.x * w; was[k * 3 + 1]! -= speed.y * w; was[k * 3 + 2]! -= speed.z * w
    }
  }
  /** Throws the whole body, the upper half more or less than the legs. */
  throw(speed: Vector3, above = 1, below = 1): void {
    const { was } = this
    this.quiet = 0
    for (let k = 0; k < COUNT; k++) { const w = (k >= KNEE_L ? below : k === HIP_L || k === HIP_R ? (above + below) / 2 : above) * STEP * (0.9 + Math.random() * 0.2); was[k * 3]! -= speed.x * w; was[k * 3 + 1]! -= speed.y * w; was[k * 3 + 2]! -= speed.z * w }
  }
  /** Nerves fire once more. */
  twitch(strength: number): void {
    const k = [HAND_L, HAND_R, FOOT_L, FOOT_R, HEAD][Math.floor(Math.random() * 5)]!, h = strength * STEP
    this.quiet = 0
    this.was[k * 3]! -= (Math.random() - 0.5) * h; this.was[k * 3 + 1]! -= Math.random() * 0.5 * h; this.was[k * 3 + 2]! -= (Math.random() - 0.5) * h
  }
  get resting(): boolean { return this.quiet > 0.5 }
  /** Level direction from the hips to the head. */
  heading(): number { const { at } = this; return Math.atan2(at[HEAD * 3]! - at[0]!, at[HEAD * 3 + 2]! - at[2]!) }

  /** Moves the body on and puts the figure and its node where it is. */
  update(dt: number, node: { position: Vector3 }): void {
    this.age += dt
    this.cars(dt)
    if (!this.resting) {
      this.spare = Math.min(this.spare + dt, STEP * 6)
      if (this.spare >= STEP) this.look()
      while (this.spare >= STEP) { this.spare -= STEP; this.step() }
      let fastest = 0
      const { at, was } = this
      for (let i = 0; i < COUNT * 3; i++) fastest = Math.max(fastest, Math.abs(at[i]! - was[i]!) / STEP)
      this.quiet = fastest < 0.12 && this.age > 0.8 ? this.quiet + dt : 0
      this.floor = Infinity
      for (let k = 0; k < COUNT; k++) this.floor = Math.min(this.floor, at[k * 3 + 1]! - RADIUS[k]!)
    }
    node.position.set((this.at[3]! + this.at[6]!) / 2, this.floor, (this.at[5]! + this.at[8]!) / 2)
    this.rig.lie(dt, this.at, this.floor)
  }

  /** Asks the physics what is below and ahead of every point. Good for this frame. */
  private look(): void {
    const { at, was, ground, wall } = this
    for (let k = 0; k < COUNT; k++) {
      const i = k * 3, x = at[i]!, y = at[i + 1]!, z = at[i + 2]!, r = RADIUS[k]!, vx = (x - was[i]!) / STEP, vy = (y - was[i + 1]!) / STEP, vz = (z - was[i + 2]!) / STEP
      const down = cast(this.scene, a.set(x, y + 0.2, z), b.set(x, y - r - 0.12 - Math.max(0, -vy) * 0.07, z), null, WORLD)
      const g = k * 4
      if (down && down.normal.y > 0.3) { const n = down.normal, p = down.point; ground[g] = n.x; ground[g + 1] = n.y; ground[g + 2] = n.z; ground[g + 3] = n.x * p.x + n.y * p.y + n.z * p.z } else ground[g + 1] = 0
      wall[g + 3] = NaN
      const v = Math.hypot(vx, vz)
      if (v < 0.25) continue
      const far = (r + 0.05 + v * 0.07) / v, hit = cast(this.scene, a.set(x, y, z), b.set(x + vx * far, y, z + vz * far), null, WORLD)
      if (hit && Math.abs(hit.normal.y) < 0.75) { const n = hit.normal, p = hit.point; wall[g] = n.x; wall[g + 1] = n.y; wall[g + 2] = n.z; wall[g + 3] = n.x * p.x + n.y * p.y + n.z * p.z }
    }
  }
  /** Whoever lies in the road is thrown and dragged by what drives there. */
  private cars(dt: number): void {
    const { at } = this
    for (const c of G.cars) {
      const p = c.node.position, dx = p.x - at[0]!, dz = p.z - at[2]!
      if (dx * dx + dz * dz > 36 || Math.abs(p.y - at[1]!) > 3 || Math.abs(c.speed) < 0.8) continue
      const yaw = c.yaw, s = Math.sin(yaw), co = Math.cos(yaw), w = c.spec.size[0] / 2, l = c.spec.size[2] / 2, drive = c.speed * STEP
      for (let k = 0; k < COUNT; k++) {
        const i = k * 3, x = at[i]! - p.x, z = at[i + 2]! - p.z, ahead = x * s + z * co, side = x * co - z * s, y = at[i + 1]! - p.y
        if (Math.abs(ahead) > l || Math.abs(side) > w || y < 0.2 || y > 1) continue
        this.quiet = 0
        // To the bumper, and as fast as it.
        const out = Math.min(Math.max(0, (Math.sign(c.speed) * l - ahead) * Math.sign(c.speed)), Math.abs(c.speed) * dt * 2 + 0.03) * Math.sign(c.speed)
        at[i] = at[i]! + s * out; at[i + 2] = at[i + 2]! + co * out
        this.was[i] = at[i]! - s * drive * 1.05; this.was[i + 2] = at[i + 2]! - co * drive * 1.05; if (y < 0.4) this.was[i + 1]! -= 0.4 * STEP
      }
    }
  }

  private step(): void {
    const { at, was, rest, ground, wall, touching } = this, fall = 9.81 * STEP * STEP
    this.tone = Math.max(0, this.tone - STEP * 2.4)
    this.brake()
    for (let k = 0; k < COUNT; k++) {
      const i = k * 3, keep = touching[k] ? 0.985 : 0.998
      // Legs that still push hold part of the weight.
      const weight = this.tone > 0 && k < HEAD + 1 ? 1 - 0.75 * this.tone : 1
      for (let j = 0; j < 3; j++) { const now = at[i + j]!, move = clamp((now - was[i + j]!) * keep, -0.28, 0.28); was[i + j] = now; at[i + j] = now + move }
      at[i + 1]! -= fall * weight
    }
    touching.fill(0)
    for (let round = 0; round < 7; round++) {
      for (let k = 0; k < LINKS.length; k++) {
        const [p, q, least, most] = LINKS[k]!
        this.hold(p, q, rest[k]! * least, rest[k]! * most)
      }
      for (const [p, q, least] of APART) this.hold(p, q, least, Infinity)
      if (round % 2 === 0) this.hinges()
      for (let k = 0; k < COUNT; k++) {
        const i = k * 3, g = k * 4
        if (ground[g + 1]! > 0) {
          const deep = RADIUS[k]! + ground[g + 3]! - (ground[g]! * at[i]! + ground[g + 1]! * at[i + 1]! + ground[g + 2]! * at[i + 2]!)
          if (deep > 0) { at[i]! += ground[g]! * deep; at[i + 1]! += ground[g + 1]! * deep; at[i + 2]! += ground[g + 2]! * deep; touching[k] = 1 }
        }
        if (wall[g + 3] === wall[g + 3]) {
          const deep = RADIUS[k]! + wall[g + 3]! - (wall[g]! * at[i]! + wall[g + 1]! * at[i + 1]! + wall[g + 2]! * at[i + 2]!)
          if (deep > 0) { at[i]! += wall[g]! * deep; at[i + 1]! += wall[g + 1]! * deep; at[i + 2]! += wall[g + 2]! * deep; touching[k] = 1 }
        }
      }
    }
    // Cloth and skin on the ground: what lies there soon stops sliding, and nothing bounces.
    for (let k = 0; k < COUNT; k++) if (touching[k]) {
      const i = k * 3, grip = k >= KNEE_L ? 0.72 : 0.8
      was[i] = at[i]! - (at[i]! - was[i]!) * grip; was[i + 2] = at[i + 2]! - (at[i + 2]! - was[i + 2]!) * grip
      if (at[i + 1]! > was[i + 1]!) was[i + 1] = at[i + 1]! - (at[i + 1]! - was[i + 1]!) * 0.1
    }
  }
  private hold(p: number, q: number, least: number, most: number): void {
    const { at } = this, i = p * 3, j = q * 3, x = at[j]! - at[i]!, y = at[j + 1]! - at[i + 1]!, z = at[j + 2]! - at[i + 2]!, d = Math.sqrt(x * x + y * y + z * z) || 1e-6
    const want = d < least ? least : d > most ? most : d
    if (want === d) return
    const s = (d - want) / d / (LIGHT[p]! + LIGHT[q]!), m = s * LIGHT[p]!, n = s * LIGHT[q]!
    at[i]! += x * m; at[i + 1]! += y * m; at[i + 2]! += z * m
    at[j]! -= x * n; at[j + 1]! -= y * n; at[j + 2]! -= z * n
  }
  /**
   * Turns one point against another. Both give way by their mass, or a body would push itself along the ground, and hardly any speed
   * comes of it: a joint at its end stops a limb, it does not throw it back.
   */
  private nudge(k: number, against: number, d: Vector3, much: number): void {
    const { at, was } = this, i = k * 3, j = against * 3, sum = LIGHT[k]! + LIGHT[against]!, m = much * LIGHT[k]! / sum, n = -much * LIGHT[against]! / sum, still = 0.85
    at[i]! += d.x * m; at[i + 1]! += d.y * m; at[i + 2]! += d.z * m
    at[j]! += d.x * n; at[j + 1]! += d.y * n; at[j + 2]! += d.z * n
    was[i]! += d.x * m * still; was[i + 1]! += d.y * m * still; was[i + 2]! += d.z * m * still
    was[j]! += d.x * n * still; was[j + 1]! += d.y * n * still; was[j + 2]! += d.z * n * still
  }
  /** Muscles and sinews brake a swinging limb. */
  private brake(): void {
    const { at, was } = this
    for (const [p, q] of LIMBS) for (let j = 0; j < 3; j++) {
      const m = p * 3 + j, n = q * 3 + j, apart = ((at[n]! - was[n]!) - (at[m]! - was[m]!)) * 0.045 / (LIGHT[p]! + LIGHT[q]!)
      was[m]! -= apart * LIGHT[p]!; was[n]! += apart * LIGHT[q]!
    }
  }
  /** Knees bend one way only, thighs do not swing far back or out, and the head does not lie between the shoulder blades. */
  private hinges(): void {
    this.point(HIP_L, a); this.point(HIP_R, b); a.subtractToRef(b, across).normalize()
    this.point(WAIST, up).subtractInPlace(a.addInPlace(b).scaleInPlace(0.5)).normalize()
    // In the world the left side is at -X of someone who looks along +Z.
    Vector3.CrossToRef(across, up, front).scaleInPlace(-1).normalize()
    for (const [hip, knee, foot, side] of [[HIP_L, KNEE_L, FOOT_L, 1], [HIP_R, KNEE_R, FOOT_R, -1]] as const) {
      this.point(knee, thigh).subtractInPlace(this.point(hip, a))
      this.point(foot, shin).subtractInPlace(this.point(knee, b))
      const l = thigh.length()
      const behind = Vector3.Dot(thigh, front) + 0.22 * l
      if (behind < 0) this.nudge(knee, hip, front, -behind * 0.45)
      const outward = Vector3.Dot(thigh, across) * side - 0.55 * l
      if (outward > 0) this.nudge(knee, hip, across, -outward * side * 0.35)
      const inward = Vector3.Dot(thigh, across) * side + 0.3 * l
      if (inward < 0) this.nudge(knee, hip, across, -inward * side * 0.35)
      const above = Vector3.Dot(thigh, up) - 0.55 * l
      if (above > 0) this.nudge(knee, hip, up, -above * 0.35)
      // Straightened too far: the knee gives forward, hip and foot back.
      Vector3.CrossToRef(thigh, shin, a)
      const over = Vector3.Dot(a, across) / (l * l)
      if (over > 0) { Vector3.CrossToRef(across, thigh, b).normalize(); if (Vector3.Dot(b, front) < 0 && Math.abs(Vector3.Dot(thigh, up)) > 0.4 * l) b.scaleInPlace(-1); this.nudge(knee, foot, b, over * l * 0.45) }
    }
    this.point(SHOULDER_L, a); this.point(SHOULDER_R, b); a.subtractToRef(b, across).normalize()
    a.addInPlace(b).scaleInPlace(0.5)
    this.point(WAIST, b); a.subtractToRef(b, up).normalize()
    Vector3.CrossToRef(across, up, front).scaleInPlace(-1).normalize()
    this.point(HEAD, thigh).subtractInPlace(a)
    const back = Vector3.Dot(thigh, front) + 0.09
    if (back < 0) this.nudge(HEAD, WAIST, front, -back * 0.4)
    const low = 0.09 - Vector3.Dot(thigh, up)
    if (low > 0) this.nudge(HEAD, WAIST, up, low * 0.4)
  }
}
