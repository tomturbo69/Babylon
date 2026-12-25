/** From the drawn network to its real shape: how wide every street is, where it ends before a junction, how it climbs, and where it is a bridge. */
import type { StreetControl, StreetNode, StreetsComponent, StreetSegment } from '../types'
import { type Flat, mix, pathOf, sampled, type StreetPath } from './path'

/** Height of kerbs. */
export const KERB = 0.15
/** What lies beside the outer lane: a gutter, or the hard shoulder of a street without pavement. */
export const EDGE = 0.35, SHOULDER = 1
/** Streets that differ more in height than this pass over each other instead of crossing. */
export const HEADROOM = 4
export const DEFAULT_SPEED = 50
/** Metres between the points where the ground is measured. */
export const GROUND_STEP = 4

/** A place on a street. (rx, rz) points to the right; it is longer than 1 where two streets meet at an angle. */
export interface Frame { x: number; y: number; z: number; tx: number; tz: number; rx: number; rz: number }
/** Offsets to the right of the centre line. The carriageway reaches from `left` (negative) to `right`. */
export interface Section { left: number; right: number; walk: number; /** Middle of the line or strip between the directions. */ divider: number; median: number; forward: number; backward: number }
/** A strip of street with a changing cross-section: a segment between its junctions, or the bend where two segments meet. */
export interface Sweep { id: string; length: number; at(s: number): Frame; section(s: number): Section; ground(s: number): number; /** Stop lines and crossings at the start and the end. */ marks: [boolean, boolean]; lines: boolean; nodes: [string, string] }

export interface Arm { segment: StreetSegment; /** The street begins here, rather than ends. */ start: boolean; /** Unit direction away from the node. */ dx: number; dz: number; angle: number; right: number; left: number; walk: number; cut: number; lanesIn: number; lanesOut: number }
export type NodeKind = 'end' | 'through' | 'bend' | 'junction'
export interface NodeLayout { node: StreetNode; kind: NodeKind; /** Counterclockwise as seen from above with x to the right and z up. */ arms: Arm[]; control: Exclude<StreetControl, 'auto'>; /** For lights: which arms are green together, as indices into `arms`. */ phases: number[][]; /** For priority: the arms that need not give way. */ major: Set<string> }
export interface SegmentLayout { segment: StreetSegment; path: StreetPath; sweep: Sweep; cut: [number, number]; section: Section }
export interface StreetLayout { segments: Map<string, SegmentLayout>; nodes: Map<string, NodeLayout>; bends: Sweep[]; def: StreetsComponent }

export function sectionOf(s: StreetSegment, laneWidth: number): Section {
  const median = s.forward && s.backward ? s.median ?? 0 : 0, walk = s.sidewalk ?? 0, edge = walk > 0 ? EDGE : SHOULDER
  // The carriageway as a whole is centred on the drawn line.
  const divider = ((s.backward - s.forward) * laneWidth) / 2
  return { left: divider - median / 2 - s.backward * laneWidth - edge, right: divider + median / 2 + s.forward * laneWidth + edge, walk, divider, median, forward: s.forward, backward: s.backward }
}
/** Middle of lane `i`, counted from the divider, to the right of the centre line. */
export const laneOffset = (c: Section, laneWidth: number, forward: boolean, i: number): number => c.divider + (forward ? 1 : -1) * (c.median / 2 + (i + 0.5) * laneWidth)

const TAU = Math.PI * 2
const close = (a: number, b: number) => Math.abs(a - b) < 0.05

function armsOf(id: string, segments: SegmentLayout[]): Arm[] {
  return segments.map(({ segment, path, section }): Arm => {
    const start = segment.from === id, at = path.at(start ? 0 : path.length), sign = start ? 1 : -1
    const dx = at.tx * sign, dz = at.tz * sign
    return { segment, start, dx, dz, angle: Math.atan2(dz, dx), right: start ? section.right : -section.left, left: start ? -section.left : section.right, walk: section.walk, cut: 0, lanesIn: start ? segment.backward : segment.forward, lanesOut: start ? segment.forward : segment.backward }
  }).sort((a, b) => a.angle - b.angle)
}
/** Counterclockwise angle from a to b. */
const between = (a: Arm, b: Arm): number => { const d = (b.angle - a.angle) % TAU; return d <= 1e-6 ? d + TAU : d }

/** How far from the node the edges of two neighbouring streets stop overlapping. */
function clearCorner(a: Arm, b: Arm, turn: number, radius: number): void {
  if (turn >= Math.PI - 0.12) return
  const sin = Math.sin(turn), cos = Math.cos(turn)
  const reach = (wa: number, wb: number): [number, number] => [(wb + wa * cos) / sin, (wa + wb * cos) / sin]
  const [ea, eb] = reach(a.left, b.right), [oa, ob] = reach(a.left + a.walk, b.right + b.walk)
  a.cut = Math.max(a.cut, ea + radius, oa + 0.5)
  b.cut = Math.max(b.cut, eb + radius, ob + 0.5)
}

function phasesOf(arms: Arm[]): number[][] {
  const left = new Set(arms.map((_, i) => i)), out: number[][] = []
  for (const i of [...left]) {
    if (!left.delete(i)) continue
    let best = -1, least = 0.8
    for (const j of left) { const off = Math.abs(Math.PI - (between(arms[i]!, arms[j]!) % TAU)); if (off < least) { least = off; best = j } }
    if (best >= 0) left.delete(best)
    out.push(best >= 0 ? [i, best] : [i])
  }
  return out
}
const lanes = (a: Arm) => a.lanesIn + a.lanesOut

function layNode(node: StreetNode, arms: Arm[]): NodeLayout {
  const out: NodeLayout = { node, kind: 'end', arms, control: 'none', phases: [], major: new Set() }
  if (arms.length < 2) return out
  if (arms.length === 2) {
    const [a, b] = arms as [Arm, Arm], turn = between(a, b), same = close(a.right, b.left) && close(a.left, b.right) && close(a.walk, b.walk)
    if (same && Math.abs(Math.PI - turn) < 0.35 && !(node.control && node.control !== 'auto' && node.control !== 'none')) { out.kind = 'through'; return out }
    out.kind = 'bend'
    clearCorner(a, b, turn, 3)
    clearCorner(b, a, TAU - turn, 3)
    // Far enough back that the inner edge of the bend does not fold.
    const half = Math.abs(Math.PI - turn) / 2, inner = turn < Math.PI ? Math.max(a.left + a.walk, b.right + b.walk) : Math.max(a.right + a.walk, b.left + b.walk)
    const least = Math.max(same ? 3 : 8, Math.min(40, ((inner + 1.5) * Math.sin(half)) / Math.max(0.05, Math.cos(half) ** 2)))
    a.cut = Math.max(a.cut, least); b.cut = Math.max(b.cut, least)
    if (node.control && node.control !== 'auto') { out.control = node.control; out.phases = [[0], [1]] }
    return out
  }
  out.kind = 'junction'
  const radius = Math.max(...arms.map(a => (a.walk > 0 ? 4 : 7)))
  arms.forEach((a, i) => { const b = arms[(i + 1) % arms.length]!; clearCorner(a, b, between(a, b), radius); a.cut = Math.max(a.cut, 4) })
  out.phases = phasesOf(arms)
  const most = Math.max(...arms.map(lanes)), wish = node.control ?? 'auto', oneWay = arms.some(a => !a.lanesIn || !a.lanesOut)
  out.control = wish !== 'auto' ? wish : oneWay && !arms.some(a => a.walk > 0) ? 'yield' : most >= 3 ? 'lights' : arms.length > 3 ? 'stop' : 'yield'
  // The widest pair that runs straight through has right of way.
  const rank = (p: number[]) => p.reduce((n, i) => n + lanes(arms[i]!) * 10 + (arms[i]!.segment.speed ?? DEFAULT_SPEED) / 10, 0) + (p.length > 1 ? 15 : 0)
  for (const i of [...out.phases].sort((a, b) => rank(b) - rank(a))[0] ?? []) out.major.add(arms[i]!.segment.id)
  return out
}

/** Rise per metre away from each node, chosen so that a street neither bumps nor climbs past its ends. */
function gradesOf(def: StreetsComponent, nodes: Map<string, NodeLayout>, segments: Map<string, SegmentLayout>): Map<string, number> {
  const height = new Map(def.nodes.map(n => [n.id, n.position.y])), out = new Map<string, number>()
  const slope = (a: Arm) => { const { segment: s, path } = segments.get(a.segment.id)!; return ((height.get(a.start ? s.to : s.from)! - height.get(a.start ? s.from : s.to)!)) / Math.max(1, path.length) }
  for (const { node, kind, arms } of nodes.values()) {
    if (kind === 'end' && arms[0]) out.set(`${node.id} ${arms[0].segment.id}`, slope(arms[0]))
    if (kind !== 'through' && kind !== 'bend') continue
    const [a, b] = arms as [Arm, Arm], up = slope(a), down = -slope(b), g = up * down <= 0 ? 0 : (2 * up * down) / (up + down)
    out.set(`${node.id} ${a.segment.id}`, g)
    out.set(`${node.id} ${b.segment.id}`, -g)
  }
  return out
}

const rightOf = (tx: number, tz: number) => ({ rx: tz, rz: -tx })
const lerpSection = (a: Section, b: Section, t: number): Section => ({ left: mix(a.left, b.left, t), right: mix(a.right, b.right, t), walk: mix(a.walk, b.walk, t), divider: mix(a.divider, b.divider, t), median: mix(a.median, b.median, t), forward: a.forward, backward: a.backward })
/** The same cross-section seen from the other end. */
const flipped = (c: Section): Section => ({ ...c, left: -c.right, right: -c.left, divider: -c.divider, forward: c.backward, backward: c.forward })

export function layStreets(def: StreetsComponent): StreetLayout {
  const byId = new Map(def.nodes.map(n => [n.id, n])), segments = new Map<string, SegmentLayout>(), nodes = new Map<string, NodeLayout>(), bends: Sweep[] = []
  const at = new Map<string, SegmentLayout[]>(def.nodes.map(n => [n.id, []]))
  for (const s of def.segments) {
    const a = byId.get(s.from), b = byId.get(s.to)
    if (!a || !b || a === b) continue
    const path = pathOf(s, a.position, b.position)
    if (path.length < 0.5) continue
    const l: SegmentLayout = { segment: s, path, cut: [0, 0], section: sectionOf(s, def.laneWidth), sweep: null as never }
    segments.set(s.id, l)
    at.get(s.from)!.push(l); at.get(s.to)!.push(l)
  }
  for (const n of def.nodes) nodes.set(n.id, layNode(n, armsOf(n.id, at.get(n.id)!)))
  for (const { arms } of nodes.values()) for (const a of arms) {
    const l = segments.get(a.segment.id)!
    a.cut = Math.min(a.cut, l.path.length * 0.45)
    l.cut[a.start ? 0 : 1] = a.cut
  }
  const grades = gradesOf(def, nodes, segments)
  for (const l of segments.values()) {
    const { segment: s, path, cut: [c0, c1] } = l, from = byId.get(s.from)!, to = byId.get(s.to)!, inner = path.length - c0 - c1
    const g0 = grades.get(`${s.from} ${s.id}`) ?? 0, g1 = -(grades.get(`${s.to} ${s.id}`) ?? 0)
    const y0 = from.position.y + g0 * c0, y1 = to.position.y - g1 * c1
    const height = (s: number) => { const t = Math.min(1, Math.max(0, s / inner)), t2 = t * t, t3 = t2 * t; return y0 * (2 * t3 - 3 * t2 + 1) + g0 * inner * (t3 - 2 * t2 + t) + y1 * (3 * t2 - 2 * t3) + g1 * inner * (t3 - t2) }
    // Where two streets run on into each other, both end along the line that halves the angle.
    const mitre = (id: string, start: boolean) => {
      const n = nodes.get(id)!
      if (n.kind !== 'through') return null
      const own = n.arms.find(a => a.segment.id === s.id && a.start === start)!, other = n.arms.find(a => a !== own)!, sign = start ? 1 : -1
      const tx = (own.dx - other.dx) * sign, tz = (own.dz - other.dz) * sign, m = Math.hypot(tx, tz) || 1, scale = 2 / m
      return { rx: (tz / m) * scale, rz: (-tx / m) * scale }
    }
    const m0 = mitre(s.from, true), m1 = mitre(s.to, false)
    const marks = (id: string): boolean => { const n = nodes.get(id)!; return n.kind === 'junction' && n.control !== 'none' }
    l.sweep = {
      id: s.id, length: inner, nodes: [s.from, s.to], lines: true, marks: [marks(s.from), marks(s.to)],
      section: () => l.section,
      ground: d => sampled(s.ground, (d + c0) / path.length, height(d) - 0.08),
      at(d) {
        const p = path.at(d + c0)
        return { ...p, y: height(d), ...((d <= 0.01 && m0) || (d >= inner - 0.01 && m1) || rightOf(p.tx, p.tz)) }
      },
    }
  }
  for (const n of nodes.values()) if (n.kind === 'bend') bends.push(bend(n, segments))
  return { segments, nodes, bends, def }
}

/** The end of an arm, seen while driving towards the node. */
export function armEnd(a: Arm, segments: Map<string, SegmentLayout>): Frame {
  const { sweep } = segments.get(a.segment.id)!, f = sweep.at(a.start ? 0 : sweep.length)
  return a.start ? { ...f, tx: -f.tx, tz: -f.tz, rx: -f.rx, rz: -f.rz } : f
}
/** Point where two lines meet, both given by a point and the direction towards the meeting. Null when they hardly do. */
export function meet(a: Flat, da: Flat, b: Flat, db: Flat): Flat | null {
  const det = da.x * db.z - da.z * db.x
  if (Math.abs(det) < 0.03) return null
  const x = b.x - a.x, z = b.z - a.z, t = (x * db.z - z * db.x) / det, u = (x * da.z - z * da.x) / det
  return t > 0 && u > 0 && t < 400 && u < 400 ? { x: a.x + da.x * t, z: a.z + da.z * t } : null
}
export const quadratic = (a: Flat, c: Flat, b: Flat, t: number): Flat => ({ x: mix(mix(a.x, c.x, t), mix(c.x, b.x, t), t), z: mix(mix(a.z, c.z, t), mix(c.z, b.z, t), t) })

function bend(n: NodeLayout, segments: Map<string, SegmentLayout>): Sweep {
  const [a, b] = n.arms as [Arm, Arm], p = armEnd(a, segments), q = armEnd(b, segments)
  const sa = segments.get(a.segment.id)!.section, sb = segments.get(b.segment.id)!.section, from = a.start ? flipped(sa) : sa, to = b.start ? sb : flipped(sb)
  const c = meet(p, { x: p.tx, z: p.tz }, q, { x: q.tx, z: q.tz }) ?? { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }
  let length = 0, last: Flat = p
  for (let i = 1; i <= 24; i++) { const w = quadratic(p, c, q, i / 24); length += Math.hypot(w.x - last.x, w.z - last.z); last = w }
  length = Math.max(length, 0.1)
  return {
    id: n.node.id, length, nodes: [n.node.id, n.node.id], marks: [false, false],
    lines: from.forward === to.forward && from.backward === to.backward && n.control === 'none',
    section: s => lerpSection(from, to, s / length),
    ground: () => n.node.ground ?? n.node.position.y - 0.08,
    at(s) {
      const t = Math.min(1, Math.max(0, s / length)), w = quadratic(p, c, q, t)
      let tx = mix(c.x - p.x, q.x - c.x, t), tz = mix(c.z - p.z, q.z - c.z, t)
      const m = Math.hypot(tx, tz) || 1
      tx /= m; tz /= m
      if (t === 0) { tx = p.tx; tz = p.tz } else if (t === 1) { tx = -q.tx; tz = -q.tz }
      return { ...w, y: mix(p.y, q.y, t), tx, tz, ...rightOf(tx, tz) }
    },
  }
}

/** Which stretches stand on pillars, as a value for each of `gaps` (metres of air below, taken `step` metres apart). Short changes are left out. */
export function bridged(gaps: readonly number[], step: number, clearance: number): boolean[] {
  const out = gaps.map(g => g > clearance), runs: [number, number][] = []
  const scan = () => { runs.length = 0; for (let i = 0; i < out.length;) { let j = i; while (j < out.length && out[j] === out[i]) j++; runs.push([i, j]); i = j } }
  scan()
  for (const [i, j] of runs) if (!out[i] && i > 0 && j < out.length && (j - i) * step < 10) out.fill(true, i, j)
  scan()
  for (const [i, j] of runs) if (out[i] && i > 0 && j < out.length && (j - i) * step < 6) out.fill(false, i, j)
  return out
}
/** For the editor: length, height above ground and bridges of a street. */
export function measure(layout: StreetLayout, id: string): { length: number; minGap: number; maxGap: number; bridge: number; grade: number } {
  const l = layout.segments.get(id)
  if (!l) return { length: 0, minGap: 0, maxGap: 0, bridge: 0, grade: 0 }
  const n = Math.max(2, Math.ceil(l.sweep.length / 2)), step = l.sweep.length / n, gaps: number[] = []
  let grade = 0, last = l.sweep.at(0).y
  for (let i = 0; i <= n; i++) { const { y } = l.sweep.at(i * step); gaps.push(y - l.sweep.ground(i * step)); if (i) grade = Math.max(grade, Math.abs(y - last) / step); last = y }
  return { length: l.path.length, minGap: Math.min(...gaps), maxGap: Math.max(...gaps), bridge: Math.min(l.path.length, bridged(gaps, step, layout.def.bridge.clearance).filter(Boolean).length * step), grade: grade * 100 }
}
