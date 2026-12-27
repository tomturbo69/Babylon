import { Vector3 } from '@babylonjs/core'
import type { HumanRig } from './human'
import type { Move } from './moves'
import { Sound } from './sound'
import { G, type Attacker } from './state'
import { flatDistance, pick } from './util'
import type { Spot, Wounds } from './wounds'

export interface Blow { move: Move; /** Where the attacker stands. */ from: Vector3; /** Of the damage. */ scale: number; /** The hero, unless it says otherwise. */ by?: Attacker }
/** What became of a blow. */
export type Outcome = 'missed' | 'blocked' | 'parried' | 'hit' | 'floored' | 'out'

const at = new Vector3(), way = new Vector3()
/** Unit vector from the attacker to the victim, level. */
export function along(from: Vector3, to: Vector3, out: Vector3): Vector3 {
  out.set(to.x - from.x, 0, to.z - from.z)
  return out.lengthSquared() < 1e-6 ? out.set(0, 0, 1) : out.normalize()
}
export const loudness = (p: Vector3): number => (G.camera ? Sound.falloff(Vector3.Distance(G.camera.node.position, p), 45) : 0)

const FACE: Record<'left' | 'right' | 'middle', readonly Spot[]> = { left: ['browL', 'cheekL', 'mouth'], right: ['browR', 'cheekR', 'mouth'], middle: ['nose', 'mouth'] }
/** Everything one sees and hears of a blow that lands: the body gives way, blood flies, skin breaks. */
export function impact(rig: HumanRig, wounds: Wounds, feet: Vector3, { move, from }: Blow, force = 1): void {
  along(from, feet, way)
  rig.flinch(way.x, way.z, move.power * force, move.spin, move.part === 'head' ? 1 : 0.25)
  const loud = loudness(feet)
  Sound.smack(loud * (0.55 + 0.5 * move.power), move.power, !!move.kick)
  if (move.part === 'legs') return
  if (move.part === 'body') {
    if (Math.random() < 0.5) wounds.add('mouth', 0.02)
    G.effects?.puff('dust', rig.joint('chest', at), 3, 0.08, 0.5)
    if (move.power > 0.7) G.effects?.stains.spurt(rig.joint('head', at).addInPlaceFromFloats(way.x * -0.1, -0.06, way.z * -0.1), way.set(way.x * -0.4, 0.2, way.z * -0.4), 0.15)
    return
  }
  const side = Math.abs(move.spin) < 0.35 ? 'middle' : move.spin > 0 ? 'left' : 'right'
  wounds.add(pick(FACE[side]), 0.017 + 0.016 * move.power)
  if (move.power > 0.7) { wounds.add('nose', 0.03); wounds.add('chest', 0.05 + 0.03 * Math.random()) }
  // Turned by the blow, the head throws the blood to that side.
  const x = way.x, z = way.z, turn = move.spin * 0.7
  rig.joint('head', at).addInPlaceFromFloats(x * -0.08, -0.02, z * -0.08)
  G.effects?.stains.spurt(at, way.set(x * Math.cos(turn) - z * Math.sin(turn), 0.25 + (move.id === 'uppercut' ? 0.9 : 0), z * Math.cos(turn) + x * Math.sin(turn)).normalize(), move.power)
  if (move.power > 0.4) G.effects?.puff('blood', at, Math.round(3 + move.power * 7), 0.04, 0.35)
}

/** Only this many go for the hero at the same time; the others wait for an opening. */
export const TURNS = 2
let lastLook = -9
/** People nearby stop and stare, or run. */
export function attract(where: Vector3, clock: number): void {
  if (clock - lastLook < 1.5 && clock > lastLook) return
  lastLook = clock
  for (const n of G.npcs) if (!n.idle && !n.helpless && n.role === 'citizen' && n.angry <= 0 && flatDistance(n.node.position, where) < 17) n.gawk(where)
}
