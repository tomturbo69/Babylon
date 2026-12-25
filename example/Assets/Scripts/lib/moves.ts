import { clamp } from './util'

type Three = readonly [number, number, number]
/**
 * One moment of a blow. Fists are given from the base of the neck, feet from the ground below the hips, both in metres with the left at
 * +X and ahead at +Z. Turns are radians against the guard: `yaw` of the chest and `hip` of everything, positive to the left.
 */
interface Beat { t: number; r?: Three; l?: Three; f?: Three; g?: Three; yaw?: number; hip?: number; lean?: number; side?: number; shift?: Three }
export type MoveId = 'jab' | 'cross' | 'hook' | 'uppercut' | 'haymaker' | 'front' | 'low' | 'roundhouse' | 'flying' | 'stomp'
export type Part = 'head' | 'body' | 'legs'
export interface Move {
  id: MoveId
  seconds: number
  /** When it lands and when the next blow may follow, as shares of its length. */
  hit: number
  free: number
  damage: number
  /** Metres at which it still lands. */
  reach: number
  part: Part
  /** 0 to 1: how far it throws and shakes whoever it hits. */
  power: number
  /** Knocks people off their feet. */
  fells?: boolean
  /** Sweeps through everyone in front instead of the nearest one. */
  wide?: boolean
  kick?: boolean
  /** Which way the head is turned by it: 1 = to the left of the attacker. */
  spin: number
  beats: readonly Beat[]
}

export const GUARD = { r: [-0.1, 0.03, 0.2] as Three, l: [0.09, 0.01, 0.33] as Three, footL: [0.03, 0, 0.2] as Three, footR: [-0.05, 0, -0.2] as Three, hip: -0.38, yaw: -0.16 }
export const BLOCK = { r: [-0.065, 0.13, 0.17] as Three, l: [0.065, 0.12, 0.19] as Three }

const list: readonly Move[] = [
  { id: 'jab', seconds: 0.32, hit: 0.34, free: 0.62, damage: 7, reach: 1.45, part: 'head', power: 0.25, spin: -0.3, beats: [
    { t: 0.1, l: [0.1, -0.02, 0.22], yaw: 0.08 },
    { t: 0.34, l: [0, 0.07, 0.74], yaw: -0.32, shift: [0, -0.01, 0.08], lean: 0.04 },
    { t: 0.46, l: [0, 0.07, 0.7], yaw: -0.3, shift: [0, -0.01, 0.08], lean: 0.04 },
  ] },
  { id: 'cross', seconds: 0.4, hit: 0.38, free: 0.64, damage: 11, reach: 1.5, part: 'head', power: 0.45, spin: 0.7, beats: [
    { t: 0.15, r: [-0.17, -0.02, 0.1], yaw: -0.2, lean: -0.02 },
    { t: 0.38, r: [0.01, 0.08, 0.76], yaw: 0.72, hip: 0.4, shift: [0, -0.03, 0.12], lean: 0.08 },
    { t: 0.5, r: [0.03, 0.06, 0.72], yaw: 0.74, hip: 0.42, shift: [0, -0.03, 0.12], lean: 0.08 },
  ] },
  { id: 'hook', seconds: 0.46, hit: 0.42, free: 0.66, damage: 14, reach: 1.35, part: 'head', power: 0.6, spin: -1, beats: [
    { t: 0.2, l: [0.32, -0.05, 0.12], yaw: 0.42, hip: 0.16, shift: [0.03, -0.05, 0] },
    { t: 0.32, l: [0.36, 0.06, 0.36], yaw: 0.05, hip: 0, shift: [0, -0.03, 0.05] },
    { t: 0.42, l: [0, 0.08, 0.52], yaw: -0.6, hip: -0.3, shift: [-0.03, 0, 0.1], side: -0.06 },
    { t: 0.56, l: [-0.22, 0.05, 0.36], yaw: -0.85, hip: -0.36, shift: [-0.04, 0, 0.1], side: -0.08 },
  ] },
  { id: 'uppercut', seconds: 0.58, hit: 0.43, free: 0.74, damage: 20, reach: 1.35, part: 'head', power: 1, fells: true, spin: 0.2, beats: [
    { t: 0.24, r: [-0.17, -0.46, 0.1], yaw: -0.34, hip: -0.06, shift: [-0.02, -0.2, 0], lean: 0.2 },
    { t: 0.43, r: [-0.01, 0.12, 0.44], yaw: 0.6, hip: 0.4, shift: [0, 0.02, 0.14], lean: -0.1 },
    { t: 0.58, r: [0.01, 0.4, 0.32], yaw: 0.7, hip: 0.46, shift: [0, 0.05, 0.14], lean: -0.18 },
  ] },
  { id: 'haymaker', seconds: 0.86, hit: 0.52, free: 0.8, damage: 28, reach: 1.6, part: 'head', power: 1, fells: true, spin: 1.2, beats: [
    { t: 0.26, r: [-0.42, 0.04, -0.2], yaw: -0.75, hip: -0.3, shift: [-0.03, -0.08, -0.08], lean: -0.06 },
    { t: 0.4, r: [-0.46, 0.1, 0.2], yaw: -0.1, hip: 0.1, shift: [0, -0.06, 0.06] },
    { t: 0.52, r: [0.02, 0.08, 0.66], yaw: 0.95, hip: 0.5, shift: [0, -0.02, 0.22], lean: 0.14 },
    { t: 0.66, r: [0.3, -0.12, 0.42], yaw: 1.25, hip: 0.66, shift: [0.02, -0.05, 0.24], lean: 0.24 },
  ] },
  { id: 'front', seconds: 0.66, hit: 0.43, free: 0.76, damage: 16, reach: 1.75, part: 'body', power: 0.85, kick: true, spin: 0, beats: [
    { t: 0.26, f: [-0.08, 0.72, 0.22], hip: 0.3, lean: -0.12, shift: [0.04, 0, 0.02] },
    { t: 0.43, f: [-0.02, 1.08, 1.0], hip: 0.36, lean: -0.36, shift: [0.05, 0.02, 0.12] },
    { t: 0.54, f: [-0.02, 1.06, 0.98], hip: 0.36, lean: -0.36, shift: [0.05, 0.02, 0.12] },
    { t: 0.74, f: [-0.07, 0.6, 0.24], hip: 0.26, lean: -0.1, shift: [0.03, 0, 0.05] },
  ] },
  { id: 'low', seconds: 0.52, hit: 0.44, free: 0.7, damage: 10, reach: 1.5, part: 'legs', power: 0.45, kick: true, spin: 0, beats: [
    { t: 0.22, f: [-0.34, 0.34, -0.22], hip: 0.1, yaw: 0.2, lean: -0.04, shift: [0.05, -0.02, 0] },
    { t: 0.44, f: [0.04, 0.44, 0.86], hip: 1.0, yaw: -0.2, lean: -0.1, side: -0.1, shift: [0.06, -0.03, 0.05] },
    { t: 0.56, f: [0.32, 0.42, 0.66], hip: 1.25, yaw: -0.3, lean: -0.08, side: -0.1, shift: [0.06, -0.03, 0.05] },
  ] },
  { id: 'roundhouse', seconds: 0.82, hit: 0.46, free: 0.78, damage: 26, reach: 1.75, part: 'head', power: 1, fells: true, wide: true, kick: true, spin: 1.3, beats: [
    { t: 0.24, f: [-0.42, 0.78, -0.02], hip: 0.62, yaw: 0.1, side: -0.14, lean: -0.05, shift: [0.05, 0, 0] },
    { t: 0.36, f: [-0.44, 1.3, 0.42], hip: 1.15, yaw: -0.2, side: -0.36, lean: -0.1, shift: [0.07, 0.02, 0.05] },
    { t: 0.46, f: [0, 1.5, 0.84], hip: 1.6, yaw: -0.45, side: -0.46, lean: -0.1, shift: [0.07, 0.04, 0.08] },
    { t: 0.58, f: [0.48, 1.34, 0.56], hip: 2.0, yaw: -0.5, side: -0.36, lean: -0.05, shift: [0.07, 0.03, 0.08] },
    { t: 0.78, f: [0.1, 0.4, 0.3], hip: 0.9, yaw: -0.2, side: -0.08, shift: [0.04, 0, 0.05] },
  ] },
  { id: 'flying', seconds: 0.8, hit: 0.44, free: 0.86, damage: 30, reach: 2, part: 'head', power: 1, fells: true, wide: true, kick: true, spin: 0.3, beats: [
    { t: 0.2, f: [-0.08, 0.62, 0.2], g: [0.08, 0.5, 0.1], hip: 0.4, lean: 0.05 },
    { t: 0.42, f: [-0.02, 1.0, 1.02], g: [0.12, 0.52, -0.06], hip: 0.6, lean: -0.42, side: -0.06 },
    { t: 0.62, f: [-0.02, 0.94, 0.98], g: [0.12, 0.5, -0.04], hip: 0.6, lean: -0.36 },
    { t: 0.84, f: [-0.06, 0.2, 0.3], g: [0.05, 0.1, 0], hip: 0.1, lean: 0.12, shift: [0, -0.14, 0] },
  ] },
  { id: 'stomp', seconds: 0.7, hit: 0.48, free: 0.76, damage: 24, reach: 1.7, part: 'body', power: 0.7, kick: true, spin: 0, beats: [
    { t: 0.3, f: [-0.06, 0.78, 0.3], hip: 0.3, lean: -0.08, shift: [0.05, 0.02, 0] },
    { t: 0.48, f: [-0.02, 0.16, 0.5], hip: 0.36, lean: 0.3, shift: [0.02, -0.12, 0.12] },
    { t: 0.62, f: [-0.02, 0.16, 0.5], hip: 0.36, lean: 0.3, shift: [0.02, -0.12, 0.12] },
  ] },
]
export const MOVES = Object.fromEntries(list.map(m => [m.id, m])) as Record<MoveId, Move>

/** What the body does at one moment of a blow. `f` and `g` hold a weight as their last number: 0 = the foot stays on the ground. */
export interface Figure { r: number[]; l: number[]; f: number[]; g: number[]; yaw: number; hip: number; lean: number; side: number; shift: number[] }
export const figure = (): Figure => ({ r: [0, 0, 0], l: [0, 0, 0], f: [0, 0, 0, 0], g: [0, 0, 0, 0], yaw: 0, hip: 0, lean: 0, side: 0, shift: [0, 0, 0] })
const REST: Beat = { t: 0 }, END: Beat = { t: 1 }, NONE: Three = [0, 0, 0]

export function pose(move: Move, t: number, out: Figure): void {
  const { beats } = move
  let k = 0
  while (k < beats.length && beats[k]!.t <= t) k++
  const a = beats[k - 1] ?? REST, b = beats[k] ?? END, x = clamp((t - a.t) / (b.t - a.t), 0, 1)
  // Blows speed up until they land; everything else starts and ends softly.
  const s = b.t === move.hit ? x * x * (1.6 - 0.6 * x) : x * x * (3 - 2 * x), mix = (p = 0, q = 0) => p + (q - p) * s
  for (let i = 0; i < 3; i++) {
    out.r[i] = mix((a.r ?? GUARD.r)[i], (b.r ?? GUARD.r)[i])
    out.l[i] = mix((a.l ?? GUARD.l)[i], (b.l ?? GUARD.l)[i])
    out.shift[i] = mix((a.shift ?? NONE)[i], (b.shift ?? NONE)[i])
    // A foot leaves the ground from where it stands.
    out.f[i] = mix((a.f ?? GUARD.footR)[i], (b.f ?? GUARD.footR)[i])
    out.g[i] = mix((a.g ?? GUARD.footL)[i], (b.g ?? GUARD.footL)[i])
  }
  out.f[3] = mix(a.f ? 1 : 0, b.f ? 1 : 0)
  out.g[3] = mix(a.g ? 1 : 0, b.g ? 1 : 0)
  out.yaw = mix(a.yaw, b.yaw); out.hip = mix(a.hip, b.hip); out.lean = mix(a.lean, b.lean); out.side = mix(a.side, b.side)
}

/** What follows from the buttons pressed so far: P for a punch, K for a kick. */
export function chain(history: string): MoveId {
  if (history.endsWith('K')) {
    const punches = /(P*)K$/.exec(history)![1]!.length, kicks = /K+$/.exec(history)![0].length
    return punches >= 2 || (kicks % 3 === 0 && punches === 0) ? 'roundhouse' : punches === 1 || kicks % 3 === 2 ? 'low' : 'front'
  }
  return (['jab', 'cross', 'hook', 'uppercut'] as const)[(/P*$/.exec(history)![0].length + 3) % 4]!
}
