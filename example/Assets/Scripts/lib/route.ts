import { AIRFIELD, BLOCKS, HALF, LAND, roadLine } from './layout'

export interface Point { x: number; z: number }
/** The bridge to the airport island starts at the western road and runs along this z. */
export const BRIDGE = -180

/** Number of the nearest road line. */
const nearest = (v: number): number => Math.min(BLOCKS, Math.max(0, Math.round((v + HALF) / (roadLine(1) - roadLine(0)))))
const clampCity = (v: number): number => Math.min(HALF, Math.max(-HALF, v))
/** The nearest place on a street; `ns` says that the street runs north and south. */
function onRoad(p: Point): Point & { ns: boolean } {
  const x = roadLine(nearest(p.x)), z = roadLine(nearest(p.z))
  return Math.abs(p.x - x) <= Math.abs(p.z - z) ? { x, z: clampCity(p.z), ns: true } : { x: clampCity(p.x), z, ns: false }
}
/** The crossing road that makes the way from a to b shortest. */
function between(a: number, b: number): number {
  let best = roadLine(0)
  for (let i = 1; i <= BLOCKS; i++) { const r = roadLine(i); if (Math.abs(a - r) + Math.abs(r - b) < Math.abs(a - best) + Math.abs(best - b)) best = r }
  return best
}
function through(from: Point, to: Point): Point[] {
  const a = onRoad(from), b = onRoad(to), out: Point[] = [a]
  if (a.ns && b.ns) { if (a.x !== b.x) { const z = between(a.z, b.z); out.push({ x: a.x, z }, { x: b.x, z }) } }
  else if (!a.ns && !b.ns) { if (a.z !== b.z) { const x = between(a.x, b.x); out.push({ x, z: a.z }, { x, z: b.z }) } }
  else out.push(a.ns ? { x: a.x, z: b.z } : { x: b.x, z: a.z })
  out.push(b)
  return out
}

/** A way along the streets, from corner to corner, with both ends. */
export function route(from: Point, to: Point): Point[] {
  const west = (p: Point) => p.x < -LAND - 10
  const gate = { x: -HALF, z: BRIDGE }, shore = { x: AIRFIELD.x + AIRFIELD.w / 2 - 8, z: BRIDGE }
  const way = west(from) === west(to) ? (west(from) ? [] : through(from, to))
    : west(to) ? [...through(from, gate), shore] : [shore, ...through(gate, to)]
  return [from, ...way, to].map(({ x, z }) => ({ x, z })).filter((p, k, all) => k === 0 || Math.hypot(p.x - all[k - 1]!.x, p.z - all[k - 1]!.z) > 0.5)
}
export const length = (way: readonly Point[]): number => way.reduce((sum, p, k) => k ? sum + Math.hypot(p.x - way[k - 1]!.x, p.z - way[k - 1]!.z) : 0, 0)
