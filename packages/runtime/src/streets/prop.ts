/** Street furniture: lamps, bins, heaps of rubbish bags, benches and planters. Each stands on y = 0 and looks along +Z. */
import type { PropKind } from '../types'
import { rgb, type Rgb } from './facade'
import { type P3, plus, Shape, unit } from './shape'

export const PROP_KINDS: PropKind[] = ['lamp', 'bin', 'bags', 'bench', 'planter']
/** Height of a lamp's glass, and how far it reaches over the road. */
export const LAMP_HEIGHT = 6, LAMP_REACH = 1.3
/** Each kind comes in this many looks. */
export const PROP_VARIANTS = 3

export interface PropShapes { paint: Shape; metal: Shape; glow: Shape }

const UP: P3 = [0, 1, 0]
const BINS = ['#1f6f4a', '#2a5f9a', '#d8a21f'].map(rgb), BAGS = ['#17181a', '#22324a', '#1c1c1e', '#d8d4c8'].map(rgb), LEAVES = ['#2f6b33', '#4d7f2f', '#356a4a'].map(rgb)
const DARK = rgb('#232323'), WOOD = rgb('#8a5a32'), STONE = rgb('#a9a49a'), POT = rgb('#a4522f'), CARD = rgb('#a57c4b'), SOIL = rgb('#3a2a1c'), FLOWER = rgb('#c9356a')

const random = (seed: number) => { let a = (seed * 2654435761) >>> 0 || 1; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }

function box(s: Shape, color: Rgb, at: P3, width: number, height: number, depth: number, ahead: P3 = [0, 0, 1]): void { s.color = color; s.box(at, width, height, depth, ahead) }
/** An uneven ball, flat at the bottom: a full bag, or a bush. */
function lump(s: Shape, color: Rgb, [cx, cy, cz]: P3, radius: number, tall: number, r: () => number, rough = 0.28): void {
  const around = 8, up = 5
  const rings = Array.from({ length: up + 1 }, (_, j) => {
    const a = -Math.PI / 2 + (j / up) * Math.PI
    return Array.from({ length: around }, (_, i): P3 => {
      const b = (i / around) * Math.PI * 2, k = j === 0 || j === up ? 1 : 1 - rough / 2 + r() * rough
      return [cx + Math.cos(a) * Math.cos(b) * radius * k, cy + Math.max(-0.6, Math.sin(a)) * radius * tall * k, cz + Math.cos(a) * Math.sin(b) * radius * k]
    })
  })
  s.color = color
  for (let j = 0; j < up; j++) for (let i = 0; i < around; i++) {
    const a = rings[j]![i]!, b = rings[j]![(i + 1) % around]!, c = rings[j + 1]![(i + 1) % around]!, d = rings[j + 1]![i]!
    s.quad(a, b, c, d, unit([(a[0] + b[0] + c[0] + d[0]) / 4 - cx, (a[1] + b[1] + c[1] + d[1]) / 4 - cy, (a[2] + b[2] + c[2] + d[2]) / 4 - cz]))
  }
}

export function buildProp(prop: PropKind, seed = 0): PropShapes {
  const paint = new Shape(), metal = new Shape(), glow = new Shape(), variant = Math.abs(Math.round(seed)) % PROP_VARIANTS, r = random(variant + 1)
  paint.color = DARK
  if (prop === 'lamp') {
    metal.column(0, 0, 0, 0.5, 0.16, 10); metal.disc([0, 0.5, 0], 0.16, unit([0.001, 1, 0]))
    metal.column(0, 0, 0.5, LAMP_HEIGHT + 0.12, 0.075, 10)
    metal.box([0, LAMP_HEIGHT + 0.12, LAMP_REACH / 2], 0.08, 0.08, LAMP_REACH)
    metal.box([0, LAMP_HEIGHT + 0.08, LAMP_REACH + 0.12], 0.3, 0.12, 0.55)
    glow.box([0, LAMP_HEIGHT - 0.01, LAMP_REACH + 0.14], 0.24, 0.07, 0.44)
  } else if (prop === 'bin') {
    const color = BINS[variant]!
    box(paint, color, [0, 0.55, 0], 0.55, 0.86, 0.55)
    box(paint, color.map(c => c * 0.6) as unknown as Rgb, [0, 1.02, 0.02], 0.62, 0.09, 0.64)
    box(paint, DARK, [0, 0.99, -0.33], 0.5, 0.05, 0.08)
    for (const x of [-0.24, 0.24]) box(paint, DARK, [x, 0.09, -0.24], 0.08, 0.18, 0.18)
  } else if (prop === 'bags') {
    const n = 3 + variant
    for (let i = 0; i < n; i++) {
      const radius = 0.2 + r() * 0.1, x = (r() - 0.5) * 0.85, z = (r() - 0.5) * 0.3, y = i >= 3 ? 0.42 : radius * 0.5, color = BAGS[Math.floor(r() * BAGS.length)]!
      lump(paint, color, [x, y, z], radius, 0.95, r)
      box(paint, color, [x, y + radius * 0.98, z], 0.07, 0.1, 0.07, unit([r() - 0.5, 0, r() - 0.5]))
    }
    box(paint, CARD, [0.55, 0.13, 0.05], 0.36, 0.26, 0.3, unit([r() - 0.5, 0, 1]))
  } else if (prop === 'bench') {
    for (const z of [-0.14, 0.02, 0.18]) box(paint, WOOD, [0, 0.46, z], 1.6, 0.045, 0.13)
    for (const y of [0.68, 0.85]) box(paint, WOOD, [0, y, -0.27], 1.6, 0.12, 0.045)
    for (const x of [-0.68, 0.68]) {
      for (const z of [-0.2, 0.2]) metal.box([x, 0.22, z], 0.06, 0.44, 0.06)
      metal.box([x, 0.66, -0.28], 0.06, 0.52, 0.05)
    }
  } else {
    const pot = variant === 0 ? STONE : variant === 1 ? POT : DARK
    box(paint, pot, [0, 0.25, 0], 0.62, 0.5, 0.62)
    box(paint, SOIL, [0, 0.505, 0], 0.54, 0.02, 0.54)
    const leaves = LEAVES[variant]!
    lump(paint, leaves, [0, 0.8, 0], 0.34, 1.1, r, 0.55)
    lump(paint, leaves, plus([0, 1.1, 0], [UP, 0], [[1, 0, 0], (r() - 0.5) * 0.2]), 0.22, 1, r, 0.6)
    if (variant === 1) for (let i = 0; i < 9; i++) { const a = r() * Math.PI * 2; box(paint, FLOWER, [Math.cos(a) * 0.3, 0.75 + r() * 0.35, Math.sin(a) * 0.3], 0.07, 0.07, 0.07) }
  }
  return { paint, metal, glow }
}
