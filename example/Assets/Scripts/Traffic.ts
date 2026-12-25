import { Vector3 } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { BLOCKS, CURB, LANES, PITCH, PLACES, blockCenter, roadLine } from './lib/layout'
import { Quality } from './lib/graphics'
import { G, type Attacker } from './lib/state'
import { CAST, anyone, personFile, type Part } from './lib/people'
import { Figure, Rider } from './lib/riders'
import { angleDelta, clamp, flatDistance, pick, rand } from './lib/util'
import Npc, { type Role } from './Npc'
import Vehicle from './Vehicle'
import { SPECS, vehicleFile } from './lib/vehicles'
import type { WeaponId } from './lib/weapons'

type Way = readonly [dx: number, dz: number]
const WAYS: readonly Way[] = [[0, 1], [1, 0], [0, -1], [-1, 0]]
/** Kept ready for police, gangs and missions. */
const RESERVE: readonly Part[] = ['cop', 'gang', 'cop', 'swat', 'citizen', 'cop', 'gang', 'swat', 'soldier', 'gang', 'cop', 'gang', 'swat', 'citizen', 'soldier', 'cop', 'gang', 'swat', 'gang', 'cop', 'gang', 'soldier', 'gang', 'soldier', 'gang', 'soldier']
/** Follows the right-hand lane from crossing to crossing. */
export interface Route { i: number; j: number; way: Way; next: Way; blocked: number; back: number }

const inside = (i: number, j: number): boolean => i >= 0 && i <= BLOCKS && j >= 0 && j <= BLOCKS
/** Coordinate of the lane line when driving along `way` on the road of crossing (i, j). */
const laneX = (i: number, way: Way, lane: number): number => roadLine(i) + way[1] * lane
const laneZ = (j: number, way: Way, lane: number): number => roadLine(j) - way[0] * lane

/** Fills the streets around the hero with cars and people, and drives the cars. */
export default class Traffic extends Behaviour {
  /** Moving cars. @range 0 40 1 */
  cars = 20
  /** Cars at the kerb. @range 0 30 1 */
  parked = 16
  /** People on the pavement. @range 0 60 1 */
  people = 34

  private readonly routes = new Map<Vehicle, Route>()
  private readonly fleet: Vehicle[] = []
  private readonly standing: Vehicle[] = []
  private readonly crowd: Npc[] = []
  private readonly pool: Npc[] = []
  private check = 0

  async onStart() {
    G.traffic = this
    const kinds = ['Sedan', 'Taxi', 'Superbike', 'Hatch', 'Suv', 'Chopper', 'Muscle', 'Pickup', 'Sedan', 'Coupe', 'Enduro', 'Van', 'Limo', 'Spider', 'Ambulance', 'Taxi']
    const person = async (list: Npc[], part: Part, look: string) => {
      const n = (await this.instantiate(personFile(look), { x: 0, y: -8, z: 0 })).get(Npc)
      if (!n) return null
      n.part = part
      if (part !== 'citizen') await n.arm()
      list.push(n)
      return n
    }
    // All at once, behind the loading screen, so the models load side by side.
    const share = Quality.crowd, few = (n: number) => Math.round(n * share)
    const count = <T>(n: number, make: (n: number) => Promise<T>) => Array.from({ length: n }, (_, k) => make(k))
    await Promise.all([
      ...count(few(this.cars), async n => { const c = await this.create(kinds[n % kinds.length]!); if (c) { this.fleet.push(c); this.placeCar(c, 25) } }),
      ...count(few(this.parked), async n => { const c = await this.create(['Coupe', 'Stiletto', 'Chopper', 'Hatch', 'Muscle', 'Superbike', 'Spider', 'Pickup', 'Sedan', 'Enduro', 'Suv'][n % 11]!); if (c) { this.standing.push(c); this.park(c, 12) } }),
      ...count(few(this.people), async n => { const p = await person(this.crowd, 'citizen', CAST.citizen[n % CAST.citizen.length]!); if (p) this.placePerson(p, 8) }),
      // Three to try out, on their stands where the game begins.
      ...['Superbike', 'Chopper', 'Enduro'].map(async (kind, k) => (await this.create(kind))?.settle(PLACES.start.x + 4.4 + k * 1.7, 0.15, PLACES.start.z - 4.3, 2.55)),
      ...RESERVE.map(part => person(this.pool, part, anyone(part))),
    ])
  }
  /** People who only ever sit in cars. */
  private readonly figures: Figure[] = []
  private figureWait = 3
  private seatDrivers() {
    if (!this.figures.length) {
      if (--this.figureWait > 0) return
      const seen = new Set<string>()
      // Eight citizens, and beside them always officers for the police cars.
      let citizens = 0, officers = 0
      for (const n of [...this.crowd, ...this.pool]) {
        if (seen.has(n.look) || (n.part !== 'citizen' && n.part !== 'cop') || n.helpless || (n.part === 'cop' ? officers > 1 : citizens > 7)) continue
        seen.add(n.look)
        if (n.part === 'cop') officers++; else citizens++
        const f = new Figure(n.look, n.part === 'cop', n)
        if (f.seat(false) && f.seat(true)) this.figures.push(f)
      }
    }
    // How they fall is worked out one picture at a time, long before anybody shoots.
    for (let k = 0; k < 2; k++) this.figures.find(f => f.prepare())
    for (const c of G.cars) {
      if (c.riders.length || c.wrecked || c.runaway > 0 || (c.driver !== 'traffic' && c.driver !== 'cop') || c.spec.mode === 'tank') continue
      this.board(c)
    }
    // Nobody stays beside a dead driver.
    for (const c of G.cars) if (c.riders.length && c.runaway <= 0 && c.driver === 'none' && Math.abs(c.speed) < 4 && c.node.position.y > -3) for (const r of [...c.riders]) if (!r.dead && !r.figure.cop) this.getOut(c, r)
  }
  /** Fills the seats: always a driver, often company. */
  private board(c: Vehicle) {
    const cop = c.driver === 'cop' && c.spec.mode === 'car', { seat: [x, y, z], mode, rear } = c.spec
    const choice = this.figures.filter(f => f.cop === (c.driver === 'cop')), someone = () => pick(choice)
    if (!choice.length) return
    if (c.spec.bike) {
      // A few faces for each kind, because each of them has to be modelled once more.
      const from = Object.keys(SPECS).indexOf(c.kind) * 3, who = choice[(from + Math.floor(Math.random() * 3)) % choice.length]!
      if (who.astride(c.kind, c.spec)) c.riders.push(new Rider(who, c, [x, y, z], true))
      return
    }
    c.riders.push(new Rider(someone(), c, [x, y, z], true))
    if (mode !== 'car') return
    // Fares sit in the back.
    if (cop || (!/^(Taxi|Limo)$/.test(c.kind) && Math.random() < 0.5)) c.riders.push(new Rider(someone(), c, [-x, y, z], false))
    if (rear && !cop) for (const side of [-x, x]) if (Math.random() < (/^(Taxi|Limo)$/.test(c.kind) ? 0.62 : 0.16)) c.riders.push(new Rider(someone(), c, [side, y, z - rear], false))
  }
  /** Somebody opens the door and runs, or falls out of it. With `flight` it is off a motorbike, at that speed. */
  getOut(car: Vehicle, r: Rider, flight?: Vector3, by: Attacker = 'world') {
    const side = Math.sign(r.seat[0]) || -1, at = car.local(side * (car.spec.size[0] / 2 + 0.6), 0.1, r.seat[2] + 0.15), dead = r.dead
    car.leave(r)
    // The same person if possible, or at least somebody nobody misses.
    const all = [...this.crowd, ...this.pool].filter(n => n.part === 'citizen' && n.look === r.figure.look && (n.idle || (!n.onDown && flatDistance(n.node.position, G.player!.position) > 25 && this.hidden(n.node.position.x, n.node.position.z))))
    const n = all[0]
    if (n) n.spawn('citizen', at.x, at.y, at.z, 'fists')
    const who = n ?? this.recruit('citizen', at, 'fists')
    if (!who) return
    if (flight) {
      who.turnTo(car.yaw)
      who.damage(dead || flight.length() > 13 ? 1e4 : flight.length() * 3, by, flight.scale(95))
      if (!who.down) { who.scare(car.node.position, 16); who.fell(flight.scale(95)) }
      return
    }
    who.turnTo(car.yaw + side * Math.PI / 2)
    if (dead) who.damage(1e4, 'world', new Vector3(Math.sin(car.yaw + side * 1.57) * 60, 0, Math.cos(car.yaw + side * 1.57) * 60))
    else who.scare(car.node.position, 16)
  }
  onDestroy() { if (G.traffic === this) G.traffic = null }

  /** A new car, far below the map until someone places it. */
  async create(kind: string): Promise<Vehicle | null> {
    const e = await this.instantiate(vehicleFile(kind), { x: rand(-300, 300), y: -11, z: rand(-300, 300) })
    return e.get(Vehicle)
  }
  /** Borrows someone from the reserve. */
  recruit(role: Role, at: Vector3, weapon: WeaponId, part: Part = role): Npc | null {
    const n = this.pool.find(p => p.idle && p.part === part) ?? this.pool.filter(p => p.part === part && p.down && p.downTime > 2 && !p.onDown).sort((x, y) => y.downTime - x.downTime)[0]
    if (!n) return null
    n.spawn(role, at.x, at.y, at.z, weapon)
    return n
  }
  /** Sends a car through the streets from crossing (i, j) on. Missions use it for whoever has to be followed. */
  roam(car: Vehicle, i: number, j: number, heading: number) {
    const way = WAYS[heading % 4]!
    car.place(laneX(i, way, LANES[0]) + way[0] * 20, 0.15, laneZ(j, way, LANES[0]) + way[1] * 20, Math.atan2(way[0], way[1]))
    car.driver = 'traffic'
    car.handbrake = false
    const ni = i + way[0], nj = j + way[1]
    this.routes.set(car, { i: ni, j: nj, way, next: this.choose(ni, nj, way), blocked: 0, back: 0 })
  }
  /** The hero wants the car. Whoever is alive in it runs, and a dead driver has to make room. */
  ejectDriver(car: Vehicle) {
    this.routes.delete(car)
    car.runaway = car.panic = 0
    for (const r of [...car.riders]) if (r.driver || !r.dead) this.getOut(car, r)
  }

  private hidden(x: number, z: number): boolean {
    const eye = G.camera
    if (!eye) return true
    const dx = x - eye.node.position.x, dz = z - eye.node.position.z, d = Math.hypot(dx, dz)
    return d > 125 || Math.abs(angleDelta(eye.yaw, Math.atan2(dx, dz))) > 1.05
  }
  private clear(x: number, z: number, space: number): boolean {
    for (const c of G.cars) if (Math.hypot(c.node.position.x - x, c.node.position.z - z) < space) return false
    return true
  }
  /** A stretch of road near the hero but out of sight. */
  private spot(least: number, lane: number, tries = 24): { x: number; z: number; i: number; j: number; way: Way } | null {
    const p = G.player?.position
    if (!p) return null
    for (let n = 0; n < tries; n++) {
      const way = pick(WAYS), i = Math.floor(rand(0, BLOCKS + 1)), j = Math.floor(rand(0, BLOCKS + 1))
      if (!inside(i - way[0], j - way[1])) continue
      const back = rand(18, PITCH - 18)
      const x = way[0] ? roadLine(i) - way[0] * back : laneX(i, way, lane), z = way[1] ? roadLine(j) - way[1] * back : laneZ(j, way, lane)
      const d = Math.hypot(x - p.x, z - p.z)
      if (d < least || d > 190 || (this.time.elapsed > 3 && !this.hidden(x, z)) || !this.clear(x, z, 11)) continue
      return { x, z, i, j, way }
    }
    return null
  }
  private placeCar(car: Vehicle, least = 60) {
    const s = this.spot(least, LANES[0])
    if (!s) return
    car.reset()
    car.place(s.x, 0.15, s.z, Math.atan2(s.way[0], s.way[1]))
    car.driver = 'traffic'
    car.handbrake = false
    this.routes.set(car, { i: s.i, j: s.j, way: s.way, next: this.choose(s.i, s.j, s.way), blocked: 0, back: 0 })
  }
  private park(car: Vehicle, least = 60) {
    const s = this.spot(least, LANES[1] + 0.75)
    if (!s) return
    car.reset()
    car.place(s.x, 0.15, s.z, Math.atan2(s.way[0], s.way[1]))
  }
  private placePerson(n: Npc, least = 35) {
    const p = G.player?.position
    if (!p) return
    for (let k = 0; k < 12; k++) {
      const i = clamp(Math.round((p.x - blockCenter(0)) / PITCH + rand(-1.4, 1.4)), 0, BLOCKS - 1), j = clamp(Math.round((p.z - blockCenter(0)) / PITCH + rand(-1.4, 1.4)), 0, BLOCKS - 1)
      n.stroll(i, j)
      const d = flatDistance(n.node.position, p)
      if (d > least && d < 120 && (this.time.elapsed < 4 || this.hidden(n.node.position.x, n.node.position.z))) return
    }
    n.remove()
  }
  private choose(i: number, j: number, way: Way): Way {
    const options = WAYS.filter(w => (w[0] !== -way[0] || w[1] !== -way[1]) && inside(i + w[0], j + w[1]))
    // Straight on is twice as likely.
    return pick(options.length ? [...options, ...options.filter(w => w === way)] : [[-way[0], -way[1]] as Way])
  }

  onUpdate(dt: number) {
    const player = G.player
    if (!player || dt <= 0) return
    for (const [car, route] of this.routes) {
      if (car.driver !== 'traffic' || car.runaway > 0) { this.routes.delete(car); continue }
      this.steer(car, route, dt)
    }
    if ((this.check -= dt) > 0) return
    this.check = 0.4
    this.seatDrivers()
    for (const [list, place] of [[this.fleet, this.placeCar], [this.standing, this.park]] as const) for (const c of list) {
      if (c.keep || c === player.car) continue
      const d = flatDistance(c.node.position, player.position), used = list === this.standing || c.driver === 'traffic'
      if (d > 215 || c.node.position.y < -3 || (d > 90 && (c.wrecked || !used) && this.hidden(c.node.position.x, c.node.position.z))) place.call(this, c)
    }
    for (const n of this.crowd) if (n.idle || flatDistance(n.node.position, player.position) > 135 || (n.down && n.downTime > 14 && this.hidden(n.node.position.x, n.node.position.z))) this.placePerson(n)
    for (const n of this.pool) if (!n.idle && !n.onDown && (flatDistance(n.node.position, player.position) > 170 || (n.down && n.downTime > 20))) n.remove()
  }

  /** Lane keeping, right of way at traffic lights and distance to whatever is ahead. */
  private steer(car: Vehicle, r: Route, dt: number) {
    const p = car.node.position, [dx, dz] = r.way, lane = LANES[0]
    const s = (roadLine(r.i) - p.x) * dx + (roadLine(r.j) - p.z) * dz
    const turning = r.next !== r.way
    const right = r.next[0] === dz && r.next[1] === -dx
    // The new lane starts before the middle of the crossing for right turns and after it for left turns.
    if (s < (turning ? (right ? lane + 6.5 : -lane + 7) : 0)) {
      r.way = r.next
      r.i += r.way[0]
      r.j += r.way[1]
      r.next = this.choose(r.i, r.j, r.way)
      return
    }
    const ahead = 6 + Math.abs(car.speed) * 0.55
    const tx = dx ? p.x + dx * ahead : laneX(r.i, r.way, lane), tz = dz ? p.z + dz * ahead : laneZ(r.j, r.way, lane)
    const bend = angleDelta(car.yaw, Math.atan2(tx - p.x, tz - p.z))

    const fear = car.panic > 0
    let target = turning && s < 26 ? (fear ? 9 : 6.5) : fear ? 24 : 12.5
    if (Math.abs(bend) > 0.35) target = 5.5
    const stop = s - 15.5
    if (!fear && stop > -1.5 && stop < 22 && !G.game?.mayGo(dz !== 0)) target = Math.min(target, Math.max(0, stop * 0.6))
    const gap = this.gap(car)
    if (gap < 18) target = Math.min(target, Math.max(0, (gap - 1.6) * 0.8))
    // Someone who has waited too long backs up a little and tries again.
    r.blocked = Math.abs(car.speed) < 0.5 && (target > 1 || gap < 3) ? r.blocked + dt : 0
    // Under fire, out of the door.
    if (fear && r.blocked > 1.3 && car.riders.length) { this.ejectDriver(car); car.driver = 'none'; car.throttle = 0; car.handbrake = true; return }
    if (r.blocked > 9 && r.back <= 0) { r.back = 1.4; r.blocked = 0 }
    if (r.back > 0) { r.back -= dt; car.handbrake = false; car.throttle = -0.6; car.steer = clamp(-bend * 2, -1, 1); return }
    car.steer = clamp(bend * 2.1, -1, 1)
    car.handbrake = target < 0.3 && car.speed < 1
    car.throttle = target < 0.3 && car.speed < 0.6 ? 0 : clamp((target - car.speed) * 0.45, -1, 0.75)
  }
  /** Free metres in front of the bumper. */
  gap(car: Vehicle): number {
    const p = car.node.position, yaw = car.yaw, s = Math.sin(yaw), c = Math.cos(yaw), front = car.spec.size[2] / 2
    let free = 99
    const see = (q: Vector3, half: number, length: number) => {
      const x = q.x - p.x, z = q.z - p.z
      if (Math.abs(x) > 26 || Math.abs(z) > 26) return
      const along = x * s + z * c, across = Math.abs(x * c - z * s)
      if (along > 0 && across < half + car.spec.size[0] / 2 + 0.25) free = Math.min(free, along - front - length)
    }
    for (const o of G.cars) if (o !== car) see(o.node.position, 0.95, 2.2)
    for (const n of G.npcs) if (!n.idle && !n.down) see(n.node.position, 0.35, 0.3)
    if (G.player && !G.player.car) see(G.player.position, 0.35, 0.3)
    return Math.max(0, free)
  }

  /** For a police car: a route that starts on the nearest road and heads for a place. */
  chaseRoute(from: Vector3, to: Vector3): Route {
    const i = clamp(Math.round((from.x - roadLine(0)) / PITCH), 0, BLOCKS), j = clamp(Math.round((from.z - roadLine(0)) / PITCH), 0, BLOCKS)
    const way = this.towards(i, j, to)
    return { i, j, way, next: way, blocked: 0, back: 0 }
  }
  towards(i: number, j: number, to: Vector3): Way {
    let best = WAYS[0]!, least = Infinity
    for (const w of WAYS) {
      if (!inside(i + w[0], j + w[1])) continue
      const d = Math.abs(roadLine(i + w[0]) - to.x) + Math.abs(roadLine(j + w[1]) - to.z)
      if (d < least) { least = d; best = w }
    }
    return best
  }
  /** Somewhere on a road, `least` to `most` metres away and out of view. */
  ambush(least: number, most: number): { x: number; z: number; yaw: number } | null {
    const p = G.player?.position
    for (let n = 0; n < 30 && p; n++) {
      const s = this.spot(least, LANES[0], 1)
      if (s && Math.hypot(s.x - p.x, s.z - p.z) < most) return { x: s.x, z: s.z, yaw: Math.atan2(p.x - s.x, p.z - s.z) }
    }
    return null
  }
  /** Height of a person standing on the pavement. */
  readonly floor = CURB + 0.05
}
