/** Materials that come with the engine, named `builtin:<name>`, with textures that are computed instead of loaded. */
import type { MaterialDef } from './types'

type Channel = 'albedo' | 'normal' | 'orm'
/** What a surface is like at one point: colour 0..1 (sRGB), height in arbitrary units, roughness, occlusion. */
interface Sample { r: number; g: number; b: number; h: number; rough: number; ao: number }
const SIZE = 512

const hash = (x: number, y: number, seed: number): number => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
/** Smooth noise that repeats after `period` cells. u and v run from 0 to 1. */
function noise(u: number, v: number, period: number, seed: number): number {
  const x = u * period, y = v * period, i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b)
  const at = (p: number, q: number) => hash(((p % period) + period) % period, ((q % period) + period) % period, seed)
  const top = at(i, j) + (at(i + 1, j) - at(i, j)) * s, low = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * s
  return top + (low - top) * t
}
const cloud = (u: number, v: number, period: number, seed: number, octaves = 4): number => { let n = 0, k = 0.5, sum = 0; for (let o = 0; o < octaves; o++) { n += noise(u, v, period << o, seed + o) * k; sum += k; k /= 2 } return n / sum }
/** Distance to the nearest of scattered points, 0..1: gravel, chips. */
function pebbles(u: number, v: number, period: number, seed: number): { d: number; id: number } {
  const x = u * period, y = v * period, i = Math.floor(x), j = Math.floor(y)
  let d = 9, id = 0
  for (let q = j - 1; q <= j + 1; q++) for (let p = i - 1; p <= i + 1; p++) {
    const a = ((p % period) + period) % period, b = ((q % period) + period) % period, dx = p + hash(a, b, seed) - x, dy = q + hash(a, b, seed + 1) - y, e = dx * dx + dy * dy
    if (e < d) { d = e; id = hash(a, b, seed + 2) }
  }
  return { d: Math.sqrt(d), id }
}
/** Distance from the nearest line of a grid with `n` cells, as a share of a cell. */
const joint = (t: number, n: number): number => { const f = (t * n) % 1; return Math.min(f, 1 - f) }
const step = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

const SURFACES: Record<string, (u: number, v: number) => Sample> = {
  asphalt(u, v) {
    const stone = pebbles(u, v, 170, 3), worn = cloud(u, v, 4, 11), bump = 1 - Math.min(1, stone.d * 1.35), c = 0.33 + (stone.id - 0.4) * 0.16 * bump + (worn - 0.5) * 0.07
    return { r: c * 1.02, g: c, b: c * 0.97, h: bump * 1.1 + worn * 0.3, rough: 0.84 + stone.id * 0.12 - worn * 0.06, ao: 0.72 + bump * 0.28 }
  },
  sidewalk(u, v) {
    // Slabs of 2 m that are cast in place: broad joints and brushed concrete.
    const gap = Math.min(joint(u, 2), joint(v, 2)) * 2, edge = step(0.006, 0.022, gap), slab = hash(Math.floor(u * 2), Math.floor(v * 2), 5), stain = cloud(u, v, 5, 21), grain = noise(u, v, 256, 31)
    const c = (0.6 + (slab - 0.5) * 0.05 + (stain - 0.5) * 0.2 + (grain - 0.5) * 0.07) * (0.5 + edge * 0.5)
    return { r: c * 1.02, g: c * 0.99, b: c * 0.93, h: edge * 3 + grain * 0.35, rough: 0.86 + grain * 0.1, ao: 0.6 + edge * 0.4 }
  },
  concrete(u, v) {
    // Boards of the formwork, bolt holes, and streaks that rain has left.
    const board = joint(v, 4), seam = step(0.004, 0.02, board), bolt = Math.hypot(joint(u + 0.125, 4) * 1 - 0.5, joint(v + 0.125, 4) - 0.5), hole = step(0.03, 0.05, bolt), streak = noise(u, 0.5, 40, 41) * cloud(u, v, 4, 42), stain = cloud(u, v, 6, 43), pore = pebbles(u, v, 60, 44), grain = noise(u, v, 256, 45)
    const pit = pore.id > 0.8 ? step(0.08, 0.16, pore.d) : 1, c = (0.62 + (stain - 0.5) * 0.18 - streak * 0.12 + (grain - 0.5) * 0.05) * (0.8 + seam * 0.2) * (0.55 + hole * 0.45) * (0.75 + pit * 0.25)
    return { r: c * 1.01, g: c * 0.99, b: c * 0.95, h: seam + hole * 2 + pit + grain * 0.25, rough: 0.84 + grain * 0.1, ao: 0.6 + 0.4 * Math.min(seam, hole, pit) }
  },
  paint(u, v) {
    // Road paint: cracked over the stones, thin where tyres run.
    const stone = pebbles(u, v, 170, 3), bump = 1 - Math.min(1, stone.d * 1.35), worn = step(0.55, 0.78, cloud(u, v, 9, 51) * 0.75 + stone.id * 0.3), c = 0.97 - worn * 0.42 - (1 - bump) * 0.05
    return { r: c, g: c, b: c, h: bump * 0.8, rough: 0.55 + worn * 0.35, ao: 1 }
  },
  stucco(u, v) {
    const grain = cloud(u, v, 64, 61, 3), stain = cloud(u, v, 3, 62), streak = noise(u, 0.5, 60, 63) * noise(u, v, 4, 64), c = 0.93 + (grain - 0.5) * 0.1 + (stain - 0.5) * 0.1 - streak * 0.08
    return { r: c, g: c * 0.99, b: c * 0.97, h: grain * 2.4, rough: 0.88 + grain * 0.1, ao: 0.85 + grain * 0.15 }
  },
  steel(u, v) {
    const brushed = noise(u, v, 256, 71), spot = cloud(u, v, 8, 72), c = 0.62 + (spot - 0.5) * 0.16 + (brushed - 0.5) * 0.05
    return { r: c, g: c * 1.01, b: c * 1.02, h: spot * 0.4, rough: 0.42 + spot * 0.25, ao: 1 }
  },
  windows(u, v) {
    // One pane per repeat of 4 x 4: curtains, blinds and dark rooms behind the glass.
    const i = Math.floor(u * 4), j = Math.floor(v * 4), k = hash(i, j, 81), fu = (u * 4) % 1, fv = (v * 4) % 1, blind = k > 0.45 ? step(0, 0.02, fv - (0.25 + hash(i, j, 82) * 0.75)) : 0, slat = 0.75 + 0.25 * Math.abs(Math.sin(fv * 60)), curtain = k < 0.28 ? step(0.62, 0.66, Math.abs(fu - 0.5) * 2) * (0.7 + 0.3 * Math.sin(fu * 70)) : 0
    const room = 0.13 + 0.12 * cloud(u, v, 8, 83), light = Math.max(blind * slat * 0.55, curtain * 0.5), c = room + light
    return { r: c * 1.02, g: c, b: c * (light ? 0.88 : 1.12), h: 0, rough: 0.06 + light * 0.1, ao: 1 }
  },
}

const cache = new Map<string, Uint8Array>()
/** RGBA pixels for `builtin:<surface>.<channel>`, or null if there is none. */
export function builtinPixels(path: string): { data: Uint8Array; size: number; gamma: boolean } | null {
  const [, name = '', channel = ''] = /^builtin:(\w+)\.(albedo|normal|orm|glow)$/.exec(path) ?? [], surface = SURFACES[name]
  if (!surface || (channel === 'glow' && name !== 'windows')) return null
  if (!cache.has(path)) compute(name, surface)
  return { data: cache.get(path)!, size: SIZE, gamma: channel === 'albedo' || channel === 'glow' }
}
function compute(name: string, surface: (u: number, v: number) => Sample): void {
  const n = SIZE, albedo = new Uint8Array(n * n * 4), normal = new Uint8Array(n * n * 4), orm = new Uint8Array(n * n * 4), height = new Float32Array(n * n)
  const byte = (x: number) => Math.min(255, Math.max(0, Math.round(x * 255)))
  for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) {
    const s = surface(x / n, y / n), o = i * 4
    albedo[o] = byte(s.r); albedo[o + 1] = byte(s.g); albedo[o + 2] = byte(s.b); albedo[o + 3] = 255
    orm[o] = byte(s.ao); orm[o + 1] = byte(s.rough); orm[o + 2] = name === 'steel' ? 255 : 0; orm[o + 3] = 255
    height[i] = s.h
  }
  for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) {
    const dx = height[y * n + ((x + n - 1) % n)]! - height[y * n + ((x + 1) % n)]!, dy = height[((y + n - 1) % n) * n + x]! - height[((y + 1) % n) * n + x]!, l = Math.hypot(dx, dy, 1.6), o = i * 4
    normal[o] = byte(dx / l / 2 + 0.5); normal[o + 1] = byte(dy / l / 2 + 0.5); normal[o + 2] = byte(1.6 / l / 2 + 0.5); normal[o + 3] = 255
  }
  const all: [Channel, Uint8Array][] = [['albedo', albedo], ['normal', normal], ['orm', orm]]
  for (const [channel, data] of all) cache.set(`builtin:${name}.${channel}`, data)
  if (name === 'windows') cache.set('builtin:windows.glow', litRooms(albedo))
}
/** The panes behind which a light burns at night: a bit under half of them, warm or white. */
function litRooms(albedo: Uint8Array): Uint8Array {
  const n = SIZE, out = new Uint8Array(n * n * 4)
  for (let y = 0, o = 0; y < n; y++) for (let x = 0; x < n; x++, o += 4) {
    const i = Math.floor((x * 4) / n), j = Math.floor((y * 4) / n), on = hash(i, j, 90) < 0.42, white = hash(i, j, 91) < 0.3, bright = on ? 0.55 + hash(i, j, 92) * 0.45 : 0
    // What hangs in the window keeps its shape against the light.
    const k = Math.min(1, 0.45 + albedo[o]! / 255) * bright * 255
    out[o] = k; out[o + 1] = k * (white ? 0.97 : 0.72); out[o + 2] = k * (white ? 0.92 : 0.38); out[o + 3] = 255
  }
  return out
}

const textured = (name: string, more: Partial<MaterialDef> = {}): Partial<MaterialDef> => ({ color: '#ffffff', metallic: 1, roughness: 1, albedoTexture: `builtin:${name}.albedo`, normalTexture: `builtin:${name}.normal`, ormTexture: `builtin:${name}.orm`, ...more })
const lamp = (color: string): Partial<MaterialDef> => ({ color, emissive: color, emissiveIntensity: 5, metallic: 0, roughness: 0.4 })
/** Everything that can be named as `builtin:<name>` where a material is expected. */
export const BUILTIN_MATERIALS: Record<string, Partial<MaterialDef>> = {
  asphalt: textured('asphalt'), sidewalk: textured('sidewalk'), concrete: textured('concrete'), marking: textured('paint'), stucco: textured('stucco'),
  weathering: { albedoTexture: 'builtin:weathering.atlas', metallic: 0, roughness: 1 },
  metal: textured('steel'),
  // Lit boxes: they glow a little by day.
  thaisigns: { albedoTexture: 'builtin:thai.signs', emissiveTexture: 'builtin:thai.signs', emissive: '#ffffff', emissiveIntensity: 0.3, metallic: 0, roughness: 0.4 },
  windows: { color: '#ffffff', metallic: 1, roughness: 1, albedoTexture: 'builtin:windows.albedo', ormTexture: 'builtin:windows.orm', clearCoat: 1, clearCoatRoughness: 0.03, emissive: '#000000', emissiveTexture: 'builtin:windows.glow' },
  // The glass of a street lamp. A script turns its `emissive` up at night.
  streetlamp: { color: '#e8e2cf', metallic: 0, roughness: 0.3, emissive: '#000000' },
  carpaint: { color: '#ffffff', metallic: 0.15, roughness: 0.42, clearCoat: 1, clearCoatRoughness: 0.04 },
  carglass: { color: '#0b0f12', metallic: 0, roughness: 0.05, clearCoat: 1, clearCoatRoughness: 0.02 },
  plain: { color: '#ffffff', metallic: 0, roughness: 0.5 },
  rubber: { color: '#121212', metallic: 0, roughness: 0.92 },
  chrome: { color: '#d4d6d8', metallic: 1, roughness: 0.16 },
  'lamp-red': lamp('#ff1c0a'), 'lamp-amber': lamp('#ff9a0a'), 'lamp-green': lamp('#12ff7a'), 'lamp-white': { ...lamp('#fff2d8'), emissiveIntensity: 1.2 },
}
export const builtinMaterial = (path: string): Partial<MaterialDef> | null => (path.startsWith('builtin:') ? BUILTIN_MATERIALS[path.slice(8)] ?? null : null)
