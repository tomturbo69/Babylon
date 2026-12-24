import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { EntityDef, Vec3 } from '@studio/runtime/types'
import { tidy } from '@/components/inputs/number'

const RAD = Math.PI / 180
/** Local forward (+Z) of an Euler-degree rotation. Roll does not affect it. */
export function rotationToDirection(r: Vec3): Vec3 {
  const p = r.x * RAD, y = r.y * RAD
  return { x: tidy(Math.sin(y) * Math.cos(p), 3), y: tidy(-Math.sin(p), 3), z: tidy(Math.cos(y) * Math.cos(p), 3) }
}
export function normalize(v: Vec3): Vec3 | null {
  const l = Math.hypot(v.x, v.y, v.z)
  return l > 1e-6 && Number.isFinite(l) ? { x: v.x / l, y: v.y / l, z: v.z / l } : null
}
/** null for a zero vector. */
export function directionToRotation(v: Vec3, roll = 0): Vec3 | null {
  const n = normalize(v)
  if (!n) return null
  return { x: tidy(-Math.asin(Math.max(-1, Math.min(1, n.y))) / RAD, 2), y: tidy(Math.atan2(n.x, n.z) / RAD, 2), z: roll }
}
/** Rotation that points the entity at the world origin, honouring its parents. */
export function aimAtOrigin(e: EntityDef, find: (id: string) => EntityDef | undefined): Vec3 | null {
  let world = Matrix.Identity()
  const seen = new Set([e.id])
  for (let p = e.parent ? find(e.parent) : undefined; p && !seen.has(p.id); p = p.parent ? find(p.parent) : undefined) {
    seen.add(p.id)
    const { position: t, rotation: r, scale: s } = p.transform
    world = world.multiply(Matrix.Compose(new Vector3(s.x, s.y, s.z), Quaternion.RotationYawPitchRoll(r.y * RAD, r.x * RAD, r.z * RAD), new Vector3(t.x, t.y, t.z)))
  }
  if (Math.abs(world.determinant()) < 1e-12) return null
  const o = Vector3.TransformCoordinates(Vector3.Zero(), Matrix.Invert(world)), p = e.transform.position
  return directionToRotation({ x: o.x - p.x, y: o.y - p.y, z: o.z - p.z }, e.transform.rotation.z)
}
