/** Fills what the generator leaves bare: from the edge of each pavement up to whatever stands there. */
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { KERB, layStreets } from '@studio/runtime/streets/layout'
import type { GrassArea, StreetsComponent } from '@studio/runtime/types'

/** A footprint in the space of the network: its middle, the direction of its width, and its size. */
export interface Footprint { x: number; z: number; ax: number; az: number; w: number; d: number }
/** Metres the grass runs under a wall, so that no line of bare ground is left. */
const UNDER = 0.15
/** Metres beyond the set back that the grass reaches between and past buildings. */
const BEYOND = 4

/** Metres from a point along a direction to a rectangle; Infinity if it is not in the way. */
function ray(x: number, z: number, nx: number, nz: number, f: Footprint): number {
  let near = 0, far = Infinity
  for (const [ux, uz, half] of [[f.ax, f.az, f.w / 2], [f.az, -f.ax, f.d / 2]] as const) {
    const at = (x - f.x) * ux + (z - f.z) * uz, step = nx * ux + nz * uz
    if (Math.abs(step) < 1e-9) { if (Math.abs(at) > half) return Infinity; continue }
    const a = (-half - at) / step, b = (half - at) / step
    near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b))
  }
  return near <= far ? near : Infinity
}

export function fillGrass(def: StreetsComponent, matrix: Matrix, buildings: readonly { x: number; z: number; yaw: number; width: number; depth: number }[]): GrassArea[] {
  const layout = layStreets(def), inverse = Matrix.Invert(matrix), out: GrassArea[] = []
  const solid: Footprint[] = buildings.map(b => {
    const p = Vector3.TransformCoordinates(new Vector3(b.x, 0, b.z), inverse), a = Vector3.TransformNormal(new Vector3(Math.cos(b.yaw), 0, -Math.sin(b.yaw)), inverse).normalize()
    return { x: p.x, z: p.z, ax: a.x, az: a.z, w: b.width, d: b.depth }
  })
  const corridors = [...layout.segments.values()].map(l => ({ l, half: Math.max(l.section.right, -l.section.left) + l.section.walk }))
  /** Grass of the streets done before, which is not sown a second time. */
  const sown: Footprint[] = []
  for (const l of layout.segments.values()) {
    if ((l.segment.zone ?? def.buildings.style) === 'none') continue
    for (const side of [1, -1] as const) {
      const half = (side > 0 ? l.section.right : -l.section.left) + l.section.walk, reach = def.buildings.setback + BEYOND, length = l.sweep.length
      if (length < 0.5) continue
      // Cut at the corners of buildings, so that each piece ends where a wall does.
      const cuts = new Set<number>([0, length])
      for (let s = 0.5; s < length; s += 0.5) cuts.add(s)
      for (const b of solid) for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const x = b.x + (b.ax * i * b.w + b.az * j * b.d) / 2, z = b.z + (b.az * i * b.w - b.ax * j * b.d) / 2, near = l.path.nearest(x, z)
        if (near.distance < half + reach + 1) cuts.add(Math.min(length, near.s))
      }
      const normal = (s: number) => { const f = l.sweep.at(s); return { f, nx: f.tz * side, nz: -f.tx * side } }
      /** How far the grass gets from the pavement at one place. */
      const extent = (s: number): number => {
        const { f, nx, nz } = normal(s), x = f.x + nx * half, z = f.z + nz * half
        let free = reach, wall = false
        for (const b of solid) { const t = ray(x, z, nx, nz, b); if (t < free) { free = t; wall = true } }
        for (const g of sown) { const t = ray(x, z, nx, nz, g); if (t < free) { free = t; wall = false } }
        // Another street, or this one again after a bend.
        for (let t = 0.05; t < free; t += 0.25) if (corridors.some(c => c.l.path.nearest(x + nx * t, z + nz * t).distance < c.half - 0.05)) { free = t - 0.05; wall = false; break }
        return free < 0.12 ? 0 : Math.round((free + (wall ? UNDER : 0)) * 20) / 20
      }
      const sorted = [...cuts].sort((a, b) => a - b), mine: Footprint[] = []
      let from = 0, to = 0, depth = 0
      const lay = () => {
        if (to - from < 0.1 || depth <= 0) return
        // Measured along the middle of the strip, which is longer than the street outside a bend and shorter inside.
        const middle = (s: number) => { const { f, nx, nz } = normal(s), off = half + depth / 2; return { x: f.x + nx * off, y: f.y, z: f.z + nz * off } }
        const a = middle(from), b = middle(to), width = Math.hypot(b.x - a.x, b.z - a.z)
        if (width < 0.1) return
        const ax = (b.x - a.x) / width, az = (b.z - a.z) / width, x = (a.x + b.x) / 2, z = (a.z + b.z) / 2
        mine.push({ x, z, ax, az, w: width, d: depth })
        // Level with the pavement.
        const p = Vector3.TransformCoordinates(new Vector3(x, (a.y + b.y) / 2 + KERB - 0.03, z), matrix), along = Vector3.TransformNormal(new Vector3(ax, 0, az), matrix)
        const round = (v: number) => Math.round(v * 100) / 100
        out.push({ x: round(p.x), y: round(p.y), z: round(p.z), yaw: round((Math.atan2(-along.z, along.x) * 180) / Math.PI), width: round(width + 0.04), depth: round(depth) })
      }
      for (let i = 0; i + 1 < sorted.length; i++) {
        const a = sorted[i]!, b = sorted[i + 1]!
        if (b - a < 0.02) continue
        const over = l.sweep.at((a + b) / 2).y - l.sweep.ground((a + b) / 2) > Math.min(1.5, def.bridge.clearance)
        const reachHere = over ? 0 : extent((a + b) / 2), start = normal(from), end = normal(b)
        const turned = start.f.tx * end.f.tx + start.f.tz * end.f.tz < Math.cos(0.05), climbed = Math.abs(start.f.y - end.f.y) > 0.1
        if (Math.abs(reachHere - depth) > 0.04 || turned || climbed || b - from > 24) { lay(); from = a; depth = reachHere }
        to = b
      }
      lay()
      sown.push(...mine)
    }
  }
  return out
}
