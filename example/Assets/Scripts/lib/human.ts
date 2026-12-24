import { Matrix, Mesh, Quaternion, Vector3, VertexBuffer, VertexData } from '@babylonjs/core'
import { lampLit } from './lamplight'
import type { AbstractMesh, TransformNode } from '@babylonjs/core'
import type { Entity } from '@studio/runtime'
import { CLIPS, JOINTS, PARENTS, type Clip } from './clips'
import { clamp, damp } from './util'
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
  /** At the wheel. */
  sit?: boolean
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
const tmp = new Float32Array(16)
const v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), v4 = new Vector3(), v5 = new Vector3(), v6 = new Vector3(), axis = new Vector3()
const target = new Vector3(), hand = new Vector3(), dir = new Vector3(), aimDir = new Vector3()

/**
 * Moves one of the people in Assets/Models/People: blends recorded walking, running and standing, then bends the arms so that
 * the hands reach the weapon or the wheel. Everything is worked out in the space of the model file, which looks along +Z with its
 * left hand at +X; Babylon mirrors that.
 */
export class HumanRig {
  yaw = 0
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
  private limp = 0
  private shown = true
  private readonly muzzleAt = new Vector3()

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
  set visible(on: boolean) {
    this.shown = on
    for (const m of this.meshes) m.setEnabled(on)
    this.hold(this.weapon)
  }
  /** A copy of this person sitting at a wheel, as one still mesh with the hips at its origin. Drivers of passing cars need no more. */
  statue(): Mesh | null {
    const { node } = this.entity, skin = this.meshes.find((m): m is Mesh => m instanceof Mesh && !!m.skeleton)
    if (!skin?.skeleton) return null
    const { yaw } = this
    this.yaw = 0
    for (let k = 0; k < 30; k++) this.update(0.05, { speed: 0, grounded: true, aiming: false, pitch: 0, sit: true })
    this.yaw = yaw
    node.computeWorldMatrix(true)
    for (const n of node.getDescendants(false)) (n as TransformNode).computeWorldMatrix(true)
    skin.skeleton.prepare(true)
    const world = skin.getWorldMatrix().multiply(node.getWorldMatrix().clone().invert()).multiply(Matrix.Translation(0, -this.hips, 0))
    const data = new VertexData(), positions = [...skin.getPositionData(true, true)!], normals = [...skin.getNormalsData(true, true)!]
    const p = new Vector3()
    for (let i = 0; i < positions.length; i += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(positions[i]!, positions[i + 1]!, positions[i + 2]!, world, p); positions[i] = p.x; positions[i + 1] = p.y; positions[i + 2] = p.z
      Vector3.TransformNormalFromFloatsToRef(normals[i]!, normals[i + 1]!, normals[i + 2]!, world, p); p.normalize(); normals[i] = p.x; normals[i + 1] = p.y; normals[i + 2] = p.z
    }
    data.positions = positions
    data.normals = normals
    data.uvs = [...skin.getVerticesData(VertexBuffer.UVKind)!]
    data.indices = [...skin.getIndices()!]
    const mesh = new Mesh('driver', skin.getScene())
    data.applyToMesh(mesh)
    mesh.material = skin.material
    mesh.sideOrientation = world.determinant() < 0 ? 1 - skin.sideOrientation! : skin.sideOrientation!
    mesh.isPickable = false
    mesh.isVisible = false
    return mesh
  }
  punch(): void { this.swing = 1 }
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
    out.y += this.height * this.leg
    return out
  }
  /** Bends an arm so that the wrist gets to `target`, with the hand pointing along `dir`. The elbow gives way towards `pole`. */
  private reach(arm: number, poleX: number, weight: number): void {
    if (weight < 0.01) return
    const { local, model } = this, shoulder = this.place(arm, v1), L1 = this.rest[arm + 1]!.length() * CM, L2 = this.rest[arm + 2]!.length() * CM
    const to = target.subtractToRef(shoulder, v2), d = clamp(to.length(), 0.12, L1 + L2 - 0.004)
    to.normalize()
    const c = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1), s = Math.sqrt(1 - c * c)
    const pole = v3.set(poleX, -1, -0.15), along = Vector3.Dot(pole, to)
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
    this.limp = damp(this.limp, 0, 10, dt)
    this.aim = damp(this.aim, pose.aiming ? 1 : 0, 14, dt)
    this.air = damp(this.air, pose.grounded ? 0 : 1, 10, dt)
    this.sit = pose.sit ? 1 : 0
    this.swing = Math.max(0, this.swing - dt * 3)
    this.kick = damp(this.kick, 0, 16, dt)
    this.speed = damp(this.speed, pose.speed, 12, dt)
    this.clock += dt
    const { speed } = this
    this.local.fill(0)
    this.height = 0
    if (this.sit) this.mix(track(CLIPS.m_sit), this.clock * 10, 1)
    else {
      // Strides get longer with speed first, then faster.
      const moving = clamp(speed / 0.9, 0, 1), running = clamp((speed - 1.9) / 1.1, 0, 1), fast = clamp((speed - 3.4) / 1.6, 0, 1)
      const metres = (this.walk.metres * (1 - running) + (this.run.metres * (1 - fast) + this.sprint.metres * fast) * running) * this.leg / 0.8
      this.phase = (this.phase + (pose.back ? -1 : 1) * dt * Math.min(Math.max(speed, 0.5) / metres, 2.1) + 1) % 1
      const idle = pose.idle ? track(pose.idle === 'talk' ? CLIPS.m_talk : CLIPS.m_phone) : this.stand
      this.mix(idle, this.clock * idle.rate, 1 - moving)
      this.mix(this.walk, this.phase * this.walk.frames, moving * (1 - running))
      this.mix(this.run, this.phase * this.run.frames, moving * running * (1 - fast))
      this.mix(this.sprint, this.phase * this.sprint.frames, moving * running * fast)
    }
    this.normalize()
    if (this.air > 0.02) {
      this.bend(THIGH_L, 0.75 * this.air); this.bend(THIGH_L + 1, -1.0 * this.air); this.bend(THIGH_R + 1, -0.6 * this.air)
    }
    this.finish(pose.pitch)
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
      this.place(ARM_R, target).addInPlaceFromFloats(0.05, -0.16, 0.43); this.reach(ARM_R, -0.5, 1)
      this.place(ARM_L, target).addInPlaceFromFloats(-0.05, -0.16, 0.43); this.reach(ARM_L, 0.5, 1)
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
    this.write()

    const node = this.gunNode
    if (!node || this.weapon === 'fists') return
    // The weapon follows the wrist: along the forearm when carried, along the line of sight when aimed.
    this.place(ARM_R + 2, hand)
    dir.set(0, 0, 0)
    addTurned(dir, model, (ARM_R + 1) * 4, 1, 0, 0)
    dir.set(dir.x * (1 - aim) + aimDir.x * aim, dir.y * (1 - aim) + aimDir.y * aim, dir.z * (1 - aim) + aimDir.z * aim).normalize()
    hand.addInPlaceFromFloats(dir.x * 0.085, dir.y * 0.085 - 0.01, dir.z * 0.085)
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
  private write(): void {
    const { joints, local } = this
    // The mirrored model turns the other way round.
    tmp[0] = tmp[2] = 0; tmp[1] = Math.sin(-this.yaw / 2); tmp[3] = Math.cos(-this.yaw / 2)
    mul(tmp, 4, tmp, 0, local, 0)
    joints[0]!.rotationQuaternion!.set(tmp[4]!, tmp[5]!, tmp[6]!, tmp[7]!)
    joints[0]!.position.set(0, this.height * this.leg, 0)
    for (let j = 1; j < N; j++) joints[j]!.rotationQuaternion!.set(local[j * 4]!, local[j * 4 + 1]!, local[j * 4 + 2]!, local[j * 4 + 3]!)
  }
  /** Loose limbs for someone who has been knocked out. */
  updateLimp(dt: number): void {
    if (!this.shown) return
    const before = this.limp
    this.limp = damp(before, 1, 5, dt)
    const step = this.limp - before
    this.bend(THIGH_L, 0.55 * step); this.bend(THIGH_L + 1, -1.0 * step); this.bend(THIGH_R + 1, -0.4 * step)
    this.bend(ARM_L, 0.9 * step); this.bend(ARM_L + 1, -0.8 * step); this.bend(ARM_R, -0.7 * step); this.bend(ARM_R + 1, -0.5 * step)
    this.bend(HEAD, 0.25 * step)
    this.write()
    this.gunNode?.position.set(0, -20, 0)
  }
}
const LENGTH: Record<WeaponId, number> = { fists: 0.1, pistol: 0.2, magnum: 0.28, smg: 0.3, shotgun: 0.66, rifle: 0.72, sniper: 0.86, launcher: 0.62, grenade: 0.1, molotov: 0.1, c4: 0.1 }
