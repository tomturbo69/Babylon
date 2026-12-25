/** The centre line of one street: any curve as a cubic Bezier in plan, measured along its length. */
import type { StreetSegment, Vec3 } from '../types'

export interface Flat { x: number; z: number }
export type Cubic = readonly [Flat, Flat, Flat, Flat]

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t
const mid = (a: Flat, b: Flat, t: number): Flat => ({ x: mix(a.x, b.x, t), z: mix(a.z, b.z, t) })

/** Handles as they apply, also where the segment leaves them out. */
export function handlesOf(s: Pick<StreetSegment, 'curve' | 'handles'>, a: Flat, b: Flat): Flat[] {
  if (s.curve === 'line') return []
  if (s.curve === 'curve') return [s.handles?.[0] ?? mid(a, b, 0.5)]
  return [s.handles?.[0] ?? mid(a, b, 1 / 3), s.handles?.[1] ?? mid(a, b, 2 / 3)]
}
export function cubicOf(s: Pick<StreetSegment, 'curve' | 'handles'>, a: Flat, b: Flat): Cubic {
  const h = handlesOf(s, a, b)
  if (h.length === 2) return [a, h[0]!, h[1]!, b]
  if (h.length === 1) return [a, mid(a, h[0]!, 2 / 3), mid(b, h[0]!, 2 / 3), b]
  return [a, mid(a, b, 1 / 3), mid(a, b, 2 / 3), b]
}
export function cubicPoint([a, b, c, d]: Cubic, t: number): Flat {
  const u = 1 - t, p = u * u * u, q = 3 * u * u * t, r = 3 * u * t * t, s = t * t * t
  return { x: a.x * p + b.x * q + c.x * r + d.x * s, z: a.z * p + b.z * q + c.z * r + d.z * s }
}
function cubicTangent([a, b, c, d]: Cubic, t: number): Flat {
  const u = 1 - t, p = u * u, q = 2 * u * t, r = t * t
  const x = (b.x - a.x) * p + (c.x - b.x) * q + (d.x - c.x) * r, z = (b.z - a.z) * p + (c.z - b.z) * q + (d.z - c.z) * r
  const l = Math.hypot(x, z)
  if (l > 1e-6) return { x: x / l, z: z / l }
  const cx = d.x - a.x, cz = d.z - a.z, m = Math.hypot(cx, cz) || 1
  return { x: cx / m, z: cz / m }
}

/** A place on a street: `x`, `z` on the centre line and the unit direction `tx`, `tz`. */
export interface Station { x: number; z: number; tx: number; tz: number }

export class StreetPath {
  readonly length: number
  private readonly s: number[] = [0]
  private readonly t: number[] = [0]
  constructor(readonly cubic: Cubic, straight: boolean) {
    const [a, b, c, d] = cubic
    const rough = Math.hypot(b.x - a.x, b.z - a.z) + Math.hypot(c.x - b.x, c.z - b.z) + Math.hypot(d.x - c.x, d.z - c.z)
    const steps = straight ? 1 : Math.min(1500, Math.max(8, Math.ceil(rough)))
    let last: Flat = a, total = 0
    for (let i = 1; i <= steps; i++) {
      const p = cubicPoint(cubic, i / steps)
      total += Math.hypot(p.x - last.x, p.z - last.z)
      this.s.push(total); this.t.push(i / steps)
      last = p
    }
    this.length = total
  }
  /** Bezier parameter `s` metres from the start. */
  param(s: number): number {
    const { s: S, t: T } = this
    if (s <= 0) return 0
    if (s >= this.length) return 1
    let lo = 0, hi = S.length - 1
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m]! <= s) lo = m; else hi = m }
    return mix(T[lo]!, T[hi]!, (s - S[lo]!) / Math.max(1e-9, S[hi]! - S[lo]!))
  }
  at(s: number): Station {
    const t = this.param(s), p = cubicPoint(this.cubic, t), d = cubicTangent(this.cubic, t)
    return { x: p.x, z: p.z, tx: d.x, tz: d.z }
  }
  /** The nearest place on the centre line. */
  nearest(x: number, z: number): { s: number; distance: number } {
    const n = Math.max(2, Math.ceil(this.length / 4))
    let best = 0, least = Infinity
    const try_ = (s: number) => { const p = cubicPoint(this.cubic, this.param(s)), d = Math.hypot(p.x - x, p.z - z); if (d < least) { least = d; best = s } }
    for (let i = 0; i <= n; i++) try_((i / n) * this.length)
    for (let step = this.length / n / 2; step > 0.01; step /= 2) { const c = best; try_(Math.max(0, c - step)); try_(Math.min(this.length, c + step)) }
    return { s: best, distance: least }
  }
}
export const pathOf = (s: StreetSegment, a: Vec3, b: Vec3): StreetPath => new StreetPath(cubicOf(s, a, b), s.curve === 'line')

/** Both halves of a street cut at parameter `t`, as handles for the same kind of curve. */
export function splitHandles(s: Pick<StreetSegment, 'curve' | 'handles'>, a: Flat, b: Flat, t: number): { point: Flat; first?: Flat[]; second?: Flat[] } {
  const h = handlesOf(s, a, b)
  if (!h.length) return { point: mid(a, b, t) }
  if (h.length === 1) { const p = mid(a, h[0]!, t), q = mid(h[0]!, b, t); return { point: mid(p, q, t), first: [p], second: [q] } }
  const p = mid(a, h[0]!, t), q = mid(h[0]!, h[1]!, t), r = mid(h[1]!, b, t), pq = mid(p, q, t), qr = mid(q, r, t)
  return { point: mid(pq, qr, t), first: [p, pq], second: [qr, r] }
}
/** Interpolates values that were taken at equal distances. */
export function sampled(values: readonly number[] | undefined, share: number, fallback: number): number {
  if (!values?.length) return fallback
  const f = Math.min(1, Math.max(0, share)) * (values.length - 1), i = Math.floor(f)
  return mix(values[i]!, values[Math.min(i + 1, values.length - 1)]!, f - i)
}
