import type { PhysicsBody, Scene } from '@babylonjs/core'
import { Vector3 } from '@babylonjs/core'
import { pierce, type Passage } from './bodywork'
import type { BodyHit } from './human'
import { G, type Target } from './state'
import { WORLD, cast } from './util'
import type Npc from '../Npc'
import type Player from '../Player'
import type Vehicle from '../Vehicle'

/** Whoever fires, and what does not get in the way of it. */
export interface Shooter { body?: PhysicsBody | null; person?: Npc | Player | null; car?: Vehicle | null }
export interface Strike {
  point: Vector3; normal: Vector3; distance: number
  /** Someone on foot. */
  person?: Npc | Player
  hit?: BodyHit
  /** A car, with everything the bullet did to it. */
  car?: Vehicle
  passage?: Passage
  /** Anything else that can be hurt. */
  target?: Target
  /** Cars it went through on the way, window in and window out. */
  through: { car: Vehicle; passage: Passage }[]
}
const end = new Vector3()

/** What a bullet meets first: bodies as they stand, cars as they are built, everything else as the physics has it. */
export function trace(scene: Scene, from: Vector3, way: Vector3, range: number, by: Shooter = {}): Strike | null {
  from.addToRef(way.scale(range), end)
  let best: Strike | null = null, far = range
  const world = cast(scene, from, end, by.body, WORLD)
  if (world) { far = world.distance; best = { point: world.point.clone(), normal: world.normal.clone(), distance: far, target: world.id === undefined ? undefined : G.targets.get(world.id), through: [] } }

  const meet = (n: Npc | Player) => {
    const p = n.node.position, x = p.x - from.x, y = p.y + 0.85 - from.y, z = p.z - from.z, near = x * way.x + y * way.y + z * way.z
    if (near < -1.3 || near > far + 1.3 || x * x + y * y + z * z - near * near > 1.7) return
    const hit = n.meets(from, way, far)
    if (hit) { far = hit.distance; best = { point: hit.point, normal: way.scale(-1), distance: far, person: n, hit, through: [] } }
  }
  for (const n of G.npcs) if (!n.idle && n !== by.person) meet(n)
  if (G.player && G.player !== by.person && !G.player.car) meet(G.player)

  const through: Strike['through'] = []
  for (const car of G.cars) {
    if (car === by.car || car.spec.mode === 'tank' || car.node.position.y < -6) continue
    const passage = pierce(car, from, way, far)
    if (!passage) continue
    if (!passage.end) { through.push({ car, passage }); continue }
    far = passage.end.distance
    best = { point: from.add(way.scale(far)), normal: passage.end.normal, distance: far, car, passage, target: car, through: [] }
  }
  // Windows behind the spot where it ended stay whole.
  const passed = through.filter(t => t.passage.panes.some(p => p.distance < far))
  if (best) best.through = passed
  else if (passed.length) best = { point: end.clone(), normal: way.scale(-1), distance: range, through: passed }
  return best
}
