/** Turns the layout of a street network into triangles: carriageway, markings, pavements, ramps, bridges with pillars, and signals. */
import type { StreetSurface } from '../types'
import { type Arm, armEnd, bridged, EDGE, type Frame, HEADROOM, KERB, meet, type NodeLayout, quadratic, type Section, SHOULDER, type StreetLayout, type Sweep } from './layout'
import { type Flat, mix } from './path'
import { type P3, plus, Shape, TEXTURE_SCALE, unit } from './shape'

export interface StreetPart { surface: StreetSurface; shape: Shape }
export type LampColor = 'red' | 'amber' | 'green'
export interface StreetLamp { node: string; phase: number; color: LampColor; shape: Shape }
export interface StreetShapes { parts: StreetPart[]; lamps: StreetLamp[]; /** Places of the pillars. */ pillars: P3[] }

const UP: P3 = [0, 1, 0], DOWN: P3 = [0, -1, 0]
const WHITE = [0.86, 0.86, 0.82] as const, YELLOW = [0.85, 0.56, 0.07] as const, RED = [0.6, 0.02, 0.02] as const
/** Metres. Parts of a large network are separate meshes, so that what is out of view need not be drawn. */
const CELL = 220
/** From this height above the ground a street has a parapet. */
const RAILED = 0.9
const PARAPET = 0.85, PARAPET_WIDTH = 0.28
/** How deep walls and pillars reach into the ground. */
const ROOT = 1.6
/** Bands before a junction: pedestrian crossing, stop line, and where the ordinary markings begin. */
const CROSSING = [0.6, 3.6] as const, STOP = [4.6, 5] as const
export const MARKED = 5.6
/** Metres from the end of a lane at which cars wait. */
export const STOP_DISTANCE = STOP[1] + 0.4
const DASH = 3, DASH_PERIOD = 9

interface Column { a: number; b: number; kind: 'asphalt' | 'white' | 'yellow' | 'median' }
interface Row { s: number; f: Frame; c: Section; ground: number; normal: P3 }
const at = (f: Frame, x: number, up = 0): P3 => [f.x + f.rx * x, f.y + up, f.z + f.rz * x]

export function buildStreets(layout: StreetLayout): StreetShapes { return new Builder(layout).run() }

class Builder {
  private readonly cells = new Map<string, Record<StreetSurface, Shape>>()
  private readonly lamps = new Map<string, StreetLamp>()
  private readonly pillars: P3[] = []
  private out!: Record<StreetSurface, Shape>
  constructor(private readonly layout: StreetLayout) {}

  run(): StreetShapes {
    for (const l of this.layout.segments.values()) this.sweep(l.sweep, true)
    for (const b of this.layout.bends) this.sweep(b, false)
    for (const n of this.layout.nodes.values()) if (n.kind === 'junction') this.junction(n)
    const parts: StreetPart[] = []
    for (const cell of this.cells.values()) for (const surface of Object.keys(cell) as StreetSurface[]) if (!cell[surface].empty) parts.push({ surface, shape: cell[surface] })
    return { parts, lamps: [...this.lamps.values()], pillars: this.pillars }
  }
  private enter(x: number, z: number): void {
    const key = `${Math.floor(x / CELL)} ${Math.floor(z / CELL)}`
    let cell = this.cells.get(key)
    if (!cell) this.cells.set(key, cell = { asphalt: new Shape(), sidewalk: new Shape(), concrete: new Shape(), marking: new Shape(), metal: new Shape() })
    this.out = cell
  }
  private nodeGap(id: string): number { const n = this.layout.nodes.get(id)!.node; return n.position.y - (n.ground ?? n.position.y) }
  private nodeBridged(id: string): boolean { return this.nodeGap(id) > this.layout.def.bridge.clearance }

  // --- A stretch of street -------------------------------------------------------------------------------------------
  private sweep(w: Sweep, own: boolean): void {
    const { bridge, laneWidth } = this.layout.def, { length } = w
    const middle = w.at(length / 2)
    this.enter(middle.x, middle.z)
    const { asphalt, sidewalk, concrete, marking, metal } = this.out
    // Where it is a bridge.
    const count = Math.max(1, Math.ceil(length / 2)), step = length / count
    const decks = bridged(Array.from({ length: count + 1 }, (_, i) => w.at(i * step).y - w.ground(i * step)), step, bridge.clearance)
    const deck = (s: number) => decks[Math.min(count, Math.max(0, Math.round(s / step)))]!
    const marks = w.marks.map(m => m && length > 2 * MARKED + 4) as [boolean, boolean]
    const rows = this.rows(w, marks, decks, step)

    for (let i = 0; i + 1 < rows.length; i++) {
      const p = rows[i]!, q = rows[i + 1]!, s = (p.s + q.s) / 2, v0 = p.s * TEXTURE_SCALE, v1 = q.s * TEXTURE_SCALE
      const strip = (into: Shape, a0: number, b0: number, a1: number, b1: number, up = 0) => into.quad(at(p.f, a0, up), at(p.f, b0, up), at(q.f, b1, up), at(q.f, a1, up), UP,
        [[a0 * TEXTURE_SCALE, v0], [b0 * TEXTURE_SCALE, v0], [b1 * TEXTURE_SCALE, v1], [a1 * TEXTURE_SCALE, v1]], [p.normal, p.normal, q.normal, q.normal])
      /** An upright strip at `x`, looking to the right (1) or left (-1). */
      const wall = (into: Shape, x0: number, x1: number, lo0: number, hi0: number, lo1: number, hi1: number, side: 1 | -1) => {
        const k = TEXTURE_SCALE, y = (f: Frame, h: number) => (f.y + h) * k
        into.quad(at(p.f, x0, lo0), at(p.f, x0, hi0), at(q.f, x1, hi1), at(q.f, x1, lo1), [p.f.rx * side, 0, p.f.rz * side], [[v0, y(p.f, lo0)], [v0, y(p.f, hi0)], [v1, y(q.f, hi1)], [v1, y(q.f, lo1)]])
      }
      const raised = this.hasMedian(w.section(s), s, w, marks)
      const from = this.columns(w, p.c, s, marks, raised, laneWidth)
      let to = this.columns(w, q.c, s, marks, raised, laneWidth)
      // Where a street gets wider or narrower the next row may have more or fewer lines; then those of this row are stretched.
      if (to.length !== from.length || to.some((c, k) => c.kind !== from[k]!.kind)) { const k = (q.c.right - q.c.left) / Math.max(0.1, p.c.right - p.c.left), move = (x: number) => q.c.left + (x - p.c.left) * k; to = from.map(c => ({ ...c, a: move(c.a), b: move(c.b) })) }
      from.forEach((c, k) => {
        const d = to[k]!
        if (c.kind === 'asphalt') strip(asphalt, c.a, c.b, d.a, d.b)
        else if (c.kind === 'median') {
          strip(sidewalk, c.a, c.b, d.a, d.b, KERB)
          wall(sidewalk, c.a, d.a, 0, KERB, 0, KERB, -1); wall(sidewalk, c.b, d.b, 0, KERB, 0, KERB, 1)
          for (const [r, other] of [[p, i ? rows[i - 1]!.s : -1], [q, i + 2 < rows.length ? rows[i + 2]!.s : -1]] as const) {
            if (other >= 0 && this.hasMedian(w.section((r.s + other) / 2), (r.s + other) / 2, w, marks)) continue
            const x = r === p ? c : d, sign = r === p ? -1 : 1
            sidewalk.quad(at(r.f, x.a), at(r.f, x.b), at(r.f, x.b, KERB), at(r.f, x.a, KERB), [r.f.tx * sign, 0, r.f.tz * sign])
          }
        } else { marking.color = c.kind === 'white' ? WHITE : YELLOW; strip(marking, c.a, c.b, d.a, d.b) }
      })

      // Pavements, walls and parapets.
      const onBridge = deck(s), paved = Math.max(p.c.walk, q.c.walk) > 0.3, top = paved ? KERB : 0
      const bottom = (r: Row) => (onBridge ? -bridge.thickness : Math.min(-0.4, r.ground - r.f.y - ROOT))
      const b0 = bottom(p), b1 = bottom(q), railed = onBridge || (p.f.y - p.ground + q.f.y - q.ground) / 2 > RAILED
      for (const side of [1, -1] as const) {
        const e0 = side > 0 ? p.c.right : p.c.left, e1 = side > 0 ? q.c.right : q.c.left, o0 = e0 + side * p.c.walk, o1 = e1 + side * q.c.walk
        if (paved) { wall(sidewalk, e0, e1, 0, KERB, 0, KERB, side > 0 ? -1 : 1); strip(sidewalk, e0, o0, e1, o1, KERB) }
        const high = railed ? top + PARAPET : top
        wall(concrete, o0, o1, b0, high, b1, high, side)
        if (!railed) continue
        const i0 = o0 - side * PARAPET_WIDTH, i1 = o1 - side * PARAPET_WIDTH
        wall(concrete, i0, i1, top, high, top, high, side > 0 ? -1 : 1)
        strip(concrete, i0, o0, i1, o1, high)
        const m0 = o0 - side * PARAPET_WIDTH / 2, m1 = o1 - side * PARAPET_WIDTH / 2
        for (const h of [high + 0.24]) { wall(metal, m0 + 0.035, m1 + 0.035, h, h + 0.07, h, h + 0.07, 1); wall(metal, m0 - 0.035, m1 - 0.035, h, h + 0.07, h, h + 0.07, -1); strip(metal, m0 - 0.035, m0 + 0.035, m1 - 0.035, m1 + 0.035, h + 0.07) }
        const posts = Math.max(1, Math.round((q.s - p.s) / 3))
        for (let k = 0; k < posts; k++) { const t = k / posts; metal.box([mix(at(p.f, m0)[0], at(q.f, m1)[0], t), mix(p.f.y, q.f.y, t) + high + 0.13, mix(at(p.f, m0)[2], at(q.f, m1)[2], t)], 0.06, 0.26, 0.06) }
      }
      if (onBridge) {
        const l0 = p.c.left - p.c.walk, l1 = q.c.left - q.c.walk, r0 = p.c.right + p.c.walk, r1 = q.c.right + q.c.walk, t = bridge.thickness
        concrete.quad(at(p.f, l0, -t), at(p.f, r0, -t), at(q.f, r1, -t), at(q.f, l1, -t), DOWN)
      }
      // The wall on which a bridge begins or ends.
      if (i && deck((rows[i - 1]!.s + p.s) / 2) !== onBridge) this.abutment(p, bridge.thickness, onBridge ? 1 : -1)
    }
    marking.color = null
    const first = rows[0]!, last = rows[rows.length - 1]!
    for (const [r, end, sign] of [[first, 0, -1], [last, 1, 1]] as const) {
      const id = w.nodes[end], n = this.layout.nodes.get(id)!, on = deck(r.s)
      if (own && n.kind === 'end') this.cap(r, on, sign)
      else if (own && n.kind === 'junction' && on !== this.nodeBridged(id)) this.abutment(r, bridge.thickness, on ? (-sign as 1 | -1) : sign)
    }
    if (own || length > bridge.spacing) this.stand(w, decks, step)
  }

  private rows(w: Sweep, marks: [boolean, boolean], decks: boolean[], step: number): Row[] {
    const { length } = w, cuts = [0, length]
    for (const v of [...CROSSING, ...STOP, MARKED]) { if (marks[0]) cuts.push(v); if (marks[1]) cuts.push(length - v) }
    const c = w.section(0)
    if (w.lines && (c.forward > 1 || c.backward > 1)) for (let s = 0; s < length; s += DASH_PERIOD) cuts.push(s, Math.min(length, s + DASH))
    for (let i = 1; i < decks.length; i++) if (decks[i] !== decks[i - 1]) cuts.push((i - 0.5) * step)
    // More rows where it bends or its slope changes.
    const n = Math.max(1, Math.ceil(length)), d = length / n
    let f = w.at(0), mark = { ...f, s: 0, slope: (w.at(Math.min(length, d)).y - f.y) / d }
    for (let i = 1; i < n; i++) {
      const s = i * d, g = w.at(s), slope = (w.at(s + d).y - g.y) / d
      if (g.tx * mark.tx + g.tz * mark.tz < 0.9985 || Math.abs(slope - mark.slope) > 0.012 || s - mark.s > 12) { cuts.push(s); mark = { ...g, s, slope } }
      f = g
    }
    cuts.sort((a, b) => a - b)
    const kept = cuts.filter((s, i) => i === 0 || s - cuts[i - 1]! > 0.04 || s === length)
    if (kept.length > 2 && length - kept[kept.length - 2]! < 0.04) kept.splice(kept.length - 2, 1)
    return kept.map(s => {
      const g = w.at(s), a = w.at(Math.max(0, s - 0.5)), b = w.at(Math.min(length, s + 0.5)), rise = (b.y - a.y) / Math.max(0.01, Math.min(length, s + 0.5) - Math.max(0, s - 0.5))
      return { s, f: g, c: w.section(s), ground: w.ground(s), normal: unit([-g.tx * rise, 1, -g.tz * rise]) }
    })
  }

  private hasMedian(c: Section, s: number, w: Sweep, marks: [boolean, boolean]): boolean {
    return c.median > 0.6 && !(marks[0] && s < MARKED) && !(marks[1] && s > w.length - MARKED)
  }
  /** The carriageway from left to right, cut into plain asphalt and paint. The same `s` always gives the same number of columns. */
  private columns(w: Sweep, c: Section, s: number, marks: [boolean, boolean], raised: boolean, laneWidth: number): Column[] {
    const edge = c.walk > 0.3 ? EDGE : SHOULDER, paint: Column[] = []
    const line = (x: number, width: number, kind: Column['kind']) => paint.push({ a: x - width / 2, b: x + width / 2, kind })
    const near = marks[0] && s < MARKED ? s : marks[1] && s > w.length - MARKED ? w.length - s : -1
    const ahead = near >= 0 && s > w.length / 2
    if (near >= 0) {
      if (near > CROSSING[0] && near < CROSSING[1] && c.walk > 0.3) for (let x = c.left + 0.5; x < c.right - 0.4; x += 1) line(x, 0.5, 'white')
      if (near > STOP[0] && near < STOP[1]) {
        if (ahead && c.forward) paint.push({ a: c.divider + 0.15, b: c.right - 0.2, kind: 'white' })
        if (!ahead && c.backward) paint.push({ a: c.left + 0.2, b: c.divider - 0.15, kind: 'white' })
      }
    } else {
      if (c.walk <= 0.3) { line(c.left + edge - 0.08, 0.14, c.backward ? 'white' : 'yellow'); line(c.right - edge + 0.08, 0.14, c.forward ? 'white' : 'yellow') }
      if (w.lines) {
        const dash = s % DASH_PERIOD < DASH
        if (dash) for (const [n, sign] of [[c.backward, -1], [c.forward, 1]] as const) for (let i = 1; i < n; i++) line(c.divider + sign * (c.median / 2 + i * laneWidth), 0.13, 'white')
        if (c.forward && c.backward) {
          if (raised) { line(c.divider - c.median / 2 + 0.05, 0.12, 'yellow'); paint.push({ a: c.divider - c.median / 2 + 0.25, b: c.divider + c.median / 2 - 0.25, kind: 'median' }); line(c.divider + c.median / 2 - 0.05, 0.12, 'yellow') }
          else { line(c.divider - 0.12, 0.11, 'yellow'); line(c.divider + 0.12, 0.11, 'yellow') }
        }
      }
    }
    paint.sort((a, b) => a.a - b.a)
    const out: Column[] = []
    let x = c.left
    for (const p of paint) { out.push({ a: x, b: Math.max(x, p.a), kind: 'asphalt' }, { ...p, a: Math.max(x, p.a) }); x = Math.max(x, p.b) }
    out.push({ a: x, b: c.right, kind: 'asphalt' })
    return out
  }

  private abutment(r: Row, thickness: number, sign: 1 | -1): void {
    const low = Math.min(-thickness, r.ground - r.f.y - ROOT), l = r.c.left - r.c.walk, q = r.c.right + r.c.walk
    this.out.concrete.quad(at(r.f, l, low), at(r.f, q, low), at(r.f, q, -thickness), at(r.f, l, -thickness), [r.f.tx * sign, 0, r.f.tz * sign])
  }
  /** Closes a street that ends in the open. */
  private cap(r: Row, onBridge: boolean, sign: 1 | -1): void {
    const { concrete } = this.out, { f, c } = r, l = c.left - c.walk, q = c.right + c.walk, face: P3 = [f.tx * sign, 0, f.tz * sign], top = c.walk > 0.3 ? KERB : 0
    const low = onBridge ? -this.layout.def.bridge.thickness : Math.min(-0.4, r.ground - f.y - ROOT)
    concrete.quad(at(f, l, low), at(f, q, low), at(f, q), at(f, l), face)
    if (top) for (const [a, b] of [[l, c.left], [c.right, q]] as const) concrete.quad(at(f, a), at(f, b), at(f, b, top), at(f, a, top), face)
    if (f.y - r.ground > RAILED) concrete.box(plus(at(f, (l + q) / 2, (top + PARAPET) / 2), [face, -0.15]), q - l, top + PARAPET, 0.3, unit([f.tx, 0, f.tz]))
  }

  // --- Pillars -------------------------------------------------------------------------------------------------------
  private stand(w: Sweep, decks: boolean[], step: number): void {
    const { spacing } = this.layout.def.bridge
    for (let i = 0; i < decks.length;) {
      if (!decks[i]) { i++; continue }
      let j = i
      while (j < decks.length && decks[j]) j++
      const a = i * step, b = Math.min(w.length, (j - 1) * step), openStart = i === 0, openEnd = j === decks.length, n = Math.max(1, Math.round((b - a) / Math.max(6, spacing)))
      // Next to a wall it needs none; next to another bridge it shares the pillar at the joint.
      for (let k = openStart ? 0 : 1; k <= n - (openEnd ? 0 : 1); k++) {
        const end = (k === 0 && openStart) || (k === n && openEnd), id = k === 0 ? w.nodes[0] : w.nodes[1]
        if (end) {
          const { kind } = this.layout.nodes.get(id)!
          if (kind === 'junction' || (kind !== 'end' && k === 0)) continue
        }
        const s = Math.min(b - (openEnd ? 0.8 : 0), Math.max(a + (openStart ? 0.8 : 0), a + ((b - a) * k) / n))
        for (const shift of [0, 3, -3, 6, -6, 9, -9, 12, -12]) if (s + shift >= a && s + shift <= b && this.pillar(w, s + shift)) break
      }
      i = j
    }
  }
  private pillar(w: Sweep, s: number): boolean {
    const f = w.at(s), c = w.section(s), l = c.left - c.walk, r = c.right + c.walk, width = r - l, middle = (l + r) / 2
    const ground = w.ground(s), top = f.y - this.layout.def.bridge.thickness
    if (top - ground < 0.4) return true
    const legs = width > 22 ? 3 : width > 9 ? 2 : 1, radius = Math.min(1, 0.42 + width * 0.022), beam = 0.9, spread = legs === 1 ? 0 : width * 0.62
    const feet = Array.from({ length: legs }, (_, i) => at(f, middle + (legs === 1 ? 0 : (i / (legs - 1) - 0.5) * spread)))
    if (feet.some(p => this.blocksStreet(p[0], p[2], f.y, radius))) return false
    const { concrete } = this.out, ahead = unit([f.tx, 0, f.tz])
    concrete.box([at(f, middle)[0], top - beam / 2, at(f, middle)[2]], width * 0.86, beam, radius * 2.3, ahead)
    for (const p of feet) {
      concrete.column(p[0], p[2], ground - ROOT, top - beam, radius, 14)
      concrete.box([p[0], ground + 0.05, p[2]], radius * 3, 0.7, radius * 3, ahead)
      this.pillars.push([p[0], ground, p[2]])
    }
    return true
  }
  /** Whether a pillar here would stand on a street below. */
  private blocksStreet(x: number, z: number, y: number, radius: number): boolean {
    for (const { path, section: c, sweep, cut } of this.layout.segments.values()) {
      const { s, distance } = path.nearest(x, z)
      if (distance > Math.max(c.right, -c.left) + c.walk + radius + 0.3) continue
      if (y - sweep.at(s - cut[0]).y > HEADROOM * 0.75) return true
    }
    return false
  }

  // --- Junctions -----------------------------------------------------------------------------------------------------
  private junction(n: NodeLayout): void {
    const { node, arms } = n, { position: o } = node, { segments, def } = this.layout
    this.enter(o.x, o.z)
    const { asphalt, sidewalk, concrete, metal } = this.out, ends = arms.map(a => armEnd(a, segments))
    const onBridge = this.nodeBridged(node.id), gap = this.nodeGap(node.id), railed = onBridge || gap > RAILED, low = onBridge ? -def.bridge.thickness : -Math.max(0.4, gap + ROOT)
    const center: P3 = [o.x, o.y, o.z], loop: P3[] = [], outline: P3[] = []
    arms.forEach((a, i) => {
      const next = (i + 1) % arms.length, b = arms[next]!, p = ends[i]!, q = ends[next]!
      // Seen while driving in, the arm's own left is on the right.
      const pl = at(p, a.left), po = at(p, a.left + a.walk), qr = at(q, -b.right), qo = at(q, -b.right - b.walk)
      const steps = Math.max(bends(pl, p, qr, q), bends(po, p, qo, q)), inner = corner(pl, p, qr, q, steps), outer = corner(po, p, qo, q, steps), paved = a.walk > 0.3 || b.walk > 0.3, top = paved ? KERB : 0, high = railed ? top + PARAPET : top
      loop.push(at(p, -a.right), ...inner)
      outline.push(at(p, -a.right - a.walk), ...outer)
      let along = 0
      for (let k = 0; k + 1 < inner.length; k++) {
        const i0 = inner[k]!, i1 = inner[k + 1]!, o0 = outer[k]!, o1 = outer[k + 1]!
        const out = unit([o0[2] - o1[2], 0, o1[0] - o0[0]]), away: P3 = out[0] * (o0[0] - o.x) + out[2] * (o0[2] - o.z) >= 0 ? out : [-out[0], 0, -out[2]], length = Math.hypot(o1[0] - o0[0], o1[2] - o0[2])
        const lift = (v: P3, h: number): P3 => [v[0], v[1] + h, v[2]], t = TEXTURE_SCALE
        const upright = (into: Shape, a0: P3, a1: P3, h0: number, h1: number, face: P3) => into.quad(lift(a0, h0), lift(a0, h1), lift(a1, h1), lift(a1, h0), face, [[along * t, h0 * t], [along * t, h1 * t], [(along + length) * t, h1 * t], [(along + length) * t, h0 * t]])
        const back: P3 = [-away[0], 0, -away[2]]
        if (paved) { upright(sidewalk, i0, i1, 0, KERB, back); sidewalk.quad(lift(i0, KERB), lift(o0, KERB), lift(o1, KERB), lift(i1, KERB), UP) }
        upright(concrete, o0, o1, low, high, away)
        if (railed) {
          const r0 = plus(o0, [back, PARAPET_WIDTH]), r1 = plus(o1, [back, PARAPET_WIDTH])
          upright(concrete, r0, r1, top, high, back)
          concrete.quad(lift(r0, high), lift(o0, high), lift(o1, high), lift(r1, high), UP)
          const m = PARAPET_WIDTH / 2, a0 = plus(o0, [back, m]), a1 = plus(o1, [back, m])
          upright(metal, plus(a0, [away, 0.035]), plus(a1, [away, 0.035]), high + 0.24, high + 0.31, away)
          upright(metal, plus(a0, [back, 0.035]), plus(a1, [back, 0.035]), high + 0.24, high + 0.31, back)
          metal.quad(lift(plus(a0, [back, 0.035]), high + 0.31), lift(plus(a0, [away, 0.035]), high + 0.31), lift(plus(a1, [away, 0.035]), high + 0.31), lift(plus(a1, [back, 0.035]), high + 0.31), UP)
        }
        along += length
      }
    })
    const fan = (into: Shape, points: P3[], y: number, face: P3) => points.forEach((p, i) => { const q = points[(i + 1) % points.length]!; into.tri([center[0], center[1] + y, center[2]], [p[0], p[1] + y, p[2]], [q[0], q[1] + y, q[2]], face) })
    fan(asphalt, loop, 0, UP)
    if (onBridge) {
      fan(concrete, outline, -def.bridge.thickness, DOWN)
      const ground = o.y - gap, radius = 1
      if (!this.blocksStreet(o.x, o.z, o.y, radius)) {
        const top = o.y - def.bridge.thickness
        concrete.box([o.x, top - 0.45, o.z], 5, 0.9, 5, unit([arms[0]!.dx, 0, arms[0]!.dz]))
        concrete.column(o.x, o.z, ground - ROOT, top - 0.9, radius, 16)
        concrete.box([o.x, ground + 0.05, o.z], 3.2, 0.7, 3.2)
        this.pillars.push([o.x, ground, o.z])
      }
    }
    arms.forEach((a, i) => { if (a.lanesIn) this.signs(n, a, i, ends[i]!) })
  }

  // --- Signals and signs ---------------------------------------------------------------------------------------------
  private lamp(node: string, phase: number, color: LampColor): Shape {
    const key = `${node} ${phase} ${color}`
    let l = this.lamps.get(key)
    if (!l) this.lamps.set(key, l = { node, phase, color, shape: new Shape() })
    return l.shape
  }
  private signs(n: NodeLayout, a: Arm, index: number, f: Frame): void {
    const { metal, marking } = this.out, ahead = unit([f.tx, 0, f.tz]), face: P3 = [-ahead[0], 0, -ahead[2]], up = a.walk > 0.3 ? KERB : 0
    const x = a.left + (a.walk > 0.3 ? Math.min(0.7, a.walk / 2) : 0.5), foot = at(f, x, up)
    if (n.control === 'lights') {
      const phase = n.phases.findIndex(p => p.includes(index)), reach = Math.min(7.5, 1.2 + a.lanesIn * this.layout.def.laneWidth * 0.7), right: P3 = [f.rx, 0, f.rz]
      metal.column(foot[0], foot[2], foot[1] - 0.2, foot[1] + 6.2, 0.1, 8)
      metal.box([foot[0], foot[1] + 0.15, foot[2]], 0.42, 0.3, 0.42, ahead)
      metal.box(plus(foot, [UP, 5.95], [right, -reach / 2]), reach, 0.12, 0.12, ahead)
      const heads: P3[] = [plus(foot, [UP, 5.35], [right, -reach + 0.2]), plus(foot, [UP, 3.1], [right, -0.28])]
      if (a.lanesIn > 1) heads.push(plus(foot, [UP, 5.35], [right, -reach + 0.2 + this.layout.def.laneWidth]))
      for (const h of heads) {
        metal.box(h, 0.36, 1.05, 0.24, ahead);
        (['red', 'amber', 'green'] as const).forEach((color, k) => {
          const c = plus(h, [UP, 0.32 - k * 0.32], [face, 0.13])
          metal.box(plus(c, [UP, 0.135], [face, 0.07]), 0.3, 0.02, 0.16, ahead)
          this.lamp(n.node.id, phase, color).disc(c, 0.115, face, 12)
        })
      }
      return
    }
    if (n.control !== 'stop' && !(n.control === 'yield' && !n.major.has(a.segment.id))) return
    metal.column(foot[0], foot[2], foot[1] - 0.2, foot[1] + 2.5, 0.035, 6)
    const c = plus(foot, [UP, 2.2], [face, 0.05]), stop = n.control === 'stop' || a.walk > 0.3
    if (stop) {
      marking.color = WHITE; marking.disc(c, 0.38, face, 8, Math.PI / 8)
      marking.color = RED; marking.disc(plus(c, [face, 0.012]), 0.345, face, 8, Math.PI / 8)
      marking.color = WHITE; metalWord(marking, plus(c, [face, 0.024]), face)
    } else {
      marking.color = RED; marking.disc(c, 0.5, face, 3, -Math.PI / 2)
      marking.color = WHITE; marking.disc(plus(c, [face, 0.012]), 0.3, face, 3, -Math.PI / 2)
    }
    metal.disc(plus(c, [face, -0.01]), stop ? 0.38 : 0.5, ahead, stop ? 8 : 3, stop ? Math.PI / 8 : -Math.PI / 2)
    marking.color = null
  }
}

/** Four letters as strokes on a 3 x 5 grid. */
const LETTERS: Record<string, readonly (readonly [number, number, number, number])[]> = {
  S: [[0, 4, 3, 5], [0, 2, 3, 3], [0, 0, 3, 1], [0, 3, 1, 4], [2, 1, 3, 2]],
  T: [[0, 4, 3, 5], [1, 0, 2, 4]],
  O: [[0, 0, 1, 5], [2, 0, 3, 5], [1, 4, 2, 5], [1, 0, 2, 1]],
  P: [[0, 0, 1, 5], [1, 4, 3, 5], [2, 2, 3, 4], [1, 2, 2, 3]],
}
function metalWord(into: Shape, center: P3, face: P3): void {
  // Read from the front, so its right is the reader's right.
  const right: P3 = [-face[2], 0, face[0]], k = 0.04, wide = 15 * k
  ;[...'STOP'].forEach((letter, n) => {
    for (const [x0, y0, x1, y1] of LETTERS[letter]!) {
      const p = (x: number, y: number) => plus(center, [right, (n * 4 + x) * k - wide / 2], [UP, (y - 2.5) * k])
      into.quad(p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1), face)
    }
  })
}

/** Pieces a corner needs: few where it is hardly one. */
function bends(a: P3, fa: Frame, b: P3, fb: Frame): number {
  const c = meet({ x: a[0], z: a[2] }, { x: fa.tx, z: fa.tz }, { x: b[0], z: b[2] }, { x: fb.tx, z: fb.tz }), dx = b[0] - a[0], dz = b[2] - a[2]
  return !c || Math.abs((c.x - a[0]) * dz - (c.z - a[2]) * dx) < 0.02 * Math.hypot(dx, dz) ? 2 : 10
}
/** The rounded edge between two neighbouring streets. */
function corner(a: P3, fa: Frame, b: P3, fb: Frame, n: number): P3[] {
  const p: Flat = { x: a[0], z: a[2] }, q: Flat = { x: b[0], z: b[2] }
  const c = meet(p, { x: fa.tx, z: fa.tz }, q, { x: fb.tx, z: fb.tz }) ?? { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }
  return Array.from({ length: n + 1 }, (_, i) => { const w = quadratic(p, c, q, i / n); return [w.x, mix(a[1], b[1], i / n), w.z] as const })
}
