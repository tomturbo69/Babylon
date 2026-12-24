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

export function writeModels(dir) {
  const out = (name, nodes) => writeGlb(`${dir}/${name}.glb`, nodes, MATERIALS)
  out('Guns', guns())
  out('Parapet', [{ name: 'Parapet', mats: { Solid: parapet() } }])
  for (const [name, make] of Object.entries(roofs)) out(name[0].toUpperCase() + name.slice(1), [{ name, mats: { Solid: make() } }])
  for (const [name, c] of [['AwningRed', '#b8322f'], ['AwningTeal', '#1f8a86'], ['AwningNavy', '#2b3f6b']]) out(name, [{ name, mats: { Solid: awning(c) } }])
  for (const [name, a, b] of [['ParasolPink', '#e8518f', '#f6efe2'], ['ParasolTeal', '#1fa39c', '#f6efe2'], ['ParasolYellow', '#f0b429', '#e4572e']]) out(name, [{ name: 'Parasol', mats: { Solid: parasol(a, b) } }])
  for (const [name, towel] of [['LoungerRed', '#d8433b'], ['LoungerBlue', '#2f6fb0']]) out(name, [{ name: 'Lounger', mats: { Solid: lounger(towel) } }])
  for (const [name, ...c] of [['GuardHutPink', '#f29bb4', '#58c4bb', '#f3d36b'], ['GuardHutTeal', '#7ed0c8', '#f08a5d', '#f4a6bd'], ['GuardHutYellow', '#f5d576', '#5aa9d6', '#e97f8f']]) out(name, [{ name: 'GuardHut', mats: { Solid: guardHut(...c) } }])
  out('Container', [{ name: 'Container', mats: { Solid: container() } }])
  for (const [name, nodes] of Object.entries(props)) out(name[0].toUpperCase() + name.slice(1), nodes)
}
