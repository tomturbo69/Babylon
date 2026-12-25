import { Vector3 } from '@babylonjs/core'

/** Where a person was hit. */
export type Zone = 'head' | 'chest' | 'belly' | 'armL' | 'armR' | 'legL' | 'legR'
/** A body as bullets see it: rounded segments. Seven numbers each: from, to, radius. What they belong to is listed in PARTS. */
export type Segments = Float32Array
/** Joints are numbered as in clips.ts. `past` lengthens a segment beyond its second joint, in metres along the bone. */
export const PARTS: readonly { from: number; to: number; radius: number; zone: Zone; joint: number; past?: number }[] = [
  { from: 6, to: 6, radius: 0.105, zone: 'head', joint: 6, past: 0.1 },
  { from: 5, to: 6, radius: 0.062, zone: 'head', joint: 5 },
  { from: 3, to: 5, radius: 0.145, zone: 'chest', joint: 4 },
  { from: 8, to: 12, radius: 0.085, zone: 'chest', joint: 4 },
  { from: 1, to: 3, radius: 0.145, zone: 'belly', joint: 2 },
  { from: 8, to: 9, radius: 0.052, zone: 'armL', joint: 8 }, { from: 9, to: 10, radius: 0.043, zone: 'armL', joint: 9, past: 0.1 },
  { from: 12, to: 13, radius: 0.052, zone: 'armR', joint: 12 }, { from: 13, to: 14, radius: 0.043, zone: 'armR', joint: 13, past: 0.1 },
  { from: 15, to: 16, radius: 0.08, zone: 'legL', joint: 15 }, { from: 16, to: 17, radius: 0.056, zone: 'legL', joint: 16 },
  { from: 18, to: 19, radius: 0.08, zone: 'legR', joint: 18 }, { from: 19, to: 20, radius: 0.056, zone: 'legR', joint: 19 },
]
/** How much worse, or better, than a hit at the belly. */
export const HARM: Record<Zone, number> = { head: 7, chest: 1.3, belly: 1.1, armL: 0.5, armR: 0.5, legL: 0.6, legR: 0.6 }
/** How deep the body is there, in metres: that far behind the entry the bullet leaves again. */
export const DEPTH: Record<Zone, number> = { head: 0.17, chest: 0.24, belly: 0.24, armL: 0.09, armR: 0.09, legL: 0.13, legR: 0.13 }

/** Which segment a ray enters first, and how far along; -1 if none. `slack` forgives a near miss: at the head always, elsewhere only if nothing is hit without it. */
export function enter(s: Segments, from: Vector3, way: Vector3, range: number, out: { distance: number }, slack = 0, others = 0): number {
  let best = -1, head = -1, headAt = range
  out.distance = range
  for (let k = 0; k * 7 < s.length; k++) {
    const i = k * 7, ux = s[i + 3]! - s[i]!, uy = s[i + 4]! - s[i + 1]!, uz = s[i + 5]! - s[i + 2]!
    const wx = from.x - s[i]!, wy = from.y - s[i + 1]!, wz = from.z - s[i + 2]!
    // The closest points of the ray and the segment.
    const a = ux * ux + uy * uy + uz * uz, b = ux * way.x + uy * way.y + uz * way.z, d = ux * wx + uy * wy + uz * wz, e = way.x * wx + way.y * wy + way.z * wz, below = a - b * b
    let u = below < 1e-7 ? 0 : (d - b * e) / below
    u = a < 1e-9 ? 0 : Math.min(1, Math.max(0, u))
    const t = Math.max(0, u * b - e)
    if (a > 1e-9) u = Math.min(1, Math.max(0, (d + t * b) / a))
    const x = wx + way.x * t - ux * u, y = wy + way.y * t - uy * u, z = wz + way.z * t - uz * u, r = s[i + 6]! + (PARTS[k]!.zone === 'head' ? slack : others), gap = x * x + y * y + z * z
    if (gap > r * r) continue
    const at = Math.max(0, t - Math.sqrt(r * r - gap))
    if (at < headAt && PARTS[k]!.zone === 'head') { headAt = at; head = k }
    if (at < out.distance) { out.distance = at; best = k }
  }
  // An arm held up in front of the face does not stop a bullet.
  if (head >= 0 && best >= 0 && PARTS[best]!.zone.startsWith('arm')) { out.distance = headAt; return head }
  return best < 0 && others < slack ? enter(s, from, way, range, out, slack, slack) : best
}
