import { Color3, PBRMaterial, PhysicsRaycastResult, PhysicsShapeCapsule, Quaternion, Vector3 } from '@babylonjs/core'
import type { AbstractMesh, PhysicsBody, Scene } from '@babylonjs/core'
import { AIRFIELD, HALF, LAND } from './layout'

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
export const rand = (a: number, b: number): number => a + Math.random() * (b - a)
export const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!
/** Moves towards a value at the same speed at any frame rate. */
export const damp = (from: number, to: number, rate: number, dt: number): number => from + (to - from) * (1 - Math.exp(-rate * dt))
export const angleDelta = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from))
export const flatDistance = (a: Vector3, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z)
export const inCity = (p: Vector3): boolean => Math.abs(p.x) < HALF + 8 && Math.abs(p.z) < HALF + 8
export const onLand = (p: Vector3): boolean => (Math.abs(p.x) < LAND && Math.abs(p.z) < LAND) || (Math.abs(p.x - AIRFIELD.x) < AIRFIELD.w / 2 && Math.abs(p.z) < AIRFIELD.l / 2)

/** Turns a direction by a rotation without allocating. */
export function turn(q: Quaternion, x: number, y: number, z: number, out: Vector3): Vector3 {
  const ix = q.w * x + q.y * z - q.z * y, iy = q.w * y + q.z * x - q.x * z, iz = q.w * z + q.x * y - q.y * x, iw = -q.x * x - q.y * y - q.z * z
  return out.set(ix * q.w - iw * q.x - iy * q.z + iz * q.y, iy * q.w - iw * q.y - iz * q.x + ix * q.z, iz * q.w - iw * q.z - ix * q.y + iy * q.x)
}

export interface Hit { point: Vector3; normal: Vector3; distance: number; /** Entity that was hit. */ id: string | undefined }
interface Caster { raycastToRef(from: Vector3, to: Vector3, result: PhysicsRaycastResult, query?: { ignoreBody?: PhysicsBody; collideWith?: number }): void }
/** Groups of physics shapes, so that a ray can leave them out. Everything else belongs to all groups. */
export const PERSON = 2, CAR = 4, WORLD = ~(PERSON | CAR)
const result = new PhysicsRaycastResult()
/** First physics body between two points. The returned object is reused by the next call. */
const shared: Hit = { point: new Vector3(), normal: new Vector3(), distance: 0, id: undefined }
export function cast(scene: Scene, from: Vector3, to: Vector3, ignore?: PhysicsBody | null, groups = ~0): Hit | null {
  const engine = scene.getPhysicsEngine() as unknown as Caster | null
  if (!engine) return null
  result.reset()
  engine.raycastToRef(from, to, result, ignore ? { ignoreBody: ignore, collideWith: groups } : { collideWith: groups })
  if (!result.hasHit) return null
  shared.point.copyFrom(result.hitPointWorld)
  shared.normal.copyFrom(result.hitNormalWorld)
  shared.distance = Vector3.Distance(from, shared.point)
  shared.id = (result.body?.transformNode.metadata as { entityId?: string } | null)?.entityId
  return shared
}

interface Havok { ActivationState: { ACTIVE: number; INACTIVE: number }; HP_Body_SetActivationState(id: unknown, state: number): void; HP_Body_GetActivationState(id: unknown): [unknown, number] }
const havokOf = (body: PhysicsBody) => {
  const { _pluginData: data, _physicsPlugin: plugin } = body as unknown as { _pluginData?: { hpBodyId?: unknown }; _physicsPlugin?: { _hknp?: Havok } }
  return data?.hpBodyId && plugin?._hknp ? { hk: plugin._hknp, id: data.hpBodyId } : null
}
/** A sleeping body stays where it is, even in mid-air, until something touches it. Babylon has no function for this. */
export function setAsleep(body: PhysicsBody, on: boolean): void {
  const h = havokOf(body)
  h?.hk.HP_Body_SetActivationState(h.id, on ? h.hk.ActivationState.INACTIVE : h.hk.ActivationState.ACTIVE)
}
export function isAsleep(body: PhysicsBody): boolean {
  const h = havokOf(body)
  return !!h && h.hk.HP_Body_GetActivationState(h.id)[1] === h.hk.ActivationState.INACTIVE
}

/** People are upright capsules with their origin at the feet. `rigid` = cannot tip over. */
export function personBody(body: PhysicsBody, scene: Scene, rigid: boolean): void {
  const old = body.shape
  const shape = new PhysicsShapeCapsule(new Vector3(0, 0.33, 0), new Vector3(0, 1.45, 0), 0.32, scene)
  shape.material = { friction: rigid ? 0 : 0.8, restitution: 0 }
  shape.filterMembershipMask = PERSON
  body.shape = shape
  if (old && owned.has(old)) old.dispose()
  owned.add(shape)
  body.setMassProperties({ mass: 80, centerOfMass: new Vector3(0, 0.9, 0), inertia: rigid ? Vector3.Zero() : new Vector3(0.24, 0.05, 0.24), inertiaOrientation: Quaternion.Identity() })
  body.setGravityFactor(1)
}
const owned = new WeakSet<object>()
/** Takes a person out of the physics, for as long as something else moves them: a car, or the ragdoll. */
export function ghost(body: PhysicsBody): void {
  if (body.shape) { body.shape.filterMembershipMask = 0; body.shape.filterCollideMask = 0 }
  body.setGravityFactor(0)
  body.setLinearVelocity(Vector3.ZeroReadOnly)
  body.setAngularVelocity(Vector3.ZeroReadOnly)
}

const tints = new WeakMap<Scene, Map<string, PBRMaterial>>()
/** Recolours one mesh of a model. Equal colours share a material, so the meshes are still drawn together. */
export function tint(mesh: AbstractMesh, hex: string): void {
  const scene = mesh.getScene(), current = mesh.material
  if (!(current instanceof PBRMaterial)) return
  const base = (current.metadata as { tintOf?: PBRMaterial } | null)?.tintOf ?? current
  let cache = tints.get(scene)
  if (!cache) tints.set(scene, cache = new Map())
  const key = `${base.uniqueId}${hex}`
  let material = cache.get(key)
  if (!material) {
    material = base.clone(`${base.name} ${hex}`)!
    material.albedoColor = Color3.FromHexString(hex).toLinearSpace()
    material.metadata = { tintOf: base }
    cache.set(key, material)
  }
  mesh.material = material
}
