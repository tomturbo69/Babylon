export interface Point { x: number; z: number }
export interface Spot3 extends Point { y: number }
/** What a street is described by: both ends, the points between them, and how it is used. */
export interface Street {
  a: number; b: number; mid?: readonly Spot3[]
  /** In each direction. */
  lanes: number; one?: boolean; width: number
  /** 1 = lane between houses, 2 to 4 = streets, 5 = motorway. */
  kind: number; name?: string
  /** Metres of the lanes from the middle, when they are not simply spread over the width. */
  offsets?: readonly number[]
  /** Only for finding the way; nobody drives there by themselves. */
  quiet?: boolean
}
export interface Node extends Spot3 { /** Number of the traffic light, or -1. */ signal: number; out: Lane[]; in: Lane[] }
/** A street in one direction. */
export interface Lane {
  id: number; from: number; to: number; street: Street; back: Lane | null
  /** The middle of the street in the direction of travel, with the metres from its beginning. */
  line: (Spot3 & { s: number })[]
  length: number
  /** What is kept free at both ends for the junction. */
  cut: [number, number]
}
export interface Sample extends Spot3 { lane: Lane; s: number; yaw: number }

const CELL = 64, STEP = 12

/** The streets of a town as a graph with driving lanes. `hand` is the side people drive on: 1 = right, -1 = left. */
export class Net {
  readonly nodes: Node[]
  readonly lanes: Lane[] = []
  /** Places along the streets, in squares. */
  private readonly cells = new Map<string, Sample[]>()
  private readonly paths = new Map<number, Spot3[]>()

  constructor(nodes: readonly (Spot3 & { signal?: number })[], readonly streets: readonly Street[], readonly hand: 1 | -1) {
    this.nodes = nodes.map(n => ({ x: n.x, y: n.y, z: n.z, signal: n.signal ?? -1, out: [], in: [] }))
    for (const street of streets) {
      const there = this.add(street, street.a, street.b, street.mid ?? [])
      if (street.one) continue
      const back = this.add(street, street.b, street.a, [...street.mid ?? []].reverse())
      there.back = back; back.back = there
    }
    for (const l of this.lanes) {
      l.cut = [this.room(l, l.from), this.room(l, l.to)]
      const sum = l.cut[0] + l.cut[1], most = l.length * 0.7
      if (sum > most) { l.cut[0] *= most / sum; l.cut[1] *= most / sum }
      for (let s = STEP / 2; s < l.length; s += STEP) {
        const p = this.at(l, s), key = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`, cell = this.cells.get(key), sample = { ...p, lane: l, s }
        if (cell) cell.push(sample); else this.cells.set(key, [sample])
      }
    }
  }
  private add(street: Street, from: number, to: number, mid: readonly Spot3[]): Lane {
    let s = 0
    const all = [this.nodes[from]!, ...mid, this.nodes[to]!], line = all.map((p, k) => { if (k) s += Math.hypot(p.x - all[k - 1]!.x, p.z - all[k - 1]!.z); return { x: p.x, y: p.y, z: p.z, s } })
    const lane: Lane = { id: this.lanes.length, from, to, street, back: null, line, length: s, cut: [0, 0] }
    this.lanes.push(lane)
    this.nodes[from]!.out.push(lane)
    this.nodes[to]!.in.push(lane)
    return lane
  }
  /** How far the streets that meet lane `l` at a node reach into it. */
  private room(l: Lane, n: number): number {
    const node = this.nodes[n]!, others = new Set([...node.out, ...node.in].map(o => o.street).filter(s => s !== l.street))
    if (!others.size) return 0
    // A mere bend, or a street that changes its name.
    if (others.size === 1) return 3
    return Math.max(...[...others].map(s => s.width)) / 2 + 2.5
  }

  /** A place on the middle of the street. */
  at(l: Lane, s: number): Spot3 & { yaw: number } {
    const { line } = l
    let k = 1
    while (k < line.length - 1 && line[k]!.s < s) k++
    const a = line[k - 1]!, b = line[k]!, f = Math.min(1, Math.max(0, (s - a.s) / (b.s - a.s || 1)))
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f, yaw: Math.atan2(b.x - a.x, b.z - a.z) }
  }
  /** Metres to the right of the middle. Lane 0 is the one next to it. */
  offset(l: Lane, lane: number): number {
    const { offsets, width, lanes, one } = l.street
    if (offsets) return this.hand * offsets[Math.min(lane, offsets.length - 1)]!
    const free = width - 0.9
    return this.hand * (one ? (lane + 0.5) * free / lanes - free / 2 : (lane + 0.5) * free / 2 / lanes)
  }
  /** Moves a place on the middle of the street sideways. */
  beside<T extends Spot3 & { yaw: number }>(p: T, right: number): T { return { ...p, x: p.x + Math.cos(p.yaw) * right, z: p.z - Math.sin(p.yaw) * right } }

  /** The way a car takes on a lane between two junctions. */
  path(l: Lane, lane: number): Spot3[] {
    const key = l.id * 16 + lane
    let path = this.paths.get(key)
    if (path) return path
    const off = this.offset(l, lane), [a, b] = l.cut, ends = [a, l.length - b]
    path = []
    for (const s of [ends[0]!, ...l.line.slice(1, -1).map(p => p.s).filter(s => s > ends[0]! + 1 && s < ends[1]! - 1), ends[1]!]) {
      const p = this.at(l, s), q = this.at(l, Math.min(l.length, s + 0.5)), r = this.at(l, Math.max(0, s - 0.5))
      // In a bend, between both directions.
      const yaw = Math.atan2(Math.sin(q.yaw) + Math.sin(r.yaw), Math.cos(q.yaw) + Math.cos(r.yaw))
      path.push({ x: p.x + Math.cos(yaw) * off, y: p.y, z: p.z - Math.sin(yaw) * off })
    }
    this.paths.set(key, path)
    return path
  }
  /** The curve over a junction from the end of one path to the beginning of the next. */
  bend(from: readonly Spot3[], to: readonly Spot3[]): Spot3[] {
    const a = from.at(-1)!, b = to[0]!, p = from.at(-2) ?? a, q = to[1] ?? b
    const ux = a.x - p.x, uz = a.z - p.z, vx = q.x - b.x, vz = q.z - b.z, lu = Math.hypot(ux, uz) || 1, lv = Math.hypot(vx, vz) || 1, d = Math.hypot(b.x - a.x, b.z - a.z) * 0.42
    if (d < 0.6) return []
    const c = { x: a.x + ux / lu * d, z: a.z + uz / lu * d }, e = { x: b.x - vx / lv * d, z: b.z - vz / lv * d }, out: Spot3[] = [], n = Math.min(8, Math.max(2, Math.round(d)))
    for (let k = 1; k < n; k++) {
      const t = k / n, w = 1 - t, A = w * w * w, B = 3 * w * w * t, C = 3 * w * t * t, D = t * t * t
      out.push({ x: A * a.x + B * c.x + C * e.x + D * b.x, y: a.y + (b.y - a.y) * t, z: A * a.z + B * c.z + C * e.z + D * b.z })
    }
    return out
  }

  /** Any place on a street within so many metres. */
  random(at: Point, reach: number, fits: (s: Sample) => boolean = () => true): Sample | null {
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * reach, cell = this.cells.get(`${Math.floor((at.x + Math.sin(a) * d) / CELL)},${Math.floor((at.z + Math.cos(a) * d) / CELL)}`)
    const s = cell?.[Math.floor(Math.random() * cell.length)]
    return s && fits(s) ? s : null
  }
  /** The nearest street, and where on it. */
  nearest(p: Point, y = 0, fits: (l: Lane) => boolean = () => true): Sample | null {
    const i = Math.floor(p.x / CELL), j = Math.floor(p.z / CELL)
    let best: Sample | null = null, least = Infinity
    for (let ring = 0; ring < 80; ring++) {
      if (best && (ring - 1) * CELL > least) break
      for (let a = -ring; a <= ring; a++) for (let b = -ring; b <= ring; b++) {
        if (Math.max(Math.abs(a), Math.abs(b)) !== ring) continue
        for (const s of this.cells.get(`${i + a},${j + b}`) ?? []) { const d = Math.hypot(s.x - p.x, s.z - p.z) + Math.abs(s.y - y) * 3; if (d < least && fits(s.lane)) { least = d; best = s } }
      }
    }
    return best
  }

  /** The shortest way along the streets, with both ends. `lawful` keeps to one-way streets. */
  route(from: Point, to: Point, lawful = true, height = 0): Point[] {
    const a = this.nearest(from, height), b = this.nearest(to)
    if (!a || !b || Math.hypot(from.x - to.x, from.z - to.z) < 25) return [from, to]
    const goal = this.nodes[b.lane.to]!, far = new Map<number, number>(), came = new Map<number, { lane: Lane | null; reversed: Lane | null; from: number }>(), heap: [number, number][] = []
    const push = (cost: number, n: number) => { heap.push([cost, n]); for (let k = heap.length - 1; k;) { const u = (k - 1) >> 1; if (heap[u]![0] <= heap[k]![0]) break; [heap[u], heap[k]] = [heap[k]!, heap[u]!]; k = u } }
    const pop = (): number => { const top = heap[0]![1], last = heap.pop()!; if (heap.length) { heap[0] = last; for (let k = 0; ;) { let c = 2 * k + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1]![0] < heap[c]![0]) c++; if (heap[k]![0] <= heap[c]![0]) break; [heap[k], heap[c]] = [heap[c]!, heap[k]!]; k = c } } return top }
    const ends = new Map<number, number>()
    const start = (n: number, d: number) => { far.set(n, d); came.set(n, { lane: null, reversed: null, from: -1 }); push(d, n) }
    start(a.lane.to, a.lane.length - a.s)
    if (a.lane.back || !lawful) start(a.lane.from, a.s)
    ends.set(b.lane.from, b.s)
    if (b.lane.back || !lawful) ends.set(b.lane.to, b.lane.length - b.s)
    if (a.lane.street === b.lane.street) return [from, { x: a.x, z: a.z }, ...this.between(a.lane, a.s, a.lane === b.lane ? b.s : a.lane.length - b.s), to]
    let best = Infinity, last = -1
    const done = new Set<number>()
    while (heap.length) {
      const n = pop()
      if (done.has(n)) continue
      done.add(n)
      const d = far.get(n)!
      if (d >= best) break
      const end = ends.get(n)
      if (end !== undefined && d + end < best) { best = d + end; last = n }
      const node = this.nodes[n]!
      for (const [list, back] of [[node.out, false], [lawful ? [] : node.in, true]] as const) for (const l of list) {
        const m = back ? l.from : l.to, e = d + l.length * (l.street.kind < 2 ? 1.25 : 1)
        if (e < (far.get(m) ?? Infinity)) { far.set(m, e); came.set(m, { lane: back ? null : l, reversed: back ? l : null, from: n }); push(e + Math.hypot(goal.x - this.nodes[m]!.x, goal.z - this.nodes[m]!.z) * 0, m) }
      }
    }
    if (last < 0) return lawful ? this.route(from, to, false, height) : [from, to]
    const parts: Point[][] = [], first = last
    let n = last
    for (; came.get(n)!.from >= 0; n = came.get(n)!.from) { const { lane, reversed } = came.get(n)!; parts.push(lane ? lane.line : [...reversed!.line].reverse()) }
    const out: Point[] = [from, { x: a.x, z: a.z }, ...(n === a.lane.to ? this.between(a.lane, a.s, a.lane.length) : this.between(a.lane, a.s, 0))]
    for (const p of parts.reverse()) out.push(...p)
    out.push(...(first === b.lane.from ? this.between(b.lane, 0, b.s) : this.between(b.lane, b.lane.length, b.s)), to)
    return out.map(({ x, z }) => ({ x, z })).filter((p, k, all) => k === 0 || Math.hypot(p.x - all[k - 1]!.x, p.z - all[k - 1]!.z) > 0.5)
  }
  private between(l: Lane, a: number, b: number): Point[] {
    const inner = l.line.filter(p => p.s > Math.min(a, b) && p.s < Math.max(a, b))
    return [...(a < b ? inner : inner.reverse()), this.at(l, b)]
  }
}
export const length = (way: readonly Point[]): number => way.reduce((sum, p, k) => k ? sum + Math.hypot(p.x - way[k - 1]!.x, p.z - way[k - 1]!.z) : 0, 0)

/** The lines people walk along. */
export class Walks {
  private readonly cells = new Map<string, [walk: number, step: number][]>()
  /** x, z, x, z ... of each line. */
  constructor(readonly lines: readonly { closed: boolean; at: number[] }[]) {
    lines.forEach(({ at }, w) => { for (let k = 0; k < at.length; k += 2) { const key = `${Math.floor(at[k]! / 32)},${Math.floor(at[k + 1]! / 32)}`, cell = this.cells.get(key); if (cell) cell.push([w, k / 2]); else this.cells.set(key, [[w, k / 2]]) } })
  }
  point(walk: number, step: number): Point { const { at } = this.lines[walk]!; return { x: at[step * 2]!, z: at[step * 2 + 1]! } }
  /** The next step along a line, or null at its end. */
  next(walk: number, step: number, way: number): number | null {
    const { closed, at } = this.lines[walk]!, n = at.length / 2, k = step + way
    return k >= 0 && k < n ? k : closed ? (k + n) % n : null
  }
  /** Steps within a square around a place. */
  near(p: Point, reach: number): [number, number][] {
    const out: [number, number][] = [], r = Math.ceil(reach / 32), i = Math.floor(p.x / 32), j = Math.floor(p.z / 32)
    for (let a = i - r; a <= i + r; a++) for (let b = j - r; b <= j + r; b++) for (const s of this.cells.get(`${a},${b}`) ?? []) out.push(s)
    return out
  }
  random(p: Point, reach: number): [number, number] | null {
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * reach, cell = this.cells.get(`${Math.floor((p.x + Math.sin(a) * d) / 32)},${Math.floor((p.z + Math.cos(a) * d) / 32)}`)
    return cell?.[Math.floor(Math.random() * cell.length)] ?? null
  }
  /** Somewhere on another line that one can cross over to. */
  across(walk: number, step: number, least = 7, most = 22): [number, number] | null {
    const p = this.point(walk, step), list = this.near(p, most).filter(([w, k]) => { if (w === walk) return false; const q = this.point(w, k), d = Math.hypot(q.x - p.x, q.z - p.z); return d > least && d < most })
    return list[Math.floor(Math.random() * list.length)] ?? null
  }
}
/** Adds points, so that no step is longer than this. */
export function dense(at: readonly number[], closed: boolean, most = 12): number[] {
  const out: number[] = [], n = at.length / 2
  for (let k = 0; k < (closed ? n : n - 1); k++) {
    const x = at[k * 2]!, z = at[k * 2 + 1]!, m = (k + 1) % n, dx = at[m * 2]! - x, dz = at[m * 2 + 1]! - z, parts = Math.max(1, Math.ceil(Math.hypot(dx, dz) / most))
    for (let q = 0; q < parts; q++) out.push(x + dx * q / parts, z + dz * q / parts)
  }
  if (!closed) out.push(at[n * 2 - 2]!, at[n * 2 - 1]!)
  return out
}
