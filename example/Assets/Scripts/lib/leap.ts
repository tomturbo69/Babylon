import { clamp } from './util'

type Three = readonly [number, number, number]
/**
 * One moment of a leap. Feet are given from their hip joint in lengths of a leg, hands from the base of the neck in metres; X is outwards,
 * Z ahead. `toe` turns the sole down, `lean` the chest forward, both in radians.
 */
interface Beat { /** -1 = leaving the ground, 0 = highest point, 1 = about to land, 2 = a long way down. */ at: number; lead: Three; trail: Three; toeLead: number; toeTrail: number; armLead: Three; armTrail: Three; lean: number }

/** On the spot: both legs push, tuck a little and reach for the ground again. */
const HOP: readonly Beat[] = [
  { at: -1, lead: [0.02, -0.985, -0.1], trail: [0.02, -0.98, -0.16], toeLead: 0.75, toeTrail: 0.85, armLead: [0.25, -0.04, 0.42], armTrail: [0.26, -0.08, 0.4], lean: -0.08 },
  { at: -0.35, lead: [0.04, -0.84, 0.08], trail: [0.04, -0.83, -0.12], toeLead: 0.5, toeTrail: 0.65, armLead: [0.42, -0.14, 0.27], armTrail: [0.45, -0.22, 0.2], lean: 0.06 },
  { at: 0.25, lead: [0.05, -0.76, 0.2], trail: [0.06, -0.78, 0.02], toeLead: 0.3, toeTrail: 0.45, armLead: [0.5, -0.22, 0.12], armTrail: [0.52, -0.3, 0.03], lean: 0.17 },
  { at: 1, lead: [0.06, -0.95, 0.14], trail: [0.07, -0.93, 0.04], toeLead: 0.12, toeTrail: 0.25, armLead: [0.46, -0.32, 0.12], armTrail: [0.48, -0.36, 0.04], lean: 0.12 },
  { at: 2, lead: [0.1, -0.86, 0.22], trail: [0.12, -0.8, -0.1], toeLead: 0.2, toeTrail: 0.4, armLead: [0.52, 0.02, 0.12], armTrail: [0.54, -0.06, 0.06], lean: 0.2 },
]
/** At a run: a long stride through the air, taken off from the back foot and caught with the front one. */
const STRIDE: readonly Beat[] = [
  { at: -1, lead: [0, -0.62, 0.42], trail: [0, -0.86, -0.48], toeLead: 0.1, toeTrail: 1.0, armLead: [0.28, -0.42, -0.24], armTrail: [0.15, -0.12, 0.4], lean: 0.12 },
  { at: -0.2, lead: [0, -0.64, 0.56], trail: [0.02, -0.7, -0.56], toeLead: 0.05, toeTrail: 1.05, armLead: [0.36, -0.34, -0.2], armTrail: [0.2, -0.08, 0.42], lean: 0.16 },
  { at: 0.45, lead: [0, -0.8, 0.5], trail: [0.03, -0.64, -0.42], toeLead: -0.1, toeTrail: 0.95, armLead: [0.42, -0.3, -0.08], armTrail: [0.3, -0.16, 0.36], lean: 0.14 },
  { at: 1, lead: [0, -0.95, 0.27], trail: [0.02, -0.66, -0.26], toeLead: -0.12, toeTrail: 0.8, armLead: [0.4, -0.34, 0.06], armTrail: [0.36, -0.28, 0.26], lean: 0.1 },
  { at: 2, lead: [0.06, -0.86, 0.34], trail: [0.08, -0.72, -0.24], toeLead: 0.1, toeTrail: 0.6, armLead: [0.52, -0.02, 0.06], armTrail: [0.52, 0.04, 0.16], lean: 0.2 },
]
export interface Flight { lead: number[]; trail: number[]; armLead: number[]; armTrail: number[]; toeLead: number; toeTrail: number; lean: number }
export const flight = (): Flight => ({ lead: [0, 0, 0], trail: [0, 0, 0], armLead: [0, 0, 0], armTrail: [0, 0, 0], toeLead: 0, toeTrail: 0, lean: 0 })

/** `rush` goes from 0, on the spot, to 1, at a run. */
export function airborne(at: number, rush: number, out: Flight): void {
  for (const [beats, weight] of [[HOP, 1 - rush], [STRIDE, rush]] as const) {
    let k = 1
    while (k < beats.length - 1 && beats[k]!.at < at) k++
    const a = beats[k - 1]!, b = beats[k]!, x = clamp((at - a.at) / (b.at - a.at), 0, 1), s = x * x * (3 - 2 * x), first = beats === HOP
    const mix = (into: number, p: number, q: number) => (first ? 0 : into) + (p + (q - p) * s) * weight
    for (let i = 0; i < 3; i++) {
      out.lead[i] = mix(out.lead[i]!, a.lead[i]!, b.lead[i]!); out.trail[i] = mix(out.trail[i]!, a.trail[i]!, b.trail[i]!)
      out.armLead[i] = mix(out.armLead[i]!, a.armLead[i]!, b.armLead[i]!); out.armTrail[i] = mix(out.armTrail[i]!, a.armTrail[i]!, b.armTrail[i]!)
    }
    out.toeLead = mix(out.toeLead, a.toeLead, b.toeLead); out.toeTrail = mix(out.toeTrail, a.toeTrail, b.toeTrail); out.lean = mix(out.lean, a.lean, b.lean)
  }
}
/** How far the knees have given way `t` seconds after touching down: quickly in, slowly out. */
export function absorb(t: number, depth: number): number {
  const down = 0.07 + 0.07 * depth, up = 0.2 + 0.42 * depth
  if (t < down) return depth * Math.sin(t / down * Math.PI / 2)
  const x = Math.min(1, (t - down) / up)
  return depth * (1 - x * x * (3 - 2 * x))
}
