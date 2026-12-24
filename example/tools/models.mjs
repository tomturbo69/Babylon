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
  Gun: { roughness: 0.38, metallic: 0.55 },
  Solid: { roughness: 0.85 }, Metal: { roughness: 0.45, metallic: 0.6 }, Leaves: { roughness: 0.9 },
  Lamp: { color: '#ffdca0', emissive: '#ffb84d' }, Flood: { color: '#eef7ee', emissive: '#e4fff0' },
  LightRed: { color: '#ff2a1a', emissive: '#ff2010' }, LightGreen: { color: '#1aff6a', emissive: '#10e050' },
}

/** Weapons point along +Z with the grip at the origin. */
function guns() {
  const blue = '#26282c', steel = '#8a8f96', black = '#141517', wood = '#5a341b'
  const tube = (s, r, z0, z1, y, c, sides = 12) => s.lathe([[r * 0.6, z0], [r, z0 + 0.002], [r, z1 - 0.002], [r * 0.6, z1]], c, { axis: 'z', sides, at: [0, y, 0] })
  const guard = (s, y, z) => s.bar([0, y, z - 0.03], [0, y - 0.035, z - 0.02], 0.006, black).bar([0, y - 0.035, z - 0.02], [0, y - 0.035, z + 0.025], 0.006, black).bar([0, y - 0.035, z + 0.025], [0, y, z + 0.035], 0.006, black).bar([0, y, z + 0.004], [0, y - 0.024, z + 0.01], 0.005, steel)
  const pistol = S().box([0, 0.062, 0.075], [0.027, 0.032, 0.195], steel, { top: [0.8, 1] }).box([0, 0.037, 0.06], [0.025, 0.02, 0.15], blue).box([0, -0.018, -0.008], [0.028, 0.1, 0.046], wood, { top: [0.95, 1.05], shift: [0, 0.012] })
  tube(pistol, 0.0075, 0.17, 0.182, 0.062, black); guard(pistol, 0.027, 0.05)
  pistol.box([0, 0.081, 0.16], [0.004, 0.008, 0.012], black).box([0, 0.081, -0.012], [0.016, 0.008, 0.008], black).box([0, 0.06, -0.03], [0.008, 0.02, 0.014], black)
  for (let i = 0; i < 5; i++) pistol.box([0, 0.062, -0.01 + i * 0.007], [0.0285, 0.026, 0.0025], blue)
  const smg = S().box([0, 0.052, 0.045], [0.042, 0.058, 0.25], blue, { top: [0.86, 1] }).box([0, -0.03, 0], [0.034, 0.13, 0.044], black).box([0, -0.125, 0], [0.024, 0.09, 0.034], steel)
  tube(smg, 0.011, 0.17, 0.29, 0.055, black); guard(smg, 0.022, 0.05)
  smg.bar([0.016, 0.05, -0.08], [0.016, 0.05, -0.25], 0.007, steel).bar([-0.016, 0.05, -0.08], [-0.016, 0.05, -0.25], 0.007, steel).box([0, 0.03, -0.25], [0.044, 0.07, 0.008], steel).box([0, 0.088, 0.05], [0.012, 0.016, 0.02], black)
  const shotgun = S().box([0, 0.045, 0.06], [0.04, 0.065, 0.2], blue, { top: [0.8, 1] }).box([0, 0.0, -0.09], [0.032, 0.055, 0.14], wood, { rot: undefined }).box([0, -0.022, -0.25], [0.04, 0.12, 0.22], wood, { top: [0.9, 1] }).box([0, -0.022, -0.365], [0.041, 0.122, 0.014], black)
  tube(shotgun, 0.0125, 0.15, 0.66, 0.062, blue); tube(shotgun, 0.0115, 0.15, 0.56, 0.034, blue); tube(shotgun, 0.023, 0.27, 0.45, 0.034, wood); guard(shotgun, 0.014, 0.0)
  for (let i = 0; i < 9; i++) tube(shotgun, 0.0242, 0.285 + i * 0.017, 0.291 + i * 0.017, 0.034, '#3b2110')
  const rifle = S().box([0, 0.05, 0.05], [0.036, 0.062, 0.21], blue).box([0, -0.035, 0], [0.03, 0.1, 0.042], black, { shift: [0, 0.014] }).box([0, -0.04, 0.105], [0.024, 0.15, 0.062], blue, { shift: [0, -0.014] }).box([0, 0.026, -0.2], [0.034, 0.1, 0.23], black, { top: [0.9, 1] }).box([0, 0.052, -0.075], [0.026, 0.036, 0.06], black)
  rifle.lathe([[0.02, 0.155], [0.029, 0.165], [0.024, 0.4], [0.018, 0.405]], black, { axis: 'z', sides: 12, at: [0, 0.055, 0] })
  tube(rifle, 0.0085, 0.4, 0.69, 0.055, blue); tube(rifle, 0.0125, 0.68, 0.72, 0.055, blue); guard(rifle, 0.018, 0.05)
  rifle.bar([0, 0.085, -0.03], [0, 0.125, -0.01], 0.01, blue).bar([0, 0.125, -0.01], [0, 0.125, 0.12], 0.012, blue).bar([0, 0.125, 0.12], [0, 0.085, 0.135], 0.01, blue).bar([0, 0.06, 0.43], [0, 0.118, 0.45], 0.008, blue)
  for (let i = 0; i < 8; i++) tube(rifle, 0.028 - i * 0.0004, 0.185 + i * 0.026, 0.193 + i * 0.026, 0.055, '#202226')
  const launcher = S().lathe([[0.03, -0.52], [0.078, -0.5], [0.048, -0.38], [0.046, 0.56], [0.054, 0.6], [0.03, 0.6]], '#4c5638', { axis: 'z', sides: 18, at: [0, 0.1, 0] }).lathe([[0.004, 0.86], [0.03, 0.8], [0.043, 0.7], [0.03, 0.6]], '#5d6640', { axis: 'z', sides: 14, at: [0, 0.1, 0] }).box([0, 0.0, 0], [0.03, 0.12, 0.044], black).box([0, 0.0, 0.17], [0.03, 0.11, 0.04], wood).box([0.055, 0.17, 0.02], [0.03, 0.06, 0.12], black)
  guard(launcher, 0.052, 0.05)
  const magnum = S().box([0, -0.02, -0.018], [0.03, 0.11, 0.05], wood, { top: [0.8, 0.9], shift: [0, 0.018] }).box([0, 0.052, 0.045], [0.024, 0.05, 0.12], steel).box([0, 0.078, 0.16], [0.012, 0.01, 0.17], steel).box([0, 0.082, 0.24], [0.004, 0.014, 0.018], black).box([0, 0.08, -0.022], [0.008, 0.026, 0.014], black)
  magnum.lathe([[0.017, 0.018], [0.0225, 0.022], [0.0225, 0.07], [0.018, 0.074]], blue, { axis: 'z', sides: 12, at: [0, 0.05, 0] })
  tube(magnum, 0.0115, 0.09, 0.255, 0.064, steel); tube(magnum, 0.0075, 0.09, 0.2, 0.042, steel); guard(magnum, 0.026, 0.045)
  const sniper = S().box([0, 0.04, 0.05], [0.036, 0.05, 0.26], wood, { top: [0.85, 1] }).box([0, 0.03, 0.27], [0.034, 0.036, 0.2], wood, { top: [0.9, 1] }).box([0, -0.02, -0.07], [0.03, 0.09, 0.09], wood, { top: [1, 0.8], shift: [0, 0.03] }).box([0, -0.012, -0.24], [0.036, 0.11, 0.26], wood, { top: [0.85, 1] }).box([0, -0.012, -0.375], [0.037, 0.112, 0.014], black)
  tube(sniper, 0.012, 0.06, 0.86, 0.066, blue); tube(sniper, 0.016, -0.03, 0.27, 0.112, black); tube(sniper, 0.0235, 0.22, 0.3, 0.112, black); tube(sniper, 0.021, -0.07, -0.02, 0.112, black); guard(sniper, 0.012, 0.02)
  sniper.box([0, 0.088, 0.03], [0.014, 0.03, 0.02], black).box([0, 0.088, 0.17], [0.014, 0.03, 0.02], black).bar([0.018, 0.062, -0.01], [0.055, 0.045, -0.02], 0.008, steel)
  const grenade = S().ball([0, 0.02, 0.02], 0.043, '#3d4529', { sides: 12, rows: 8, squash: [1, 1.25, 1] }).box([0, 0.078, 0.02], [0.022, 0.024, 0.022], steel).bar([0, 0.085, 0.025], [0, 0.03, 0.068], 0.009, steel)
  const molotov = S().lathe([[0.034, -0.1], [0.036, -0.09], [0.036, 0.05], [0.014, 0.1], [0.013, 0.16]], '#4c5a22', { sides: 14, at: [0, 0, 0.02] }).box([0, 0.19, 0.02], [0.02, 0.07, 0.016], '#d8d0bc', { top: [1.5, 0.7] })
  const c4 = S().box([0, 0.0, 0.03], [0.075, 0.13, 0.2], '#b9a77a').box([0, 0.0, 0.03], [0.08, 0.135, 0.02], black).box([0.042, 0.01, 0.05], [0.012, 0.06, 0.08], black).box([0.05, 0.02, 0.05], [0.004, 0.02, 0.03], '#c1121f')
  return Object.entries({ pistol, magnum, smg, shotgun, rifle, sniper, launcher, grenade, molotov, c4 }).map(([k, g]) => ({ name: `Gun_${k}`, at: [0, 0, 0], mats: { Gun: g } }))
}

const props = {
  lamp: [{ name: 'LampPost', mats: { Metal: S().lathe([[0.14, 0], [0.13, 0.5], [0.07, 0.6], [0.055, 6.2]], '#4a5058', { sides: 8 }).bar([0, 6.15, 0], [0, 6.4, 2.1], 0.09, '#4a5058').box([0, 6.42, 2.2], [0.3, 0.12, 0.75], '#4a5058'), Lamp: S().box([0, 6.34, 2.22], [0.24, 0.06, 0.6], '#ffffff') } }],
  floodlight: [{ name: 'Floodlight', mats: {
    Metal: [-1.2, -0.4, 0.4, 1.2].reduce((s, x) => s.box([x, 14, 0.32], [0.62, 0.5, 0.3], '#3b4047').box([x, 14, -0.32], [0.62, 0.5, 0.3], '#3b4047'), S().lathe([[0.3, 0], [0.28, 0.4], [0.17, 0.5], [0.1, 14.3]], '#6b7076', { sides: 8 }).box([0, 13.75, 0], [3.4, 0.12, 0.12], '#6b7076').box([0, 14.3, 0], [3.4, 0.12, 0.12], '#6b7076')),
    Flood: [-1.2, -0.4, 0.4, 1.2].reduce((s, x) => s.box([x, 14, 0.48], [0.52, 0.4, 0.02], '#ffffff').box([x, 14, -0.48], [0.52, 0.4, 0.02], '#ffffff'), S()) } }],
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
}

// Things that turn a box into a house: a rim round the roof, plant on top of it, and awnings.
const pale = '#d9d3c7', zinc = '#8e9498', grate = '#2d3135'
const parapet = () => { const s = S(), t = 0.018; return s.box([0, 0, -0.5 + t / 2], [1, 1, t], pale).box([0, 0, 0.5 - t / 2], [1, 1, t], pale).box([-0.5 + t / 2, 0, 0], [t, 1, 1 - 2 * t], pale).box([0.5 - t / 2, 0, 0], [t, 1, 1 - 2 * t], pale) }
const cooler = (s, x, z, k = 1) => s.box([x, 0.75 * k, z], [1.7 * k, 1.1 * k, 1.3 * k], zinc).box([x, 0.1, z], [1.8 * k, 0.2, 0.25], grate).lathe([[0.5 * k, 0], [0.5 * k, 0.12], [0.46 * k, 0.13]], grate, { sides: 14, at: [x, 1.3 * k, z] }).box([x + 0.86 * k, 0.75 * k, z], [0.02, 0.8 * k, 1.0 * k], grate).box([x - 0.86 * k, 0.75 * k, z], [0.02, 0.8 * k, 1.0 * k], grate)
const roofs = {
  roofA: () => { const s = S().box([-3.4, 1.3, 2.2], [3, 2.6, 3], pale).box([-3.4, 2.68, 2.2], [3.3, 0.16, 3.3], zinc).box([-3.4, 1.05, 0.68], [0.95, 2.05, 0.06], '#5a4a3c'); cooler(s, 1.5, -1.8); cooler(s, 3.8, -1.8); s.bar([1.5, 0.35, -1.1], [1.5, 0.35, 2.6], 0.36, zinc).bar([1.5, 0.35, 2.6], [-1.9, 0.35, 2.6], 0.36, zinc); for (const [x, z] of [[4, 2], [4.5, 2.6], [-1, -3]]) s.lathe([[0.09, 0], [0.09, 0.8], [0.17, 0.82], [0.17, 0.95]], zinc, { sides: 8, at: [x, 0, z] }); return s },
  roofB: () => { const s = S(); for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) s.bar([-3 + x, 0, 1.6 + z], [-3 + x * 0.85, 1.9, 1.6 + z * 0.85], 0.12, '#5b4634'); s.lathe([[1.45, 1.9], [1.5, 4.2], [0.1, 5.0]], '#7a5b40', { sides: 14, at: [-3, 0, 1.6] }); for (const y of [2.3, 3.1, 3.9]) s.lathe([[1.5, y], [1.52, y + 0.05]], grate, { sides: 14, at: [-3, 0, 1.6] }); cooler(s, 2.8, 1.4, 1.2); cooler(s, 2.6, -2.2); s.bar([0, 0, -2.6], [0, 4.6, -2.6], 0.05, zinc).bar([-0.8, 4.3, -2.6], [0.8, 4.3, -2.6], 0.03, zinc).bar([-0.6, 3.9, -2.6], [0.6, 3.9, -2.6], 0.03, zinc).bar([-0.45, 3.5, -2.6], [0.45, 3.5, -2.6], 0.03, zinc); return s },
}
const awning = stripe => { const s = S(), n = 8, w = 4.8; for (let k = 0; k < n; k++) { const x = -w / 2 + (k + 0.5) * w / n; s.box([x, 0, -0.62], [w / n, 0.06, 1.3], k % 2 ? '#efe9dc' : stripe, { }).box([x, -0.14, -1.27], [w / n, 0.26, 0.03], k % 2 ? '#efe9dc' : stripe) } return s }

// The beach: striped parasols, loungers with a towel, and the pastel huts of the lifeguards.
const parasol = (a, b) => {
  const s = S().lathe([[0.03, 0], [0.022, 2.25]], '#e8e2d4', { sides: 6 }), n = 12, at = (k, r, y) => [Math.cos(k / n * Math.PI * 2) * r, y, Math.sin(k / n * Math.PI * 2) * r]
  // Every panel is a thin wedge, so that it can be seen from below as well.
  for (let k = 0; k < n; k++) s.loft([[at(k, 0.02, 2.3), at(k, 1.35, 1.88), at(k, 1.35, 1.86), at(k, 0.02, 2.27)], [at(k + 1, 0.02, 2.3), at(k + 1, 1.35, 1.88), at(k + 1, 1.35, 1.86), at(k + 1, 0.02, 2.27)]], k % 2 ? a : b, { crease: 1 })
  for (let k = 0; k < n; k++) s.loft([[at(k, 1.35, 1.88), at(k, 1.37, 1.72), at(k, 1.355, 1.72), at(k, 1.335, 1.87)], [at(k + 1, 1.35, 1.88), at(k + 1, 1.37, 1.72), at(k + 1, 1.355, 1.72), at(k + 1, 1.335, 1.87)]], k % 2 ? a : b, { crease: 1 })
  return s.ball([0, 2.33, 0], 0.045, a, { sides: 8, rows: 5 })
}
const lounger = towel => {
  const s = S(), frame = '#ece8dc'
  for (const x of [-0.31, 0.31]) s.bar([x, 0.33, -0.95], [x, 0.33, 0.35], 0.04, frame).bar([x, 0.33, 0.35], [x, 0.78, 0.92], 0.04, frame).bar([x, 0, -0.8], [x, 0.33, -0.8], 0.04, frame).bar([x, 0, 0.3], [x, 0.33, 0.3], 0.04, frame)
  for (let k = 0; k < 9; k++) s.box([0, 0.355, -0.88 + k * 0.145], [0.62, 0.02, 0.11], frame)
  for (let k = 0; k < 5; k++) s.box([0, 0.405 + k * 0.09, 0.42 + k * 0.114], [0.62, 0.05, 0.08], frame)
  for (let k = 0; k < 7; k++) s.box([0.02, 0.374, -0.78 + k * 0.16], [0.52, 0.018, 0.16], k % 2 ? '#f4efe2' : towel)
  return s
}
const guardHut = (wall, trim, roof) => {
  const s = S(), deck = '#b79a72', white = '#f1ece0'
  for (const x of [-1.5, 1.5]) for (const z of [-1.4, 0.2, 2.3]) s.bar([x * 1.08, -0.4, z], [x, 1.5, z], 0.16, white)
  for (const x of [-1.5, 1.5]) s.bar([x, 0.1, -1.4], [x, 1.4, 0.2], 0.07, white).bar([x, 0.1, 2.3], [x, 1.4, 0.2], 0.07, white)
  for (let k = 0; k < 22; k++) s.box([0, 1.55, -1.75 + k * 0.205], [3.7, 0.07, 0.185], k % 3 ? deck : '#a88a62')
  // Weatherboards.
  for (let k = 0; k < 11; k++) s.box([0, 1.69 + k * 0.2, -0.6], [2.9 - (k % 2) * 0.03, 0.19, 2.2 - (k % 2) * 0.03], k % 5 === 4 ? trim : wall)
  s.box([0.7, 2.55, 0.52], [0.8, 1.9, 0.06], trim).box([-0.6, 2.85, 0.52], [1.15, 0.95, 0.06], white).box([-0.6, 2.85, 0.545], [0.98, 0.78, 0.05], '#22323c')
  for (const x of [-1.47, 1.47]) s.box([x, 2.85, -0.6], [0.06, 0.95, 1.3], white).box([x * 1.012, 2.85, -0.6], [0.05, 0.78, 1.12], '#22323c')
  s.loft([-1.95, 1.95].map(x => [[x, 3.86, 1.9], [x, 4.28, -1.9], [x, 4.16, -1.9], [x, 3.74, 1.9]]), roof, { crease: 1 }).box([0, 3.79, 1.92], [3.95, 0.2, 0.05], white)
  for (const x of [-1.75, 1.75]) { for (const z of [0.7, 1.7, 2.65]) s.bar([x, 1.55, z], [x, 2.5, z], 0.07, white); for (const y of [2.05, 2.5]) s.bar([x, y, 0.6], [x, y, 2.68], 0.06, white) }
  for (const y of [2.05, 2.5]) s.bar([-1.75, y, 2.66], [0.3, y, 2.66], 0.06, white)
  s.bar([1.0, 1.52, 2.7], [1.0, -0.1, 5.4], 0.1, deck).bar([1.55, 1.52, 2.7], [1.55, -0.1, 5.4], 0.1, deck)
  for (let k = 0; k < 13; k++) s.box([1.28, 1.5 - k * 0.123, 2.85 + k * 0.205], [0.85, 0.05, 0.17], deck)
  return s.lathe([[0.24, -0.05], [0.33, -0.05], [0.33, 0.05], [0.24, 0.05], [0.24, -0.05]], '#e4572e', { axis: 'z', sides: 16, at: [-1.25, 2.28, 2.72] }).bar([-1.7, 4.1, -1.7], [-1.7, 6, -1.7], 0.05, white).box([-1.3, 5.72, -1.7], [0.8, 0.5, 0.02], '#f2c230')
}
/** Twelve metres of corrugated steel; the entity's material paints it. */
const container = () => {
  const s = S().box([0, 0, 0], [11.9, 2.48, 2.42], '#c8c8c8'), post = '#e4e4e4'
  for (let k = 0; k < 40; k++) for (const z of [-1.235, 1.235]) s.box([-5.72 + k * 0.2933, 0, z], [0.16, 2.3, 0.07], '#ffffff', { top: [1, 1] })
  for (let k = 0; k < 40; k++) s.box([-5.72 + k * 0.2933, 1.255, 0], [0.16, 0.05, 2.3], '#f4f4f4')
  for (const x of [-5.94, 5.94]) for (const z of [-1.24, 1.24]) s.box([x, 0, z], [0.14, 2.6, 0.14], post)
  for (const y of [-1.24, 1.24]) { for (const z of [-1.25, 1.25]) s.box([0, y, z], [12, 0.13, 0.1], post); for (const x of [-5.95, 5.95]) s.box([x, y, 0], [0.12, 0.13, 2.5], post) }
  for (let k = 0; k < 8; k++) s.box([-5.97, 0, -1.03 + k * 0.294], [0.07, 2.3, 0.16], '#ffffff')
  for (const z of [-0.6, 0.6]) s.box([5.96, 0, z], [0.05, 2.32, 1.14], '#ededed')
  for (const z of [-0.9, -0.35, 0.35, 0.9]) s.bar([6.0, -1.2, z], [6.0, 1.2, z], 0.045, '#8d8d8d').box([6.02, -0.1, z + 0.1], [0.04, 0.05, 0.26], '#8d8d8d')
  return s
}

// Street life. Everything faces +Z, towards the road.
const phoneBooth = () => {
  const steel = '#b9bcc0', blue = '#1f4e9c'
  const s = S().box([0, 0.05, 0], [0.92, 0.1, 0.92], '#6f7276').box([0, 2.28, 0], [0.96, 0.26, 0.96], blue).box([0, 2.28, 0.485], [0.7, 0.13, 0.01], '#f4f4f0').box([0, 2.28, -0.485], [0.7, 0.13, 0.01], '#f4f4f0')
  for (const x of [-0.43, 0.43]) for (const z of [-0.43, 0.43]) s.box([x, 1.15, z], [0.06, 2.1, 0.06], steel)
  for (const y of [0.14, 1.0]) { s.box([0, y, -0.43], [0.82, 0.05, 0.04], steel); for (const x of [-0.43, 0.43]) s.box([x, y, 0], [0.04, 0.05, 0.82], steel) }
  for (const x of [-0.43, 0.43]) s.box([x, 0.56, 0], [0.02, 0.78, 0.8], blue)
  s.box([0, 0.56, -0.43], [0.8, 0.78, 0.02], blue).box([0, 1.6, -0.44], [0.8, 1.1, 0.015], '#8fa3ab')
  return s.box([0, 1.35, -0.34], [0.34, 0.6, 0.14], '#2a2c30').box([0.05, 1.5, -0.262], [0.16, 0.18, 0.02], steel).bar([-0.13, 1.2, -0.24], [-0.13, 1.5, -0.24], 0.05, '#101113').box([0, 0.94, -0.3], [0.5, 0.03, 0.22], steel)
}
const newsBox = c => S().box([0, 0.2, 0], [0.3, 0.4, 0.28], '#3a3d42').box([0, 0.72, 0], [0.44, 0.66, 0.4], c, { top: [1, 0.86] }).box([0, 0.82, 0.19], [0.34, 0.32, 0.015], '#e9e6da').box([0, 0.86, 0.199], [0.3, 0.05, 0.005], '#25272b').box([-0.07, 0.77, 0.199], [0.14, 0.09, 0.005], '#77736a').box([0, 0.57, 0.205], [0.2, 0.03, 0.03], '#c9ccd0').box([0.15, 1.06, 0.02], [0.08, 0.08, 0.12], '#c9ccd0')
const meter = () => S().lathe([[0.035, 0], [0.028, 1.12]], '#8c9197', { sides: 8 }).box([0, 1.24, 0], [0.17, 0.24, 0.11], '#5d6369').lathe([[0.085, -0.055], [0.085, 0.055]], '#5d6369', { axis: 'z', sides: 12, at: [0, 1.36, 0] }).lathe([[0.066, 0.05], [0.066, 0.06]], '#dfe6e6', { axis: 'z', sides: 12, at: [0, 1.36, 0] }).box([0, 1.2, 0.058], [0.06, 0.05, 0.01], '#c9ccd0')
const mailBox = () => S().box([0, 0.65, 0], [0.52, 0.9, 0.5], '#23488f').lathe([[0.26, -0.25], [0.26, 0.25]], '#23488f', { axis: 'z', sides: 16, at: [0, 1.1, 0] }).box([0, 1.13, 0.26], [0.34, 0.05, 0.03], '#c9ccd0').box([0, 0.8, 0.255], [0.3, 0.16, 0.01], '#f2f2ee').box([-0.2, 0.1, 0], [0.06, 0.2, 0.44], '#1c3a73').box([0.2, 0.1, 0], [0.06, 0.2, 0.44], '#1c3a73')
const shelter = () => {
  const s = S(), post = '#d7d3c6', teal = '#1f8a86'
  for (const x of [-1.8, 1.8]) for (const z of [-0.55, 0.5]) s.box([x, 1.2, z], [0.08, 2.4, 0.08], post)
  s.box([0, 2.46, 0.05], [4.1, 0.12, 1.6], teal).box([0, 2.36, 0.83], [4.1, 0.2, 0.05], '#f4efe2').box([0, 0.3, -0.56], [3.6, 0.06, 0.05], post).box([0, 2.0, -0.56], [3.6, 0.06, 0.05], post)
  for (let k = 0; k < 3; k++) s.box([0, 0.48, -0.42 + k * 0.13], [2.6, 0.04, 0.11], '#8a5a33')
  for (const x of [-1.1, 1.1]) s.box([x, 0.23, -0.29], [0.06, 0.46, 0.34], '#30343a')
  s.box([0, 1.15, -0.58], [3.5, 1.6, 0.02], '#9db2b8').box([-0.95, 1.18, -0.56], [1.1, 1.45, 0.02], '#f0b429').box([-0.95, 1.35, -0.545], [0.9, 0.5, 0.01], '#e4572e').box([0.95, 1.18, -0.56], [1.1, 1.45, 0.02], '#e8518f').box([0.95, 1.0, -0.545], [0.9, 0.4, 0.01], '#1fa39c')
  s.box([0, 1.15, -0.6], [3.4, 1.5, 0.02], '#f3ead6').box([-0.95, 1.15, -0.615], [1.3, 1.3, 0.01], '#1fa39c').box([-0.95, 1.3, -0.622], [0.9, 0.5, 0.01], '#f7d046').box([0.8, 1.45, -0.615], [1.4, 0.3, 0.01], '#e8518f').box([0.8, 0.98, -0.615], [1.4, 0.5, 0.01], '#25406b')
  return s.lathe([[0.04, 0], [0.04, 2.9]], post, { sides: 8, at: [2.4, 0, 0.6] }).box([2.4, 2.75, 0.6], [0.5, 0.5, 0.04], teal).box([2.4, 2.75, 0.625], [0.34, 0.14, 0.01], '#f4f4f0')
}
const dumpster = () => S().box([0, 0.72, 0], [1.9, 1.1, 1.05], '#2f5a3c', { top: [1.04, 1.12] }).box([-0.48, 1.33, -0.02], [0.94, 0.06, 1.2], '#23272a').box([0.48, 1.33, -0.02], [0.94, 0.06, 1.2], '#23272a').box([0, 0.95, 0.56], [1.96, 0.08, 0.06], '#284d33').box([0, 0.5, 0.545], [1.92, 0.08, 0.05], '#284d33').box([-0.8, 0.09, 0], [0.12, 0.18, 0.8], '#17191b').box([0.8, 0.09, 0], [0.12, 0.18, 0.8], '#17191b')
const cafe = c => {
  const s = S().lathe([[0.24, 0], [0.24, 0.03], [0.03, 0.05], [0.03, 0.71]], '#e8e2d4', { sides: 12 }).lathe([[0.42, 0.71], [0.43, 0.725], [0.42, 0.74]], '#f4f1e8', { sides: 18 })
  for (const e of [-1, 1]) {
    for (const x of [-0.19, 0.19]) for (const z of [0.52, 0.9]) s.bar([x, 0, e * z], [x, z === 0.9 ? 0.88 : 0.45, e * (z === 0.9 ? 0.96 : z)], 0.025, '#e8e2d4')
    s.box([0, 0.46, e * 0.71], [0.42, 0.035, 0.42], c).box([0, 0.76, e * 0.94], [0.42, 0.24, 0.03], c)
  }
  return s.lathe([[0.028, 0.74], [0.034, 0.87]], '#f3c33a', { sides: 8, at: [0.14, 0, 0.12] }).lathe([[0.028, 0.74], [0.034, 0.87]], '#e4572e', { sides: 8, at: [-0.12, 0, -0.14] })
}
const planter = () => { const s = S().box([0, 0.24, 0], [2.4, 0.48, 0.62], '#efe7d8', { top: [1.02, 1.06] }).box([0, 0.44, 0], [2.3, 0.05, 0.54], '#4a3524'); return s }
const hedge = () => { const s = S(), greens = ['#3f6b2c', '#4c7a33', '#355c27'], blooms = ['#e8518f', '#f7d046', '#f4f0e6']; for (let k = 0; k < 26; k++) { const a = Math.sin(k * 12.9) * 43758.5, f = a - Math.floor(a), b = Math.sin(k * 78.2) * 9631.3, g = b - Math.floor(b); s.ball([-1.05 + k * 0.084, 0.62 + f * 0.16, (g - 0.5) * 0.36], 0.15 + f * 0.05, greens[k % 3], { sides: 7, rows: 5 }); if (k % 3 === 0) s.ball([-1.05 + k * 0.084, 0.84 + f * 0.1, (g - 0.5) * 0.5], 0.045, blooms[(k / 3) % 3], { sides: 6, rows: 4 }) } return s }
const pallets = n => {
  const s = S(), wood = ['#a98a5e', '#9a7c52', '#b5966a']
  for (let p = 0; p < n; p++) { const y = p * 0.15; for (let k = 0; k < 6; k++) s.box([0, y + 0.135, -0.5 + k * 0.2], [1.2, 0.022, 0.14], wood[(k + p) % 3]); for (const x of [-0.54, 0, 0.54]) s.box([x, y + 0.07, 0], [0.1, 0.1, 1.14], wood[1]) }
  return s
}
const drums = () => { const s = S(); [[0, 0, '#2c5aa0'], [0.66, 0.05, '#2c5aa0'], [0.3, 0.6, '#b5432a'], [-0.42, 0.55, '#d0a02c']].forEach(([x, z, c]) => s.lathe([[0.27, 0], [0.29, 0.02], [0.29, 0.29], [0.305, 0.3], [0.29, 0.31], [0.29, 0.58], [0.305, 0.59], [0.29, 0.6], [0.29, 0.87], [0.27, 0.89]], c, { sides: 14, at: [x, 0, z] })); return s }
const cargo = () => { const s = pallets(1); for (const [x, y, z, w, h, d, c] of [[-0.28, 0.48, -0.24, 0.58, 0.66, 0.54, '#b08d5b'], [0.3, 0.42, -0.24, 0.52, 0.54, 0.5, '#a07f50'], [0, 0.45, 0.3, 1.1, 0.6, 0.5, '#ba9763'], [0.05, 1.0, 0, 0.8, 0.46, 0.7, '#ab8857']]) { s.box([x, y, z], [w, h, d], c); s.box([x, y, z], [w * 1.004, 0.06, d * 1.004], '#d8cba6') } return s }
/** The sheet itself is a box of its own; this carries it. The origin is the middle of its lower edge. */
const boardFrame = legs => {
  const s = S(), steel = '#4b4f55'
  for (const x of [-3.2, 3.2]) s.bar([x, -legs, -0.25], [x, 4.8, -0.25], legs > 3 ? 0.3 : 0.16, steel)
  if (legs < 3) for (const x of [-3.2, 0, 3.2]) s.bar([x, -legs, -1.9], [x, 3.4, -0.3], 0.1, steel)
  for (const y of [0.4, 2.5, 4.6]) s.box([0, y, -0.24], [9.8, 0.14, 0.1], steel)
  s.box([0, -0.25, 0.6], [10, 0.06, 0.8], '#6a6e74')
  for (const x of [-3.75, -1.25, 1.25, 3.75]) s.bar([x, -0.22, 0.2], [x, -0.12, 1.6], 0.05, steel).box([x, -0.06, 1.62], [0.4, 0.14, 0.2], '#33363a')
  return s
}

/** Three basins on a pillar. Every piece is convex, because piece() turns faces away from the middle. */
const fountain = () => {
  const s = new Shape(), stone = '#cbbfa9', pale = '#ddd3c0', dark = '#9f937f', n = 40
  const ring = (inner, outer, y0, y1, color) => {
    for (let i = 0; i < n; i++) {
      const p = (r, k, y) => [Math.cos(k / n * Math.PI * 2) * r, y, Math.sin(k / n * Math.PI * 2) * r]
      s.hexa([p(inner, i, y0), p(outer, i, y0), p(outer, i + 1, y0), p(inner, i + 1, y0), p(inner, i, y1), p(outer, i, y1), p(outer, i + 1, y1), p(inner, i + 1, y1)], color, { crease: 20 })
    }
  }
  ring(6.0, 6.62, 0, 0.12, dark); ring(6.05, 6.45, 0.12, 0.5, stone); ring(5.95, 6.6, 0.5, 0.62, pale)
  for (let i = 0; i < 10; i++) { const a = i / 10 * 360; s.box([Math.sin(a * Math.PI / 180) * 6.5, 0.32, Math.cos(a * Math.PI / 180) * 6.5], [0.5, 0.42, 0.16], pale, { rot: [0, a, 0] }) }
  const turned = (profile, color) => { for (let i = 0; i < profile.length - 1; i++) s.lathe([profile[i], profile[i + 1]], color, { sides: 28, crease: 50 }) }
  turned([[1.15, 0], [1.1, 0.7], [0.75, 0.82], [0.48, 1.0], [0.42, 1.3], [0.62, 1.55]], stone)
  turned([[0.62, 1.55], [1.5, 1.68], [2.3, 1.92], [2.55, 2.1]], stone); ring(2.4, 2.62, 2.1, 2.2, pale)
  turned([[0.5, 2.1], [0.32, 2.3], [0.26, 2.75], [0.4, 2.95], [0.85, 3.05], [1.2, 3.24]], stone); ring(1.1, 1.26, 3.24, 3.31, pale)
  turned([[0.24, 3.2], [0.15, 3.45], [0.22, 3.6], [0.1, 3.72]], pale)
  return s
}
/** Water surfaces and the curtains that fall from the rims. */
const fountainWater = () => {
  const s = new Shape(), c = '#ffffff', o = { sides: 40, crease: 50 }
  s.lathe([[6.02, 0.3], [6.02, 0.47]], c, o)
  s.lathe([[2.42, 2.12], [2.42, 2.17]], c, o).lathe([[1.12, 3.24], [1.12, 3.285]], c, o)
  s.lathe([[2.86, 0.4], [2.82, 1.1], [2.74, 1.7], [2.64, 2.215]], c, o).lathe([[1.46, 2.1], [1.42, 2.6], [1.36, 3.0], [1.28, 3.325]], c, o)
  return s.lathe([[0.3, 3.3], [0.2, 3.8], [0.13, 4.3], [0.05, 4.65]], c, { sides: 12, crease: 80 })
}
/** Two metres of picket fence along x, with a post at the left end. */
const fence = () => {
  const s = S(), white = '#ece9df', shade = '#dcd8cb'
  s.box([-0.97, 0.52, 0], [0.1, 1.04, 0.1], white).box([-0.97, 1.07, 0], [0.13, 0.06, 0.13], shade)
  for (const y of [0.28, 0.74]) s.box([0.03, y, -0.03], [1.94, 0.08, 0.035], shade)
  for (let k = 0; k < 11; k++) { const x = -0.79 + k * 0.172; s.box([x, 0.45, 0.005], [0.085, 0.78, 0.022], white).box([x, 0.89, 0.005], [0.085, 0.1, 0.022], white, { top: [0.1, 1] }) }
  return s
}
const chance = k => { const a = Math.sin(k * 12.9898 + 4.1) * 43758.5453; return a - Math.floor(a) }
/** Two metres of clipped hedge along x. */
const longHedge = () => {
  const s = S(), greens = ['#38602a', '#446f30', '#2f5424', '#4f7b36']
  s.box([0, 0.5, 0], [2.02, 1.0, 0.62], '#27451d')
  for (let k = 0; k < 64; k++) {
    const x = chance(k) * 1.9 - 0.95, top = k % 3 === 0, side = k % 2 ? 1 : -1, r = 0.13 + chance(k + 200) * 0.09
    s.box(top ? [x, 1.0, (chance(k + 100) - 0.5) * 0.56] : [x, 0.08 + chance(k + 100) * 0.9, side * 0.31], [r * 1.7, r * 1.2, r * 1.5], greens[k % 4], { rot: [chance(k + 300) * 80 - 40, chance(k + 400) * 180, chance(k + 500) * 80 - 40] })
  }
  return s
}
/** The lawn ornament of its time. */
const flamingo = () => {
  const s = S(), pink = '#f2648f', deep = '#d9406f'
  s.ball([0, 0.62, 0], 0.13, pink, { sides: 10, rows: 7, squash: [0.75, 0.8, 1.5] }).ball([0, 0.64, -0.17], 0.07, deep, { sides: 8, rows: 5, squash: [0.7, 0.6, 1.5] })
  const neck = [[0, 0.65, 0.16], [0, 0.76, 0.24], [0, 0.88, 0.22], [0, 0.97, 0.16], [0, 1.05, 0.18], [0, 1.08, 0.25]]
  for (let k = 0; k < 5; k++) s.bar(neck[k], neck[k + 1], 0.045, pink)
  s.ball([0, 1.075, 0.27], 0.042, pink, { sides: 8, rows: 5, squash: [0.8, 0.9, 1.2] }).bar([0, 1.07, 0.3], [0, 1.02, 0.37], 0.026, '#f3e3b0').bar([0, 1.02, 0.37], [0, 0.99, 0.375], 0.024, '#1c1a19')
  return s.bar([0.03, 0, 0], [0.03, 0.56, 0], 0.014, '#4b4b4d').bar([-0.03, 0, 0.03], [-0.03, 0.56, 0.02], 0.014, '#4b4b4d')
}
/** Outline of a kidney-shaped pool, `grow` metres outside the water. */
const kidney = grow => Array.from({ length: 48 }, (_, i) => {
  const a = i / 48 * Math.PI * 2, r = 1 - 0.27 * Math.exp(-(((a - Math.PI / 2) / 0.55) ** 2))
  return [Math.cos(a) * (4.0 * r + grow), Math.sin(a) * (2.4 * r + grow)]
})
const pool = () => {
  const s = S(), rims = [[0, 0.32, 0.13, '#e9e2d2'], [0.32, 1.15, 0.09, '#c9b79c']]
  for (const [from, to, h, c] of rims) { const a = kidney(from), b = kidney(to); for (let i = 0; i < 48; i++) { const j = (i + 1) % 48; s.hexa([[a[i][0], 0, a[i][1]], [b[i][0], 0, b[i][1]], [b[j][0], 0, b[j][1]], [a[j][0], 0, a[j][1]], [a[i][0], h, a[i][1]], [b[i][0], h, b[i][1]], [b[j][0], h, b[j][1]], [a[j][0], h, a[j][1]]], c, { crease: 5 }) } }
  for (const x of [-0.25, 0.25]) s.bar([x + 3.2, 0.1, 1.95], [x + 3.2, 0.85, 1.8], 0.045, '#d5dade').bar([x + 3.2, 0.85, 1.8], [x + 3.2, 0.75, 1.3], 0.045, '#d5dade').bar([x + 3.2, 0.75, 1.3], [x + 3.2, 0.02, 1.2], 0.045, '#d5dade')
  return s
}
/** In fans, because piece() wants convex shapes. */
const poolWater = () => { const s = S(), e = kidney(0.02); for (let i = 0; i < 48; i++) { const j = (i + 1) % 48; s.piece([[[0, 0.07, 0], [e[i][0], 0.07, e[i][1]], [e[j][0], 0.07, e[j][1]]], [[0, 0, 0], [e[i][0], 0, e[i][1]], [e[j][0], 0, e[j][1]]]], '#ffffff', { crease: 5 }) } return s }
/** Cloth behind an aeroplane: 26 m long and 5 m high, starting at the tow line, so that uv.x grows towards the loose end. */
const banner = () => {
  const s = S(), n = 52, len = 26, z0 = -13, h = 2.5
  for (const side of [1, -1]) for (let k = 0; k < n; k++) {
    const a = k / n, b = (k + 1) / n, za = z0 - a * len, zb = z0 - b * len, x = side * 0.01
    // The side at +x is marked by uv.y + 2, because the text has to run the other way there.
    s.quad([[x, -h, za], [x, -h, zb], [x, h, zb], [x, h, za]], [side, 0, 0], [[a, 0], [b, 0], [b, 1], [a, 1]].map(([u, v]) => [u, side > 0 ? v + 2 : v]))
  }
  return s
}
const towLine = () => { const s = S(), c = '#3a3a3c'; for (const y of [-2.5, 0, 2.5]) s.bar([0, 0.9, -5.2], [0, y, -13], 0.03, c); return s.bar([0, -2.6, -13], [0, 2.6, -13], 0.07, c) }
/** Gulls gliding in one circle. uv.x = where each is in its wing beat, uv.y = distance from the body. */
const gulls = () => {
  const s = S(), white = '#eef0ee', grey = '#9aa3a8', tip = '#26282a'
  for (let k = 0; k < 9; k++) {
    const a = k * 2.399, r = 7 + chance(k) * 13, x = Math.cos(a) * r, y = chance(k + 30) * 9, z = Math.sin(a) * r, phase = 0.02 + chance(k + 60) * 0.96
    // They circle anticlockwise, so everyone looks along the tangent.
    const f = [Math.sin(a), 0, -Math.cos(a)], w = [Math.cos(a), 0, Math.sin(a)], at = (along, out, up) => [x + f[0] * along + w[0] * out, y + up, z + f[2] * along + w[2] * out]
    for (const up of [1, -1]) {
      const flat = (p, out, c) => s.quad(p.map(q => at(...q)), [0, up, 0], out.map(o => [phase, o]), c)
      flat([[0.24, 0, 0.01], [0.02, 0.055, 0], [-0.3, 0.03, 0], [0.02, -0.055, 0]], [0, 0, 0, 0], white); flat([[0.02, -0.055, 0], [-0.3, 0.03, 0], [-0.32, -0.05, 0], [-0.1, -0.05, 0]], [0, 0, 0, 0], white)
      for (const e of [1, -1]) {
        flat([[0.1, 0.03 * e, 0], [0.13, 0.32 * e, 0], [-0.02, 0.32 * e, 0], [-0.08, 0.03 * e, 0]], [0.03, 0.32, 0.32, 0.03], up > 0 ? grey : white)
        flat([[0.13, 0.32 * e, 0], [0.02, 0.58 * e, 0], [-0.05, 0.56 * e, 0], [-0.02, 0.32 * e, 0]], [0.32, 0.58, 0.56, 0.32], up > 0 ? grey : white)
        flat([[0.02, 0.58 * e, 0], [-0.1, 0.72 * e, 0], [-0.11, 0.7 * e, 0], [-0.05, 0.56 * e, 0]], [0.58, 0.72, 0.7, 0.56], tip)
      }
    }
  }
  return s
}
/** A sloop of nine metres under sail, heading along z. The waterline is at y = 0. */
const sailboat = stripe => {
  const s = S(), hull = '#f1efe8', deck = '#b88d5b', sail = '#f7f3e6'
  const rib = (z, w, top, low) => [[-w, top, z], [-w * 0.72, low * 0.4, z], [0, low, z], [w * 0.72, low * 0.4, z], [w, top, z]]
  const ribs = [rib(-4.2, 0.95, 0.85, -0.25), rib(-2, 1.35, 0.82, -0.5), rib(0.6, 1.45, 0.86, -0.55), rib(2.8, 0.95, 0.96, -0.35), rib(4.7, 0.05, 1.1, 0.1)]
  for (let k = 0; k < 4; k++) s.loft([ribs[k], ribs[k + 1]], hull, { crease: 50 })
  for (let k = 0; k < 4; k++) { const a = ribs[k], b = ribs[k + 1], y = 0.02; s.hexa([a[0], a[4], b[4], b[0], [a[0][0] * 0.96, a[0][1] + y, a[0][2]], [a[4][0] * 0.96, a[4][1] + y, a[4][2]], [b[4][0] * 0.96, b[4][1] + y, b[4][2]], [b[0][0] * 0.96, b[0][1] + y, b[0][2]]], deck, { crease: 5 }) }
  s.box([0, 1.12, 0.4], [1.5, 0.5, 2.6], hull, { top: [0.82, 0.86] }).box([0, 1.16, 0.4], [1.42, 0.16, 2.0], '#1d2c38').box([0, 0.93, -2.7], [1.5, 0.12, 1.7], '#6b4a2c')
  s.lathe([[0.07, 0.9], [0.045, 12.4]], '#d9d7cf', { sides: 8, at: [0, 0, 1.1] }).bar([0, 1.9, 1.1], [0.5, 1.9, -3.2], 0.09, '#d9d7cf')
  for (const [a, b] of [[[0, 12.3, 1.1], [0, 1.15, 4.7]], [[0, 12.3, 1.1], [0, 0.95, -4.2]], [[0, 12.3, 1.1], [1.4, 0.9, 0.9]], [[0, 12.3, 1.1], [-1.4, 0.9, 0.9]]]) s.bar(a, b, 0.018, '#55585c')
  // Both sails belly to leeward; strips from the foot to the head.
  const cloth = (luff, leech, belly, colors) => {
    const at = (v, u) => { const p = luff(v), q = leech(v), b = Math.sin(Math.PI * u) * belly * (1 - v * 0.75); return [p[0] + (q[0] - p[0]) * u + b, p[1] + (q[1] - p[1]) * u, p[2] + (q[2] - p[2]) * u] }
    for (let i = 0; i < 8; i++) for (let j = 0; j < 5; j++) { const v0 = i / 8, v1 = (i + 1) / 8.001, u0 = j / 5, u1 = (j + 1) / 5, t = p => [p[0] + 0.012, p[1], p[2]], q = [at(v0, u0), at(v0, u1), at(v1, u1), at(v1, u0)]; s.hexa([...q, ...q.map(t)], colors(i), { crease: 60 }) }
  }
  cloth(v => [0, 2.0 + v * 10.0, 1.02], v => [0.48 * (1 - v), 2.0 + v * 10.0, -3.1 + v * 4.0], 0.55, i => (i === 2 || i === 4 ? stripe : sail))
  cloth(v => [0, 1.35 + v * 9.2, 4.55 - v * 2.85], v => [0.5 * (1 - v), 1.6 + v * 8.95, 0.7 + v * 1.0], 0.5, i => (i < 2 ? stripe : sail))
  return s
}
export function writeModels(dir) {
  const out = (name, nodes) => writeGlb(`${dir}/${name}.glb`, nodes, MATERIALS)
  out('Guns', guns())
  out('Fountain', [{ name: 'Fountain', mats: { Solid: fountain() } }])
  out('FountainWater', [{ name: 'FountainWater', mats: { Solid: fountainWater() } }])
  for (const [name, make] of Object.entries({ Fence: fence, Hedge: longHedge, Flamingo: flamingo, Pool: pool, PoolWater: poolWater })) out(name, [{ name, mats: { Solid: make() } }])
  for (const [name, make] of Object.entries({ Banner: banner, TowLine: towLine, Gulls: gulls, SailRed: () => sailboat('#d8433b'), SailTeal: () => sailboat('#1fa39c'), SailGold: () => sailboat('#f0a52e') })) out(name, [{ name, mats: { Solid: make() } }])
  out('Parapet', [{ name: 'Parapet', mats: { Solid: parapet() } }])
  for (const [name, make] of Object.entries(roofs)) out(name[0].toUpperCase() + name.slice(1), [{ name, mats: { Solid: make() } }])
  for (const [name, c] of [['AwningRed', '#b8322f'], ['AwningTeal', '#1f8a86'], ['AwningNavy', '#2b3f6b']]) out(name, [{ name, mats: { Solid: awning(c) } }])
  for (const [name, a, b] of [['ParasolPink', '#e8518f', '#f6efe2'], ['ParasolTeal', '#1fa39c', '#f6efe2'], ['ParasolYellow', '#f0b429', '#e4572e']]) out(name, [{ name: 'Parasol', mats: { Solid: parasol(a, b) } }])
  for (const [name, towel] of [['LoungerRed', '#d8433b'], ['LoungerBlue', '#2f6fb0']]) out(name, [{ name: 'Lounger', mats: { Solid: lounger(towel) } }])
  for (const [name, ...c] of [['GuardHutPink', '#f29bb4', '#58c4bb', '#f3d36b'], ['GuardHutTeal', '#7ed0c8', '#f08a5d', '#f4a6bd'], ['GuardHutYellow', '#f5d576', '#5aa9d6', '#e97f8f']]) out(name, [{ name: 'GuardHut', mats: { Solid: guardHut(...c) } }])
  out('PhoneBooth', [{ name: 'PhoneBooth', mats: { Solid: phoneBooth() } }])
  out('Shelter', [{ name: 'Shelter', mats: { Solid: shelter() } }])
  for (const [name, c] of [['NewsBoxRed', '#c23a2c'], ['NewsBoxBlue', '#2f63b0'], ['NewsBoxYellow', '#e0b02e']]) out(name, [{ name: 'NewsBox', mats: { Solid: newsBox(c) } }])
  for (const [name, c] of [['CafePink', '#ee7fa8'], ['CafeTeal', '#3fb5ab']]) out(name, [{ name: 'Cafe', mats: { Solid: cafe(c) } }])
  out('Planter', [{ name: 'Planter', mats: { Solid: planter(), Leaves: hedge() } }])
  for (const [name, make] of Object.entries({ Meter: meter, MailBox: mailBox, Dumpster: dumpster, Pallets: () => pallets(6), Drums: drums, Cargo: cargo, BoardPole: () => boardFrame(5.5), BoardRoof: () => boardFrame(1.4) })) out(name, [{ name, mats: { Solid: make() } }])
  out('Container', [{ name: 'Container', mats: { Solid: container() } }])
  for (const [name, nodes] of Object.entries(props)) out(name[0].toUpperCase() + name.slice(1), nodes)
}
