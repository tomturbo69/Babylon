/** The lanes of a street network as a graph: where cars drive, how lanes connect at junctions, and who may go. */
import type { StreetsComponent } from '../types'
import { STOP_DISTANCE } from './build'
import { type Arm, DEFAULT_SPEED, laneOffset, layStreets, meet, type NodeLayout, quadratic, type StreetLayout } from './layout'
import { type Flat, mix } from './path'
import type { P3 } from './shape'

/** A place on a lane. `yaw` is the direction of travel in radians, 0 along +Z. */
export interface LanePoint { x: number; y: number; z: number; yaw: number; pitch: number }
/** Metres per second per second that cars like to feel in bends, and while braking in good time. */
const SIDEWAYS = 2.4, EASY_BRAKE = 2.2
/** Half the width in which a car needs a path for itself. */
const PATH_WIDTH = 2.3

/** A line that cars follow. Positions along it are metres from its start. */
export abstract class Track {
  readonly length: number
  private readonly s: Float64Array
  /** Speed that every point allows, with bends ahead already in mind. */
  private readonly caps: Float64Array
  constructor(readonly points: readonly P3[], /** Limit in m/s. */ readonly speed: number, endSpeed = speed) {
    const n = points.length
    this.s = new Float64Array(n)
    this.caps = new Float64Array(n).fill(speed)
    for (let i = 1; i < n; i++) { const a = points[i - 1]!, b = points[i]!; this.s[i] = this.s[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) }
    this.length = this.s[n - 1]!
    for (let i = 1; i + 1 < n; i++) {
      const [a, b, c] = [points[i - 1]!, points[i]!, points[i + 1]!]
      const turn = Math.abs(wrap(Math.atan2(c[0] - b[0], c[2] - b[2]) - Math.atan2(b[0] - a[0], b[2] - a[2]))), d = (this.s[i + 1]! - this.s[i - 1]!) / 2
      if (turn > 1e-4) this.caps[i] = Math.min(speed, Math.max(2.5, Math.sqrt((SIDEWAYS * d) / turn)))
    }
    this.caps[n - 1] = Math.min(this.caps[n - 1]!, endSpeed)
    for (let i = n - 2; i >= 0; i--) this.caps[i] = Math.min(this.caps[i]!, Math.sqrt(this.caps[i + 1]! ** 2 + 2 * EASY_BRAKE * (this.s[i + 1]! - this.s[i]!)))
  }
  private segmentAt(s: number): number {
    const S = this.s
    let lo = 0, hi = S.length - 1
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m]! <= s) lo = m; else hi = m }
    return lo
  }
  at(s: number, out: LanePoint = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }): LanePoint {
    const i = this.segmentAt(s), a = this.points[i]!, b = this.points[i + 1]!, d = Math.max(1e-9, this.s[i + 1]! - this.s[i]!), t = Math.min(1, Math.max(0, (s - this.s[i]!) / d))
    out.x = mix(a[0], b[0], t); out.y = mix(a[1], b[1], t); out.z = mix(a[2], b[2], t)
    out.yaw = Math.atan2(b[0] - a[0], b[2] - a[2])
    out.pitch = -Math.atan2(b[1] - a[1], Math.hypot(b[0] - a[0], b[2] - a[2]))
    return out
  }
  speedAt(s: number): number { const i = this.segmentAt(s); return s <= this.s[i]! ? this.caps[i]! : Math.min(this.speed, Math.sqrt(this.caps[i + 1]! ** 2 + 2 * EASY_BRAKE * Math.max(0, this.s[i + 1]! - s))) }
  /** The nearest place on the line, by a look at all its points. */
  nearest(x: number, z: number): { s: number; distance: number } {
    let best = 0, least = Infinity
    for (let i = 0; i + 1 < this.points.length; i++) {
      const a = this.points[i]!, b = this.points[i + 1]!, dx = b[0] - a[0], dz = b[2] - a[2], t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[2]) * dz) / Math.max(1e-9, dx * dx + dz * dz)))
      const d = Math.hypot(a[0] + dx * t - x, a[2] + dz * t - z)
      if (d < least) { least = d; best = mix(this.s[i]!, this.s[i + 1]!, t) }
    }
    return { s: best, distance: least }
  }
}
export type Turn = 'straight' | 'left' | 'right' | 'back'
export class Lane extends Track {
  /** Ways on from its end. */
  readonly links: LaneLink[] = []
  /** Lanes beside it in the same direction; `index` 0 is the innermost. */
  left: Lane | null = null
  right: Lane | null = null
  constructor(points: readonly P3[], speed: number, readonly segment: string, readonly forward: boolean, readonly index: number, readonly from: string, readonly to: string, /** Metres before its end at which cars wait. */ readonly stopLine: number) { super(points, speed) }
}
/** The way over a junction from one lane to another. */
export class LaneLink extends Track {
  /** Others whose way crosses or joins this one, and how far along this one the shared part ends. */
  readonly conflicts = new Map<LaneLink, number>()
  constructor(points: readonly P3[], speed: number, readonly from: Lane, readonly to: Lane, readonly turn: Turn, readonly node: string, /** Index of the arm it comes from, or -1 where streets just run on. */ readonly arm: number) { super(points, speed, Math.min(speed, to.speed)) }
}
export type Signal = 'red' | 'amber' | 'green'
/** Seconds of the light phases. */
export const GREEN = 11, AMBER = 3, CLEAR = 1.5
const wrap = (a: number): number => { a %= Math.PI * 2; return a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a }

export class StreetGraph {
  readonly layout: StreetLayout
  readonly lanes: Lane[] = []
  readonly links: LaneLink[] = []
  private readonly order = new Map<string, number>()

  /** `place` moves points from the space of the network to the world. */
  constructor(def: StreetsComponent, private readonly place: (p: P3) => P3 = p => p) {
    this.layout = layStreets(def)
    const { segments, nodes } = this.layout, bySegment = new Map<string, { forward: Lane[]; backward: Lane[] }>()
    for (const { segment: g, sweep, section } of segments.values()) {
      const n = g.curve === 'line' && Math.abs(sweep.at(0).y - sweep.at(sweep.length).y) < 0.01 && !sweep.nodes.some(id => nodes.get(id)!.kind === 'through') ? 1 : Math.max(2, Math.ceil(sweep.length / 2))
      const speed = (g.speed ?? DEFAULT_SPEED) / 3.6, own = { forward: [] as Lane[], backward: [] as Lane[] }
      for (const forward of [true, false]) for (let i = 0; i < (forward ? g.forward : g.backward); i++) {
        const x = laneOffset(section, def.laneWidth, forward, i)
        const points = Array.from({ length: n + 1 }, (_, k): P3 => { const f = sweep.at((sweep.length * (forward ? k : n - k)) / n); return this.place([f.x + f.rx * x, f.y, f.z + f.rz * x]) })
        const to = forward ? g.to : g.from, end = nodes.get(to)!
        const lane = new Lane(points, speed, g.id, forward, i, forward ? g.from : g.to, to, end.control === 'none' ? 0.5 : sweep.length > 15 && end.kind === 'junction' ? STOP_DISTANCE : 1)
        const list = forward ? own.forward : own.backward, inner = list[i - 1]
        if (inner) { inner.right = lane; lane.left = inner }
        list.push(lane)
        this.lanes.push(lane)
      }
      bySegment.set(g.id, own)
    }
    const incoming = (a: Arm) => { const l = bySegment.get(a.segment.id)!; return a.start ? l.backward : l.forward }
    const outgoing = (a: Arm) => { const l = bySegment.get(a.segment.id)!; return a.start ? l.forward : l.backward }
    let k = 0
    for (const n of nodes.values()) { this.order.set(n.node.id, k++); this.connect(n, incoming, outgoing) }
    this.findConflicts()
  }

  private connect(n: NodeLayout, incoming: (a: Arm) => Lane[], outgoing: (a: Arm) => Lane[]): void {
    const { arms, kind } = n
    if (kind === 'end') { for (const a of arms) { const i = incoming(a)[0], o = outgoing(a)[0]; if (i && o) this.link(i, o, 'back', n, -1) } return }
    arms.forEach((a, index) => {
      const lanes = incoming(a)
      if (!lanes.length) return
      // Turns to the right are positive.
      const exits = arms.filter(b => b !== a && outgoing(b).length).map(b => ({ b, turn: wrap(Math.atan2(b.dx, b.dz) - Math.atan2(-a.dx, -a.dz)) }))
      if (kind !== 'junction') { for (const { b } of exits) { const to = outgoing(b); lanes.forEach((l, i) => this.link(l, to[Math.min(i, to.length - 1)]!, 'straight', n, n.control === 'none' ? -1 : index)) } return }
      const last = lanes.length - 1, straight = exits.filter(e => Math.abs(e.turn) < 0.7), lefts = exits.filter(e => e.turn <= -0.7), rights = exits.filter(e => e.turn >= 0.7)
      for (const e of straight) { const to = outgoing(e.b); lanes.forEach((l, i) => this.link(l, to[last ? Math.min(to.length - 1, Math.round((i / last) * (to.length - 1))) : to.length - 1]!, 'straight', n, index)) }
      for (const e of lefts) { const to = outgoing(e.b); this.link(lanes[0]!, to[0]!, 'left', n, index); if (!straight.length && last > 1) this.link(lanes[1]!, to[Math.min(1, to.length - 1)]!, 'left', n, index) }
      for (const e of rights) { const to = outgoing(e.b); this.link(lanes[last]!, to[to.length - 1]!, 'right', n, index) }
      for (const l of lanes) if (!l.links.length) { const e = lefts[0] ?? rights[0]; if (e) { const to = outgoing(e.b); this.link(l, to[Math.min(l.index, to.length - 1)]!, lefts.length ? 'left' : 'right', n, index) } }
      // The only way out may be the way in.
      if (!exits.length) { const to = outgoing(a)[0]; if (to) this.link(lanes[0]!, to, 'back', n, index) }
    })
  }
  private link(from: Lane, to: Lane, turn: Turn, n: NodeLayout, arm: number): void {
    const p = from.points[from.points.length - 1]!, q = to.points[0]!, a = from.at(from.length), b = to.at(0)
    const da = { x: Math.sin(a.yaw), z: Math.cos(a.yaw) }, db = { x: -Math.sin(b.yaw), z: -Math.cos(b.yaw) }, flat = Math.hypot(q[0] - p[0], q[2] - p[2])
    let points: P3[]
    if (turn === 'back') {
      const swing = Math.max(5, flat), side = { x: da.z, z: -da.x }
      // A bulb: a little to the right first, then round to the left.
      const c: Flat[] = [{ x: p[0], z: p[2] }, { x: p[0] + da.x * swing + side.x * 1.5, z: p[2] + da.z * swing + side.z * 1.5 }, { x: q[0] + da.x * swing - side.x * 1.5, z: q[2] + da.z * swing - side.z * 1.5 }, { x: q[0], z: q[2] }]
      points = Array.from({ length: 13 }, (_, i): P3 => { const t = i / 12, u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; return [c.reduce((s, v, k) => s + v.x * w[k]!, 0), mix(p[1], q[1], t), c.reduce((s, v, k) => s + v.z * w[k]!, 0)] })
    } else if (flat < 0.3) points = [p, flat < 0.02 ? [p[0] + da.x * 0.02, p[1], p[2] + da.z * 0.02] : q]
    else {
      const f = { x: p[0], z: p[2] }, g = { x: q[0], z: q[2] }, c = meet(f, da, g, db)
      points = Array.from({ length: 11 }, (_, i): P3 => {
        const t = i / 10
        // Lanes that run side by side need an S.
        const w = c && Math.hypot(c.x - f.x, c.z - f.z) < flat * 1.5 ? quadratic(f, c, g, t) : between(f, da, g, db, flat / 3, t)
        return [w.x, mix(p[1], q[1], t), w.z]
      })
    }
    const l = new LaneLink(points, Math.min(from.speed, to.speed, turn === 'straight' ? Infinity : turn === 'back' ? 3 : 8), from, to, turn, n.node.id, arm)
    from.links.push(l)
    this.links.push(l)
  }

  private findConflicts(): void {
    const byNode = new Map<string, LaneLink[]>()
    for (const l of this.links) { const list = byNode.get(l.node); if (list) list.push(l); else byNode.set(l.node, [l]) }
    for (const list of byNode.values()) for (const a of list) for (const b of list) {
      // Cars from the same lane follow each other anyway.
      if (a === b || a.from === b.from || (a.arm === b.arm && a.to !== b.to)) continue
      let end = -1
      for (let s = 0; s <= a.length; s += 0.7) { const p = a.at(Math.min(s, a.length)); if (b.nearest(p.x, p.z).distance < PATH_WIDTH) end = s + 0.7 }
      if (end >= 0) a.conflicts.set(b, Math.min(end, a.length))
    }
  }

  // --- Right of way --------------------------------------------------------------------------------------------------
  /** Colour of the light for one phase of a junction, `time` seconds after the start. Neighbours are a little out of step. */
  signal(node: string, phase: number, time: number): Signal {
    const n = this.layout.nodes.get(node), count = Math.max(2, n?.phases.length ?? 2), part = GREEN + AMBER + CLEAR
    const t = (((time + (this.order.get(node) ?? 0) * 7) % (part * count)) + part * count) % (part * count) - phase * part
    return t < 0 || t >= part ? 'red' : t < GREEN ? 'green' : t < GREEN + AMBER ? 'amber' : 'red'
  }
  signalFor(link: LaneLink, time: number): Signal | null {
    const n = this.layout.nodes.get(link.node)!
    return link.arm < 0 || n.control !== 'lights' ? null : this.signal(link.node, n.phases.findIndex(p => p.includes(link.arm)), time)
  }
  /** Whether cars have to stop before this way even if nobody comes. */
  mustStop(link: LaneLink): boolean { const n = this.layout.nodes.get(link.node)!; return link.arm >= 0 && (n.control === 'stop' || (n.control === 'yield' && !n.major.has(link.from.segment) && link.from.stopLine > 1.5 && n.arms.some(a => a.walk > 0.3))) }
  /** Higher goes first. Equal at an all-way stop, where the order of arrival counts. */
  rank(link: LaneLink): number {
    const n = this.layout.nodes.get(link.node)!, turn = link.turn === 'straight' ? 0.2 : link.turn === 'right' ? 0.1 : 0
    return n.control === 'stop' ? 0 : n.control === 'yield' ? (n.major.has(link.from.segment) ? 1 : 0) + turn : turn
  }

  // --- For games -----------------------------------------------------------------------------------------------------
  /** The nearest lane, optionally only those that run about in direction `yaw`. */
  nearestLane(x: number, z: number, yaw?: number, y?: number): { lane: Lane; s: number; distance: number } | null {
    let best: { lane: Lane; s: number; distance: number } | null = null
    for (const lane of this.lanes) {
      const { s, distance } = lane.nearest(x, z)
      if (best && distance >= best.distance) continue
      const p = lane.at(s)
      if ((yaw !== undefined && Math.abs(wrap(p.yaw - yaw)) > 1.2) || (y !== undefined && Math.abs(p.y - y) > 4)) continue
      best = { lane, s, distance }
    }
    return best
  }
  /** The quickest way between two lanes as the links to take, or null if there is none. */
  route(from: Lane, to: Lane): LaneLink[] | null {
    const cost = new Map<Lane, number>([[from, 0]]), came = new Map<Lane, { link: LaneLink | null; lane: Lane }>(), open = new Set([from])
    while (open.size) {
      let lane!: Lane, least = Infinity
      for (const l of open) if (cost.get(l)! < least) { least = cost.get(l)!; lane = l }
      if (lane === to) { const out: LaneLink[] = []; for (let c = came.get(lane); c; c = came.get(c.lane)) if (c.link) out.unshift(c.link); return out }
      open.delete(lane)
      const visit = (next: Lane, link: LaneLink | null, extra: number) => { const c = least + extra; if (c < (cost.get(next) ?? Infinity)) { cost.set(next, c); came.set(next, { link, lane }); open.add(next) } }
      for (const l of lane.links) visit(l.to, l, lane.length / lane.speed + l.length / l.speed + (l.arm >= 0 ? 4 : 0))
      for (const side of [lane.left, lane.right]) if (side) visit(side, null, 2)
    }
    return null
  }
}
function between(a: Flat, da: Flat, b: Flat, db: Flat, k: number, t: number): Flat {
  const u = 1 - t, p = u * u * u, q = 3 * u * u * t, r = 3 * u * t * t, s = t * t * t
  return { x: a.x * p + (a.x + da.x * k) * q + (b.x + db.x * k) * r + b.x * s, z: a.z * p + (a.z + da.z * k) * q + (b.z + db.z * k) * r + b.z * s }
}
