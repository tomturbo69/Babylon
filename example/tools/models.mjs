// All models of the game, built from code. Node names are what the scripts look for.
import { Shape, writeGlb } from './glb.mjs'

const S = () => new Shape()
const MATERIALS = {
  Paint: { color: '#c0392b', metallic: 0.35, roughness: 0.35, coat: 1 },
  Glass: { color: '#10161d', metallic: 0.6, roughness: 0.06 },
  Trim: { roughness: 0.6, metallic: 0.2 },
  Rubber: { color: '#15161a', roughness: 0.95 },
  Rim: { color: '#b9bec6', metallic: 0.9, roughness: 0.3 },
  HeadLight: { color: '#fff6dd', emissive: '#fff1cc', roughness: 0.2 },
  TailLight: { color: '#c1121f', emissive: '#a00812', roughness: 0.3 },
  SirenRed: { color: '#ff2030', emissive: '#ff1020' }, SirenBlue: { color: '#2060ff', emissive: '#1040ff' },
  TaxiSign: { color: '#ffd34d', emissive: '#d99a10' },
  Skin: { color: '#d9a06f', roughness: 0.7 }, Shirt: { color: '#3b82c4', roughness: 0.9 }, Pants: { color: '#2f3645', roughness: 0.9 },
  Hair: { color: '#2b1c12', roughness: 0.9 }, Shoes: { color: '#1b1b1e', roughness: 0.6 }, Gun: { roughness: 0.4, metallic: 0.6 },
  Solid: { roughness: 0.85 }, Metal: { roughness: 0.45, metallic: 0.6 }, Leaves: { roughness: 0.9 },
  Lamp: { color: '#ffdca0', emissive: '#ffb84d' },
  LightRed: { color: '#ff2a1a', emissive: '#ff2010' }, LightGreen: { color: '#1aff6a', emissive: '#10e050' },
}

function wheel(name, x, y, z, r, w) {
  const s = Math.sign(x)
  const rim = S().lathe([[r * 0.62, -w * 0.3], [r * 0.66, w * 0.42]], '#777c85', { sides: 12, axis: 'x' })
  for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; rim.bar([s * w * 0.46, 0, 0], [s * w * 0.46, Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62], r * 0.17, '#ffffff') }
  return { name, at: [x, y, z], mats: { Rubber: S().lathe([[r * 0.86, -w / 2], [r, -w * 0.36], [r, w * 0.36], [r * 0.86, w / 2]], '#ffffff', { sides: 16, axis: 'x' }), Rim: rim } }
}
/**
 * deck: [z, half width, bottom, top] from back to front. cab: glass house { z0, z1, base, z2, z3, top, w, wt }.
 */
function car({ deck, cab, wheels: [wx, zr, zf, r], front, rear, width, extra }) {
  const paint = S(), glass = S(), trim = S(), head = S(), tail = S()
  paint.loft(deck.map(([z, w, y0, y1]) => {
    const belt = y0 + (y1 - y0) * 0.62
    return [[w * 0.88, y0], [w, y0 + 0.14], [w, belt], [w * 0.95, y1 - 0.05], [w * 0.84, y1], [-w * 0.84, y1], [-w * 0.95, y1 - 0.05], [-w, belt], [-w, y0 + 0.14], [-w * 0.88, y0]].map(([x, y]) => [x, y, z])
  }), '#ffffff', { crease: 38 })
  const { z0, z1, base, z2, z3, top, w, wt } = cab
  const low = [[-w, base, z0], [w, base, z0], [w, base, z1], [-w, base, z1]], high = [[-wt, top, z2], [wt, top, z2], [wt, top, z3], [-wt, top, z3]]
  glass.hexa([...low, ...high], '#ffffff')
  paint.box([0, top + 0.015, (z2 + z3) / 2], [wt * 2 + 0.05, 0.06, z3 - z2 + 0.08], '#ffffff', { top: [0.92, 0.94] })
  for (let i = 0; i < 4; i++) paint.bar(low[i], high[i], 0.075, '#ffffff')
  for (const s of [-1, 1]) {
    const k = 0.48, m = (a, b) => a + (b - a) * k
    paint.bar([s * (w + 0.005), base, m(z0, z1)], [s * (wt + 0.005), top, m(z2, z3)], 0.085, '#ffffff')
    trim.box([s * (w + 0.17), base + 0.1, z1 - 0.32], [0.2, 0.13, 0.12], '#22252b')
    trim.box([s * (width / 2 - 0.02), 0.34, (zr + zf) / 2], [0.1, 0.12, zf - zr - r * 2.1], '#1a1c20')
    for (const z of [m(zr, zf) - 0.35, m(zr, zf) + 0.55]) trim.box([s * (width / 2 + 0.005), base - 0.14, z], [0.03, 0.035, 0.18], '#d5d8dd')
    // Dark discs read as wheel arches.
    for (const z of [zr, zf]) trim.lathe([[r * 1.2, s * (width / 2 - 0.3)], [r * 1.2, s * (width / 2 + 0.012)]], '#0b0c0e', { sides: 18, axis: 'x', at: [0, r + 0.03, z] })
    head.box([s * front.x, front.y, front.z], front.size, '#ffffff')
    tail.box([s * rear.x, rear.y, rear.z], rear.size, '#ffffff')
  }
  const zF = deck.at(-1)[0], zB = deck[0][0]
  trim.box([0, front.y - 0.05, zF + 0.01], [front.x * 1.35, 0.2, 0.06], '#111316')
  trim.box([0, 0.36, zF - 0.02], [width * 0.86, 0.2, 0.2], '#24272d').box([0, 0.38, zB + 0.02], [width * 0.88, 0.2, 0.2], '#24272d')
  trim.box([0, 0.58, zB - 0.02], [0.5, 0.13, 0.04], '#e8e8e0')
  trim.box([0, 0.3, (zr + zf) / 2], [width * 0.8, 0.16, zf - zr + 0.6], '#101114')
  extra?.({ paint, glass, trim, head, tail })
  return { paint, glass, trim, head, tail, wheels: [wheel('Wheel_FL', -wx, r, zf, r, 0.24), wheel('Wheel_FR', wx, r, zf, r, 0.24), wheel('Wheel_RL', -wx, r, zr, r, 0.26), wheel('Wheel_RR', wx, r, zr, r, 0.26)] }
}
const carNodes = (c, more = {}) => [{ name: 'Body', mats: { Paint: c.paint, Glass: c.glass, Trim: c.trim, HeadLight: c.head, TailLight: c.tail, ...more } }, ...c.wheels]

const sedan = extra => car({
  width: 1.86, wheels: [0.83, -1.38, 1.4, 0.34], extra,
  deck: [[-2.3, 0.8, 0.34, 0.86], [-2.15, 0.88, 0.26, 0.98], [-1.2, 0.93, 0.24, 1.01], [0, 0.93, 0.24, 0.98], [1.05, 0.92, 0.24, 0.94], [2.0, 0.87, 0.26, 0.82], [2.28, 0.76, 0.34, 0.68]],
  cab: { z0: -1.75, z1: 1.0, base: 0.95, z2: -1.12, z3: 0.22, top: 1.43, w: 0.83, wt: 0.64 },
  front: { x: 0.6, y: 0.66, z: 2.24, size: [0.36, 0.13, 0.12] }, rear: { x: 0.62, y: 0.8, z: -2.26, size: [0.36, 0.13, 0.1] },
})
const sports = () => car({
  width: 1.94, wheels: [0.86, -1.3, 1.36, 0.35],
  deck: [[-2.2, 0.84, 0.36, 0.84], [-2.02, 0.93, 0.24, 0.95], [-1.1, 0.97, 0.2, 0.96], [0, 0.95, 0.2, 0.84], [1.1, 0.95, 0.2, 0.8], [1.95, 0.89, 0.2, 0.64], [2.28, 0.74, 0.28, 0.5]],
  cab: { z0: -1.55, z1: 0.95, base: 0.82, z2: -0.72, z3: 0.05, top: 1.17, w: 0.82, wt: 0.58 },
  front: { x: 0.62, y: 0.56, z: 2.14, size: [0.34, 0.08, 0.26] }, rear: { x: 0.55, y: 0.78, z: -2.17, size: [0.5, 0.07, 0.1] },
  extra: ({ paint, trim }) => {
    paint.box([0, 1.16, -2.0], [1.75, 0.05, 0.36], '#ffffff')
    for (const s of [-1, 1]) trim.box([s * 0.6, 1.04, -1.98], [0.06, 0.22, 0.2], '#15171a').lathe([[0.06, -2.3], [0.06, -2.15]], '#c8ccd2', { axis: 'z', sides: 8, at: [s * 0.45, 0.34, 0] })
    trim.box([0, 0.88, 1.2], [0.5, 0.04, 0.4], '#15171a')
  },
})
const suv = () => car({
  width: 2.0, wheels: [0.88, -1.42, 1.45, 0.41],
  deck: [[-2.35, 0.9, 0.44, 1.12], [-2.2, 0.98, 0.36, 1.2], [-1, 1.0, 0.34, 1.2], [0.4, 1.0, 0.34, 1.18], [1.2, 0.98, 0.34, 1.14], [2.05, 0.95, 0.36, 1.08], [2.35, 0.86, 0.44, 0.92]],
  cab: { z0: -2.2, z1: 1.05, base: 1.16, z2: -2.02, z3: 0.42, top: 1.78, w: 0.9, wt: 0.76 },
  front: { x: 0.68, y: 0.88, z: 2.29, size: [0.36, 0.17, 0.14] }, rear: { x: 0.8, y: 1.0, z: -2.31, size: [0.2, 0.34, 0.1] },
  extra: ({ trim }) => { for (const s of [-1, 1]) trim.bar([s * 0.66, 1.87, -1.9], [s * 0.66, 1.87, 0.2], 0.05, '#9da2ab') },
})
const pickup = () => car({
  width: 2.0, wheels: [0.88, -1.6, 1.6, 0.42],
  deck: [[-2.7, 0.94, 0.46, 0.84], [-2.6, 0.98, 0.4, 0.88], [-0.7, 0.99, 0.38, 0.88], [-0.62, 0.99, 0.38, 1.16], [1.2, 0.98, 0.38, 1.14], [2.2, 0.95, 0.4, 1.08], [2.5, 0.86, 0.46, 0.92]],
  cab: { z0: -0.62, z1: 1.25, base: 1.12, z2: -0.5, z3: 0.55, top: 1.75, w: 0.89, wt: 0.74 },
  front: { x: 0.68, y: 0.9, z: 2.44, size: [0.36, 0.18, 0.14] }, rear: { x: 0.88, y: 0.92, z: -2.67, size: [0.14, 0.3, 0.1] },
  extra: ({ paint, trim }) => {
    for (const s of [-1, 1]) paint.box([s * 0.94, 1.02, -1.66], [0.1, 0.32, 2.05], '#ffffff')
    paint.box([0, 1.02, -2.64], [1.8, 0.32, 0.1], '#ffffff'); trim.box([0, 0.9, -1.66], [1.76, 0.04, 1.95], '#1b1d21')
  },
})
const van = () => car({
  width: 2.04, wheels: [0.9, -1.6, 1.65, 0.38],
  deck: [[-2.6, 0.98, 0.42, 1.98], [-2.5, 1.02, 0.34, 2.1], [0.55, 1.02, 0.32, 2.1], [0.7, 1.02, 0.32, 1.2], [1.9, 0.98, 0.32, 1.12], [2.42, 0.88, 0.4, 0.86]],
  cab: { z0: 0.5, z1: 1.75, base: 1.14, z2: 0.45, z3: 0.95, top: 1.98, w: 0.93, wt: 0.84 },
  front: { x: 0.7, y: 0.8, z: 2.36, size: [0.32, 0.2, 0.16] }, rear: { x: 0.9, y: 1.1, z: -2.58, size: [0.14, 0.44, 0.08] },
})

function human() {
  const part = (name, at, mats, children = [], pitch) => ({ name, at, mats, children, pitch })
  const limb = (r0, r1, len, o = {}) => S().lathe([[r0 * 0.6, 0.05], [r0, 0], [(r0 + r1) / 2 * 1.04, -len * 0.45], [r1, -len], [r1 * 0.6, -len - 0.03]], '#ffffff', { sides: 8, ...o })
  const arm = (side, x, extra = []) => part(`UpperArm${side}`, [x, 0.47, 0], { Shirt: limb(0.066, 0.052, 0.27) }, [
    part(`Forearm${side}`, [0, -0.28, 0], { Skin: limb(0.047, 0.036, 0.23).ball([0, -0.29, 0.005], 0.052, '#ffffff', { sides: 7, rows: 4, squash: [0.75, 1.2, 1] }) }, extra)])
  const leg = (side, x) => part(`Thigh${side}`, [x, 0, 0], { Pants: limb(0.092, 0.068, 0.42) }, [
    part(`Shin${side}`, [0, -0.44, 0], { Pants: limb(0.066, 0.05, 0.4), Shoes: S().box([0, -0.455, 0.05], [0.105, 0.09, 0.28], '#ffffff', { top: [0.8, 0.72], shift: [0, -0.03] }) })])
  const dark = '#2a2d33', steel = '#80868f'
  const guns = {
    pistol: S().box([0, 0.045, 0.07], [0.034, 0.05, 0.21], steel).box([0, -0.03, -0.005], [0.03, 0.11, 0.05], dark, { rot: undefined }),
    smg: S().box([0, 0.04, 0.09], [0.05, 0.085, 0.3], dark).lathe([[0.013, 0.24], [0.013, 0.34]], steel, { axis: 'z', sides: 6, at: [0, 0.05, 0] }).box([0, -0.05, 0], [0.034, 0.12, 0.05], dark).box([0, -0.07, 0.12], [0.03, 0.18, 0.045], steel).bar([0, 0.05, -0.06], [0, 0.03, -0.28], 0.022, steel),
    shotgun: S().lathe([[0.016, 0.05], [0.016, 0.7]], steel, { axis: 'z', sides: 6, at: [0, 0.06, 0] }).lathe([[0.02, 0.2], [0.024, 0.45]], '#6b4423', { axis: 'z', sides: 6, at: [0, 0.028, 0] }).box([0, 0.04, 0.06], [0.045, 0.075, 0.24], dark).box([0, -0.005, -0.18], [0.04, 0.1, 0.28], '#6b4423', { top: [1, 0.9] }),
    rifle: S().box([0, 0.045, 0.1], [0.045, 0.08, 0.42], dark).lathe([[0.012, 0.3], [0.012, 0.66]], steel, { axis: 'z', sides: 6, at: [0, 0.055, 0] }).box([0, -0.055, 0], [0.032, 0.12, 0.05], dark).box([0, -0.07, 0.15], [0.03, 0.19, 0.07], steel).box([0, 0.02, -0.22], [0.035, 0.1, 0.24], dark).box([0, 0.11, 0.08], [0.02, 0.04, 0.16], dark),
    launcher: S().lathe([[0.075, -0.5], [0.05, -0.38], [0.05, 0.55], [0.068, 0.62]], '#4b5a3a', { axis: 'z', sides: 9, at: [0, 0.1, 0] }).lathe([[0.02, 0.86], [0.062, 0.72], [0.05, 0.6]], '#b5432a', { axis: 'z', sides: 8, at: [0, 0.1, 0] }).box([0, -0.02, 0], [0.034, 0.13, 0.05], dark),
  }
  const gunNodes = Object.entries(guns).map(([k, g]) => part(`Gun_${k}`, [0, -0.29, 0.02], { Gun: g }, [], 90))
  const torso = S().loft([[0.125, 0.09, 0], [0.135, 0.1, 0.12], [0.175, 0.115, 0.34], [0.185, 0.105, 0.46], [0.11, 0.07, 0.53]].map(([w, d, y]) => Array.from({ length: 12 }, (_, i) => { const a = (i + 0.5) / 12 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); return [Math.sign(c) * Math.abs(c) ** 0.75 * w, y, Math.sign(s) * Math.abs(s) ** 0.75 * d] })), '#ffffff', { crease: 60 })
  const head = S().lathe([[0.05, -0.1], [0.052, 0]], '#ffffff', { sides: 8 }).ball([0, 0.09, 0.005], 0.115, '#ffffff', { sides: 10, rows: 7, squash: [0.85, 1.13, 0.97] }).box([0, 0.075, 0.118], [0.028, 0.05, 0.035], '#ffffff', { top: [0.6, 0.3] })
  const eyes = S().box([-0.036, 0.105, 0.104], [0.026, 0.014, 0.014], '#101010').box([0.036, 0.105, 0.104], [0.026, 0.014, 0.014], '#101010')
  const hair = S().ball([0, 0.135, -0.018], 0.118, '#ffffff', { sides: 10, rows: 6, squash: [0.92, 0.86, 1] })
  const cap = S().lathe([[0.108, 0.13], [0.135, 0.2], [0.125, 0.235], [0.03, 0.245]], '#1c2740', { sides: 12 }).box([0, 0.135, 0.12], [0.17, 0.015, 0.1], '#0c0d10').box([0, 0.185, 0.128], [0.04, 0.045, 0.02], '#e6b93c')
  return [part('Rig', [0, 0, 0], {}, [part('Hips', [0, 0.94, 0], { Pants: S().lathe([[0.1, -0.07], [0.142, -0.02], [0.136, 0.06]], '#ffffff', { sides: 10, squash: [1, 0.76] }) }, [
    part('Torso', [0, 0.05, 0], { Shirt: torso }, [part('Head', [0, 0.6, 0], { Skin: head, Shoes: eyes }, [part('HairTop', [0, 0, 0], { Hair: hair }), part('Cap', [0, 0, 0], { Solid: cap })]), arm('L', -0.225), arm('R', 0.225, gunNodes)]),
    leg('L', -0.085), leg('R', 0.085)])])]
}

const leafBlob = (s, at, r, c) => s.ball(at, r, c, { sides: 8, rows: 5, crease: 30, squash: [1, 0.8, 1] })
const props = {
  tree: [{ name: 'Tree', mats: { Solid: S().lathe([[0.2, 0], [0.13, 1.2], [0.11, 2.6]], '#6b4a2f', { sides: 7 }).bar([0, 2, 0], [0.7, 3, 0.2], 0.1, '#6b4a2f').bar([0, 2.1, 0], [-0.6, 3.1, -0.3], 0.1, '#6b4a2f'),
    Leaves: leafBlob(leafBlob(leafBlob(leafBlob(S(), [0, 4.1, 0], 1.5, '#4d8a35'), [0.95, 3.4, 0.35], 1.05, '#3f7a2c'), [-0.85, 3.5, -0.45], 1.1, '#5a9a3d'), [0.1, 3.3, -0.9], 0.95, '#447f30') } }],
  palm: (() => {
    const trunk = S(), leaves = S()
    let p = [0, 0, 0]
    for (let i = 0; i < 7; i++) { const q = [0.035 * (i + 1) ** 1.6, (i + 1) * 1.05, 0]; trunk.loft([p, q].map((c, k) => Array.from({ length: 7 }, (_, j) => { const a = j / 7 * Math.PI * 2, r = (k ? 0.13 : 0.17) - i * 0.006; return [c[0] + Math.cos(a) * r, c[1], c[2] + Math.sin(a) * r] })), i % 2 ? '#8d6f4c' : '#7b5f40'); p = q }
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * Math.PI * 2, dir = [Math.cos(a), Math.sin(a)], side = [-dir[1], dir[0]], c = i % 2 ? '#4f9438' : '#3d7f2e'
      const spine = [[0.05, 0, 0.12], [0.9, 0.42, 0.42], [1.9, 0.28, 0.4], [2.8, -0.55, 0.06]].map(([d, h, w]) => ({ c: [p[0] + dir[0] * d, p[1] + h, p[2] + dir[1] * d], w }))
      leaves.loft(spine.map(({ c, w }) => [[c[0] - side[0] * w, c[1] - 0.12 * w, c[2] - side[1] * w], [c[0], c[1] + 0.05, c[2]], [c[0] + side[0] * w, c[1] - 0.12 * w, c[2] + side[1] * w], [c[0], c[1] - 0.02, c[2]]]), c)
    }
    leaves.ball([p[0], p[1] - 0.1, p[2]], 0.22, '#7a5a2c', { sides: 6, rows: 4 })
    return [{ name: 'Palm', mats: { Solid: trunk, Leaves: leaves } }]
  })(),
  lamp: [{ name: 'LampPost', mats: { Metal: S().lathe([[0.14, 0], [0.13, 0.5], [0.07, 0.6], [0.055, 6.2]], '#4a5058', { sides: 8 }).bar([0, 6.15, 0], [0, 6.4, 2.1], 0.09, '#4a5058').box([0, 6.42, 2.2], [0.3, 0.12, 0.75], '#4a5058'), Lamp: S().box([0, 6.34, 2.22], [0.24, 0.06, 0.6], '#ffffff') } }],
  signal: [{ name: 'Signal', mats: { Metal: S().lathe([[0.13, 0], [0.12, 0.4], [0.07, 0.5], [0.06, 5.4]], '#3b4047', { sides: 8 }).bar([0, 5.3, 0], [-4.4, 5.5, 0], 0.09, '#3b4047').box([-4.2, 5.1, 0], [0.36, 0.85, 0.26], '#1c1f23').box([0, 3.0, -0.1], [0.3, 0.75, 0.24], '#1c1f23') } },
    { name: 'Red', mats: { LightRed: S().ball([-4.2, 5.33, -0.13], 0.11, '#ffffff', { sides: 8, rows: 4 }).ball([0, 3.2, -0.22], 0.09, '#ffffff', { sides: 8, rows: 4 }) } },
    { name: 'Green', mats: { LightGreen: S().ball([-4.2, 4.87, -0.13], 0.11, '#ffffff', { sides: 8, rows: 4 }).ball([0, 2.8, -0.22], 0.09, '#ffffff', { sides: 8, rows: 4 }) } }],
  hydrant: [{ name: 'Hydrant', mats: { Solid: S().lathe([[0.17, 0], [0.17, 0.06], [0.12, 0.07], [0.12, 0.55], [0.15, 0.57], [0.1, 0.7], [0.03, 0.78]], '#c8321f', { sides: 10 }).lathe([[0.06, -0.2], [0.06, 0.2]], '#d8d8d0', { sides: 8, axis: 'x', at: [0, 0.42, 0] }) } }],
  bench: [{ name: 'Bench', mats: { Solid: S().box([0, 0.46, 0.05], [1.8, 0.06, 0.45], '#8a5a33').box([0, 0.8, -0.2], [1.8, 0.35, 0.05], '#8a5a33').box([-0.7, 0.22, 0], [0.08, 0.45, 0.45], '#30343a').box([0.7, 0.22, 0], [0.08, 0.45, 0.45], '#30343a') } }],
  bin: [{ name: 'Bin', mats: { Solid: S().lathe([[0.25, 0], [0.29, 0.8], [0.31, 0.82], [0.31, 0.9], [0.12, 1.02]], '#2f5d46', { sides: 10 }) } }],
  house: [{ name: 'House', mats: {
    Solid: (() => {
      const s = S().box([0, 1.6, 0], [10, 3.2, 8], '#ffffff', {}).loft([-5, 5].map(x => [[x, 3.2, -4], [x, 3.2, 4], [x, 5.4, 0]]), '#f2efe6', { crease: 1 })
      s.box([0, 1.1, 4.02], [1.1, 2.2, 0.1], '#7b3f24').box([0, 0.12, 4.9], [3, 0.24, 1.8], '#b7b2a8').box([3.2, 5.1, -1.6], [0.8, 1.9, 0.8], '#8d4a35')
      for (const x of [-3.2, 3.2]) s.box([x, 1.75, 4.02], [1.9, 1.5, 0.1], '#fafafa')
      return s
    })(),
    Trim: S().loft([-5.4, 5.4].map(x => [[x, 3.05, 4.5], [x, 5.55, 0], [x, 5.72, 0], [x, 3.22, 4.62]]), '#7a3b2c', { crease: 1 }).loft([-5.4, 5.4].map(x => [[x, 3.05, -4.5], [x, 5.55, 0], [x, 5.72, 0], [x, 3.22, -4.62]]), '#7a3b2c', { crease: 1 }),
    Glass: S().box([-3.2, 1.75, 4.06], [1.6, 1.2, 0.08], '#ffffff').box([3.2, 1.75, 4.06], [1.6, 1.2, 0.08], '#ffffff').box([-5.02, 1.75, 0], [0.08, 1.2, 2.2], '#ffffff').box([5.02, 1.75, 0], [0.08, 1.2, 2.2], '#ffffff') } }],
  crane: [{ name: 'Crane', mats: { Metal: (() => {
    const s = S(), c = '#e0862a'
    for (const x of [-5, 5]) for (const z of [-4, 4]) s.bar([x, 0, z], [x * 0.8, 20, z * 0.8], 0.8, c)
    for (const y of [7, 14, 20]) for (const z of [-3.5, 3.5]) s.bar([-4.6, y, z], [4.6, y, z], 0.5, c)
    return s.box([0, 21, 0], [9, 2, 8], c).bar([0, 22.6, -14], [0, 22.6, 26], 1.2, c).box([0, 24, -11], [4, 3, 5], '#50545b').bar([0, 30, 0], [0, 23, 22], 0.25, '#50545b').bar([0, 30, 0], [0, 23, -12], 0.25, '#50545b').bar([0, 22, 0], [0, 30, 0], 0.8, c).box([2.4, 20.5, 5], [2.4, 2.6, 2.6], '#2b3038').bar([0, 22, 19], [0, 12, 19], 0.12, '#222')
  })() } }],
  helicopter: [{ name: 'Body', mats: {
    Paint: S().ball([0, 1.5, 0.3], 1.25, '#ffffff', { sides: 12, rows: 8, squash: [0.85, 0.85, 1.45] }).loft([[-1.2, 0.42, 1.7], [-3.6, 0.2, 1.85], [-5.2, 0.12, 2.0]].map(([z, r, y]) => Array.from({ length: 8 }, (_, i) => { const a = i / 8 * Math.PI * 2; return [Math.cos(a) * r, y + Math.sin(a) * r, z] })), '#ffffff').box([0, 2.5, -5.1], [0.1, 1.2, 0.7], '#ffffff', { top: [1, 0.6], shift: [0, -0.3] }).box([0, 1.95, -4.4], [1.7, 0.07, 0.4], '#ffffff'),
    Glass: S().ball([0, 1.62, 1.02], 0.98, '#ffffff', { sides: 12, rows: 8, squash: [0.92, 0.82, 1.18] }),
    Trim: S().bar([-0.95, 0.12, -1.3], [-0.95, 0.12, 1.9], 0.1, '#22252a').bar([0.95, 0.12, -1.3], [0.95, 0.12, 1.9], 0.1, '#22252a').bar([-0.95, 0.12, 0.9], [-0.5, 0.75, 0.7], 0.07, '#22252a').bar([0.95, 0.12, 0.9], [0.5, 0.75, 0.7], 0.07, '#22252a').bar([-0.95, 0.12, -0.7], [-0.5, 0.75, -0.5], 0.07, '#22252a').bar([0.95, 0.12, -0.7], [0.5, 0.75, -0.5], 0.07, '#22252a').lathe([[0.16, 2.4], [0.1, 2.95]], '#22252a', { sides: 8 }),
    HeadLight: S().ball([0, 0.55, 1.4], 0.16, '#ffffff', { sides: 8, rows: 5 }) } },
    { name: 'Rotor', at: [0, 2.95, 0], mats: { Trim: S().box([0, 0, 0], [9.4, 0.04, 0.3], '#22252a').box([0, 0, 0], [0.3, 0.04, 9.4], '#22252a') } },
    { name: 'TailRotor', at: [0.16, 2.35, -5.1], mats: { Trim: S().box([0, 0, 0], [0.04, 1.7, 0.14], '#22252a').box([0, 0, 0], [0.04, 0.14, 1.7], '#22252a') } }],
}

export function writeModels(dir) {
  const out = (name, nodes) => writeGlb(`${dir}/${name}.glb`, nodes, MATERIALS)
  out('Sedan', carNodes(sedan()))
  out('Taxi', carNodes(sedan(), { TaxiSign: S().box([0, 1.56, -0.45], [0.55, 0.17, 0.2], '#ffffff', { top: [0.9, 0.7] }) }))
  out('Police', [...carNodes(sedan(({ trim, paint }) => {
    trim.box([0, 1.5, -0.45], [1.1, 0.05, 0.26], '#15171a').box([0, 0.55, 2.4], [1.0, 0.5, 0.08], '#15171a')
    for (const s of [-1, 1]) paint.box([s * 0.925, 0.7, -0.05], [0.03, 0.44, 1.7], '#f2f4f7')
  })), { name: 'SirenL', mats: { SirenRed: S().box([-0.3, 1.59, -0.45], [0.46, 0.14, 0.24], '#ffffff', { top: [0.9, 0.7] }) } }, { name: 'SirenR', mats: { SirenBlue: S().box([0.3, 1.59, -0.45], [0.46, 0.14, 0.24], '#ffffff', { top: [0.9, 0.7] }) } }])
  out('Sports', carNodes(sports())); out('Suv', carNodes(suv())); out('Pickup', carNodes(pickup())); out('Van', carNodes(van()))
  out('Human', human())
  for (const [name, nodes] of Object.entries(props)) out(name[0].toUpperCase() + name.slice(1), nodes)
}
