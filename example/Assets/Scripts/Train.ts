import { Quaternion, type TransformNode, type Vector3 } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { Commuters } from './lib/commuters'
import { Sound, type Loop } from './lib/sound'
import { G } from './lib/state'
import { RAIL } from './lib/town'

/** Metres from one car to the next, and between its bogies. */
const CAR = 22.1, BOGIE = 7.6
/** The floor of cars and platforms above the rails. */
const FLOOR = 1.05
const TOP = 19, PULL = 1, WAIT = 16, AWAY = 14
/** How far a door leaf slides, and how long that takes. */
const LEAF = 0.68, SLIDE = 1.6
const { line } = RAIL
const at: number[] = [0]
for (let k = 2; k < line.length; k += 2) at.push(at.at(-1)! + Math.hypot(line[k]! - line[k - 2]!, line[k + 1]! - line[k - 1]!))
const LENGTH = at.at(-1)!

/** One run from stop to stop: when it begins and how long it takes. */
interface Leg { from: number; to: number; start: number; time: number }
const stops = [-CAR * 3, ...RAIL.stops.map(s => s.at), LENGTH + CAR * 3]
const trip = (points: readonly number[]): Leg[] => {
  let start = 0
  return points.slice(1).map((to, k) => {
    const from = points[k]!, d = Math.abs(to - from), time = d > TOP * TOP / PULL ? d / TOP + TOP / PULL : 2 * Math.sqrt(d / PULL), leg = { from, to, start, time }
    start += time + WAIT
    return leg
  })
}
const there = trip(stops), back = trip([...stops].reverse())
/** There and back. */
const LAP = (there.at(-1)!.start + there.at(-1)!.time + WAIT + AWAY) * 2
function run(legs: readonly Leg[], t: number): { s: number; speed: number; /** Seconds since it stopped, or -1. */ waits: number } {
  const leg = legs.findLast(l => l.start <= t) ?? legs[0]!, q = t - leg.start, d = Math.abs(leg.to - leg.from), way = Math.sign(leg.to - leg.from)
  if (q >= leg.time) return { s: leg.to, speed: 0, waits: leg === legs.at(-1) ? -1 : q - leg.time }
  const up = d > TOP * TOP / PULL ? TOP / PULL : leg.time / 2, top = up * PULL, left = leg.time - q
  if (q < up) return { s: leg.from + way * PULL * q * q / 2, speed: PULL * q, waits: -1 }
  if (left < up) return { s: leg.to - way * PULL * left * left / 2, speed: PULL * left, waits: -1 }
  return { s: leg.from + way * (PULL * up * up / 2 + top * (q - up)), speed: top, waits: -1 }
}
/** A point on the viaduct. It goes straight on beyond the ends. */
function point(s: number, out: { x: number; z: number }) {
  let k = 1, h = at.length - 1
  while (k < h) { const m = (k + h) >> 1; if (at[m]! < s) k = m + 1; else h = m }
  const f = (s - at[k - 1]!) / (at[k]! - at[k - 1]!), a = k * 2 - 2
  out.x = line[a]! + (line[a + 2]! - line[a]!) * f; out.z = line[a + 1]! + (line[a + 3]! - line[a + 1]!) * f
}
const p = { x: 0, z: 0 }, q = { x: 0, z: 0 }

/** A skytrain of four cars. It runs by the clock, so that all of them keep their distance. */
export default class Train extends Behaviour {
  /** Where in the timetable it begins. @range 0 1 0.01 */
  share = 0
  private cars: { node: TransformNode; doors: { node: TransformNode; z: number; way: number }[] }[] = []
  private hum: Loop | null = null
  private readonly commuters = new Commuters()
  private open = -1
  /** Which way it goes, and the station where it stands or will stop next. */
  private yaw = 0
  station = ''
  /** About to leave its last station: everyone has to get off. */
  ends = false

  onStart() {
    G.trains.add(this)
    this.cars = this.node.getChildTransformNodes(true).map((node, k) => {
      // The last car looks back, so its doors on the platform are on the other side.
      const side = k === 3 ? 'R' : 'L', doors = node.getChildTransformNodes(false).filter(n => n.name.startsWith(`Doors_${side}`)).map(n => ({ node: n, z: n.position.z, way: n.name.endsWith('A') ? 1 : -1 }))
      node.rotationQuaternion = new Quaternion()
      return { node, doors }
    })
    this.node.position.set(0, 0, 0)
  }
  onDestroy() { this.hum?.stop(); G.trains.delete(this) }

  /** The doors are open. */
  get boarding(): boolean { return this.open > 0.6 }
  /** Someone on the platform could get in here. */
  takes(at: { x: number; y: number; z: number }): boolean {
    return this.boarding && Math.abs(at.y - RAIL.height - FLOOR) < 1.2 && this.cars.some(({ node }) => node.isEnabled(false) && Math.hypot(at.x - node.position.x, at.z - node.position.z) < 11.5)
  }
  /** Runs on the viaduct, not beyond its ends. */
  get rides(): boolean { return !!this.cars[1]?.node.isEnabled(false) }
  /** Where a passenger is, and where one gets out onto the platform. */
  seat(out: Vector3): Vector3 { const { x, z } = this.cars[1]!.node.position; return out.set(x, RAIL.height + FLOOR, z) }
  platform(out: Vector3): Vector3 { this.seat(out); out.x -= Math.cos(this.yaw) * 2.7; out.z += Math.sin(this.yaw) * 2.7; return out }

  onUpdate() {
    const t = ((G.online?.clock ?? this.time.elapsed) + this.share * LAP) % LAP, home = t >= LAP / 2, way = home ? -1 : 1, { s, speed, waits } = home ? run(back, t - LAP / 2) : run(there, t)
    const next = waits >= 0 ? RAIL.stops.find(q => Math.abs(q.at - s) < 1) : way > 0 ? RAIL.stops.find(q => q.at > s) : RAIL.stops.findLast(q => q.at < s)
    this.station = next?.name ?? ''
    this.ends = waits > WAIT - 4 && !RAIL.stops.some(q => (q.at - s) * way > 1)
    let nearest = Infinity
    const eye = G.camera?.node.position
    this.cars.forEach(({ node }, k) => {
      const c = s - way * (k - 1.5) * CAR, on = c > BOGIE && c < LENGTH - BOGIE
      if (node.isEnabled(false) !== on) node.setEnabled(on)
      if (!on) return
      point(c + way * BOGIE, p); point(c - way * BOGIE, q)
      const yaw = Math.atan2(p.x - q.x, p.z - q.z), x = (p.x + q.x) / 2 - Math.cos(yaw) * RAIL.track, z = (p.z + q.z) / 2 + Math.sin(yaw) * RAIL.track
      node.position.set(x, RAIL.height, z)
      if (k === 1) this.yaw = yaw
      Quaternion.RotationYawPitchRollToRef(k === 3 ? yaw + Math.PI : yaw, 0, 0, node.rotationQuaternion!)
      if (eye) nearest = Math.min(nearest, Math.hypot(eye.x - x, eye.y - RAIL.height, eye.z - z))
    })
    const w = waits, open = w < 0 ? 0 : Math.min(1, Math.max(0, Math.min((w - 1) / SLIDE, (WAIT - 1.5 - w) / SLIDE)))
    if (open !== this.open) {
      this.open = open
      for (const c of this.cars) for (const d of c.doors) d.node.position.z = d.z + d.way * LEAF * open
    }
    this.commuters.update(this.cars.map(c => c.node), this.share === 0, nearest, eye)
    const near = Sound.falloff(nearest, 130)
    if (near > 0 && !this.hum) this.hum = Sound.train()
    if (near <= 0 && this.hum) { this.hum.stop(); this.hum = null }
    this.hum?.set(near, speed / TOP, 0)
  }
}
