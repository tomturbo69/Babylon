import { Matrix, Mesh, Quaternion, Vector3, VertexBuffer, VertexData } from '@babylonjs/core'
import { lampLit } from './lamplight'
import type { AbstractMesh, TransformNode } from '@babylonjs/core'
import type { Entity } from '@studio/runtime'
import { DEPTH, PARTS, enter, type Segments, type Zone } from './body'
import { CLIPS, JOINTS, PARENTS, type Clip } from './clips'
import { absorb, airborne, flight } from './leap'
import { BLOCK, GUARD, MOVES, figure, pose as strike, type Move, type MoveId } from './moves'
import { clamp, damp } from './util'
import type { Saddle } from './vehicles'
import { WEAPONS, type WeaponId } from './weapons'

export interface Pose {
  /** Metres per second over the ground. */
  speed: number
  grounded: boolean
  /** Raises the weapon. */
  aiming: boolean
  /** Upwards is positive, in radians. */
  pitch: number
  /** Walks backwards. */
  back?: boolean
  /** Metres per second upwards. */
  rising?: number
  /** Bends the knees for a jump. */
  crouch?: boolean
  /** Hangs below a parachute, hands at the straps. */
  hang?: boolean
  /** Falls through the air, belly down. */
  dive?: boolean
  /** At the wheel. */
  sit?: boolean
  /** Fists up, left foot ahead. */
  fight?: boolean
  /** Hides behind the forearms. */
  block?: boolean
  /** On the way back to one's feet: 0 = on hands and knees, 1 = standing. */
  rise?: number
  /** Buckles under pain: 0 = upright, 1 = on the way to the ground. */
  sink?: number
  /** Drags a leg: 1 = the left one, -1 = the right one. */
  limp?: number
  /** At the wheel: where to point the weapon, a direction in the world. */
  point?: Vector3
  /** Rides along instead of driving. */
  ride?: boolean
  /** On a motorbike instead: how one sits there, height and place of the hips, and how far the bars are turned. */
  saddle?: Saddle; seat?: readonly [number, number, number]; bars?: number
  /** Hangs in the seat: 0 = sits, 1 = lifeless. */
  slump?: number
  /** What to do while standing. */
  idle?: 'talk' | 'phone'
}
const N = JOINTS.length, STRIDE = N * 4 + 1
const NECK = 5, HEAD = 6, ARM_L = 8, ARM_R = 12, THIGH_L = 15, THIGH_R = 18
/** Centimetres in the files. */
const CM = 0.01

interface Track { frames: number; rate: number; metres: number; values: Float32Array }
const tracks = new Map<Clip, Track>()
function track(clip: Clip): Track {
  let t = tracks.get(clip)
  if (!t) {
    const raw = atob(clip.data), bytes = Uint8Array.from(raw, c => c.charCodeAt(0)), ints = new Int16Array(bytes.buffer), values = new Float32Array(ints.length)
    for (let i = 0; i < ints.length; i++) values[i] = ints[i]! / (i % STRIDE === STRIDE - 1 ? 10000 : 32767)
    tracks.set(clip, t = { frames: clip.frames, rate: clip.rate, metres: clip.metres, values })
  }
  return t
}
type Q = Float32Array
/** out[o] = a[i] * b[j], quaternions in flat arrays. */
function mul(out: Q, o: number, a: Q, i: number, b: Q, j: number): void {
  const ax = a[i]!, ay = a[i + 1]!, az = a[i + 2]!, aw = a[i + 3]!, bx = b[j]!, by = b[j + 1]!, bz = b[j + 2]!, bw = b[j + 3]!
  out[o] = aw * bx + ax * bw + ay * bz - az * by
  out[o + 1] = aw * by - ax * bz + ay * bw + az * bx
  out[o + 2] = aw * bz + ax * by - ay * bx + az * bw
  out[o + 3] = aw * bw - ax * bx - ay * by - az * bz
}
/** Adds `v` turned by q[i] to out. */
function addTurned(out: Vector3, q: Q, i: number, x: number, y: number, z: number): void {
  const qx = q[i]!, qy = q[i + 1]!, qz = q[i + 2]!, qw = q[i + 3]!
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x)
  out.x += x + qw * tx + qy * tz - qz * ty
  out.y += y + qw * ty + qz * tx - qx * tz
  out.z += z + qw * tz + qx * ty - qy * tx
}
/** Quaternion of the axes x, y, z (columns). */
function fromAxes(out: Q, o: number, x: Vector3, y: Vector3, z: Vector3): void {
  const t = x.x + y.y + z.z
  let a: number, b: number, c: number, w: number
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; w = s / 4; a = (y.z - z.y) / s; b = (z.x - x.z) / s; c = (x.y - y.x) / s }
  else if (x.x > y.y && x.x > z.z) { const s = Math.sqrt(1 + x.x - y.y - z.z) * 2; w = (y.z - z.y) / s; a = s / 4; b = (y.x + x.y) / s; c = (z.x + x.z) / s }
  else if (y.y > z.z) { const s = Math.sqrt(1 + y.y - x.x - z.z) * 2; w = (z.x - x.z) / s; a = (y.x + x.y) / s; b = s / 4; c = (z.y + y.z) / s }
  else { const s = Math.sqrt(1 + z.z - x.x - y.y) * 2; w = (x.y - y.x) / s; a = (z.x + x.z) / s; b = (z.y + y.z) / s; c = s / 4 }
  out[o] = a; out[o + 1] = b; out[o + 2] = c; out[o + 3] = w
}
/** The joints a ragdoll moves: waist, hips, shoulders, head, then elbow and hand, knee and foot, left before right. */
export const JOINT_POINTS = [3, THIGH_L, THIGH_R, ARM_L, ARM_R, HEAD, ARM_L + 1, ARM_L + 2, ARM_R + 1, ARM_R + 2, THIGH_L + 1, THIGH_L + 2, THIGH_R + 1, THIGH_R + 2] as const
const LEGS = [0, 1, 2, THIGH_L, THIGH_L + 1, THIGH_L + 2, THIGH_R, THIGH_R + 1, THIGH_R + 2] as const
const tmp = new Float32Array(16)
const feet = [new Vector3(), new Vector3()] as const, soles = new Float32Array(8)
const v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), v4 = new Vector3(), v5 = new Vector3(), v6 = new Vector3(), axis = new Vector3()
/** Where a bullet met a body. */
export interface BodyHit { zone: Zone; /** Metres along the ray. */ distance: number; /** Joint, and the entry point in its space, in centimetres. */ joint: number; at: Vector3; point: Vector3; depth: number }
const back = new Quaternion()
const entry = { distance: 0 }
const target = new Vector3(), hand = new Vector3(), dir = new Vector3(), aimDir = new Vector3()

/**
 * Moves one of the people in Assets/Models/People: blends recorded walking, running and standing, then bends the arms so that
 * the hands reach the weapon or the wheel. Everything is worked out in the space of the model file, which looks along +Z with its
 * left hand at +X; Babylon mirrors that.
 */
export class HumanRig {
  yaw = 0
  /** How far the body lies on the air, 0 to 1. */
  dive = 0
  private hang = 0
  weapon: WeaponId = 'fists'
  private readonly joints: TransformNode[] = []
  private readonly meshes: AbstractMesh[]
  private readonly guns = new Map<string, TransformNode>()
  private gunNode: TransformNode | null = null
  /** Of this frame: per joint its rotation against the parent, and against the body. */
  private readonly local = new Float32Array(N * 4)
  private readonly model = new Float32Array(N * 4)
  private readonly rest: Vector3[]
  private readonly leg: number
  private readonly walk: Track
  private readonly run: Track
  private readonly sprint = track(CLIPS.m_sprint)
  private readonly stand: Track
  private phase = Math.random()
  private clock = Math.random() * 10
  private speed = 0
  private aim = 0
  private sit = 0
  private air = 0
  private swing = 0
  private kick = 0
  private shown = true
  private readonly muzzleAt = new Vector3()
  // --- Fist fights ---
  private stance = 0
  private block = 0
  private move: Move | null = null
  private moveTime = 0
  private readonly figure = figure()
  /** Offset of the hips from where the recorded motion has them. */
  private readonly shift = new Vector3()
  /** How far blows have bent the body: forward, sideways, turned; and the head on top of that. Springs bring it back. */
  private readonly bent = new Float32Array(6)
  private readonly bending = new Float32Array(6)
  private readonly before = new Float32Array(N * 4)
  private readonly shiftBefore = new Vector3()
  private heightBefore = 0
  private fade = 0

  constructor(private readonly entity: Entity, female = false) {
    const nodes = entity.node.getChildTransformNodes(false)
    for (const name of JOINTS) {
      const n = nodes.find(x => x.name === name)
      if (!n) throw new Error(`${entity.name} has no joint "${name}"`)
      n.rotationQuaternion ??= Quaternion.Identity()
      this.joints.push(n)
    }
    this.rest = this.joints.map(n => n.position.clone())
    this.leg = (this.rest[THIGH_L + 1]!.length() + this.rest[THIGH_L + 2]!.length()) * CM
    this.meshes = [...entity.meshes]
    lampLit(this.meshes)
    this.walk = track(female ? CLIPS.f_walk : CLIPS.m_walk)
    this.run = track(female ? CLIPS.f_run : CLIPS.m_run)
    this.stand = track(female ? CLIPS.f_idle : CLIPS.m_idle)
  }
  /** Hands over an entity with Guns.glb, one node per weapon. */
  equip(guns: Entity): void {
    this.gunNode = guns.node
    lampLit(guns.meshes)
    guns.node.rotationQuaternion = null
    for (const n of guns.node.getChildTransformNodes(false)) if (n.name.startsWith('Gun_') && !n.name.includes(':')) this.guns.set(n.name.slice(4), n)
    this.hold(this.weapon)
  }
  hold(weapon: WeaponId): void {
    this.weapon = weapon
    for (const [name, node] of this.guns) node.setEnabled(this.shown && name === weapon)
  }
  get visible(): boolean { return this.shown }
  set visible(on: boolean) {
    this.shown = on
    for (const m of this.meshes) m.setEnabled(on)
    this.hold(this.weapon)
  }
  /** A copy of this person sitting at a wheel, as one still mesh with the hips at its origin. Drivers of passing cars need no more. `stand`: on its feet, with the soles at the origin. */
  statue(ride = false, slump = 0, saddle?: Saddle, seat?: readonly [number, number, number], stand = false): { mesh: Mesh; body: Segments } | null {
    const { node } = this.entity, skin = this.meshes.find((m): m is Mesh => m instanceof Mesh && !!m.skeleton)
    if (!skin?.skeleton) return null
    const { yaw } = this
    this.yaw = 0
    for (let k = 0; k < 30; k++) this.update(0.05, { speed: 0, grounded: true, aiming: false, pitch: 0, sit: !stand, ride, slump, saddle, seat })
    // Only now: before, the hips were where the last pose had them.
    const low = stand ? 0 : this.hips
    const body = this.segments(new Float32Array(PARTS.length * 7), false)
    for (let i = 0; i < body.length; i += 7) { body[i + 1]! -= low; body[i + 4]! -= low }
    this.yaw = yaw
    node.computeWorldMatrix(true)
    for (const n of node.getDescendants(false)) (n as TransformNode).computeWorldMatrix(true)
    skin.skeleton.prepare(true)
    const world = skin.getWorldMatrix().multiply(node.getWorldMatrix().clone().invert()).multiply(Matrix.Translation(0, -low, 0))
    const data = new VertexData(), positions = Float32Array.from(skin.getPositionData(true, true)!), normals = Float32Array.from(skin.getNormalsData(true, true)!)
    const p = new Vector3()
    for (let i = 0; i < positions.length; i += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(positions[i]!, positions[i + 1]!, positions[i + 2]!, world, p); positions[i] = p.x; positions[i + 1] = p.y; positions[i + 2] = p.z
      Vector3.TransformNormalFromFloatsToRef(normals[i]!, normals[i + 1]!, normals[i + 2]!, world, p); p.normalize(); normals[i] = p.x; normals[i + 1] = p.y; normals[i + 2] = p.z
    }
    data.positions = positions
    data.normals = normals
    data.uvs = Float32Array.from(skin.getVerticesData(VertexBuffer.UVKind)!)
    data.indices = Uint32Array.from(skin.getIndices()!)
    const mesh = new Mesh('driver', skin.getScene())
    data.applyToMesh(mesh)
    mesh.material = skin.material
    mesh.sideOrientation = world.determinant() < 0 ? 1 - skin.sideOrientation! : skin.sideOrientation!
    mesh.isPickable = false
    mesh.isVisible = false
    return { mesh, body }
  }
  punch(): void { this.swing = 1 }
  /** Starts a blow; `update` carries it out. */
  strike(id: MoveId): void { this.move = MOVES[id]; this.moveTime = 0; this.stance = Math.max(this.stance, 0.5) }
  /** How far the hands are clenched. */
  get fists(): number { return this.stance > 0.02 ? Math.min(1, this.stance * 1.2) : 0 }
  /** The blow under way and how much of it is over. */
  get striking(): Move | null { return this.move }
  get progress(): number { return this.move ? this.moveTime / this.move.seconds : 1 }
  drop(): void { if (this.move) { this.move = null; this.blend(0.18) } }
  /** Someone landed a blow that pushes along (x, z) in the world. `spin` turns the head, `head` is how much of it the head takes. */
  flinch(x: number, z: number, power: number, spin: number, head: number): void {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), ahead = x * s + z * c, left = -(x * c - z * s), b = this.bending, k = 3 + power * 7
    b[0]! += ahead * k * (1.25 - head * 0.6); b[1]! -= left * k * 0.8; b[2]! -= spin * k * 0.5
    b[3]! += ahead * k * 1.5 * head; b[4]! -= left * k * head; b[5]! -= spin * k * 1.5 * head
  }
  /** Goes over smoothly from the current pose to whatever comes next. */
  blend(seconds: number): void { this.before.set(this.local); this.shiftBefore.copyFrom(this.shift); this.heightBefore = this.height; this.fade = this.fadeTime = seconds }
  private fadeTime = 1
  // --- Leaps ---
  private readonly flight = flight()
  /** Seconds in the air, and since landing. */
  private airTime = 0
  private landTime = 9
  private landing = 0
  private crouch = 0
  /** 0 = up from standing, 1 = at a run. */
  private rush = 0
  /** Speed upwards at take-off. */
  private spring = 5
  private falling = 0
  /** The left leg goes first. */
  private leftLeads = true
  /** How a foot is turned that stands flat. */
  private flat: Float32Array | null = null
  /** Where a joint is in the world. */
  joint(name: 'head' | 'chest' | 'fistL' | 'fistR' | 'footL' | 'footR', out: Vector3): Vector3 {
    this.place(name === 'head' ? HEAD : name === 'chest' ? 4 : name === 'fistL' ? ARM_L + 2 : name === 'fistR' ? ARM_R + 2 : name === 'footL' ? THIGH_L + 2 : THIGH_R + 2, out)
    if (name === 'head') out.y += 0.09
    this.toWorld(out, true)
    return out
  }
  // --- Shot at ------------------------------------------------------------------------------------------------------------
  private readonly shape: Segments = new Float32Array(PARTS.length * 7)
  /** The body as bullets see it, in the world or in the axes of the figure. */
  private segments(out: Segments, world = true): Segments {
    for (let j = 0; j < N; j++) this.chain(j)
    PARTS.forEach((p, k) => {
      const a = this.place(p.from, v1), b = this.place(p.to, v2)
      if (p.past) addTurned(b, this.model, (p.to === HEAD ? HEAD : p.joint) * 4, p.past, 0, 0)
      if (p.from === p.to) { a.copyFrom(b); addTurned(a, this.model, HEAD * 4, -0.05, 0, 0) }
      if (world) { this.toWorld(a, true); this.toWorld(b, true) } else { a.x = -a.x; b.x = -b.x }
      out.set([a.x, a.y, a.z, b.x, b.y, b.z, p.radius], k * 7)
    })
    return out
  }
  /** Where a ray enters this body, if it does. */
  hit(from: Vector3, way: Vector3, range: number, slack = 0): BodyHit | null {
    if (!this.shown) return null
    const k = enter(this.segments(this.shape), from, way, range, entry, slack)
    if (k < 0) return null
    const part = PARTS[k]!, point = from.add(way.scale(entry.distance)), at = this.fromWorld(point.clone(), true).subtractInPlace(this.place(part.joint, v1))
    const { model } = this, j = part.joint * 4
    tmp[12] = -model[j]!; tmp[13] = -model[j + 1]!; tmp[14] = -model[j + 2]!; tmp[15] = model[j + 3]!
    const local = new Vector3()
    addTurned(local, tmp, 12, at.x, at.y, at.z)
    return { zone: part.zone, distance: entry.distance, joint: part.joint, at: local.scaleInPlace(1 / CM), point, depth: DEPTH[part.zone] }
  }
  get nodeAt(): Vector3 { return this.entity.node.position }
  static nameOf(joint: number): string { return JOINTS[joint]! }
  /** A point on the body, as `hit` found it, in the world. */
  spot(joint: number, at: Vector3, out: Vector3): Vector3 {
    this.place(joint, out)
    addTurned(out, this.model, joint * 4, at.x * CM, at.y * CM, at.z * CM)
    this.toWorld(out, true)
    return out
  }
  private sore: { joint: number; at: Vector3; both: boolean; left: number } | null = null
  private grasp = 0
  /** Presses a hand, or both, on a wound. */
  clutch(joint: number, at: Vector3, seconds: number, both = false): void { this.sore = { joint, at: at.clone(), both, left: seconds } }
  calmDown(): void { this.sore = null; this.grasp = 0 }
  get clutching(): number { return this.grasp }
  private holdWound(): void {
    const { sore, grasp } = this
    if (!sore || grasp < 0.02) return
    const p = this.place(sore.joint, hand)
    addTurned(p, this.model, sore.joint * 4, sore.at.x * CM, sore.at.y * CM, sore.at.z * CM)
    // Hands do not reach the back, nor the shins of someone who stands.
    const chest = this.place(4, v6)
    p.z = Math.max(p.z, chest.z + 0.1); p.y = Math.max(p.y, chest.y - 0.62)
    const x = p.x, y = p.y, z = p.z, own = sore.joint >= 8 && sore.joint <= 10 ? 1 : sore.joint >= 12 && sore.joint <= 14 ? -1 : 0
    const gun = this.weapon !== 'fists' && !sore.both
    // The palm lies on it, so the wrist stays a little beside and in front.
    if (own <= 0) { target.set(x + 0.075, y + 0.015, z + 0.055); this.reach(ARM_L, 0.7, grasp, -1, -0.2) }
    if (own > 0 || (sore.both && own === 0 && !gun)) { target.set(x - 0.075, y - 0.03, z + 0.06); this.reach(ARM_R, -0.7, grasp, -1, -0.2) }
  }
  // --- Limp ---------------------------------------------------------------------------------------------------------------
  private readonly model0 = new Float32Array(N * 4)
  private readonly points0: Vector3[] = Array.from({ length: JOINT_POINTS.length }, () => new Vector3())
  private readonly points1: Vector3[] = Array.from({ length: JOINT_POINTS.length }, () => new Vector3())
  private readonly turns = new Float32Array(4 * 8)
  /** Hands the body over to a ragdoll: notes the pose it starts from and returns its points in the world. */
  letGo(out: Float32Array): void {
    this.move = null
    this.stance = this.grasp = 0
    this.sore = null
    this.bent.fill(0); this.bending.fill(0)
    for (let j = 0; j < N; j++) this.chain(j)
    this.model0.set(this.model)
    JOINT_POINTS.forEach((j, k) => {
      const p = this.place(j, this.points0[k]!)
      if (j === HEAD) addTurned(p, this.model, HEAD * 4, 0.09, 0, 0)
      v1.copyFrom(p); this.toWorld(v1, true)
      out.set([v1.x, v1.y, v1.z], k * 3)
    })
  }
  /** Quaternion o of `turns`: from the axes at the start to the axes now, given one direction across and one along the body. */
  private frame(o: number, across0: Vector3, along0: Vector3, across1: Vector3, along1: Vector3): void {
    const axes = (at: number, x: Vector3, y: Vector3) => {
      const Y = v3.copyFrom(y).normalize(), Z = Vector3.CrossToRef(x, Y, v4).normalize(), X = Vector3.CrossToRef(Y, Z, v5)
      fromAxes(tmp, at, X, Y, Z)
    }
    axes(0, across0, along0); axes(4, across1, along1)
    tmp[0] = -tmp[0]!; tmp[1] = -tmp[1]!; tmp[2] = -tmp[2]!
    mul(this.turns, o * 4, tmp, 4, tmp, 0)
  }
  /** turns[o] = turns[from], bent on so that the bone a-b points where it does now. */
  private follow(o: number, from: number, a: number, b: number): void {
    const { turns, points0: p, points1: q } = this, d = v1.setAll(0), s = p[b]!.subtractToRef(p[a]!, v2)
    addTurned(d, turns, from * 4, s.x, s.y, s.z)
    d.normalize()
    const e = q[b]!.subtractToRef(q[a]!, v2).normalize(), c = Vector3.CrossToRef(d, e, v3), w = 1 + Vector3.Dot(d, e)
    if (w < 1e-4) tmp.set([1, 0, 0, 0], 0); else { const l = Math.hypot(c.x, c.y, c.z, w); tmp.set([c.x / l, c.y / l, c.z / l, w / l], 0) }
    mul(tmp, 4, tmp, 0, turns, from * 4)
    turns.set(tmp.subarray(4, 8), o * 4)
  }
  /** Puts the figure where the ragdoll is. The node has to stand upright. */
  drape(points: Float32Array): void {
    const { points0: p, points1: q, turns, model, model0, local } = this
    for (let k = 0; k < q.length; k++) this.fromWorld(q[k]!.set(points[k * 3]!, points[k * 3 + 1]!, points[k * 3 + 2]!), true)
    const mid = (list: Vector3[], a: number, b: number) => list[a]!.add(list[b]!).scaleInPlace(0.5), diff = (list: Vector3[], a: number, b: number) => list[a]!.subtract(list[b]!)
    this.frame(0, diff(p, 1, 2), p[0]!.subtract(mid(p, 1, 2)), diff(q, 1, 2), q[0]!.subtract(mid(q, 1, 2)))
    this.frame(1, diff(p, 3, 4), mid(p, 3, 4).subtract(p[0]!), diff(q, 3, 4), mid(q, 3, 4).subtract(q[0]!))
    // The neck starts between the shoulders.
    const neck0 = mid(p, 3, 4), neck1 = mid(q, 3, 4), l3 = p[3]!.clone(), r3 = q[3]!.clone()
    p[3]!.copyFrom(neck0); q[3]!.copyFrom(neck1); this.follow(2, 1, 3, 5); p[3]!.copyFrom(l3); q[3]!.copyFrom(r3)
    const put = (joint: number, turn: number) => mul(model, joint * 4, turns, turn * 4, model0, joint * 4)
    put(0, 0); put(1, 0); put(2, 0); put(4, 1); put(5, 1); put(HEAD, 2); put(7, 1); put(11, 1)
    // The middle of the back shares the bend.
    let same = 0
    for (let i = 0; i < 4; i++) same += turns[i]! * turns[4 + i]!
    let l = 0
    for (let i = 0; i < 4; i++) { tmp[8 + i] = turns[i]! + turns[4 + i]! * (same < 0 ? -1 : 1); l += tmp[8 + i]! ** 2 }
    l = Math.sqrt(l) || 1
    for (let i = 0; i < 4; i++) tmp[8 + i] = tmp[8 + i]! / l
    mul(model, 3 * 4, tmp, 8, model0, 3 * 4)
    for (const [first, base, a, b, c] of [[ARM_L, 1, 3, 6, 7], [ARM_R, 1, 4, 8, 9], [THIGH_L, 0, 1, 10, 11], [THIGH_R, 0, 2, 12, 13]] as const) {
      this.follow(3, base, a, b); put(first, 3)
      this.follow(4, 3, b, c); put(first + 1, 4); put(first + 2, 4)
    }
    local.set(model.subarray(0, 4), 0)
    for (let j = 1; j < N; j++) {
      const m = PARENTS[j]! * 4
      tmp[0] = -model[m]!; tmp[1] = -model[m + 1]!; tmp[2] = -model[m + 2]!; tmp[3] = model[m + 3]!
      mul(local, j * 4, tmp, 0, model, j * 4)
    }
    this.height = 0
    this.shift.setAll(0)
    const hips = this.place(THIGH_L, v1).add(this.place(THIGH_R, v2)).scaleInPlace(0.5)
    this.shift.copyFrom(mid(q, 1, 2)).subtractInPlace(hips)
    this.write()
  }
  /** Faces another way without moving a limb in the world. */
  rebase(yaw: number): void {
    const a = yaw - this.yaw, c = Math.cos(a), s = Math.sin(a), { shift } = this
    this.yaw = yaw
    tmp[0] = tmp[2] = 0; tmp[1] = Math.sin(a / 2); tmp[3] = Math.cos(a / 2)
    mul(tmp, 4, tmp, 0, this.local, 0)
    this.local.set(tmp.subarray(4, 8), 0)
    shift.set(shift.x * c + shift.z * s, shift.y, shift.z * c - shift.x * s)
  }
  // --- A weapon that slips out of the hand -----------------------------------------------------------------------------------
  private lost: { speed: Vector3; spin: number } | null = null
  loseGun(speed: Vector3): void { if (this.gunNode && this.weapon !== 'fists') this.lost = { speed: speed.clone().addInPlaceFromFloats(0, 1.1, 0), spin: 5 + Math.random() * 6 } }
  private dropGun(dt: number, ground: number): void {
    const node = this.gunNode, { lost } = this
    if (!node || !lost || !lost.spin) return
    lost.speed.y -= 9.81 * dt
    node.position.addInPlace(lost.speed.scale(dt))
    node.rotation.x += lost.spin * dt; node.rotation.z += lost.spin * 0.7 * dt
    if (node.position.y > ground + 0.03) return
    node.position.y = ground + 0.03
    // It comes to rest on its side.
    node.rotation.x = 0; node.rotation.z = Math.PI / 2
    lost.spin = 0
  }
  /** One frame of lying about. */
  lie(dt: number, points: Float32Array, ground: number): void {
    if (!this.shown) return
    this.drape(points)
    if (this.lost) this.dropGun(dt, ground); else this.gunNode?.position.set(0, -20, 0)
  }
  recoil(): void { this.kick = 1 }
  /** Where shots leave the weapon. */
  muzzle(out: Vector3): Vector3 { return out.copyFrom(this.muzzleAt) }

  /** Mixes a moment of a clip into `local`. */
  private mix(t: Track, frame: number, weight: number): void {
    if (weight <= 0) return
    const { local } = this, v = t.values, f = ((frame % t.frames) + t.frames) % t.frames, i = Math.floor(f), k = f - i, a = i * STRIDE, b = ((i + 1) % t.frames) * STRIDE
    for (let j = 0; j < N * 4; j += 4) {
      const flip = v[a + j]! * v[b + j]! + v[a + j + 1]! * v[b + j + 1]! + v[a + j + 2]! * v[b + j + 2]! + v[a + j + 3]! * v[b + j + 3]! < 0 ? -k : k
      const x = v[a + j]! * (1 - k) + v[b + j]! * flip, y = v[a + j + 1]! * (1 - k) + v[b + j + 1]! * flip, z = v[a + j + 2]! * (1 - k) + v[b + j + 2]! * flip, w = v[a + j + 3]! * (1 - k) + v[b + j + 3]! * flip
      const s = local[j]! * x + local[j + 1]! * y + local[j + 2]! * z + local[j + 3]! * w < 0 ? -weight : weight
      local[j] = local[j]! + x * s; local[j + 1] = local[j + 1]! + y * s; local[j + 2] = local[j + 2]! + z * s; local[j + 3] = local[j + 3]! + w * s
    }
    this.height += (v[a + STRIDE - 1]! * (1 - k) + v[b + STRIDE - 1]! * k) * weight
  }
  private height = 0
  private sinking = 0
  private lame = 0
  private pointing: Vector3 | null = null
  private ride = false
  private slump = 0
  /** How far the weapon is up. */
  get drawn(): number { return this.aim }
  /** Height of the hip joint above the feet. */
  get hips(): number { return this.height * this.leg }
  private normalize(): void {
    const { local } = this
    for (let j = 0; j < N * 4; j += 4) {
      const l = Math.hypot(local[j]!, local[j + 1]!, local[j + 2]!, local[j + 3]!) || 1
      local[j] = local[j]! / l; local[j + 1] = local[j + 1]! / l; local[j + 2] = local[j + 2]! / l; local[j + 3] = local[j + 3]! / l
    }
  }
  /** Bends a joint about its own hinge. */
  private bend(joint: number, angle: number): void {
    tmp[0] = tmp[1] = 0; tmp[2] = Math.sin(angle / 2); tmp[3] = Math.cos(angle / 2)
    mul(tmp, 4, this.local, joint * 4, tmp, 0)
    this.local.set(tmp.subarray(4, 8), joint * 4)
  }
  /** Turns a joint about an axis of the body. Needs its parent's entry in `model`. */
  private twist(joint: number, x: number, y: number, z: number, angle: number): void {
    const s = Math.sin(angle / 2), p = PARENTS[joint]! * 4, { local, model } = this
    tmp[0] = x * s; tmp[1] = y * s; tmp[2] = z * s; tmp[3] = Math.cos(angle / 2)
    mul(tmp, 4, tmp, 0, model, p)
    mul(tmp, 8, tmp, 4, local, joint * 4)
    tmp[0] = -model[p]!; tmp[1] = -model[p + 1]!; tmp[2] = -model[p + 2]!; tmp[3] = model[p + 3]!
    mul(local, joint * 4, tmp, 0, tmp, 8)
  }
  private chain(joint: number): void {
    const p = PARENTS[joint]!
    if (p < 0) this.model.set(this.local.subarray(0, 4), 0); else mul(this.model, joint * 4, this.model, p * 4, this.local, joint * 4)
  }
  /** Position of a joint in the body, metres above the feet. `model` has to be current down to its parent. */
  private place(joint: number, out: Vector3): Vector3 {
    out.set(0, 0, 0)
    for (let j = joint; j > 0; j = PARENTS[j]!) { const r = this.rest[j]!; addTurned(out, this.model, PARENTS[j]! * 4, r.x * CM, r.y * CM, r.z * CM) }
    out.addInPlaceFromFloats(this.shift.x, this.height * this.leg + this.shift.y, this.shift.z)
    return out
  }
  /** Bends an arm or a leg so that its end gets to `target`. The elbow or knee gives way towards the pole. */
  private reach(arm: number, poleX: number, weight: number, poleY = -1, poleZ = -0.15): void {
    if (weight < 0.01) return
    const { local, model } = this, shoulder = this.place(arm, v1), L1 = this.rest[arm + 1]!.length() * CM, L2 = this.rest[arm + 2]!.length() * CM
    const to = target.subtractToRef(shoulder, v2), d = clamp(to.length(), 0.12, L1 + L2 - 0.004)
    to.normalize()
    const c = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1), s = Math.sqrt(1 - c * c)
    const pole = v3.set(poleX, poleY, poleZ), along = Vector3.Dot(pole, to)
    pole.set(pole.x - to.x * along, pole.y - to.y * along, pole.z - to.z * along).normalize()
    const upper = v4.set(to.x * c + pole.x * s, to.y * c + pole.y * s, to.z * c + pole.z * s)
    const fore = v5.set((to.x * d - upper.x * L1) / L2, (to.y * d - upper.y * L1) / L2, (to.z * d - upper.z * L1) / L2).normalize()
    // Bones point along their X axis and the elbow bends about Z, towards -Y.
    const hinge = Vector3.CrossToRef(fore, upper, axis)
    if (hinge.lengthSquared() < 1e-8) Vector3.CrossToRef(pole, upper, hinge)
    hinge.normalize()
    const p = PARENTS[arm]! * 4
    const solve = (joint: number, x: Vector3, parent: Q, pi: number) => {
      fromAxes(tmp, 0, x, Vector3.CrossToRef(hinge, x, v6), hinge)
      tmp[4] = -parent[pi]!; tmp[5] = -parent[pi + 1]!; tmp[6] = -parent[pi + 2]!; tmp[7] = parent[pi + 3]!
      mul(tmp, 8, tmp, 4, tmp, 0)
      const j = joint * 4, sign = local[j]! * tmp[8]! + local[j + 1]! * tmp[9]! + local[j + 2]! * tmp[10]! + local[j + 3]! * tmp[11]! < 0 ? -weight : weight
      let l = 0
      for (let i = 0; i < 4; i++) { local[j + i] = local[j + i]! * (1 - weight) + tmp[8 + i]! * sign; l += local[j + i]! ** 2 }
      l = Math.sqrt(l)
      for (let i = 0; i < 4; i++) local[j + i] = local[j + i]! / l
      this.chain(joint)
    }
    solve(arm, upper, model, p)
    solve(arm + 1, fore, model, arm * 4)
    this.chain(arm + 2)
  }

  update(dt: number, pose: Pose): void {
    if (!this.shown) return
    this.lost = null
    if (this.sore && (this.sore.left -= dt) <= 0) this.sore = null
    this.grasp = damp(this.grasp, this.sore ? 1 : 0, this.sore ? 11 : 4, dt)
    this.sinking = damp(this.sinking, pose.sink ?? 0, 9, dt)
    this.lame = pose.limp ?? 0
    this.pointing = pose.point ?? null
    this.ride = !!pose.ride
    this.slump = pose.slump ?? 0
    this.saddle = pose.saddle ?? null
    if (pose.seat) this.perch = pose.seat
    this.turned = pose.bars ?? 0
    this.aim = damp(this.aim, pose.aiming ? 1 : 0, 14, dt)
    const rising = pose.rising ?? 0
    if (!pose.grounded) {
      if (!this.airTime) { this.rush = clamp((this.speed - 1.2) / 2.6, 0, 1); this.spring = Math.max(3.6, rising); this.leftLeads = this.ahead(); this.landTime = 9 }
      this.airTime += dt
      this.falling = rising
    } else {
      // A kerb is no jump.
      if (this.airTime > 0.14) { this.landTime = 0; this.landing = clamp(-this.falling / 8.5, 0.2, 1) }
      this.airTime = 0
    }
    this.landTime += dt
    this.crouch = damp(this.crouch, pose.crouch ? 1 : 0, 26, dt)
    this.air = damp(this.air, pose.grounded ? 0 : 1, pose.grounded ? 26 : 17, dt)
    this.hang = damp(this.hang, pose.hang ? 1 : 0, 7, dt)
    this.dive = damp(this.dive, pose.dive ? 1 : 0, 4, dt)
    this.sit = pose.sit ? 1 : 0
    this.swing = Math.max(0, this.swing - dt * 3)
    this.kick = damp(this.kick, 0, 16, dt)
    this.speed = damp(this.speed, pose.speed, 12, dt)
    if (this.move && (this.moveTime += dt) >= this.move.seconds) this.move = null
    this.stance = damp(this.stance, pose.fight || this.move ? 1 : 0, this.move ? 22 : 9, dt)
    this.block = damp(this.block, pose.block ? 1 : 0, 20, dt)
    this.shift.setAll(0)
    // Stiff enough to snap back within half a second, soft enough to overshoot a little.
    for (let k = 0, left = Math.min(dt, 0.05); k < 2; k++) for (let i = 0; i < 6; i++) {
      this.bending[i]! += (-190 * this.bent[i]! - 17 * this.bending[i]!) * left / 2
      this.bent[i] = clamp(this.bent[i]! + this.bending[i]! * left / 2, -0.95, 0.95)
    }
    this.clock += dt
    this.fade = Math.max(0, this.fade - dt)
    const { speed } = this
    this.local.fill(0)
    this.height = 0
    if (this.sit) this.mix(track(CLIPS.m_sit), this.clock * 10, 1)
    else {
      // Strides get longer with speed first, then faster.
      const moving = clamp(speed / 0.9, 0, 1), running = clamp((speed - 1.9) / 1.1, 0, 1), fast = clamp((speed - 3.4) / 1.6, 0, 1)
      const metres = (this.walk.metres * (1 - running) + (this.run.metres * (1 - fast) + this.sprint.metres * fast) * running) * this.leg / 0.8
      this.phase = (this.phase + (pose.back ? -1 : 1) * dt * (1 - 0.92 * this.air) * Math.min(Math.max(speed, 0.5) / metres, 2.1) + 1) % 1
      const idle = pose.idle ? track(pose.idle === 'talk' ? CLIPS.m_talk : CLIPS.m_phone) : this.stand
      this.mix(idle, this.clock * idle.rate, 1 - moving)
      this.mix(this.walk, this.phase * this.walk.frames, moving * (1 - running))
      this.mix(this.run, this.phase * this.run.frames, moving * running * (1 - fast))
      this.mix(this.sprint, this.phase * this.sprint.frames, moving * running * fast)
    }
    this.normalize()
    if (!this.sit) this.brace(clamp(speed / 0.9, 0, 1), pose.rise)
    if (!this.sit) this.leap()
    this.finish(pose.pitch)
  }

  private legs(): void { for (const j of LEGS) this.chain(j) }
  /** Whether the left foot is the one in front. */
  private ahead(): boolean { return this.place(THIGH_L + 2, v1).z >= this.place(THIGH_R + 2, v2).z }
  /** Keeps the feet where the pose so far has them, before the hips move. */
  private plant(): void {
    const { model } = this
    this.legs()
    this.place(THIGH_L + 2, feet[0]); this.place(THIGH_R + 2, feet[1])
    soles.set(model.subarray((THIGH_L + 2) * 4, (THIGH_L + 3) * 4), 0); soles.set(model.subarray((THIGH_R + 2) * 4, (THIGH_R + 3) * 4), 4)
  }
  /** Turns foot `k` as `from` has it, by so much of the way. */
  private sole(k: number, from: Float32Array, weight: number): void {
    const { local, model } = this, leg = k ? THIGH_R : THIGH_L, calf = (leg + 1) * 4, j = (leg + 2) * 4
    tmp[0] = -model[calf]!; tmp[1] = -model[calf + 1]!; tmp[2] = -model[calf + 2]!; tmp[3] = model[calf + 3]!
    mul(tmp, 4, tmp, 0, from, k * 4)
    const sign = tmp[4]! * local[j]! + tmp[5]! * local[j + 1]! + tmp[6]! * local[j + 2]! + tmp[7]! * local[j + 3]! < 0 ? -weight : weight
    let l = 0
    for (let i = 0; i < 4; i++) { local[j + i] = local[j + i]! * (1 - weight) + tmp[4 + i]! * sign; l += local[j + i]! ** 2 }
    l = Math.sqrt(l) || 1
    for (let i = 0; i < 4; i++) local[j + i] = local[j + i]! / l
  }
  /** Bends the knees before and after a jump and carries legs and chest through the air. */
  private leap(): void {
    if (!this.flat) {
      // Measured once, from standing still.
      const now = this.local.slice(), { height } = this
      this.local.fill(0); this.mix(this.stand, 0, 1); this.normalize(); this.plant()
      this.flat = soles.slice()
      this.local.set(now); this.height = height
    }
    // Legs that swing in a run cannot give way as far as two that stand.
    const land = absorb(this.landTime, this.landing) * (1 - 0.45 * this.rush), bow = Math.max(this.crouch * (0.62 - 0.34 * clamp(this.speed / 4, 0, 1)), land), low = bow * (1 - this.air)
    if (low > 0.01) {
      this.plant()
      this.shift.y -= 0.42 * low * this.leg / 0.8; this.shift.z -= 0.07 * low
      this.lean(0, 1, 0, 0, 0.32 * low)
      this.legs()
      const weight = Math.min(1, low * 6)
      for (let k = 0; k < 2; k++) {
        const leg = k ? THIGH_R : THIGH_L
        target.copyFrom(feet[k]!)
        this.reach(leg, k ? -0.16 : 0.16, weight, 0.25, 1)
        this.sole(k, soles, weight)
      }
      this.chain(3)
      this.lean(4, 1, 0, 0, 0.55 * low)
      this.chain(4); this.chain(5)
      this.lean(HEAD, 1, 0, 0, -0.55 * low)
    }
    const air = this.move ? 0 : this.air
    if (air < 0.01) return
    const { flight: f, leftLeads } = this, down = -this.falling / this.spring
    airborne(down > 1 ? 1 + Math.min(1, (down - 1) / 1.2) : Math.max(-1, down), this.rush, f)
    // Nobody hangs still during a long fall.
    const wild = clamp(down - 1.25, 0, 1) * (1 - Math.max(this.hang, this.dive))
    this.lean(0, 1, 0, 0, (f.lean * 0.45 * (1 - Math.max(this.hang, this.dive)) + 1.25 * this.dive) * air)
    this.legs()
    for (let k = 0; k < 2; k++) {
      const first = (k === 0) === leftLeads, to = first ? f.lead : f.trail, leg = k ? THIGH_R : THIGH_L, side = k ? -1 : 1, pedal = Math.sin(this.clock * 8 + k * Math.PI) * wild
      this.place(leg, target).addInPlaceFromFloats(to[0]! * side * this.leg, to[1]! * this.leg + 0.05 * pedal, (to[2]! + 0.16 * pedal) * this.leg)
      this.reach(leg, side * 0.1, air, 0.25, 1)
      this.sole(k, this.flat, air)
      this.lean(leg + 2, 1, 0, 0, (first ? f.toeLead : f.toeTrail) * air)
    }
    this.chain(3)
    this.lean(4, 1, 0, 0, f.lean * 0.7 * air)
    this.chain(4); this.chain(5)
    // Looks where it is going to land.
    this.lean(HEAD, 1, 0, 0, (-f.lean * 0.6 + 0.22 * clamp(down, 0, 1)) * air)
  }
  /** Arms drive a jump and keep the balance. Whoever carries something keeps hold of it. */
  private swingArms(): void {
    const up = Math.max(this.hang, this.dive)
    if (up > 0.02) {
      const h = this.hang / (this.hang + this.dive)
      for (let k = 0; k < 2; k++) {
        const side = k ? -1 : 1
        // At the straps beside the head, or stretched out to both sides with the hands ahead.
        this.place(NECK, target).addInPlaceFromFloats(side * (0.27 * h + 0.52 * (1 - h)), 0.36 * h + (-0.12 + 0.02 * Math.sin(this.clock * 11 + k)) * (1 - h), 0.1 * h + 0.24 * (1 - h))
        this.reach(k ? ARM_R : ARM_L, side * 0.9, up, -0.6, -0.2)
      }
      return
    }
    const { flight: f, leftLeads } = this, air = this.move ? 0 : this.air * (1 - this.stance)
    const wind = this.crouch * (1 - air) * (1 - 0.6 * clamp(this.speed / 4, 0, 1)), land = absorb(this.landTime, this.landing) * (1 - 0.5 * this.rush) * (1 - air)
    const free = (1 - this.aim) * (1 - this.stance), weight = Math.max(air, wind, Math.min(1, land * 1.6)) * free
    if (weight < 0.01) return
    const wild = clamp(-this.falling / this.spring - 1.25, 0, 1) * air, both = this.weapon !== 'fists' && !!WEAPONS[this.weapon].twoHanded
    if (both) {
      // A long gun is held level in front of the body.
      this.place(NECK, target).addInPlaceFromFloats(-0.2, -0.3 + 0.04 * air, 0.3); this.reach(ARM_R, -0.5, weight, -1, -0.45)
      this.place(NECK, target).addInPlaceFromFloats(-0.12, -0.28 + 0.04 * air, 0.46); this.reach(ARM_L, 0.4, weight)
      return
    }
    for (let k = 0; k < 2; k++) {
      const side = k ? -1 : 1, to = (k === 0) === leftLeads ? f.armLead : f.armTrail, w = air / (air + wind + land + 1e-4), g = wind / (wind + land + 1e-4), turn = this.clock * 9 + k * 2.2
      // Back before the jump, forward and down when landing.
      const x = 0.27 * g + 0.33 * (1 - g), y = -0.5 * g - 0.44 * (1 - g), z = -0.3 * g + 0.27 * (1 - g)
      this.place(NECK, target).addInPlaceFromFloats(side * (to[0]! * w + x * (1 - w)), to[1]! * w + y * (1 - w) + 0.12 * wild * Math.sin(turn), to[2]! * w + z * (1 - w) + 0.12 * wild * Math.cos(turn))
      this.reach(k ? ARM_R : ARM_L, side * 0.75, weight * (k && this.weapon !== 'fists' ? 0.6 : 1), -1, -0.45)
    }
  }

  /** Turns a joint about an axis of the body, the root included. */
  private lean(joint: number, x: number, y: number, z: number, angle: number): void {
    if (Math.abs(angle) < 0.001) return
    if (joint) { this.twist(joint, x, y, z, angle); return }
    const s = Math.sin(angle / 2)
    tmp[0] = x * s; tmp[1] = y * s; tmp[2] = z * s; tmp[3] = Math.cos(angle / 2)
    mul(tmp, 4, tmp, 0, this.local, 0)
    this.local.set(tmp.subarray(4, 8), 0)
  }
  /** Stance, blows, blows taken and getting up: moves the hips and the chest while the feet stay where they stand. */
  private brace(moving: number, rise = 1): void {
    const { stance, bent, figure: f, shift, grasp } = this, down = Math.max(1 - rise, this.sinking * 0.75 + grasp * 0.12)
    // Whoever limps drops on to the bad leg and gets off it quickly.
    const step = this.lame ? Math.max(0, Math.sin(this.phase * Math.PI * 2 + (this.lame > 0 ? 0 : Math.PI))) * moving : 0
    let shaken = 0
    for (let i = 0; i < 6; i++) shaken += Math.abs(bent[i]!)
    if (stance < 0.01 && shaken < 0.01 && down < 0.01 && step < 0.01) return
    if (this.move) strike(this.move, this.moveTime / this.move.seconds, f)
    else {
      f.yaw = f.hip = f.lean = f.side = 0
      for (let i = 0; i < 3; i++) { f.r[i] = GUARD.r[i]!; f.l[i] = GUARD.l[i]!; f.shift[i] = 0; f.f[i] = GUARD.footR[i]!; f.g[i] = GUARD.footL[i]! }
      f.f[3] = f.g[3] = 0
    }
    // Where the recorded motion has the feet, and how they are turned.
    this.plant()

    // Boxers never stand still.
    const bounce = this.move ? 0 : Math.sin(this.clock * 7.5) * 0.014 * stance * (1 - moving)
    shift.set(f.shift[0]! * stance, (-0.055 + f.shift[1]! - 0.05 * this.block) * stance + bounce - 0.42 * down, f.shift[2]! * stance - 0.05 * down)
    shift.x -= bent[1]! * 0.1; shift.z += bent[0]! * 0.14
    shift.y -= 0.075 * step
    const turn = (GUARD.hip * (1 - 0.5 * moving) + f.hip) * stance
    this.lean(0, 0, 1, 0, turn)
    this.lean(0, 1, 0, 0, f.lean * 0.4 * stance + bent[0]! * 0.25 + 0.3 * down)
    this.lean(0, 0, 0, 1, f.side * 0.6 * stance - 0.13 * step * this.lame)
    this.chain(0); this.chain(1); this.chain(2)
    const legs = Math.max(stance, Math.min(1, shaken * 3), Math.min(1, down * 4), Math.min(1, step * 4)), c = Math.cos(turn), s = Math.sin(turn)
    for (let k = 0; k < 2; k++) {
      const leg = k ? THIGH_R : THIGH_L, at = feet[k]!, own = k ? GUARD.footR : GUARD.footL, to = k ? f.f : f.g, lift = to[3]! * stance, still = stance * (1 - moving)
      target.set(at.x + own[0]! * still, at.y, at.z + own[2]! * still)
      if (k) target.y += 0.035 * still
      target.set(target.x * (1 - lift) + to[0]! * lift, target.y * (1 - lift) + to[1]! * lift, target.z * (1 - lift) + to[2]! * lift)
      this.reach(leg, s + (k ? -0.12 : 0.12), legs, 0.25, c)
      // The sole stays flat; the toes of a kicking foot point.
      this.sole(k, soles, legs * (1 - lift))
    }
    this.lean(3, 0, 1, 0, (GUARD.yaw + f.yaw) * stance + bent[2]!)
    this.chain(3)
    this.lean(4, 1, 0, 0, (0.13 + f.lean * 0.6 + 0.16 * this.block) * stance + bent[0]! * 0.75 + 0.55 * down)
    this.chain(4)
    this.lean(4, 0, 0, 1, f.side * 0.4 * stance + bent[1]!)
    this.chain(4); this.chain(5)
    // Eyes on the opponent, whatever the shoulders do.
    this.lean(HEAD, 0, 1, 0, -(turn + (GUARD.yaw + f.yaw) * stance) * 0.85 + bent[5]!)
    this.lean(HEAD, 1, 0, 0, -(f.lean * 0.7 + 0.05) * stance + bent[3]! + 0.12 * this.block)
    this.lean(HEAD, 0, 0, 1, bent[4]! - f.side * 0.7 * stance)
  }
  private readonly fist = (arm: number, own: readonly number[], pole: number) => {
    const { stance, block, move } = this, k = move ? 0 : block, behind = arm === ARM_R ? BLOCK.r : BLOCK.l
    this.place(NECK, target).addInPlaceFromFloats(own[0]! * (1 - k) + behind[0] * k, own[1]! * (1 - k) + behind[1] * k, own[2]! * (1 - k) + behind[2] * k)
    this.reach(arm, pole, stance)
  }

  private saddle: Saddle | null = null
  private perch: readonly [number, number, number] = [0, 0, 0]
  private turned = 0
  /** A point of the motorbike, for the left (1) or the right (-1) side, as a target for a limb. */
  private onBike(side: number, [x, y, z]: readonly [number, number, number]): void { this.place(0, target).addInPlaceFromFloats(side * x, y - this.perch[1], z - this.perch[2]) }
  private grip(side: number, { bars, head }: Saddle): void {
    const c = Math.cos(this.turned), s = Math.sin(this.turned), x = side * bars[0], z = bars[2] - head
    this.onBike(1, [x * c - z * s, bars[1], head + x * s + z * c])
    this.reach(side > 0 ? ARM_L : ARM_R, side * 0.75, 1, -0.6, -0.3)
  }
  /** Astride a motorbike: hands on the grips, feet on the pegs, eyes on the road. */
  private straddle(saddle: Saddle): void {
    const { lean, pegs } = saddle, { pointing, aim } = this
    this.lean(0, 1, 0, 0, lean * 0.4)
    for (let j = 0; j <= 14; j++) this.chain(j)
    this.legs()
    this.plantOn(pegs)
    this.twist(3, 1, 0, 0, lean * 0.3); this.chain(3)
    this.twist(4, 1, 0, 0, lean * 0.3)
    for (let j = 4; j <= 14; j++) this.chain(j)
    this.twist(HEAD, 1, 0, 0, -lean * 0.85 - 0.04); this.chain(HEAD)
    if (!pointing || aim < 0.02) { this.grip(1, saddle); this.grip(-1, saddle); return }
    // One hand stays on the bars.
    this.fromWorld(aimDir.copyFrom(pointing), false)
    const yaw = Math.atan2(aimDir.x, aimDir.z), side = yaw < 0 ? -1 : 1
    this.gunArm = side < 0 ? ARM_R : ARM_L
    this.twist(3, 0, 1, 0, clamp(yaw * 0.4, -0.6, 0.6) * aim)
    for (let j = 3; j <= 14; j++) this.chain(j)
    this.twist(HEAD, 0, 1, 0, clamp(yaw * 0.6, -1, 1) * aim); this.chain(HEAD)
    this.grip(-side, saddle)
    this.grip(side, saddle)
    this.place(this.gunArm, target).addInPlaceFromFloats(aimDir.x * 0.5, aimDir.y * 0.5 + 0.03, aimDir.z * 0.5)
    this.reach(this.gunArm, side * 0.6, aim)
  }
  private plantOn(pegs: Saddle['pegs']): void {
    for (const side of [1, -1]) { this.onBike(side, pegs); this.reach(side > 0 ? THIGH_L : THIGH_R, side * 0.3, 1, 0.45, 1) }
  }
  /** Which arm points the weapon while sitting. */
  private gunArm: number = ARM_R
  /** At the wheel, beside it, or slumped over it; and one arm with a weapon out of the window. */
  private seat(): void {
    const { slump, ride, pointing, aim } = this
    this.gunArm = ARM_R
    if (this.saddle) { this.straddle(this.saddle); return }
    // The recording sits on a chair. In a car the floor is higher and the feet are far ahead.
    this.legs()
    for (const leg of [THIGH_L, THIGH_R]) {
      const side = leg === THIGH_L ? 1 : -1
      this.place(leg, target).addInPlaceFromFloats(side * (0.03 + 0.05 * slump), -0.2, ride ? 0.6 : 0.68)
      this.reach(leg, side * 0.12, 1, 1, 0.3)
    }
    if (slump > 0) {
      // The driver sinks on to the wheel, whoever sits beside falls towards the door.
      this.twist(3, 1, 0, 0, (ride ? 0.22 : 0.4) * slump); this.chain(3)
      this.twist(4, 0, 0, 1, (ride ? 0.38 : -0.16) * slump); this.chain(4)
      this.twist(4, 1, 0, 0, (ride ? 0.14 : 0.24) * slump); this.chain(4); this.chain(5)
      this.twist(HEAD, 1, 0, 0, (ride ? 0.75 : 0.62) * slump); this.chain(HEAD)
      this.twist(HEAD, 0, 0, 1, (ride ? 0.4 : -0.45) * slump)
      for (let j = 5; j <= 14; j++) this.chain(j)
    }
    // The wheel, or the lap.
    const lap = ride ? 1 : Math.min(1, slump * 1.6), x = 0.05 - 0.01 * lap, y = -0.16 - 0.24 * lap, z = 0.43 - 0.21 * lap
    this.place(ARM_R, target).addInPlaceFromFloats(x, y - (ride ? 0 : 0.05 * slump), z); this.reach(ARM_R, -0.5, 1)
    this.place(ARM_L, target).addInPlaceFromFloats(-x, y, z); this.reach(ARM_L, 0.5, 1)
    if (!pointing || aim < 0.02) return
    this.fromWorld(aimDir.copyFrom(pointing), false)
    const yaw = Math.atan2(aimDir.x, aimDir.z), inside = yaw < -0.75 && yaw > -2.4
    this.twist(3, 0, 1, 0, clamp(yaw * 0.4, -0.5, 0.6) * aim)
    for (let j = 3; j <= 14; j++) this.chain(j)
    this.twist(HEAD, 0, 1, 0, clamp(yaw * 0.75, -1, 1) * aim); this.chain(HEAD)
    // Across the passenger's seat, or with the left arm out of the window.
    this.gunArm = inside ? ARM_R : ARM_L
    this.place(this.gunArm, target)
    const out = inside ? 0 : 0.4 * (1 - Math.max(0, aimDir.x)), reach = inside ? 0.52 : 0.5 - 0.22 * (1 - Math.max(0, aimDir.x))
    target.addInPlaceFromFloats(out + aimDir.x * reach, (inside ? 0 : 0.04) + aimDir.y * reach, aimDir.z * reach + (inside ? 0 : 0.1))
    this.reach(this.gunArm, inside ? -0.4 : 0.6, aim)
  }

  /** Arms and head, then everything into the nodes. */
  private finish(pitch: number): void {
    const { model, aim } = this
    for (let j = 0; j <= 14; j++) this.chain(j)
    if (aim > 0.02 && !this.sit) {
      // The upper body faces the target even while the hips sway.
      this.twist(3, 1, 0, 0, -pitch * 0.35 * aim)
      for (let j = 3; j <= 14; j++) this.chain(j)
      this.twist(HEAD, 1, 0, 0, -pitch * 0.4 * aim)
    }
    const gun = WEAPONS[this.weapon], back = this.kick * 0.045, up = pitch + this.kick * 0.05
    aimDir.set(0, Math.sin(up), Math.cos(up))
    const punch = Math.sin(Math.min(1, this.swing * 1.5) * Math.PI)
    if (this.sit) {
      this.seat()
    } else if (this.stance > 0.02 && (this.weapon === 'fists' || this.aim < 0.05)) {
      this.fist(ARM_R, this.figure.r, -0.55); this.fist(ARM_L, this.figure.l, 0.55)
    } else if (this.weapon === 'fists') {
      const guard = Math.max(aim * 0.9, punch)
      this.place(ARM_R, target).addInPlaceFromFloats(0.12 * (1 - punch) + 0.16 * punch, 0.02 + 0.06 * punch, 0.24 + 0.32 * punch); this.reach(ARM_R, -0.4, guard)
      this.place(ARM_L, target).addInPlaceFromFloats(-0.1, 0.03, 0.27); this.reach(ARM_L, 0.4, guard * 0.9)
    } else if (gun.twoHanded) {
      // A stock rests against the shoulder, a launcher on top of it.
      this.place(ARM_R, target).addInPlaceFromFloats(0.06, this.weapon === 'launcher' ? 0.0 : -0.06, 0)
      const reach = (this.weapon === 'launcher' ? 0.2 : 0.25) - back
      target.addInPlaceFromFloats(aimDir.x * reach, aimDir.y * reach, aimDir.z * reach)
      const x = target.x, y = target.y, z = target.z
      this.reach(ARM_R, -0.9, aim)
      target.set(x + 0.05, y + aimDir.y * 0.3 - 0.01, z + aimDir.z * 0.3)
      this.reach(ARM_L, 0.35, aim)
    } else {
      this.place(NECK, target).addInPlaceFromFloats(-0.035, -0.05, 0)
      const reach = 0.47 - back
      target.addInPlaceFromFloats(0, aimDir.y * reach, aimDir.z * reach)
      const x = target.x, y = target.y, z = target.z
      this.reach(ARM_R, -0.5, aim)
      target.set(x + 0.055, y - 0.045, z - 0.03)
      this.reach(ARM_L, 0.5, aim)
    }
    if (!this.sit) { this.swingArms(); this.holdWound() }
    if (this.fade > 0) {
      const { local, before } = this, k = this.fade / this.fadeTime, w = k * k * (3 - 2 * k)
      for (let j = 0; j < N * 4; j += 4) {
        const sign = local[j]! * before[j]! + local[j + 1]! * before[j + 1]! + local[j + 2]! * before[j + 2]! + local[j + 3]! * before[j + 3]! < 0 ? -w : w
        for (let i = j; i < j + 4; i++) local[i] = local[i]! * (1 - w) + before[i]! * sign
      }
      this.normalize()
      Vector3.LerpToRef(this.shift, this.shiftBefore, w, this.shift)
      this.height += (this.heightBefore - this.height) * w
      for (let j = 0; j < N; j++) this.chain(j)
    }
    this.write()

    const node = this.gunNode
    if (!node || this.weapon === 'fists') return
    // The weapon follows the wrist: along the forearm when carried, along the line of sight when aimed.
    this.inHand = !(this.sit && aim < 0.25)
    if (!this.inHand) { node.position.set(0, -20, 0); return }
    const arm = this.sit ? this.gunArm : ARM_R
    this.place(arm + 2, hand)
    dir.set(0, 0, 0)
    addTurned(dir, model, (arm + 1) * 4, 1, 0, 0)
    dir.set(dir.x * (1 - aim) + aimDir.x * aim, dir.y * (1 - aim) + aimDir.y * aim, dir.z * (1 - aim) + aimDir.z * aim).normalize()
    this.gunAt.set(hand.x + dir.x * 0.085, hand.y + dir.y * 0.085 - 0.01, hand.z + dir.z * 0.085)
    this.gunWay.copyFrom(dir)
    this.carryGun()
  }
  private inHand = false
  private readonly gunAt = new Vector3()
  private readonly gunWay = new Vector3()
  /** Puts the weapon into the hand. Once more when a car has carried the figure on since its last pose. */
  carryGun(): void {
    const node = this.gunNode
    if (!node || !this.inHand || this.weapon === 'fists') return
    hand.copyFrom(this.gunAt); dir.copyFrom(this.gunWay)
    this.toWorld(hand, true); this.toWorld(dir, false)
    node.position.copyFrom(hand)
    node.rotation.set(-Math.asin(clamp(dir.y, -1, 1)), Math.atan2(dir.x, dir.z), 0)
    const length = LENGTH[this.weapon]
    this.muzzleAt.set(hand.x + dir.x * length, hand.y + dir.y * length + 0.05, hand.z + dir.z * length)
  }
  private toWorld(v: Vector3, isPoint: boolean): void {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), x = -v.x, z = v.z, { node } = this.entity
    v.set(x * c + z * s, v.y, -x * s + z * c)
    if (node.rotationQuaternion) v.applyRotationQuaternionInPlace(node.rotationQuaternion)
    if (isPoint) v.addInPlace(node.position)
  }
  /** The way back: from the world into the figure. */
  private fromWorld(v: Vector3, isPoint: boolean): Vector3 {
    const { node } = this.entity, q = node.rotationQuaternion
    if (isPoint) v.subtractInPlace(node.position)
    if (q) v.applyRotationQuaternionInPlace(back.set(-q.x, -q.y, -q.z, q.w))
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw)
    return v.set(v.z * s - v.x * c, v.y, v.x * s + v.z * c)
  }
  private write(): void {
    const { joints, local } = this
    // The mirrored model turns the other way round.
    tmp[0] = tmp[2] = 0; tmp[1] = Math.sin(-this.yaw / 2); tmp[3] = Math.cos(-this.yaw / 2)
    mul(tmp, 4, tmp, 0, local, 0)
    joints[0]!.rotationQuaternion!.set(tmp[4]!, tmp[5]!, tmp[6]!, tmp[7]!)
    const { shift } = this, c = Math.cos(this.yaw), s = Math.sin(this.yaw)
    joints[0]!.position.set(shift.x * c - shift.z * s, this.height * this.leg + shift.y, shift.x * s + shift.z * c)
    for (let j = 1; j < N; j++) joints[j]!.rotationQuaternion!.set(local[j * 4]!, local[j * 4 + 1]!, local[j * 4 + 2]!, local[j * 4 + 3]!)
  }
}
const LENGTH: Record<WeaponId, number> = { fists: 0.1, pistol: 0.2, magnum: 0.28, smg: 0.3, shotgun: 0.66, rifle: 0.72, sniper: 0.86, launcher: 0.62, grenade: 0.1, molotov: 0.1, c4: 0.1 }
