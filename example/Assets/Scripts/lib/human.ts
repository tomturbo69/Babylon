import type { AbstractMesh, TransformNode } from '@babylonjs/core'
import { Vector3 } from '@babylonjs/core'
import type { Entity } from '@studio/runtime'
import { clamp, damp, pick, tint } from './util'
import { WEAPONS, type WeaponId } from './weapons'

export interface Look { skin: string; shirt: string; pants: string; hair: string; cap: boolean }
const SKINS = ['#e8b48c', '#c98f62', '#9a6440', '#6b4229'], HAIRS = ['#2b1c12', '#17120f', '#7a4a22', '#c79a4e', '#8c8c8c']
const SHIRTS = ['#d94f4f', '#4f8fd9', '#f2f2ee', '#3aa07a', '#e0a83a', '#8a5fc0', '#2c2f38', '#e87fa8'], PANTS = ['#2f3b57', '#3a3a3f', '#8a7a5c', '#5a6f86']
export const LOOKS = {
  player: { skin: '#d9a06f', shirt: '#f2efe6', pants: '#2f3b57', hair: '#2b1c12', cap: false },
  cop: { skin: '#c98f62', shirt: '#2a3f6b', pants: '#1b2336', hair: '#17120f', cap: true },
  gang: { skin: '#9a6440', shirt: '#7a1fa2', pants: '#1f1f24', hair: '#17120f', cap: false },
} satisfies Record<string, Look>
export const randomLook = (): Look => ({ skin: pick(SKINS), shirt: pick(SHIRTS), pants: pick(PANTS), hair: pick(HAIRS), cap: false })

export interface Pose {
  /** Metres per second over the ground. */
  speed: number
  grounded: boolean
  /** Raises the weapon. */
  aiming: boolean
  /** Upwards is positive, in radians. */
  pitch: number
}
type Joint = 'Rig' | 'Hips' | 'Torso' | 'Head' | 'UpperArmL' | 'UpperArmR' | 'ForearmL' | 'ForearmR' | 'ThighL' | 'ThighR' | 'ShinL' | 'ShinR'
const JOINTS: readonly Joint[] = ['Rig', 'Hips', 'Torso', 'Head', 'UpperArmL', 'UpperArmR', 'ForearmL', 'ForearmR', 'ThighL', 'ThighR', 'ShinL', 'ShinR']
const KEYS = { Skin: 'skin', Shirt: 'shirt', Pants: 'pants', Hair: 'hair' } as const

/** Moves the limbs of Human.glb. The model's X axis is mirrored, so turns around Y and Z are negated. */
export class HumanRig {
  yaw = 0
  weapon: WeaponId = 'fists'
  private readonly joints = {} as Record<Joint, TransformNode>
  private readonly guns = new Map<string, TransformNode>()
  private readonly meshes: AbstractMesh[]
  private phase = Math.random() * 6
  private aim = 0
  private swing = 0
  private kick = 0
  private limp = 0

  constructor(entity: Entity) {
    const nodes = entity.node.getChildTransformNodes(false)
    for (const n of nodes) {
      if ((JOINTS as readonly string[]).includes(n.name)) { this.joints[n.name as Joint] = n; n.rotationQuaternion = null }
      if (n.name.startsWith('Gun_') && !n.name.includes(':')) this.guns.set(n.name.slice(4), n)
    }
    this.meshes = [...entity.meshes]
    this.hold('fists')
  }
  dress(look: Look): void {
    for (const m of this.meshes) {
      const [part, material] = m.name.split(':') as [string, keyof typeof KEYS]
      if (part === 'Cap') m.setEnabled(look.cap)
      else if (KEYS[material]) tint(m, look[KEYS[material]])
    }
  }
  hold(weapon: WeaponId): void {
    this.weapon = weapon
    for (const [name, node] of this.guns) node.setEnabled(name === weapon)
  }
  set visible(on: boolean) { this.joints.Rig.setEnabled(on) }
  punch(): void { this.swing = 1 }
  recoil(): void { this.kick = 1 }
  /** Where shots leave the weapon. */
  muzzle(out: Vector3): Vector3 {
    const gun = this.guns.get(this.weapon) ?? this.joints.ForearmR
    gun.computeWorldMatrix(true)
    return Vector3.TransformCoordinatesToRef(MUZZLE, gun.getWorldMatrix(), out)
  }

  update(dt: number, pose: Pose): void {
    const j = this.joints, { speed } = pose
    this.limp = damp(this.limp, 0, 10, dt)
    this.aim = damp(this.aim, pose.aiming ? 1 : 0, 14, dt)
    this.swing = Math.max(0, this.swing - dt * 3.2)
    this.kick = damp(this.kick, 0, 16, dt)
    this.phase += dt * (speed < 0.2 ? 1.6 : 4.2 + speed * 1.15)
    const move = clamp(speed / 6.5, 0, 1.25), s = Math.sin(this.phase), c = Math.cos(this.phase), breath = speed < 0.2 ? s * 0.02 : 0
    const stride = pose.grounded ? move * 0.85 : 0.35
    j.Rig.rotation.set(0, -this.yaw, 0)
    j.Hips.position.y = 0.94 - move * 0.035 + Math.abs(c) * move * 0.05
    j.ThighL.rotation.x = pose.grounded ? -s * stride : -0.7
    j.ThighR.rotation.x = pose.grounded ? s * stride : 0.15
    j.ShinL.rotation.x = pose.grounded ? Math.max(0, c) * stride * 1.5 + move * 0.12 : 0.9
    j.ShinR.rotation.x = pose.grounded ? Math.max(0, -c) * stride * 1.5 + move * 0.12 : 0.5
    j.Torso.rotation.set(move * 0.16 * (1 - this.aim), s * move * 0.1 * (1 - this.aim), 0)
    j.Head.rotation.set(-j.Torso.rotation.x - pose.pitch * 0.5 * this.aim, 0, 0)

    const a = this.aim, gun = WEAPONS[this.weapon], elbow = -0.18 - move * 0.75, up = -Math.PI / 2 - pose.pitch - this.kick * 0.14
    const punch = Math.sin(Math.min(1, this.swing * 1.6) * Math.PI)
    // Blend from the walking swing to the raised weapon.
    j.UpperArmR.rotation.set((-s * move * 0.75 + breath) * (1 - a) + (this.weapon === 'fists' ? -0.9 : up) * a - punch * 1.35, (gun.twoHanded ? 0.12 : 0.02) * a, 0.09 * (1 - a))
    j.ForearmR.rotation.x = elbow * (1 - a) + (this.weapon === 'fists' ? -1.6 : 0) * a * (1 - punch) - punch * 0.15
    j.UpperArmL.rotation.set((s * move * 0.75 + breath) * (1 - a) + (this.weapon === 'fists' ? -0.8 : up + 0.22) * a, (this.weapon === 'fists' ? 0 : -0.62) * a, -0.09 * (1 - a))
    j.ForearmL.rotation.x = elbow * (1 - a) + (this.weapon === 'fists' ? -1.7 : -0.3) * a
  }
  /** Loose limbs for someone who has been knocked out. */
  updateLimp(dt: number): void {
    const j = this.joints
    this.limp = damp(this.limp, 1, 6, dt)
    j.UpperArmL.rotation.set(-2.2 * this.limp, 0, -0.5 * this.limp); j.UpperArmR.rotation.set(-1.4 * this.limp, 0, 0.8 * this.limp)
    j.ForearmL.rotation.x = j.ForearmR.rotation.x = -0.4 * this.limp
    j.ThighL.rotation.x = -0.5 * this.limp; j.ThighR.rotation.x = 0.2 * this.limp; j.ShinL.rotation.x = 0.9 * this.limp; j.ShinR.rotation.x = 0.3 * this.limp
    j.Torso.rotation.x = 0.15 * this.limp
  }
}
const MUZZLE = new Vector3(0, 0.05, 0.35)
