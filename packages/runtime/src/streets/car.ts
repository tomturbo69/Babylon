/** The car that comes with the engine: a late-seventies saloon, coupe, estate or van. */
import type { CarMesh } from '../types'
import { type P3, plus, Shape, unit } from './shape'

export const CAR_COLORS = ['#7d1712', '#d9d5c9', '#1f3a5a', '#b98d3a', '#2f4a35', '#1a1a1c', '#8fa8b0', '#c65f2a', '#5d3a26', '#e8e2d0'] as const
export interface CarShapes { paint: Shape; glass: Shape; chrome: Shape; /** Dark underside, tail lights and plates, in their own colours. */ details: Shape; lamps: Shape; /** A wheel around its own middle, and where the four are. */ wheel: Shape; hub: Shape; wheels: P3[]; radius: number; length: number; width: number }
/** Outline of the side: z from the back to the front, height of the shoulder. Then the cabin: foot and roof. */
interface Plan { length: number; width: number; belt: readonly (readonly [number, number])[]; cabin: readonly [foot0: number, roof0: number, roof1: number, foot1: number]; roof: number }
const PLANS: Record<NonNullable<CarMesh['body']>, Plan> = {
  sedan: { length: 4.9, width: 1.86, belt: [[-2.45, 0.72], [-2.38, 0.9], [-1.35, 0.95], [0.75, 0.94], [2.2, 0.86], [2.45, 0.74]], cabin: [-1.55, -0.95, 0.25, 0.95], roof: 1.4 },
  coupe: { length: 4.6, width: 1.82, belt: [[-2.3, 0.7], [-2.24, 0.86], [-1.3, 0.92], [0.55, 0.88], [2.1, 0.76], [2.3, 0.64]], cabin: [-1.75, -0.75, 0, 0.8], roof: 1.27 },
  wagon: { length: 5, width: 1.88, belt: [[-2.5, 0.72], [-2.46, 0.94], [-1.4, 0.95], [0.75, 0.94], [2.25, 0.86], [2.5, 0.74]], cabin: [-2.42, -2.15, 0.25, 0.95], roof: 1.44 },
  van: { length: 5.1, width: 1.98, belt: [[-2.55, 0.8], [-2.52, 1.12], [-1, 1.12], [1.2, 1.12], [2.25, 1.04], [2.55, 0.78]], cabin: [-2.5, -2.4, 1.05, 1.85], roof: 2.05 },
}
const UP: P3 = [0, 1, 0], DOWN: P3 = [0, -1, 0]

const BLACK = [0.006, 0.006, 0.006] as const

export const carColor = (def: CarMesh): string => (def.color && /^#[0-9a-f]{6}$/i.test(def.color) ? def.color : CAR_COLORS[Math.abs(def.seed ?? 0) % CAR_COLORS.length]!)
export function buildCar(body: CarMesh['body']): CarShapes {
  const plan = PLANS[body ?? 'sedan'] ?? PLANS.sedan, { length, width, belt, cabin, roof } = plan, w = width / 2, radius = 0.33, wheelbase = length * 0.29
  const s: CarShapes = { paint: new Shape(), glass: new Shape(), chrome: new Shape(), details: new Shape(), lamps: new Shape(), wheel: new Shape(), hub: new Shape(), radius, length, width, wheels: [[-w + 0.13, radius, wheelbase], [w - 0.13, radius, wheelbase], [-w + 0.13, radius, -wheelbase], [w - 0.13, radius, -wheelbase]] }
  const { paint, glass, chrome, details, lamps } = s
  details.color = BLACK
  const beltAt = (z: number): number => { for (let i = 0; i + 1 < belt.length; i++) { const [a, ya] = belt[i]!, [b, yb] = belt[i + 1]!; if (z <= b) return ya + ((yb - ya) * (z - a)) / (b - a) } return belt[belt.length - 1]![1] }
  // Narrower towards both ends, seen from above.
  const half = (z: number): number => w * (1 - 0.13 * Math.max(0, (Math.abs(z) / (length / 2) - 0.72) / 0.28) ** 2)
  const arch = (z: number): number => { let y = 0.24; for (const [, , wz] of s.wheels) { const d = Math.abs(z - wz), r = radius + 0.07; if (d < r) y = Math.max(y, radius + Math.sqrt(r * r - d * d)) } return y }
  const cuts = new Set<number>(belt.map(([z]) => z))
  for (let z = -length / 2; z <= length / 2; z += 0.35) cuts.add(z)
  for (const wz of [wheelbase, -wheelbase]) for (let i = 0; i <= 10; i++) cuts.add(wz - Math.cos((i / 10) * Math.PI) * (radius + 0.07))
  const zs = [...cuts].sort((a, b) => a - b)
  for (let i = 0; i + 1 < zs.length; i++) {
    const a = zs[i]!, b = zs[i + 1]!
    if (b - a < 1e-3) continue
    const ya = beltAt(a), yb = beltAt(b), ha = half(a), hb = half(b)
    for (const side of [1, -1]) {
      // Lower side, a crease, then the shoulder that leans in.
      const p = (z: number, h: number, x: number, y: number): P3 => [side * (h + x), y, z], crease = 0.62, la = Math.min(arch(a + 1e-4), ya - 0.1), lb = Math.min(arch(b - 1e-4), yb - 0.1), ca = Math.max(la, Math.min(crease, ya - 0.08)), cb = Math.max(lb, Math.min(crease, yb - 0.08))
      const flat: P3 = [side, 0, 0], leaning = unit([side, 0.35, 0])
      paint.quad(p(a, ha, -0.03, la), p(b, hb, -0.03, lb), p(b, hb, 0, cb), p(a, ha, 0, ca), flat)
      paint.quad(p(a, ha, 0, ca), p(b, hb, 0, cb), p(b, hb, -0.09, yb), p(a, ha, -0.09, ya), leaning, undefined, [flat, flat, leaning, leaning])
      details.quad(p(a, ha, -0.03, la), p(b, hb, -0.03, lb), p(b, hb, -0.45, lb), p(a, ha, -0.45, la), DOWN)
      if (la > 0.3 || lb > 0.3) details.quad(p(a, ha, -0.45, 0.24), p(b, hb, -0.45, 0.24), p(b, hb, -0.45, lb), p(a, ha, -0.45, la), flat)
    }
    paint.quad([-(ha - 0.09), ya, a], [ha - 0.09, ya, a], [hb - 0.09, yb, b], [-(hb - 0.09), yb, b], UP)
    details.quad([-(ha - 0.45), 0.24, a], [ha - 0.45, 0.24, a], [hb - 0.45, 0.24, b], [-(hb - 0.45), 0.24, b], DOWN)
  }
  for (const [z, dir] of [[-length / 2, -1], [length / 2, 1]] as const) {
    const h = half(z), y = beltAt(z), face: P3 = [0, 0, dir]
    const c = Math.min(0.62, y - 0.08)
    paint.quad([-(h - 0.03), 0.24, z], [h - 0.03, 0.24, z], [h, c, z], [-h, c, z], face)
    paint.quad([-h, c, z], [h, c, z], [h - 0.09, y, z], [-(h - 0.09), y, z], face)
    chrome.box([0, 0.44, z + dir * 0.06], h * 2 + 0.04, 0.15, 0.14)
    if (dir > 0) {
      details.box([0, 0.61, z + 0.005], h * 1.05, 0.13, 0.03)
      for (const x of [-1, 1]) { chrome.box([x * (h - 0.3), 0.61, z + 0.01], 0.4, 0.17, 0.04); lamps.box([x * (h - 0.3), 0.61, z + 0.03], 0.32, 0.12, 0.03) }
    } else for (const x of [-1, 1]) { details.color = [0.35, 0.01, 0.008]; details.box([x * (h - 0.3), 0.62, z - 0.02], 0.44, 0.13, 0.04); details.color = BLACK }
    details.color = [0.6, 0.55, 0.4]; details.box([0, 0.42, z + dir * 0.135], 0.3, 0.12, 0.012); details.color = BLACK
  }
  // The cabin: glass all round between posts, under a painted roof.
  const [f0, r0, r1, f1] = cabin, inset = 0.17, lo = (z: number, side: number): P3 => [side * (half(z) - 0.1), beltAt(z) - 0.01, z], hi = (z: number, side: number): P3 => [side * (w - 0.1 - inset), roof, z]
  const between = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
  /** A pane in a painted frame. Corners: two at the foot, two at the roof. */
  const pane = (a: P3, b: P3, c: P3, d: P3, face: P3, edge: number, glassy = true) => {
    paint.quad(a, b, c, d, face)
    if (!glassy) return
    const at = (u: number, v: number) => plus(between(between(a, b, u), between(d, c, u), v), [unit(face), 0.008]), l = Math.hypot(b[0] - a[0], b[2] - a[2]), h = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]), eu = edge / l, ev = edge / h
    glass.quad(at(eu, ev), at(1 - eu, ev), at(1 - eu, 1 - ev), at(eu, 1 - ev), face)
  }
  pane(lo(f1, -1), lo(f1, 1), hi(r1, 1), hi(r1, -1), [0, 0.6, 1], 0.06)
  pane(lo(f0, -1), lo(f0, 1), hi(r0, 1), hi(r0, -1), [0, 0.6, -1], 0.07)
  for (const side of [1, -1]) {
    const n = body === 'coupe' ? 2 : 3, face: P3 = [side, 0.35, 0]
    for (let i = 0; i < n; i++) { const t0 = i / n, t1 = (i + 1) / n; pane(between(lo(f0, side), lo(f1, side), t0), between(lo(f0, side), lo(f1, side), t1), between(hi(r0, side), hi(r1, side), t1), between(hi(r0, side), hi(r1, side), t0), face, 0.05, !(body === 'van' && i < n - 1)) }
    chrome.box([side * (w + 0.09), beltAt(f1) + 0.08, f1 - 0.2], 0.16, 0.1, 0.06)
    paint.box([side * (w + 0.02), beltAt(f1) + 0.04, f1 - 0.2], 0.08, 0.03, 0.03)
  }
  const top = roof + 0.035, k = 0.12
  paint.quad([-(w - 0.1 - inset - k), top, r0 + k], [w - 0.1 - inset - k, top, r0 + k], [w - 0.1 - inset - k, top, r1 - k], [-(w - 0.1 - inset - k), top, r1 - k], UP)
  for (const side of [1, -1]) paint.quad([side * (w - 0.1 - inset), roof, r0], [side * (w - 0.1 - inset), roof, r1], [side * (w - 0.1 - inset - k), top, r1 - k], [side * (w - 0.1 - inset - k), top, r0 + k], [side * 0.3, 1, 0])
  for (const [z, dir] of [[r0, 1], [r1, -1]] as const) paint.quad([-(w - 0.1 - inset), roof, z], [w - 0.1 - inset, roof, z], [w - 0.1 - inset - k, top, z + dir * k], [-(w - 0.1 - inset - k), top, z + dir * k], [0, 1, -dir * 0.3])
  roundAxle(s.wheel, radius, 0.2, radius * 0.62)
  hubCap(s.hub, radius * 0.62)
  return s
}
const ring = (i: number, n: number, r: number, x: number): P3 => { const a = (i / n) * Math.PI * 2; return [x, Math.cos(a) * r, Math.sin(a) * r] }
function roundAxle(s: Shape, r: number, width: number, inner: number): void {
  const n = 20, x = width / 2
  for (let i = 0; i < n; i++) {
    const m = ring(i + 0.5, n, 1, 0)
    s.quad(ring(i, n, r, -x), ring(i, n, r, x), ring(i + 1, n, r, x), ring(i + 1, n, r, -x), m)
    for (const d of [-1, 1]) s.quad(ring(i, n, r, d * x), ring(i + 1, n, r, d * x), ring(i + 1, n, inner, d * x), ring(i, n, inner, d * x), [d, 0, 0])
  }
}
function hubCap(s: Shape, r: number): void {
  const n = 10
  for (const d of [-1, 1]) for (let i = 0; i < n; i++) {
    // Slots between ten spokes, so that one sees it turn.
    s.quad(ring(i + 0.18, n, r, d * 0.075), ring(i + 0.82, n, r, d * 0.075), ring(i + 0.7, n, r * 0.45, d * 0.1), ring(i + 0.3, n, r * 0.45, d * 0.1), [d, 0, 0])
    s.tri(ring(i, n, r * 0.45, d * 0.1), ring(i + 1, n, r * 0.45, d * 0.1), [d * 0.11, 0, 0], [d, 0, 0])
  }
}
