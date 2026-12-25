/** Everything that can be done to a street network, as plain changes of its data. Mouse, panel and MCP all go through here. */
import { completeStreets } from '@studio/runtime/defaults'
import { GROUND_STEP, HEADROOM, layStreets, type StreetLayout } from '@studio/runtime/streets/layout'
import { cubicOf, type Flat, handlesOf, pathOf, splitHandles } from '@studio/runtime/streets/path'
import type { StreetCurve, StreetNode, StreetsComponent, StreetSegment, Vec3 } from '@studio/runtime/types'

/** What a street is like, apart from where it runs. */
export type StreetStyle = Pick<StreetSegment, 'forward' | 'backward' | 'median' | 'sidewalk' | 'speed'>
export const STYLES: { id: string; label: string; style: Required<StreetStyle> }[] = [
  { id: 'street', label: 'Street', style: { forward: 1, backward: 1, median: 0, sidewalk: 2.5, speed: 50 } },
  { id: 'avenue', label: 'Avenue', style: { forward: 2, backward: 2, median: 2, sidewalk: 3, speed: 60 } },
  { id: 'highway', label: 'Highway', style: { forward: 3, backward: 3, median: 1.6, sidewalk: 0, speed: 100 } },
  { id: 'ramp', label: 'Ramp', style: { forward: 1, backward: 0, median: 0, sidewalk: 0, speed: 60 } },
  { id: 'oneway', label: 'One-way', style: { forward: 2, backward: 0, median: 0, sidewalk: 2.5, speed: 50 } },
  { id: 'country', label: 'Country road', style: { forward: 1, backward: 1, median: 0, sidewalk: 0, speed: 80 } },
]
export const CURVES: { id: StreetCurve; label: string; icon: string; key: string }[] = [
  { id: 'line', label: 'Straight', icon: 'fa-solid fa-slash', key: '1' }, { id: 'curve', label: 'Curve', icon: 'fa-solid fa-share', key: '2' }, { id: 'bezier', label: 'Bezier', icon: 'fa-solid fa-bezier-curve', key: '3' },
]
/** Height of a street that simply lies on the ground. */
export const LIFT = 0.08
/** Streets closer in height than this are joined where they cross. */
export const JOIN_HEIGHT = HEADROOM * 0.6
/** The height of the ground at a place, the one a street at height `y` would rest on. Null where there is none. */
export type GroundProbe = (x: number, z: number, y?: number) => number | null

const round = (n: number, by = 1000): number => { const r = Math.round(n * by) / by; return Object.is(r, -0) ? 0 : r }
export const tidy = (p: Vec3): Vec3 => ({ x: round(p.x), y: round(p.y), z: round(p.z) })
const flat = (p: Flat): Flat => ({ x: round(p.x), z: round(p.z) })
const away = (a: Flat, b: Flat): number => Math.hypot(a.x - b.x, a.z - b.z)

function freshId(def: StreetsComponent, kind: 'n' | 's'): string {
  const taken = new Set((kind === 'n' ? def.nodes : def.segments).map(e => e.id))
  let i = taken.size + 1
  while (taken.has(`${kind}${i}`)) i++
  return `${kind}${i}`
}
export const nodeOf = (def: StreetsComponent, id: string): StreetNode | undefined => def.nodes.find(n => n.id === id)
export const segmentOf = (def: StreetsComponent, id: string): StreetSegment | undefined => def.segments.find(s => s.id === id)
export const armsOf = (def: StreetsComponent, id: string): StreetSegment[] => def.segments.filter(s => s.from === id || s.to === id)
const pathIn = (def: StreetsComponent, s: StreetSegment) => pathOf(s, nodeOf(def, s.from)!.position, nodeOf(def, s.to)!.position)

export function addNode(def: StreetsComponent, position: Vec3): string {
  const id = freshId(def, 'n')
  def.nodes.push({ id, position: tidy(position) })
  return id
}
/** Adds one street between two nodes. Null if there is one already or both are the same. */
export function addSegment(def: StreetsComponent, from: string, to: string, curve: StreetCurve, style: StreetStyle, handles?: Flat[]): string | null {
  if (from === to || def.segments.some(s => s.curve === 'line' && curve === 'line' && ((s.from === from && s.to === to) || (s.from === to && s.to === from)))) return null
  const id = freshId(def, 's'), { forward, backward, median, sidewalk, speed } = style
  def.segments.push({ id, from, to, curve, ...(handles?.length ? { handles: handles.map(flat) } : {}), forward, backward, ...(median ? { median } : {}), ...(sidewalk ? { sidewalk } : {}), ...(speed ? { speed } : {}) })
  return id
}

/** Cuts a street in two at `s` metres from its start and returns the new node. Too close to an end, that end is returned. */
export function splitSegment(def: StreetsComponent, id: string, s: number, height?: number): string {
  const g = segmentOf(def, id)!, a = nodeOf(def, g.from)!, b = nodeOf(def, g.to)!, path = pathIn(def, g)
  if (s < 2) return a.id
  if (s > path.length - 2) return b.id
  const t = path.param(s), cut = splitHandles(g, a.position, b.position, t), share = s / path.length
  const node = addNode(def, { x: cut.point.x, y: height ?? a.position.y + (b.position.y - a.position.y) * share, z: cut.point.z })
  const second: StreetSegment = { ...g, id: freshId(def, 's'), from: node }
  if (cut.second) second.handles = cut.second.map(flat); else delete second.handles
  if (cut.first) g.handles = cut.first.map(flat); else delete g.handles
  g.to = node
  delete g.ground; delete second.ground
  def.segments.push(second)
  return node
}
/** Moves everything that ends at `gone` to `kept`. */
export function mergeNodes(def: StreetsComponent, gone: string, kept: string): void {
  if (gone === kept) return
  for (const s of def.segments) { if (s.from === gone) { s.from = kept; delete s.ground } if (s.to === gone) { s.to = kept; delete s.ground } }
  def.segments = def.segments.filter((s, i) => s.from !== s.to && !def.segments.some((o, j) => j < i && o.curve === 'line' && s.curve === 'line' && ((o.from === s.from && o.to === s.to) || (o.from === s.to && o.to === s.from))))
  def.nodes = def.nodes.filter(n => n.id !== gone)
}
/** The node, or the place on a street, that a point would connect to. */
export function connectionAt(def: StreetsComponent, p: Vec3, reach: number, skip: ReadonlySet<string> = new Set(), layout?: StreetLayout): { node: string } | { segment: string; s: number; y: number } | null {
  let best: { node: string } | { segment: string; s: number; y: number } | null = null, least = reach
  for (const n of def.nodes) { if (skip.has(n.id) || Math.abs(n.position.y - p.y) > JOIN_HEIGHT) continue; const d = away(n.position, p); if (d < least) { least = d; best = { node: n.id } } }
  if (best) return best
  for (const l of (layout ?? layStreets(def)).segments.values()) {
    const { segment: g, path } = l
    if (skip.has(g.id) || skip.has(g.from) || skip.has(g.to)) continue
    const { s, distance } = path.nearest(p.x, p.z), y = l.sweep.at(s - l.cut[0]).y
    if (distance < least && Math.abs(y - p.y) < JOIN_HEIGHT) { least = distance; best = { segment: g.id, s, y } }
  }
  return best
}
/** The node a new street starts or ends at: an existing one nearby, a new one that cuts a street there, or one of its own. */
export function connect(def: StreetsComponent, p: Vec3, reach = 5): string {
  const c = connectionAt(def, p, reach)
  return !c ? addNode(def, p) : 'node' in c ? c.node : splitSegment(def, c.segment, c.s, c.y)
}

/** Joins the given streets with all they cross at about the same height. Where the heights differ, one simply passes over the other. */
export function joinCrossings(def: StreetsComponent, ids: Iterable<string>): string[] {
  const made: string[] = [], open = [...ids]
  for (let guard = 0; open.length && guard < 400; guard++) {
    const id = open.pop()!, g = segmentOf(def, id)
    if (!g) continue
    const hit = firstCrossing(def, g)
    if (!hit) continue
    const before = new Set(def.segments.map(s => s.id)), a = splitSegment(def, g.id, hit.s, hit.y), b = splitSegment(def, hit.other, hit.t, hit.y)
    if (a !== b) mergeNodes(def, a, b)
    made.push(b)
    if (segmentOf(def, id)) open.push(id)
    for (const s of def.segments) if (!before.has(s.id) && (s.from === b || s.to === b)) open.push(s.id)
  }
  return [...new Set(made)]
}
function firstCrossing(def: StreetsComponent, g: StreetSegment): { other: string; s: number; t: number; y: number } | null {
  const layout = layStreets(def), own = layout.segments.get(g.id)
  if (!own) return null
  const points = (l: typeof own) => { const n = l.segment.curve === 'line' ? 1 : Math.max(2, Math.ceil(l.path.length / 3)); return Array.from({ length: n + 1 }, (_, i) => ({ ...l.path.at((l.path.length * i) / n), s: (l.path.length * i) / n })) }
  const mine = points(own)
  for (const l of layout.segments.values()) {
    const o = l.segment
    if (o.id === g.id) continue
    const shared = [o.from, o.to].filter(n => n === g.from || n === g.to), theirs = points(l)
    for (let i = 0; i + 1 < mine.length; i++) for (let j = 0; j + 1 < theirs.length; j++) {
      const a = mine[i]!, b = mine[i + 1]!, c = theirs[j]!, d = theirs[j + 1]!, ux = b.x - a.x, uz = b.z - a.z, vx = d.x - c.x, vz = d.z - c.z, det = ux * vz - uz * vx
      if (Math.abs(det) < 1e-6) continue
      const p = ((c.x - a.x) * vz - (c.z - a.z) * vx) / det, q = ((c.x - a.x) * uz - (c.z - a.z) * ux) / det
      if (p < -1e-6 || p > 1 + 1e-6 || q < -1e-6 || q > 1 + 1e-6) continue
      const s = a.s + (b.s - a.s) * p, t = c.s + (d.s - c.s) * q, at = { x: a.x + ux * p, z: a.z + uz * p }
      if (shared.some(n => away(nodeOf(def, n)!.position, at) < 6)) continue
      if ((s < 2 || s > own.path.length - 2) && (t < 2 || t > l.path.length - 2)) { if (nearEnd(g, own.path.length, s) === nearEnd(o, l.path.length, t)) continue }
      const y0 = own.sweep.at(s - own.cut[0]).y, y1 = l.sweep.at(t - l.cut[0]).y
      if (Math.abs(y0 - y1) < JOIN_HEIGHT) return { other: o.id, s, t, y: y1 }
    }
  }
  return null
}
const nearEnd = (g: StreetSegment, length: number, s: number) => (s < length / 2 ? g.from : g.to)

/** Handles that lead smoothly through a row of points. */
export function smoothHandles(points: readonly Flat[]): [Flat, Flat][] {
  return points.slice(1).map((b, i) => {
    const a = points[i]!, before = points[i - 1] ?? a, after = points[i + 2] ?? b
    // Tangents point from the previous to the next point; their length follows the length of the piece.
    const pull = (p: Flat, q: Flat, at: Flat, sign: number): Flat => { const l = away(p, q) || 1, k = (away(a, b) / 3 / l) * sign; return { x: at.x + (q.x - p.x) * k, z: at.z + (q.z - p.z) * k } }
    return [pull(before, b, a, 1), pull(a, after, b, -1)]
  })
}
/** A street through several points: connects to what is there and crosses at junctions. Returns its pieces and the junctions made. */
export function addStreet(def: StreetsComponent, points: readonly Vec3[], curve: StreetCurve, style: StreetStyle, options: { handles?: Flat[]; reach?: number; join?: boolean } = {}): { segments: string[]; nodes: string[]; junctions: string[] } {
  const nodes = points.map(p => connect(def, p, options.reach ?? 5)), at = nodes.map(id => nodeOf(def, id)!.position), smooth = curve === 'line' ? [] : smoothHandles(at), segments: string[] = []
  for (let i = 0; i + 1 < nodes.length; i++) {
    let handles: Flat[] | undefined
    if (curve !== 'line') handles = options.handles && nodes.length === 2 ? options.handles : curve === 'bezier' ? smooth[i] : [quadraticOf(at[i]!, smooth[i]![0], smooth[i]![1], at[i + 1]!)]
    const id = addSegment(def, nodes[i]!, nodes[i + 1]!, curve, style, handles)
    if (id) segments.push(id)
  }
  const before = new Set(def.segments.map(s => s.id)), junctions = options.join === false ? [] : joinCrossings(def, segments)
  // Pieces that crossings made of it lead on from its own.
  const all = new Set(segments.filter(id => segmentOf(def, id)))
  if (junctions.length) for (const s of def.segments) if (!before.has(s.id) && (junctions.includes(s.from) || junctions.includes(s.to)) && onPath(def, s, all)) all.add(s.id)
  return { segments: [...all], nodes: [...new Set(nodes)], junctions }
}
/** Whether a piece continues one of `known` in a straight line. */
function onPath(def: StreetsComponent, s: StreetSegment, known: ReadonlySet<string>): boolean {
  const mine = pathIn(def, s)
  for (const id of known) {
    const k = segmentOf(def, id)!, other = pathIn(def, k)
    if (k.to === s.from) { const a = other.at(other.length), b = mine.at(0); if (a.tx * b.tx + a.tz * b.tz > 0.999) return true }
  }
  return false
}
/** The one control point closest to a curve with two. */
const quadraticOf = (a: Flat, b: Flat, c: Flat, d: Flat): Flat => ({ x: (3 * (b.x + c.x) - a.x - d.x) / 4, z: (3 * (b.z + c.z) - a.z - d.z) / 4 })

export function setCurve(def: StreetsComponent, id: string, curve: StreetCurve): void {
  const s = segmentOf(def, id)
  if (!s || s.curve === curve) return
  const a = nodeOf(def, s.from)!.position, b = nodeOf(def, s.to)!.position, [, c1, c2] = cubicOf(s, a, b)
  if (curve === 'line') delete s.handles
  else if (s.curve === 'line') {
    // Something to see and to grab: follow the neighbours if there are any, else bend a little to the side.
    const lead = (node: string, sign: 1 | -1): Flat | null => {
      const other = armsOf(def, node).filter(o => o.id !== id)
      if (other.length !== 1) return null
      const o = other[0]!, p = pathIn(def, o), e = p.at(o.from === node ? 0 : p.length), k = (away(a, b) / 3) * (o.from === node ? -1 : 1) * sign, at = nodeOf(def, node)!.position
      return { x: at.x + e.tx * k * sign, z: at.z + e.tz * k * sign }
    }
    const dx = (b.x - a.x) / 3, dz = (b.z - a.z) / 3, side = 0.45, h1 = lead(s.from, 1) ?? { x: a.x + dx + dz * side, z: a.z + dz - dx * side }, h2 = lead(s.to, 1) ?? { x: b.x - dx + dz * side, z: b.z - dz - dx * side }
    s.handles = (curve === 'bezier' ? [h1, h2] : [quadraticOf(a, h1, h2, b)]).map(flat)
  } else s.handles = (curve === 'bezier' ? [c1, c2] : [quadraticOf(a, c1, c2, b)]).map(flat)
  s.curve = curve
  delete s.ground
}
export function setHandle(def: StreetsComponent, id: string, index: number, p: Flat): void {
  const s = segmentOf(def, id)
  if (!s || s.curve === 'line') return
  const h = handlesOf(s, nodeOf(def, s.from)!.position, nodeOf(def, s.to)!.position)
  h[index] = p
  s.handles = h.map(flat)
  delete s.ground
}
/** Keeps a bezier street smooth where it runs on: the handle on the other side of the node turns along. */
export function alignOpposite(def: StreetsComponent, id: string, index: number): void {
  const s = segmentOf(def, id)!, node = index === 0 ? s.from : s.to, others = armsOf(def, node).filter(o => o.id !== id), o = others[0]
  if (s.curve !== 'bezier' || others.length !== 1 || o?.curve !== 'bezier') return
  const at = nodeOf(def, node)!.position, h = s.handles![index]!, k = o.from === node ? 0 : 1, mine = handlesOf(o, nodeOf(def, o.from)!.position, nodeOf(def, o.to)!.position)[k]!, l = away(h, at)
  if (l < 0.1) return
  const reach = away(mine, at)
  setHandle(def, o.id, k, { x: at.x - ((h.x - at.x) / l) * reach, z: at.z - ((h.z - at.z) / l) * reach })
}
/** Moves a node; the bends of its streets come along. */
export function moveNode(def: StreetsComponent, id: string, to: Vec3): void {
  const n = nodeOf(def, id)
  if (!n) return
  const dx = to.x - n.position.x, dz = to.z - n.position.z
  if (dx || dz) for (const s of armsOf(def, id)) {
    if (s.handles) {
      const near = s.from === id ? 0 : s.handles.length - 1
      s.handles = s.handles.map((h, i) => { const k = s.handles!.length === 1 ? 0.5 : i === near ? 1 : 0; return flat({ x: h.x + dx * k, z: h.z + dz * k }) })
    }
    delete s.ground
  }
  n.position = tidy(to)
  if (dx || dz) delete n.ground
}
export function removeSegments(def: StreetsComponent, ids: Iterable<string>): void {
  const gone = new Set(ids)
  def.segments = def.segments.filter(s => !gone.has(s.id))
  removeLoose(def)
}
const removeLoose = (def: StreetsComponent): void => { const used = new Set(def.segments.flatMap(s => [s.from, s.to])); def.nodes = def.nodes.filter(n => used.has(n.id)) }
/** Removes a node. A street that only passed through it stays whole. */
export function removeNode(def: StreetsComponent, id: string): void {
  const arms = armsOf(def, id), [p, q] = arms
  if (arms.length === 2 && p && q && p.from !== p.to) {
    // As seen while passing: first a, then b.
    const flip = (s: StreetSegment): StreetSegment => ({ ...s, from: s.to, to: s.from, forward: s.backward, backward: s.forward, ...(s.handles ? { handles: [...s.handles].reverse() } : {}) })
    const [a, b] = p.to === id ? [p, q.from === id ? q : flip(q)] : [q.to === id ? q : flip(q), p]
    if (a.forward === b.forward && a.backward === b.backward && a.from !== b.to) {
      const start = nodeOf(def, a.from)!.position, mid = nodeOf(def, id)!.position, end = nodeOf(def, b.to)!.position, straight = a.curve === 'line' && b.curve === 'line'
      const ca = cubicOf(a, start, mid), cb = cubicOf(b, mid, end), whole = pathOf(a, start, mid).length + pathOf(b, mid, end).length
      const reach = (from: Flat, h: Flat, own: number): Flat => { const k = whole / Math.max(own, 1); return { x: from.x + (h.x - from.x) * k, z: from.z + (h.z - from.z) * k } }
      const joined: StreetSegment = { ...a, id: p.id, from: a.from, to: b.to, curve: straight ? 'line' : 'bezier', handles: [reach(start, ca[1], pathOf(a, start, mid).length), reach(end, cb[2], pathOf(b, mid, end).length)].map(flat) }
      if (straight) delete joined.handles
      delete joined.ground
      def.segments = def.segments.filter(s => s !== p && s !== q)
      def.segments.push(joined)
      def.nodes = def.nodes.filter(n => n.id !== id)
      return
    }
  }
  removeSegments(def, arms.map(s => s.id))
  def.nodes = def.nodes.filter(n => n.id !== id)
}
/** Turns the direction of a street round. */
export function reverse(def: StreetsComponent, id: string): void {
  const s = segmentOf(def, id)
  if (!s) return
  ;[s.from, s.to] = [s.to, s.from]
  s.handles?.reverse(); s.ground?.reverse()
}

/** Measures the ground below nodes and streets. Without `only`, all of them. True if anything is different now. */
export function measureGround(def: StreetsComponent, probe: GroundProbe, only?: ReadonlySet<string>): boolean {
  let changed = false
  const heights = new Map(def.nodes.map(n => [n.id, n.position.y]))
  for (const n of def.nodes) {
    if (only && n.ground !== undefined && !only.has(n.id)) continue
    const y = probe(n.position.x, n.position.z, n.position.y), next = y === null ? undefined : round(y, 100)
    if (next !== n.ground) { changed = true; if (next === undefined) delete n.ground; else n.ground = next }
  }
  for (const s of def.segments) {
    if (only && s.ground && !only.has(s.id) && !only.has(s.from) && !only.has(s.to)) continue
    const path = pathIn(def, s), n = Math.min(400, Math.max(1, Math.ceil(path.length / GROUND_STEP))), a = heights.get(s.from)!, b = heights.get(s.to)!, out: number[] = []
    let last: number | null = null
    for (let i = 0; i <= n; i++) {
      const p = path.at((path.length * i) / n), y = probe(p.x, p.z, a + ((b - a) * i) / n)
      if (y !== null) last = y
      // A gap in the ground, such as the edge of a lot, takes the height beside it.
      out.push(round(last ?? a + ((b - a) * i) / n - LIFT, 100))
    }
    const same = out.every(v => v === out[0]), next = same ? [out[0]!] : out
    if (JSON.stringify(next) !== JSON.stringify(s.ground)) { changed = true; s.ground = next }
  }
  return changed
}
/** Lays streets onto the ground, `height` metres above it. */
export function drape(def: StreetsComponent, nodes: Iterable<string>, probe: GroundProbe, height = 0): void {
  for (const id of nodes) { const n = nodeOf(def, id), y = n && probe(n.position.x, n.position.z); if (n && y != null) n.position.y = round(y + LIFT + height) }
}
/**
 * Lets streets that lie on the ground follow it: adds points where hills would bury them or wide hollows leave them in the air. Streets that
 * were lifted on purpose stay as they are. Returns the points it added.
 */
export function followGround(def: StreetsComponent, ids: Iterable<string>, probe: GroundProbe): string[] {
  const made: string[] = [], STEP = 3, WINDOW = 1, SPACING = 20, SPAN = 45
  /** Height for a street that lies on the ground, every STEP metres, and how far the street is below (over 0) or above it. */
  const survey = (id: string): { heights: number[]; ys: number[]; step: number; cut: number } | null => {
    const l = layStreets(def).segments.get(id)
    if (!l) return null
    const left = l.section.left - l.section.walk, right = l.section.right + l.section.walk, count = Math.max(2, Math.ceil(l.sweep.length / STEP)), step = l.sweep.length / count, raw: number[] = [], ys: number[] = []
    for (let i = 0; i <= count; i++) {
      const f = l.sweep.at(i * step)
      let upper: number | null = null
      // Where it slopes sideways, the upper edge counts.
      for (const k of [left, (left + right) / 2, right]) { const y = probe(f.x + f.tz * k, f.z - f.tx * k); if (y !== null && (upper === null || y > upper)) upper = y }
      raw.push((upper ?? f.y - LIFT) + LIFT); ys.push(f.y)
    }
    // Past its ends the street is taken to go on as steeply as it does there; else every climb would begin with a jump.
    const wide = Math.round(SPAN / step), pad = wide * 2 + WINDOW * 2, last = raw.length - 1, turn = (i: number, end: number) => 2 * raw[end]! - raw[Math.min(last, Math.max(0, 2 * end - i))]!
    const long = Array.from({ length: raw.length + 2 * pad }, (_, i) => { const k = i - pad; return k < 0 ? turn(k, 0) : k > last ? turn(k, last) : raw[k]! })
    const window = (list: number[], i: number, n: number) => list.slice(Math.max(0, i - n), i + n + 1)
    // Hollows narrower than twice SPAN, such as rivers, are crossed on a level (a bridge); slopes stay what they are.
    const top = long.map((_, i) => Math.max(...window(long, i, wide))), level = long.map((v, i) => Math.max(v, Math.min(...window(top, i, wide))))
    // The highest nearby, then the mean of those: smooth, and never below the ground.
    const high = level.map((_, i) => Math.max(...window(level, i, WINDOW)))
    return { heights: raw.map((v, i) => { const w = window(high, i + pad, WINDOW); return Math.max(v, w.reduce((a, b) => a + b, 0) / w.length) }), ys, step, cut: l.cut[0] }
  }
  const raise = (id: string, y: number) => { const n = nodeOf(def, id)!; if (y > n.position.y) n.position.y = round(y) }
  const pieces: string[] = []
  // Decided for all of them first, since raising an end of one changes the next.
  const lying = [...ids].filter(id => { const g = segmentOf(def, id); return g && [g.from, g.to].every(n => { const { x, y, z } = nodeOf(def, n)!.position, ground = probe(x, z, y); return ground !== null && y - ground < 1.5 }) })
  for (const id of lying) {
    const s = survey(id), l = segmentOf(def, id)
    if (!s || !l || !s.heights.some((h, i) => h - s.ys[i]! > 0.05 || s.ys[i]! - h > 1)) continue
    const length = (s.ys.length - 1) * s.step, parts = Math.max(1, Math.round(length / SPACING)), { from, to } = l
    raise(from, s.heights[0]!); raise(to, s.heights.at(-1)!)
    pieces.push(id)
    for (let k = parts - 1; k > 0; k--) {
      const i = Math.round(((s.ys.length - 1) * k) / parts), before = def.segments.length, node = splitSegment(def, id, i * s.step + s.cut, s.heights[i]!)
      if (def.segments.length > before) { made.push(node); pieces.push(def.segments.at(-1)!.id) }
    }
  }
  // Between its points the street is a curve of its own; lift what still dips into the ground.
  for (let pass = 0; pass < 4; pass++) for (const id of pieces) {
    const l = layStreets(def).segments.get(id)
    if (!l) continue
    let deep = 0
    for (let d = 0; d <= l.sweep.length; d += STEP) { const f = l.sweep.at(d), y = probe(f.x, f.z); if (y !== null) deep = Math.max(deep, y + LIFT - f.y) }
    if (deep > 0.03) for (const n of [l.segment.from, l.segment.to]) raise(n, nodeOf(def, n)!.position.y + deep)
  }
  // No steeper than the hill itself, or than STEEP: next to a junction, which is level, less length is left to climb.
  const STEEP = 0.1
  // Raising a junction also changes the streets that were there before.
  const reach = new Set(pieces), grounded = (n: StreetNode) => { const y = probe(n.position.x, n.position.z); return y !== null && n.position.y - y < 3.5 }
  for (let pass = 0; pass < 12; pass++) {
    const layout = layStreets(def)
    const touched = new Set([...reach].flatMap(id => { const g = segmentOf(def, id); return g ? [g.from, g.to] : [] }))
    for (const g of def.segments) if ((touched.has(g.from) || touched.has(g.to)) && grounded(nodeOf(def, g.from)!) && grounded(nodeOf(def, g.to)!)) reach.add(g.id)
    let changed = false
    for (const id of reach) {
      const l = layout.segments.get(id)
      if (!l) continue
      const a = nodeOf(def, l.segment.from)!, b = nodeOf(def, l.segment.to)!, [low, high] = a.position.y < b.position.y ? [a, b] : [b, a], g = (n: StreetNode) => probe(n.position.x, n.position.z) ?? n.position.y
      const least = high.position.y - Math.max(STEEP, Math.abs(g(a) - g(b)) / l.path.length) * l.sweep.length
      if (least > low.position.y + 0.02) { raise(low.id, least); changed = true }
    }
    if (!changed) break
  }
  return made
}
export const copyStreets = (def: StreetsComponent): StreetsComponent => completeStreets(JSON.parse(JSON.stringify(def)) as StreetsComponent)
