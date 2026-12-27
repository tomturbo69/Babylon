/** The Thai grammar of generated buildings: shophouses hung with signs, timber houses under steep roofs, and what stands on their roofs. */
import type { Maker } from './buildings'
import { on, rgb, type Rgb, type Side } from './facade'
import { type P3, plus, unit, type Uv } from './shape'

const UP: P3 = [0, 1, 0]
const DARK = rgb('#33302c'), SHADE = rgb('#1d1b19'), STEEL = rgb('#aeb4b6'), WHITE = rgb('#e9e6dc'), TEAK = rgb('#5a3620'), TILE = rgb('#9c3f24'), GOLD = rgb('#d9a636'), RED = rgb('#a51931'), BLUE = rgb('#2d2a4a')
const GOODS = ['#c1272d', '#e0a410', '#1f7a4a', '#2a5f9a', '#e86aa0', '#f2efe6', '#e2580f'].map(rgb)
const AWNINGS = ['#b8322a', '#1f6f4a', '#2a5f9a', '#c9c4b8', '#d98a2a', '#3f8f8a'].map(rgb)

/** A cell of the sign atlas: left, bottom, right, top. */
type Cell = readonly [number, number, number, number]
const inner = (l: number, b: number, r: number, t: number): Cell => [l + 0.001, b + 0.001, r - 0.001, t - 0.001]
/** 32 boards of 4:1, 16 upright ones of 1:4 and 8 posters of 2:1. */
const wide = (i: number): Cell => inner((i % 4) / 4, 1 - (Math.floor(i / 4) + 1) / 16, (i % 4 + 1) / 4, 1 - Math.floor(i / 4) / 16)
const tall = (i: number): Cell => inner(i / 16, 0.25, (i + 1) / 16, 0.5)
const poster = (i: number): Cell => inner((i % 4) / 4, 0.25 - (Math.floor(i / 4) + 1) / 8, (i % 4 + 1) / 4, 0.25 - Math.floor(i / 4) / 8)
const POLICE = 25, HOTEL = 13, BANK = 12, GARAGE = 22
/** Any board but the police station's. */
const shopSign = (r: () => number): number => { const i = Math.floor(r() * 31); return i < POLICE ? i : i + 1 }

/** A picture on an upright rectangle that looks along `face`, the right way round for who stands in front of it. */
function picture(m: Maker, center: P3, face: P3, width: number, height: number, [l, b, r, t]: Cell): void {
  const right: P3 = [-face[2], 0, face[0]]
  const at = (i: number, j: number): P3 => plus(center, [right, (i * width) / 2], [UP, (j * height) / 2])
  const uv: readonly [Uv, Uv, Uv, Uv] = [[l, b], [r, b], [r, t], [l, t]]
  m.signs.quad(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1), face, uv)
}
/** A lit box flat on the wall. */
function board(m: Maker, s: Side, x: number, y: number, width: number, height: number, z: number, cell: Cell): void {
  m.slab(s, x - width / 2 - 0.05, x + width / 2 + 0.05, y - height / 2 - 0.05, y + height / 2 + 0.05, z, DARK)
  picture(m, on(s, x, y, z + 0.012), s.out, width, height, cell)
}
/** An upright sign that sticks out into the street and is read from both sides. */
function blade(m: Maker, s: Side, x: number, bottom: number, height: number, cell: Cell): void {
  const width = height / 4, z = 0.18 + width / 2, y = bottom + height / 2
  m.slab(s, x - 0.04, x + 0.04, bottom - 0.04, bottom + height + 0.04, 0.2 + width, DARK)
  for (const side of [1, -1]) picture(m, on(s, x + side * 0.052, y, z), [s.right[0] * side, 0, s.right[2] * side], width, height, cell)
}
/** A part of the walls' shape in its own colour, seen from the front. */
function patch(m: Maker, s: Side, x0: number, x1: number, y0: number, y1: number, z: number, color: Rgb): void {
  m.walls.color = color
  m.rect(s, x0, x1, y0, y1, z)
  m.walls.color = m.wall
}
/** An open shop: a dark room with shelves of goods behind the columns. */
function shop(m: Maker, s: Side, x0: number, x1: number, top: number, r: () => number, shutter: boolean): void {
  if (m.visit) return
  const deep = 1.3, y0 = 0.35, back = -deep
  m.walls.color = SHADE
  m.walls.quad(on(s, x0, y0, back), on(s, x1, y0, back), on(s, x1, top, back), on(s, x0, top, back), s.out)
  m.walls.quad(on(s, x0, top, 0), on(s, x1, top, 0), on(s, x1, top, back), on(s, x0, top, back), [0, -1, 0])
  m.walls.quad(on(s, x0, y0, 0), on(s, x0, top, 0), on(s, x0, top, back), on(s, x0, y0, back), s.right)
  m.walls.quad(on(s, x1, y0, 0), on(s, x1, top, 0), on(s, x1, top, back), on(s, x1, y0, back), [-s.right[0], 0, -s.right[2]])
  m.walls.color = DARK
  m.walls.quad(on(s, x0, y0, 0), on(s, x1, y0, 0), on(s, x1, y0, back), on(s, x0, y0, back), UP)
  m.walls.color = m.wall
  for (let k = 0; k < 3; k++) {
    const y = y0 + 0.45 + k * 0.6
    m.slab({ ...s, origin: on(s, 0, 0, back) }, x0 + 0.15, x1 - 0.15, y, y + 0.05, 0.4, STEEL)
    for (let x = x0 + 0.2; x < x1 - 0.45; x += 0.34) if (r() < 0.8) m.slab({ ...s, origin: on(s, 0, 0, back + 0.08) }, x, x + 0.26, y + 0.05, y + 0.15 + r() * 0.3, 0.24, GOODS[Math.floor(r() * GOODS.length)]!)
  }
  // Goods put out in front, or the roller shutter half down.
  if (shutter) for (let y = top - 0.14; y > top - 1.5; y -= 0.14) m.slab(s, x0, x1, y, y + 0.12, 0.05, STEEL, m.metal)
  else for (let x = x0 + 0.25; x < x1 - 0.8; x += 0.75) if (r() < 0.45) m.slab({ ...s, origin: on(s, 0, 0, -0.15) }, x, x + 0.55, y0, y0 + 0.4 + r() * 0.45, 0.4, GOODS[Math.floor(r() * GOODS.length)]!)
}
/** Sloped cloth or sheet over a shop, in stripes of two shades. */
function awning(m: Maker, s: Side, x0: number, x1: number, y: number, color: Rgb): void {
  if (m.visit) return
  const n = Math.max(2, Math.round((x1 - x0) / 0.5)), slope = unit(plus(s.out, [UP, 2.4]))
  for (let i = 0; i < n; i++) {
    const a = x0 + ((x1 - x0) * i) / n, b = x0 + ((x1 - x0) * (i + 1)) / n
    m.walls.color = i % 2 ? (color.map(c => c * 0.7) as unknown as Rgb) : color
    for (const face of [slope, [-slope[0], -slope[1], -slope[2]] as P3]) m.walls.quad(on(s, a, y, 0.02), on(s, b, y, 0.02), on(s, b, y - 0.42, 1.15), on(s, a, y - 0.42, 1.15), face)
    m.walls.quad(on(s, a, y - 0.42, 1.15), on(s, b, y - 0.42, 1.15), on(s, b, y - 0.58, 1.15), on(s, a, y - 0.58, 1.15), s.out)
  }
  m.walls.color = m.wall
}

const bays = (s: Side) => { const n = Math.max(1, Math.round(s.width / 4)); return { n, bay: s.width / n } }

/** Ground floor of shophouses and offices: every bay a shop of its own, with its board above. */
export function thaiGround(m: Maker, s: Side, h: number): void {
  if (m.def.style === 'house') return thaiHouse(m) === 'timber' ? veranda(m, s, h) : porch(m, s, h)
  if (m.def.style === 'warehouse') return
  const { n, bay } = bays(s), office = m.def.style === 'office', police = m.def.sign === 'police'
  if (!s.front) {
    for (let i = 0; i < n; i++) { const x = i * bay, mid = x + bay / 2; m.opening(s, x, x + bay, 0.35, h, [mid - 0.55, mid + 0.55, 1.2, Math.min(h - 0.5, 2.4)], 0.18, 2) }
    return
  }
  const signHeight = Math.min(1.05, (bay - 0.35) / 4), top = h - signHeight - 0.4
  for (let i = 0; i < n; i++) {
    const r = m.pick(1, i), x = i * bay, x0 = x + 0.16, x1 = x + bay - 0.16, kind = office || police ? 1 : Math.floor(r() * 3)
    m.rect(s, x, x0, 0.35, h); m.rect(s, x1, x + bay, 0.35, h); m.rect(s, x0, x1, top, h)
    m.receiver(s, x0, x1, top, h, 0, 'lintel')
    if (kind === 1) m.opening(s, x0, x1, 0.35, top, [x0 + 0.06, x1 - 0.06, 0.4, top - 0.08], 0.2, 4)
    else shop(m, s, x0, x1, top, r, kind === 2)
    if (m.visit) continue
    if (!office && !police) {
      board(m, s, x + bay / 2, h - signHeight / 2 - 0.18, signHeight * 4, signHeight, 0.14, wide(shopSign(r)))
      if (r() < 0.5) awning(m, s, x + 0.12, x + bay - 0.12, top + 0.1, AWNINGS[Math.floor(r() * AWNINGS.length)]!)
      const floors = Math.round(m.def.floors)
      if (floors > 1 && r() < 0.5) blade(m, s, x + 0.2, h + 0.25, Math.min(2.8, (floors - 1) * 3 - 0.3), tall(Math.floor(r() * 16)))
    }
  }
  for (let i = 0; i <= n; i++) m.slab(s, Math.max(0, i * bay - 0.14), Math.min(s.width, i * bay + 0.14), 0, h, 0.12, m.trim)
  if (office || police) {
    const height = Math.min(1.2, (s.width - 1) / 4)
    board(m, s, s.width / 2, h - height / 2 - 0.1, height * 4, height, 0.2, wide(police ? POLICE : m.pick(2, 0)() < 0.5 ? BANK : HOTEL))
    m.slab(s, -0.1, s.width + 0.1, h + 0.02, h + 0.14, 0.3, GOLD)
    if (police && !m.visit) flag(m, s)
  }
}
function flag(m: Maker, s: Side): void {
  const x = 0.55
  m.slab({ ...s, origin: on(s, 0, 0, 0.87) }, x - 0.03, x + 0.03, 0, 5.4, 0.06, STEEL, m.metal)
  const front: Side = { ...s, origin: on(s, 0, 0, 0.93) }
  for (const [from, to, color] of [[0, 1, RED], [1, 2, WHITE], [2, 4, BLUE], [4, 5, WHITE], [5, 6, RED]] as const) patch(m, front, x + 0.04, x + 1.24, 5.35 - to * 0.14, 5.35 - from * 0.14, 0, color)
}

/** An upper floor of a shophouse: grilles, balconies, air conditioners and washing. */
export function thaiStorey(m: Maker, s: Side, y: number, h: number, floor: number): void {
  const top = y + h
  if (m.def.style === 'house') return thaiHouse(m) === 'timber' ? shutters(m, s, y, h) : upstairs(m, s, y, h)
  const { n, bay } = bays(s)
  for (let i = 0; i < n; i++) {
    const r = m.pick(10 + floor, i + m.side(s) * 31), x = i * bay, mid = x + bay / 2
    if (!s.front) {
      m.opening(s, x, x + bay, y, top, [mid - 0.6, mid + 0.6, y + 1, y + 2.2], 0.15, 2)
      if (!m.visit && r() < 0.45) m.slab(s, mid + 0.75, mid + 1.5, y + 0.4, y + 0.95, 0.3, WHITE)
      continue
    }
    const balcony = r() < 0.35, half = Math.max(0.5, bay / 2 - 0.5), sill = balcony ? 0.12 : 0.85
    m.opening(s, x, x + bay, y, top, [mid - half, mid + half, y + sill, y + 2.35], 0.2, 3)
    if (m.visit) continue
    if (balcony) {
      m.slab(s, x + 0.18, x + bay - 0.18, y - 0.05, y + 0.1, 0.9, m.trim)
      for (let p = x + 0.24; p < x + bay - 0.2; p += 0.16) m.slab({ ...s, origin: on(s, 0, 0, 0.84) }, p, p + 0.025, y + 0.1, y + 1, 0.025, STEEL, m.metal)
      m.slab({ ...s, origin: on(s, 0, 0, 0.83) }, x + 0.2, x + bay - 0.2, y + 1, y + 1.06, 0.06, STEEL, m.metal)
      // Washing on a line, or plants.
      const washing = r() < 0.5
      for (let p = x + 0.4; p < x + bay - 0.7; p += 0.55) if (r() < 0.6) {
        if (washing) patch(m, s, p, p + 0.42, y + 1.45 - r() * 0.3, y + 2, 0.55, GOODS[Math.floor(r() * GOODS.length)]!)
        else m.slab({ ...s, origin: on(s, 0, 0, 0.4) }, p, p + 0.34, y + 0.1, y + 0.5 + r() * 0.4, 0.34, rgb('#3f7a3a'))
      }
    } else if (r() < 0.6) {
      // Iron bars against thieves.
      for (let p = mid - half; p <= mid + half + 0.01; p += 0.17) m.slab({ ...s, origin: on(s, 0, 0, 0.1) }, p - 0.012, p + 0.012, y + 0.8, y + 2.45, 0.025, DARK, m.metal)
      for (const at of [0.8, 1.6, 2.42]) m.slab({ ...s, origin: on(s, 0, 0, 0.1) }, mid - half - 0.05, mid + half + 0.05, y + at, y + at + 0.04, 0.04, DARK, m.metal)
    }
    if (r() < 0.55) m.slab(s, x + bay - 1.05, x + bay - 0.25, y + 2.45, Math.min(top - 0.1, y + 2.95), 0.32, WHITE)
  }
  if (s.front) for (let i = 0; i <= n; i++) m.slab(s, Math.max(0, i * bay - 0.11), Math.min(s.width, i * bay + 0.11), y, top, 0.16, m.trim)
  m.slab(s, s.front ? -0.1 : 0, s.front ? s.width + 0.1 : s.width, y - 0.1, y + 0.06, s.front ? 0.3 : 0.1, m.trim)
}

/** What a Thai house is: mostly of brick under a low roof, some with a gable to the street, a few of old timber. The same for every look at one house. */
export type ThaiHouse = 'villa' | 'gable' | 'timber'
export function thaiHouse(m: Maker): ThaiHouse { const k = m.pick(3, 0)(); return k < 0.6 ? 'villa' : k < 0.88 ? 'gable' : 'timber' }
const ROOF_TILES = ['#a4502f', '#7d3b2c', '#3f5a63', '#4f6b4a', '#6b6d70', '#b0623a', '#4a4446'].map(rgb)

/** Ground floor of a modern house: wide sliding windows, a door under a flat porch, sometimes a car port. */
function porch(m: Maker, s: Side, h: number): void {
  const n = Math.max(1, Math.round(s.width / 3.2)), bay = s.width / n, r = m.pick(4, m.side(s)), door = s.front ? Math.floor(r() * n) : -1
  for (let i = 0; i < n; i++) {
    const x = i * bay, mid = x + bay / 2
    if (i === door) {
      m.opening(s, x, x + bay, 0.35, h, [mid - 0.55, mid + 0.55, 0.35, 2.4], 0.2, 1)
      m.slab(s, mid - 0.8, mid + 0.8, 0, 0.33, 0.7, DARK)
    } else {
      const half = Math.max(0.45, Math.min(bay / 2 - 0.35, s.front ? 1.2 : 0.6)), sill = s.front && r() < 0.5 ? 0.45 : 1
      m.opening(s, x, x + bay, 0.35, h, [mid - half, mid + half, sill, 2.3], 0.14, half > 0.8 ? 3 : 2)
      if (!m.visit && s.front) m.slab(s, mid - half - 0.15, mid + half + 0.15, 2.38, 2.48, 0.45, m.trim)
    }
  }
  if (!s.front || m.visit) return
  // The porch: a flat roof on two thin posts, over the door or over the car.
  const wide = r() < 0.45 ? Math.min(s.width, 4.4) : Math.min(s.width, bay + 0.6), mid = Math.max(wide / 2, Math.min(s.width - wide / 2, door * bay + bay / 2))
  m.slab(s, mid - wide / 2, mid + wide / 2, 2.62, 2.76, 1.25, ROOF_TILES[Math.floor(r() * ROOF_TILES.length)]!)
  for (const x of [mid - wide / 2 + 0.08, mid + wide / 2 - 0.08]) m.slab({ ...s, origin: on(s, 0, 0, 1.14) }, x - 0.04, x + 0.04, 0, 2.62, 0.08, STEEL, m.metal)
  // Plants in pots by the wall.
  for (let x = 0.3; x < s.width - 0.5; x += 0.8) if (Math.abs(x + 0.2 - (door * bay + bay / 2)) > 0.9 && r() < 0.3) {
    m.slab(s, x, x + 0.34, 0, 0.34, 0.34, TILE)
    m.slab(s, x + 0.02, x + 0.32, 0.34, 0.55 + r() * 0.35, 0.3, rgb('#3f7a3a'))
  }
}

/** Upper floor of a modern house. */
function upstairs(m: Maker, s: Side, y: number, h: number): void {
  const n = Math.max(1, Math.round(s.width / 3)), bay = s.width / n
  for (let i = 0; i < n; i++) m.opening(s, i * bay, (i + 1) * bay, y, y + h, [i * bay + bay / 2 - Math.min(0.8, bay / 2 - 0.35), i * bay + bay / 2 + Math.min(0.8, bay / 2 - 0.35), y + 0.85, y + 2.25], 0.14, 2)
  m.slab(s, 0, s.width, y - 0.08, y + 0.08, 0.1, m.trim)
}

/** The roof of a Thai house. */
export function thaiHouseRoof(m: Maker, w: number, d: number, h: number): void {
  const kind = thaiHouse(m), r = m.pick(5, 0), tiles = ROOF_TILES[Math.floor(r() * ROOF_TILES.length)]!
  if (kind === 'timber') return steepRoof(m, w, d, h)
  if (kind === 'villa') return m.hip(w, d, h, tiles, 0.26 + r() * 0.12)
  // A low gable whose end looks at the street, with eaves that shade the walls.
  const { walls } = m, a = w / 2 + 0.5, b = d / 2 + 0.55, rise = Math.min(2.2, a * (0.3 + r() * 0.15)), eave = h - 0.08
  for (const x of [1, -1]) {
    walls.color = tiles; walls.quad([x * a, eave, -b], [x * a, eave, b], [0, h + rise, b], [0, h + rise, -b], [x * 0.5, 1, 0])
    walls.color = WHITE; walls.quad([x * a, eave - 0.04, -b], [x * a, eave - 0.04, b], [0, h + rise - 0.04, b], [0, h + rise - 0.04, -b], [-x * 0.5, -1, 0])
    for (const z of [1, -1]) walls.quad([x * a, eave - 0.04, z * b], [0, h + rise - 0.04, z * b], [0, h + rise + 0.14, z * b], [x * a, eave + 0.14, z * b], [0, 0, z])
  }
  walls.color = m.wall
  // The end walls reach up to the roof everywhere.
  const top = h + rise - 0.04, side = eave + (h + rise - eave) * (1 - w / 2 / a) - 0.04
  for (const z of [1, -1]) {
    walls.quad([-w / 2, h, z * d / 2], [w / 2, h, z * d / 2], [w / 2, side, z * d / 2], [-w / 2, side, z * d / 2], [0, 0, z])
    walls.tri([-w / 2, side, z * d / 2], [w / 2, side, z * d / 2], [0, top, z * d / 2], [0, 0, z])
  }
}

/** The open front of a timber house: posts, and the wall set back behind them. */
function veranda(m: Maker, s: Side, h: number): void {
  const { n, bay } = bays(s)
  if (!s.front) {
    for (let i = 0; i < n; i++) m.opening(s, i * bay, (i + 1) * bay, 0.35, h, [i * bay + bay / 2 - 0.55, i * bay + bay / 2 + 0.55, 1.05, 2.3], 0.14, 2)
    return
  }
  const deep = 1.5, back: Side = { ...s, origin: on(s, 0, 0, -deep) }
  for (let i = 0; i < n; i++) {
    const x = i * bay, mid = x + bay / 2, door = i === Math.floor(n / 2)
    m.opening(back, x, x + bay, 0.35, h, [mid - (door ? 0.6 : 0.75), mid + (door ? 0.6 : 0.75), door ? 0.35 : 1, 2.4], 0.12, 2)
  }
  if (m.visit) return
  m.walls.color = TEAK
  m.walls.quad(on(s, 0, 0.35, 0), on(s, s.width, 0.35, 0), on(s, s.width, 0.35, -deep), on(s, 0, 0.35, -deep), UP)
  m.walls.quad(on(s, 0, h, 0), on(s, s.width, h, 0), on(s, s.width, h, -deep), on(s, 0, h, -deep), [0, -1, 0])
  m.walls.color = m.wall
  for (let i = 0; i <= n; i++) m.slab({ ...s, origin: on(s, 0, 0, -0.2) }, Math.max(0, i * bay - 0.09), Math.min(s.width, i * bay + 0.09), 0.35, h, 0.18, TEAK)
  m.slab(s, 0, s.width, h - 0.22, h, 0.08, TEAK)
  // Steps, and in the corner of the yard the house of the spirits.
  m.slab(s, s.width / 2 - 0.9, s.width / 2 + 0.9, 0, 0.18, 0.7, DARK)
  const yard = s.width - 0.6, post: Side = { ...s, origin: on(s, 0, 0, 0.7) }
  m.slab(post, yard - 0.07, yard + 0.07, 0, 1.05, 0.14, WHITE)
  m.slab(post, yard - 0.34, yard + 0.34, 1.05, 1.13, 0.5, WHITE)
  m.slab(post, yard - 0.2, yard + 0.2, 1.13, 1.5, 0.34, GOLD)
  for (const [half, at] of [[0.3, 1.5], [0.2, 1.64], [0.1, 1.78], [0.025, 1.92]] as const) m.slab(post, yard - half, yard + half, at, at + 0.14, half + 0.12, half < 0.05 ? GOLD : RED)
}
/** Upper windows of a timber house with their shutters open. */
function shutters(m: Maker, s: Side, y: number, h: number): void {
  const n = Math.max(1, Math.round(s.width / 3)), bay = s.width / n
  for (let i = 0; i < n; i++) {
    const x = i * bay, mid = x + bay / 2, half = Math.min(0.55, bay / 2 - 0.65)
    m.opening(s, x, x + bay, y, y + h, [mid - half, mid + half, y + 0.85, y + 2.25], 0.14, 2)
    for (const side of [-1, 1]) m.slab(s, mid + side * (half + 0.22) - 0.2, mid + side * (half + 0.22) + 0.2, y + 0.82, y + 2.28, 0.07, TEAK)
  }
  m.slab(s, 0, s.width, y - 0.08, y + 0.08, 0.1, TEAK)
}

/** The steep roof of an old timber house: a skirt, above it a gable whose boards end in a tail. */
function steepRoof(m: Maker, w: number, d: number, h: number): void {
  const { walls } = m, over = 0.75, a = w / 2 + 0.35, b = d / 2 + over, rise = Math.min(2.6, d * 0.3), skirt = 0.4
  const tile = (points: readonly [P3, P3, P3, P3], face: P3) => { walls.color = TILE; walls.quad(...points, face); walls.color = TEAK; walls.quad(...points, [-face[0], -face[1], -face[2]]) }
  const inset = d * 0.34
  for (const z of [1, -1]) {
    tile([[-a, h - 0.15, z * b], [a, h - 0.15, z * b], [a, h + skirt, z * inset], [-a, h + skirt, z * inset]], [0, 1, z * 0.5])
    tile([[-a, h + skirt - 0.05, z * (inset + 0.25)], [a, h + skirt - 0.05, z * (inset + 0.25)], [a, h + skirt + rise, 0], [-a, h + skirt + rise, 0]], [0, 0.7, z])
  }
  for (const x of [1, -1]) {
    walls.color = m.wall
    walls.tri([x * w / 2, h, -d / 2], [x * w / 2, h, d / 2], [x * w / 2, h + skirt + rise * 0.92, 0], [x, 0, 0])
    // Boards along the gable that end in a tail bent upwards.
    walls.color = TEAK
    for (const z of [1, -1]) {
      const path: P3[] = [[x * a, h + skirt + rise, 0], [x * a, h + skirt + rise * 0.45, z * inset * 0.55], [x * a, h + skirt - 0.05, z * (inset + 0.3)], [x * a, h + skirt + 0.25, z * (inset + 0.55)]]
      for (let i = 0; i + 1 < path.length; i++) for (const face of [1, -1]) walls.quad(path[i]!, path[i + 1]!, plus(path[i + 1]!, [UP, 0.16]), plus(path[i]!, [UP, 0.16]), [face, 0, 0])
    }
  }
  walls.color = m.wall
}
/** On the flat roof: tanks of steel, and on some a billboard. */
export function thaiRoof(m: Maker, front: Side, w: number, d: number, h: number): void {
  const r = m.pick(3, 0), { style } = m.def
  if (style === 'warehouse') { if (!m.visit) board(m, front, w / 2, Math.min(h - 0.2, 5.6), Math.min(6, w - 1), Math.min(6, w - 1) / 4, 0.12, wide(GARAGE)); return }
  for (let i = 0, n = 1 + Math.floor(r() * 3); i < n; i++) {
    const x = (r() - 0.5) * Math.max(0, w - 3), z = -r() * Math.max(0, d / 2 - 1.5)
    m.metal.column(x, z, h + 0.6, h + 2.2, 0.55, 10); m.metal.disc([x, h + 2.2, z], 0.55, unit([0.001, 1, 0]), 10)
    for (const leg of [-0.35, 0.35]) m.metal.box([x + leg, h + 0.3, z], 0.08, 0.6, 0.6)
  }
  if (m.def.sign === 'police' || w < 6 || r() > (style === 'office' ? 0.9 : 0.3)) return
  const width = Math.min(8, w - 1), height = width / 2, x = w / 2, y = h + 1.3 + height / 2, roof: Side = { ...front, origin: on(front, 0, 0, -0.8) }
  for (const leg of [x - width * 0.35, x + width * 0.35]) m.slab({ ...roof, origin: on(roof, 0, 0, -0.14) }, leg - 0.08, leg + 0.08, h, y, 0.14, DARK, m.metal)
  board(m, roof, x, y, width, height, 0.1, poster(Math.floor(r() * 8)))
}
