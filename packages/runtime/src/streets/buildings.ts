/** Generated buildings: walls with real window openings, shop fronts, balconies, cornices and roofs. */
import type { BuildingMesh, BuildingStyle, FacadeDecal } from '../types'
import { wallColors } from './culture'
import { on, type Rgb, rgb, type Side } from './facade'
import { type P3, plus, Shape, unit } from './shape'
import { thaiGround, thaiHouseRoof, thaiRoof, thaiStorey } from './thai'

export { WALL_COLORS } from './culture'

export interface BuildingShapes { walls: Shape; glass: Shape; metal: Shape; /** Boards with pictures of the sign atlas. */ signs: Shape; height: number }
const UP: P3 = [0, 1, 0], DOWN: P3 = [0, -1, 0]
/** Storey heights: ground floor and those above. */
export const STOREYS: Record<BuildingStyle, readonly [number, number]> = { office: [4.6, 3.7], apartment: [3.8, 3.1], deco: [4.2, 3.4], house: [3, 2.9], warehouse: [6.5, 4] }
const ROOF = rgb('#8b8780'), TILE = rgb('#a4502f'), DARK = rgb('#3a3834'), WHITE = rgb('#f3efe6')
export const buildingRandom = (seed: number) => { let a = (seed * 2654435761) >>> 0 || 1; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }

/** Exact solid receivers supplied by the same facade grammar that cuts the openings. */
export interface DecalReceiver {
  side: number; left: number; right: number; bottom: number; top: number
  offset: number; edge: 'foot' | 'sill' | 'lintel'
}
export function visitDecalReceivers(def: BuildingMesh, visit: (r: DecalReceiver) => void): void {
  new Maker(def, visit).run()
}

export function buildBuilding(def: BuildingMesh): BuildingShapes { return new Maker(def).run() }

/** Expand saved wall-local rectangles into one mesh, sharing the atlas across buildings. */
export function decalShape(def: BuildingMesh): Shape {
  const shape = new Shape()
  for (const patch of def.weathering?.decals ?? []) appendPatch(shape, def, patch)
  return shape
}
function appendPatch(shape: Shape, def: BuildingMesh, patch: FacadeDecal): void {
  const { side, left, bottom, width, height, offset, tile, mirror, opacity } = patch
  const normals: P3[] = [[0,0,1],[1,0,0],[0,0,-1],[-1,0,0]]
  const normal = normals[side]
  if (!normal) return
  const right: P3 = [normal[2], 0, -normal[0]]
  const across = side % 2 ? def.depth : def.width
  const depth = side % 2 ? def.width : def.depth
  const point = (u: number, v: number): P3 => plus([0,v,0], [normal, depth / 2 + offset + 0.003], [right, u - across / 2])
  const u = (tile % 2) / 2, v = Math.floor(tile / 2) / 2
  // Keep a half texel inside the atlas cell when filtering at the edge.
  const pad = 0.5 / 512, lo = u + pad, hi = u + 0.5 - pad
  const a = mirror ? hi : lo, b = mirror ? lo : hi
  const start = shape.colors.length
  shape.color = [1,1,1]
  shape.quad(point(left,bottom), point(left+width,bottom), point(left+width,bottom+height), point(left,bottom+height), normal,
    [[a,v+pad],[b,v+pad],[b,v+0.5-pad],[a,v+0.5-pad]])
  for (let i = start + 3; i < shape.colors.length; i += 4) shape.colors[i] = opacity
}

export class Maker {
  readonly walls = new Shape()
  private readonly glass = new Shape()
  readonly metal = new Shape()
  readonly signs = new Shape()
  private readonly random: () => number
  readonly wall: Rgb
  readonly trim: Rgb
  private pane = 0
  private readonly thai: boolean
  constructor(readonly def: BuildingMesh, readonly visit?: (r: DecalReceiver) => void) {
    this.thai = def.culture === 'Thai'
    const colors = wallColors(def.style, def.culture), r = this.random = buildingRandom(def.seed ?? 1)
    this.wall = rgb(def.color && /^#[0-9a-f]{6}$/i.test(def.color) ? def.color : colors[Math.floor(r() * colors.length)]!)
    this.trim = def.style === 'office' && !this.thai ? this.wall.map(c => c * 0.72) as unknown as Rgb : WHITE
  }

  /** Chances of one place on the facade, the same whether decals are looked for or the building is made. */
  pick(a: number, b: number): () => number { return buildingRandom((this.def.seed ?? 1) + a * 7919 + b * 131) }
  side(s: Side): number { return s.front ? 0 : s.out[0] > 0 ? 1 : s.out[2] < 0 ? 2 : 3 }

  run(): BuildingShapes {
    const { style } = this.def, w = Math.max(3, this.def.width), d = Math.max(3, this.def.depth), floors = Math.max(1, Math.round(this.def.floors)), [first, other] = STOREYS[style] ?? STOREYS.office
    const height = first + (floors - 1) * other, base = this.def.base ?? 0.5
    const sides: Side[] = [
      { origin: [-w / 2, 0, d / 2], right: [1, 0, 0], out: [0, 0, 1], width: w, front: true }, { origin: [w / 2, 0, d / 2], right: [0, 0, -1], out: [1, 0, 0], width: d, front: false },
      { origin: [w / 2, 0, -d / 2], right: [-1, 0, 0], out: [0, 0, -1], width: w, front: false }, { origin: [-w / 2, 0, -d / 2], right: [0, 0, 1], out: [-1, 0, 0], width: d, front: false },
    ]
    this.walls.color = this.wall
    for (const s of sides) {
      this.walls.color = this.wall.map(c => c * 0.6) as unknown as Rgb
      this.rect(s, 0, s.width, -base, 0.35, 0.06)
      this.ledge(s, 0, s.width, 0.35, 0.06, 0)
      this.walls.color = this.wall
      this.receiver(s, 0, s.width, 0, 0.35, 0.06, 'foot')
      // Sheds look alike everywhere.
      if (this.thai && style !== 'warehouse') thaiGround(this, s, first)
      else this.ground(s, first)
      for (let f = 1; f < floors; f++) {
        const y = first + (f - 1) * other
        if (this.thai && style !== 'office' && style !== 'warehouse') thaiStorey(this, s, y, other, f)
        else this.storey(s, y, other, f, floors)
      }
    }
    const shapes = { walls: this.walls, glass: this.glass, metal: this.metal, signs: this.signs, height }
    if (this.visit) return shapes
    if (style === 'house') { if (this.thai) thaiHouseRoof(this, w, d, height); else this.hip(w, d, height) }
    else {
      this.flat(sides, w, d, height)
      if (this.thai) thaiRoof(this, sides[0]!, w, d, height)
    }
    return shapes
  }

  // --- Pieces --------------------------------------------------------------------------------------------------------
  rect(s: Side, x0: number, x1: number, y0: number, y1: number, z = 0): void { if (!this.visit && x1 - x0 > 1e-3 && y1 - y0 > 1e-3) this.walls.quad(on(s, x0, y0, z), on(s, x1, y0, z), on(s, x1, y1, z), on(s, x0, y1, z), s.out) }
  /** Structural edge bounding a solid section of facade. */
  receiver(s: Side, left: number, right: number, bottom: number, top: number, offset: number, edge: DecalReceiver['edge']) {
    if (!this.visit || right <= left || top <= bottom) return
    const side = s.front ? 0 : s.out[0] > 0 ? 1 : s.out[2] < 0 ? 2 : 3
    this.visit({ side, left, right, bottom, top, offset, edge })
  }
  private ledge(s: Side, x0: number, x1: number, y: number, z0: number, z1: number): void { this.walls.quad(on(s, x0, y, z0), on(s, x1, y, z0), on(s, x1, y, z1), on(s, x0, y, z1), UP) }
  /** A block in front of the wall. */
  slab(s: Side, x0: number, x1: number, y0: number, y1: number, depth: number, color: Rgb, into = this.walls): void {
    if (this.visit) return
    const before = into.color
    if (into === this.walls) into.color = color
    into.box(on(s, (x0 + x1) / 2, (y0 + y1) / 2, depth / 2), x1 - x0, y1 - y0, depth, s.out)
    into.color = before
  }
  /** Wall from x0 to x1 and y0 to y1 with an opening set back by `deep`, filled with glass. */
  opening(s: Side, x0: number, x1: number, y0: number, y1: number, [a, b, c, d]: readonly [number, number, number, number], deep = 0.22, bars = 1, rows = 1): void {
    const { walls, glass, metal } = this
    this.rect(s, x0, x1, y0, c); this.rect(s, x0, x1, d, y1); this.rect(s, x0, a, c, d); this.rect(s, b, x1, c, d)
    this.receiver(s, a, b, y0, c, 0, 'sill')
    if (this.visit) return
    const left: P3 = [-s.right[0], 0, -s.right[2]]
    walls.quad(on(s, a, c), on(s, b, c), on(s, b, c, -deep), on(s, a, c, -deep), UP); walls.quad(on(s, a, d), on(s, b, d), on(s, b, d, -deep), on(s, a, d, -deep), DOWN)
    walls.quad(on(s, a, c), on(s, a, d), on(s, a, d, -deep), on(s, a, c, -deep), s.right); walls.quad(on(s, b, c), on(s, b, d), on(s, b, d, -deep), on(s, b, c, -deep), left)
    // Every pane shows another room of the texture.
    for (let i = 0; i < bars; i++) {
      const k = this.pane = (this.pane * 5 + 3 + Math.floor(this.random() * 7)) % 16, u = (k % 4) / 4, v = Math.floor(k / 4) / 4, e = 0.004, p = a + ((b - a) * i) / bars, q = a + ((b - a) * (i + 1)) / bars
      glass.quad(on(s, p, c, -deep), on(s, q, c, -deep), on(s, q, d, -deep), on(s, p, d, -deep), s.out, [[u + e, v + e], [u + 0.25 - e, v + e], [u + 0.25 - e, v + 0.25 - e], [u + e, v + 0.25 - e]])
    }
    const frame = 0.055, z = -deep + 0.03, face = (p: number, q: number, r: number, t: number) => metal.quad(on(s, p, r, z), on(s, q, r, z), on(s, q, t, z), on(s, p, t, z), s.out)
    face(a, b, c, c + frame); face(a, b, d - frame, d); face(a, a + frame, c, d); face(b - frame, b, c, d)
    for (let i = 1; i < bars; i++) { const m = a + ((b - a) * i) / bars; face(m - frame / 2, m + frame / 2, c, d) }
    for (let i = 1; i < rows; i++) { const m = c + ((d - c) * i) / rows; face(a, b, m - frame / 2, m + frame / 2) }
  }

  // --- Storeys -------------------------------------------------------------------------------------------------------
  private ground(s: Side, h: number): void {
    const { style } = this.def, n = Math.max(1, Math.round(s.width / (style === 'house' ? 3.4 : 4.4))), bay = s.width / n, door = Math.floor(n / 2)
    if (style === 'warehouse') {
      const gates = s.front ? Math.max(1, Math.round(s.width / 9)) : 0, part = s.width / Math.max(1, gates)
      if (!gates) { this.rect(s, 0, s.width, 0.35, h); return }
      for (let i = 0; i < gates; i++) {
        const x = i * part, a = x + part / 2 - 2, b = a + 4, top = 4.6
        this.rect(s, x, a, 0.35, h); this.rect(s, b, x + part, 0.35, h); this.rect(s, a, b, top, h)
        this.receiver(s, a, b, top + 0.4, h, 0, 'lintel')
        if (this.visit) continue
        // A roller door of slats.
        for (let k = 0; k < 14; k++) { const y0 = 0.02 + (k * (top - 0.02)) / 14, y1 = 0.02 + ((k + 1) * (top - 0.02)) / 14; this.metal.quad(on(s, a, y0, 0.1), on(s, b, y0, 0.1), on(s, b, y1 - 0.02, 0.07), on(s, a, y1 - 0.02, 0.07), unit(plus(s.out, [UP, 0.1]))) }
        this.slab(s, a - 0.15, a, 0, top + 0.15, 0.16, DARK); this.slab(s, b, b + 0.15, 0, top + 0.15, 0.16, DARK); this.slab(s, a - 0.15, b + 0.15, top, top + 0.4, 0.3, DARK)
      }
      return
    }
    for (let i = 0; i < n; i++) {
      const x = i * bay, m = x + bay / 2
      if (s.front && i === door) {
        const half = style === 'house' ? 0.55 : Math.min(1.1, bay / 2 - 0.3), top = style === 'house' ? 2.35 : 2.7
        this.opening(s, x, x + bay, 0.35, h, [m - half, m + half, 0.35, top], 0.45, style === 'house' ? 1 : 2)
        this.slab(s, m - half - 0.3, m + half + 0.3, 0, 0.33, 0.9, DARK)
        this.slab(s, m - half - 0.5, m + half + 0.5, top + 0.12, top + 0.3, style === 'house' ? 0.9 : 1.5, this.trim)
      } else if (s.front && style !== 'house') {
        this.opening(s, x, x + bay, 0.35, h, [x + 0.3, x + bay - 0.3, 0.6, h - 1], 0.18, Math.max(1, Math.round(bay / 2)))
        if (this.random() < 0.6 && style !== 'office') this.awning(s, x + 0.2, x + bay - 0.2, h - 0.95)
      } else this.opening(s, x, x + bay, 0.35, h, [m - 0.65, m + 0.65, 1.05, Math.min(h - 0.6, 2.5)], 0.2, 2)
    }
    if (style !== 'house') this.slab(s, -0.12, s.width + 0.12, h - 0.35, h - 0.08, 0.14, this.trim)
  }
  private awning(s: Side, x0: number, x1: number, y: number): void {
    if (this.visit) return
    const colors = ['#b5402f', '#1f6f6b', '#d8a03a', '#2f4f7d', '#d46a8a'], color = rgb(colors[Math.floor(this.random() * colors.length)]!), stripes = Math.max(2, Math.round((x1 - x0) / 0.45))
    for (let i = 0; i < stripes; i++) {
      const a = x0 + ((x1 - x0) * i) / stripes, b = x0 + ((x1 - x0) * (i + 1)) / stripes
      this.walls.color = i % 2 ? WHITE : color
      const slope = unit(plus(s.out, [UP, 1.6]))
      for (const face of [slope, [-slope[0], -slope[1], -slope[2]] as P3]) this.walls.quad(on(s, a, y, 0.02), on(s, b, y, 0.02), on(s, b, y - 0.65, 1.15), on(s, a, y - 0.65, 1.15), face)
      this.walls.quad(on(s, a, y - 0.65, 1.15), on(s, b, y - 0.65, 1.15), on(s, b, y - 0.9, 1.15), on(s, a, y - 0.9, 1.15), s.out)
    }
    this.walls.color = this.wall
  }
  private storey(s: Side, y: number, h: number, floor: number, floors: number): void {
    const { style } = this.def, top = y + h
    if (style === 'office') {
      const n = Math.max(1, Math.round(s.width / 5.5)), bay = s.width / n
      for (let i = 0; i < n; i++) this.opening(s, i * bay, (i + 1) * bay, y, top, [i * bay + 0.28, (i + 1) * bay - 0.28, y + 0.85, top - 0.45], 0.3, Math.max(2, Math.round(bay / 1.5)))
      for (let i = 0; i <= n; i++) this.slab(s, Math.max(0, i * bay - 0.18), Math.min(s.width, i * bay + 0.18), y, top, 0.22, this.trim)
      return
    }
    if (style === 'warehouse') {
      const n = Math.max(1, Math.round(s.width / 5)), bay = s.width / n
      for (let i = 0; i < n; i++) this.opening(s, i * bay, (i + 1) * bay, y, top, [i * bay + 0.7, (i + 1) * bay - 0.7, y + 1.5, y + 2.9], 0.12, 4, 2)
      return
    }
    const n = Math.max(1, Math.round(s.width / (style === 'deco' ? 3.6 : 3.3))), bay = s.width / n
    for (let i = 0; i < n; i++) {
      const x = i * bay, m = x + bay / 2, balcony = style === 'apartment' && (s.front || s.out[2] < 0) && (i + 1) % 3 !== 0
      const half = Math.min(bay / 2 - 0.35, balcony ? 1.15 : style === 'deco' ? 0.95 : 0.7)
      this.opening(s, x, x + bay, y, top, [m - half, m + half, y + (balcony ? 0.12 : 0.9), y + 2.4], 0.2, balcony || half > 0.8 ? 2 : 1, balcony ? 1 : 2)
      if (this.visit) continue
      if (balcony) {
        const a = x + 0.2, b = x + bay - 0.2, z = 1.4
        this.slab(s, a, b, y - 0.1, y + 0.08, z, this.trim)
        const rail = (p0: P3, p1: P3) => { const c: P3 = [(p0[0] + p1[0]) / 2, y + 1.08, (p0[2] + p1[2]) / 2], d: P3 = [p1[0] - p0[0], 0, p1[2] - p0[2]], l = Math.hypot(d[0], d[2]); this.metal.box(c, 0.05, 0.05, l, unit(d)); const k = Math.max(1, Math.round(l / 0.28)); const u = unit(d)
          // Flat bars: a tower has thousands of them.
          for (let q = 0; q <= k; q++) { const m: P3 = [p0[0] + (d[0] * q) / k, y + 0.07, p0[2] + (d[2] * q) / k], a = plus(m, [u, -0.015]), b = plus(m, [u, 0.015]), c = plus(b, [UP, 1]), e = plus(a, [UP, 1]); for (const side of [1, -1]) this.metal.quad(a, b, c, e, [u[2] * side, 0, -u[0] * side]) }
        }
        rail(on(s, a, 0, z - 0.05), on(s, b, 0, z - 0.05)); rail(on(s, a, 0, 0.05), on(s, a, 0, z - 0.05)); rail(on(s, b, 0, 0.05), on(s, b, 0, z - 0.05))
      } else if (style !== 'deco') this.slab(s, m - half - 0.1, m + half + 0.1, y + 0.8, y + 0.9, 0.1, this.trim)
    }
    // The "eyebrows" that shade the windows of Miami Beach.
    if (style === 'deco') this.slab(s, s.front ? -0.25 : 0, s.front ? s.width + 0.25 : s.width, y + 2.5, y + 2.66, s.front ? 0.55 : 0.3, floor === floors - 1 && s.front ? this.wall.map(c => c * 0.62) as unknown as Rgb : this.trim)
  }

  // --- Roofs ---------------------------------------------------------------------------------------------------------
  private flat(sides: Side[], w: number, d: number, h: number): void {
    const { walls, metal, random } = this, { style } = this.def, rise = style === 'warehouse' ? 0.5 : 0.95, thick = 0.25
    for (const s of sides) {
      this.rect(s, 0, s.width, h, h + rise)
      const inner: Side = { ...s, origin: on(s, 0, 0, -thick), out: [-s.out[0], 0, -s.out[2]] }
      this.rect(inner, 0, s.width, h, h + rise)
      this.slab({ ...s, origin: on(s, 0, 0, -thick - 0.05) }, -0.05, s.width + 0.05, h + rise, h + rise + 0.09, thick + 0.12, this.trim)
    }
    walls.color = ROOF
    walls.quad([-w / 2, h + 0.02, -d / 2], [w / 2, h + 0.02, -d / 2], [w / 2, h + 0.02, d / 2], [-w / 2, h + 0.02, d / 2], UP)
    walls.color = this.wall
    if (style === 'deco' && !this.thai) {
      // A stepped crown with a fin over the entrance.
      const f = sides[0]!, m = w / 2
      for (const [half, top] of [[w * 0.22, 1.9], [w * 0.13, 2.8]] as const) this.slab({ ...f, origin: on(f, 0, 0, -0.45) }, m - half, m + half, h, h + top, 0.6, this.wall)
      const n = Math.max(1, Math.round(w / 3.6)), bay = w / n, first = Math.floor(n / 2) * bay
      for (const x of [first, first + bay]) this.slab(f, x - 0.16, x + 0.16, STOREYS.deco[0], h + 2.3, 0.7, this.trim)
    }
    // Machines, and the house of the stairs.
    if (w > 7 && d > 7) this.slab({ ...sides[0]!, origin: [-w * 0.3, 0, -d * 0.3] }, 0, 3, h, h + 2.7, 2.6, this.wall)
    for (let i = 0, n = 1 + Math.floor(random() * 3 + (w * d) / 200); i < n; i++) {
      const x = (random() - 0.5) * (w - 4), z = random() * (d / 2 - 2), turn: P3 = random() < 0.5 ? [0, 0, 1] : [1, 0, 0]
      metal.box([x, h + 0.65, z], 1.5, 1.1, 1, turn)
      metal.disc([x, h + 1.21, z], 0.4, UP_TILT, 12)
    }
  }
  hip(w: number, d: number, h: number, tiles: Rgb = TILE, pitch = 0.42): void {
    const { walls } = this, over = 0.6, a = w / 2 + over, b = d / 2 + over, rise = Math.min(a, b) * pitch, along = a > b, rx = along ? a - b : 0, rz = along ? 0 : b - a, y = h - 0.05
    const p: P3[] = [[-a, y, -b], [a, y, -b], [a, y, b], [-a, y, b]], r0: P3 = [-rx, y + rise, -rz], r1: P3 = [rx, y + rise, rz]
    walls.color = tiles
    if (along) { walls.quad(p[3]!, p[2]!, r1, r0, [0, 1, 1]); walls.quad(p[1]!, p[0]!, r0, r1, [0, 1, -1]); walls.tri(p[2]!, p[1]!, r1, [1, 1, 0]); walls.tri(p[0]!, p[3]!, r0, [-1, 1, 0]) }
    else { walls.quad(p[2]!, p[1]!, r0, r1, [1, 1, 0]); walls.quad(p[0]!, p[3]!, r1, r0, [-1, 1, 0]); walls.tri(p[3]!, p[2]!, r1, [0, 1, 1]); walls.tri(p[1]!, p[0]!, r0, [0, 1, -1]) }
    walls.color = WHITE
    walls.quad(p[0]!, p[1]!, p[2]!, p[3]!, DOWN)
    for (let i = 0; i < 4; i++) { const u = p[i]!, v = p[(i + 1) % 4]!, m: P3 = [u[0] + v[0], 0, u[2] + v[2]]; walls.quad(u, v, plus(v, [DOWN, 0.16]), plus(u, [DOWN, 0.16]), unit(m)) }
    walls.color = this.wall
  }
}
/** Not exactly upwards, because a plate needs a direction for its own "up". */
const UP_TILT: P3 = unit([0.001, 1, 0])
