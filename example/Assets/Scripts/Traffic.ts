import { Vector3 } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { CURB } from './lib/layout'
import { Quality } from './lib/graphics'
import { G, type Attacker } from './lib/state'
import type { Lane, Point, Sample, Spot3 } from './lib/net'
import { CAST, THAI, anyone, personFile, type Part } from './lib/people'
import { Figure, Rider } from './lib/riders'
import { landHeight } from './lib/land'
import { town } from './lib/town'
import { angleDelta, cast, clamp, flatDistance, pick, rand } from './lib/util'
import Npc, { type Role } from './Npc'
import Vehicle from './Vehicle'
import { SPECS, specOf, vehicleFile } from './lib/vehicles'
import type { WeaponId } from './lib/weapons'

/** Kept ready for police, gangs and missions. */
const RESERVE: readonly Part[] = ['cop', 'gang', 'cop', 'swat', 'citizen', 'cop', 'gang', 'swat', 'soldier', 'gang', 'cop', 'gang', 'swat', 'citizen', 'soldier', 'cop', 'gang', 'swat', 'gang', 'cop', 'gang', 'soldier', 'gang', 'soldier', 'gang', 'soldier']
/** The way of a car: along its lane, over the next junction and into the street after it. */
export interface Route {
  lane: Lane; track: number; next: Lane | null; nextTrack: number
  /** Points ahead and the one that is heading for. */
  way: Spot3[]; k: number
  /** Where in `way` the stop line is, and where the next street begins. */
  stop: number; begin: number
  blocked: number; back: number
  /** Grows while the car is off its way or cannot move. */
  lost?: number
}
/** Places for bikes beside a stand: metres to its right and ahead. */
const BAYS = [[2, 0.4], [2.9, 0.4], [3.8, 0.4], [-2.1, 0.4], [-3, 0.4], [-3.9, 0.4], [4.7, 0.4], [-4.8, 0.4]] as const
const from = new Vector3(), to = new Vector3()
/** Metres per second by class of street. */
const PACE = [6, 6.5, 11, 12.5, 14, 20] as const
/** What does not fit into the lanes between the houses. */
const WIDE = /^(CityBus|Limo|Ambulance|Van)$/

const FARES = /^(Taxi|Limo|ThaiTaxi|ThaiTaxiDuo|TukTuk)$/

/** Fills the streets around the hero with cars and people, and drives the cars. */
export default class Traffic extends Behaviour {
  /** Moving cars. 0 = as many as suit the town. @range 0 40 1 */
  cars = 0
  /** Cars at the kerb. @range 0 30 1 */
  parked = 0
  /** People on the pavement. @range 0 60 1 */
  people = 0

  private readonly routes = new Map<Vehicle, Route>()
  private readonly fleet: Vehicle[] = []
  private readonly standing: Vehicle[] = []
  private readonly crowd: Npc[] = []
  private readonly pool: Npc[] = []
  private readonly drivers: Npc[] = []
  private readonly queue: Vehicle[] = []
  stands: readonly (readonly [number, number, number])[] = []
  private check = 0

  async onStart() {
    G.traffic = this
    const t = town(), usual = t.crowd
    const person = async (list: Npc[], part: Part, look: string) => {
      const n = (await this.instantiate(personFile(look), { x: 0, y: -8, z: 0 })).get(Npc)
      if (!n) return null
      n.part = part
      if (part !== 'citizen') await n.arm()
      list.push(n)
      return n
    }
    // All at once, behind the loading screen, so the models load side by side.
    // Where only a server runs, nobody would see them: players bring the traffic around them along.
    const empty = this.net.launch?.role === 'server', share = empty ? 0 : Quality.crowd, few = (n: number) => Math.round(n * share)
    const count = <T>(n: number, make: (n: number) => Promise<T>) => Array.from({ length: n }, (_, k) => make(k))
    await Promise.all([
      ...count(few(this.cars || usual.cars), async n => { const c = await this.create(t.cars[n % t.cars.length]!); if (c) { this.fleet.push(c); this.placeCar(c, 25) } }),
      ...count(few(this.parked || usual.parked), async n => { const c = await this.create(t.standing[n % t.standing.length]!); if (c) { this.standing.push(c); this.park(c, 12) } }),
      ...count(few(this.people || usual.people), async n => { const p = await person(this.crowd, 'citizen', t.cast.citizen[n % t.cast.citizen.length]!); if (p) this.placePerson(p, 8) }),
      // To try out, where the game begins.
      ...t.starters.map(async ([kind, x, z, yaw], k) => { const c = await this.create(kind); if (c) { c.settle(x, 0.15, z, yaw); c.tag = `starter ${k}` } }),
      // Two stands of motorcycle taxis are staffed: those nearest to the hero.
      ...count(t.wins.length && !empty ? 4 : 0, async n => { const p = await person(this.drivers, 'citizen', t.winners[n % t.winners.length]!); if (p) p.remove() }),
      ...count(t.wins.length && !empty ? 6 : 0, async () => { const c = await this.create('WinBike'); if (c) this.queue.push(c) }),
      ...(empty ? [] : RESERVE).map(part => person(this.pool, part, anyone(part))),
    ])
    this.wants = { fleet: this.fleet.length, standing: this.standing.length, queue: this.queue.length }
  }
  /** People who only ever sit in cars. */
  readonly figures: Figure[] = []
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
      if (c.puppet || c.riders.length || c.wrecked || c.runaway > 0 || (c.driver !== 'traffic' && c.driver !== 'cop') || c.spec.mode === 'tank') continue
      this.board(c)
    }
    // Nobody stays beside a dead driver.
    for (const c of G.cars) if (!c.puppet && c.riders.length && c.runaway <= 0 && c.driver === 'none' && Math.abs(c.speed) < 4 && c.node.position.y > -3) for (const r of [...c.riders]) if (!r.dead && !r.figure.cop) this.getOut(c, r)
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
    if (cop || (!FARES.test(c.kind) && x !== 0 && Math.random() < 0.5)) c.riders.push(new Rider(someone(), c, [-x, y, z], false))
    if (rear && !cop) for (const side of x ? [-x, x] : [-0.3, 0.3]) if (Math.random() < (FARES.test(c.kind) ? 0.62 : 0.16)) c.riders.push(new Rider(someone(), c, [side, y, z - rear], false))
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
    if (!Object.hasOwn(SPECS, kind)) return null
    const k = this.spare.findIndex(c => c.kind === kind), old = this.spare[k]
    if (old) { this.spare.splice(k, 1); old.entity.enabled = true; old.reset(); old.place(rand(-300, 300), -11, rand(-300, 300), 0); return old }
    const e = await this.instantiate(vehicleFile(kind), { x: rand(-300, 300), y: -11, z: rand(-300, 300) })
    const c = e.get(Vehicle)
    if (c) c.tag = ''
    return c
  }
  // --- Playing together ---------------------------------------------------------------------------------------------------
  /** Vehicles and people that nobody needs just now. */
  private readonly spare: Vehicle[] = []
  private readonly strangers: Npc[] = []
  /** Somebody whom another computer moves. */
  async stranger(look: string, player = false): Promise<Npc | null> {
    if (look !== 'Hero' && ![CAST, THAI].some(c => Object.values(c).some(l => (l as readonly string[]).includes(look)))) look = player ? 'Hero' : anyone('citizen')
    // Whoever has not been needed for longest goes, or everybody who was ever met would stay in memory.
    const idle = this.strangers.filter(n => n.idle && n.look !== look)
    for (const n of idle.slice(0, Math.max(0, idle.length - 40))) { this.strangers.splice(this.strangers.indexOf(n), 1); n.entity.destroy() }
    const k = this.strangers.findIndex(n => n.idle && n.look === look), old = this.strangers[k]
    // Taken at once, or two would get the same one. Out of sight until it is moved from elsewhere: whoever stands on the street counts as somebody of this computer.
    if (old) { this.strangers.splice(k, 1); this.strangers.push(old); old.idle = false; old.node.position.y = -8; return old }
    const n = (await this.instantiate(personFile(look), { x: 0, y: -8, z: 0 })).get(Npc)
    if (n) { n.idle = false; this.strangers.push(n) }
    return n
  }
  /** Out of the world, but ready to be used again. */
  retire(car: Vehicle) {
    this.forget(car)
    G.wanted?.forget(car)
    G.online?.release(car)
    if (car.tag) return
    if (this.spare.length > 30) { this.spare.shift()!.entity.destroy() }
    car.keep = false
    car.reset()
    car.place(0, -11, 0, 0)
    car.entity.enabled = false
    this.spare.push(car)
  }
  /** Another computer moves it from now on. */
  forget(car: Vehicle) { this.routes.delete(car); for (const list of [this.fleet, this.standing, this.queue]) { const k = list.indexOf(car); if (k >= 0) list.splice(k, 1) } }
  /** From now on it is moved here. Whoever was on the way somewhere goes on. */
  adopt(car: Vehicle) {
    if (car.tag || car.keep || this.fleet.includes(car) || this.standing.includes(car)) return
    if (car.driver === 'traffic') {
      this.fleet.push(car)
      const p = car.node.position, s = town().net.nearest(p, p.y, l => !l.street.quiet && Math.abs(angleDelta(town().net.at(l, l.length / 2).yaw, car.yaw)) < 1.2)
      if (s) { const route = this.plan(car, s.lane, Math.floor(rand(0, this.tracks(s.lane)))); while (route.k < route.stop && this.along(route, p) > -1) route.k++; this.routes.set(car, route) } else car.driver = 'none'
    } else { if (car.driver === 'cop') { car.driver = 'none'; car.throttle = 0; car.siren = false } this.standing.push(car) }
  }
  /** Empties the streets, for whoever comes to a town where others are already. */
  sweep() {
    for (const c of [...this.fleet, ...this.standing]) if (c !== G.player?.car) { c.reset(); c.place(rand(-300, 300), -11, rand(-300, 300), 0); this.routes.delete(c) }
    for (const b of this.queue) if (b !== G.player?.car) { b.reset(); b.place(rand(-300, 300), -11, rand(-300, 300), 0) }
    for (const n of [...this.crowd, ...this.pool, ...this.drivers]) n.remove()
    this.stands = []
  }
  private wants = { fleet: 0, standing: 0, queue: 0 }
  private growing = false
  /** Whoever has given cars away gets new ones. */
  private refill() {
    if (this.growing) return
    const t = town(), { wants } = this, list = this.fleet.length < wants.fleet ? this.fleet : this.standing.length < wants.standing ? this.standing : this.queue.length < wants.queue ? this.queue : null
    if (!list) return
    this.growing = true
    void this.create(list === this.fleet ? pick(t.cars) : list === this.standing ? pick(t.standing) : 'WinBike').then(c => { if (c) list.push(c) }).finally(() => { this.growing = false })
  }
  /** Borrows someone from the reserve. */
  recruit(role: Role, at: Vector3, weapon: WeaponId, part: Part = role): Npc | null {
    const n = this.pool.find(p => p.idle && p.part === part) ?? this.pool.filter(p => p.part === part && p.down && p.downTime > 2 && !p.onDown).sort((x, y) => y.downTime - x.downTime)[0]
    if (!n) return null
    n.spawn(role, at.x, at.y, at.z, weapon)
    return n
  }
  /** Sends a car through the streets from the place nearest to `near` on. Missions use it for whoever has to be followed. */
  roam(car: Vehicle, near: Point) {
    const s = town().net.nearest(near, 0, l => l.street.kind > 1 && !l.street.quiet && l.length > 30)
    if (s) this.launch(car, s)
  }
  private launch(car: Vehicle, s: Sample) {
    const { net } = town(), route = this.plan(car, s.lane, Math.floor(rand(0, this.tracks(s.lane)))), p = net.beside(s, net.offset(s.lane, route.track))
    while (route.k < route.stop && this.along(route, p) > -1) route.k++
    car.place(p.x, p.y + 0.15, p.z, p.yaw)
    car.driver = 'traffic'
    car.handbrake = false
    this.routes.set(car, route)
  }
  /** The hero wants the car. Whoever is alive in it runs, and a dead driver has to make room. */
  ejectDriver(car: Vehicle) {
    this.routes.delete(car)
    car.runaway = car.panic = 0
    for (const r of [...car.riders]) if (r.driver || !r.dead) this.getOut(car, r)
  }

  private hidden(x: number, z: number): boolean {
    if (G.online?.watched(x, z)) return false
    const eye = G.camera
    if (!eye) return true
    const dx = x - eye.node.position.x, dz = z - eye.node.position.z, d = Math.hypot(dx, dz)
    return d > 125 * this.wide || Math.abs(angleDelta(eye.yaw, Math.atan2(dx, dz))) > 1.05
  }
  private clear(x: number, z: number, space: number): boolean {
    for (const c of G.cars) if (Math.hypot(c.node.position.x - x, c.node.position.z - z) < space) return false
    return true
  }
  /** In the open country one sees further, and there are fewer roads: everything happens in a wider circle. */
  private get wide(): number { const p = G.player?.position; return p && !town().inCity(p) ? 1.7 : 1 }
  /** A stretch of road near the hero but out of sight. */
  private spot(least: number, fits: (s: Sample) => boolean, tries = 40, aside = 0): Sample | null {
    const p = G.player?.position, { net } = town()
    if (!p) return null
    for (let n = 0; n < tries; n++) {
      const s = net.random(p, 190 * this.wide, q => !q.lane.street.quiet && q.s > q.lane.cut[0] + 3 && q.s < q.lane.length - q.lane.cut[1] - 3 && fits(q))
      if (!s) continue
      const q = aside ? net.beside(s, net.hand * aside) : s, d = Math.hypot(q.x - p.x, q.z - p.z)
      if (d < least || (this.time.elapsed > 3 && !this.hidden(q.x, q.z)) || !this.clear(q.x, q.z, 9)) continue
      return s
    }
    return null
  }
  /** Lanes for moving cars in one direction. */
  private tracks(l: Lane): number { return l.street.offsets ? 1 : l.street.lanes > 2 && l.street.kind < 5 ? l.street.lanes - 1 : l.street.lanes }
  private placeCar(car: Vehicle, least = 60) {
    const wide = WIDE.test(car.kind), s = this.spot(least, q => q.lane.street.kind > 1 || (!wide && Math.random() < 0.3))
    if (!s) return
    car.reset()
    this.launch(car, s)
  }
  private park(car: Vehicle, least = 60) {
    const t = town(), bike = !!car.spec.bike
    let aside = 0
    const s = this.spot(least, q => { aside = t.kerb(q.lane.street, bike) ?? 0; return !!aside && q.y < 0.5 && q.s > q.lane.cut[0] + 9 && q.s < q.lane.length - q.lane.cut[1] - 9 }, 24)
    if (!s) return
    const p = t.net.beside(s, t.net.hand * aside)
    car.reset()
    car.place(p.x, aside > s.lane.street.width / 2 ? 0.3 : 0.15, p.z, p.yaw + (bike && t.bangkok ? 0.9 : 0))
  }
  private placePerson(n: Npc, least = 35) {
    const p = G.player?.position, { walks } = town()
    if (!p) return
    for (let k = 0; k < 14; k++) {
      const s = walks.random(p, 118)
      if (!s) continue
      const q = walks.point(...s), d = Math.hypot(q.x - p.x, q.z - p.z)
      if (d > least && (this.time.elapsed < 4 || this.hidden(q.x, q.z))) { n.stroll(...s); return }
    }
    n.remove()
  }
  /** Drivers and bikes at the stands of the motorcycle taxis nearest to the hero. */
  private staff() {
    const p = G.player!.position, { wins } = town()
    if (!wins.length || this.drivers.length < 4 || this.queue.length < 6) return
    const near = [...wins].map(w => [Math.hypot(w[0] - p.x, w[1] - p.z), w] as const).filter(([d]) => d < 160).sort((a, b) => a[0] - b[0]).slice(0, 2).map(([, w]) => w)
    if (near.length === this.stands.length && near.every(w => this.stands.includes(w))) {
      // The drivers here may have belonged to another player who has gone.
      this.stands.forEach((w, n) => { if (this.hidden(w[0], w[1])) this.post(w, n, true) })
      return
    }
    // Those who are in view stay.
    if (this.time.elapsed > 4 && [...near, ...this.stands].some(w => near.includes(w) !== this.stands.includes(w) && !this.hidden(w[0], w[1]))) return
    near.forEach((w, n) => {
      if (this.stands[n] === w) return
      const yaw = w[2] * Math.PI / 180, s = Math.sin(yaw), c = Math.cos(yaw), at = (right: number, ahead: number) => [w[0] + c * right + s * ahead, w[1] - s * right + c * ahead] as const
      this.post(w, n)
      // Bikes stand wherever there is room beside it.
      let used = 0
      for (const [right, ahead] of BAYS) {
        const b = this.queue[n * 3 + used], [x, z] = at(right, ahead)
        if (used > 2 || !b) break
        if (b === G.player!.car || b.keep) { used++; continue }
        if (!this.clear(x, z, 0.7) || !this.free(x, z, yaw + 0.35)) continue
        b.reset(); b.place(x, 0.22, z, yaw + 0.35); used++
      }
      // Those without room wait below the map.
      for (; used < 3; used++) { const b = this.queue[n * 3 + used]; if (b && b !== G.player!.car && !b.keep) b.place(rand(-300, 300), -11, rand(-300, 300), 0) }
    })
    this.stands = near
  }

  /** Puts the drivers of a stand in their places, unless somebody else's are there. `missing`: only those who are not there. */
  private post(w: readonly [number, number, number], n: number, missing = false) {
    const yaw = w[2] * Math.PI / 180, s = Math.sin(yaw), c = Math.cos(yaw)
    for (let k = 0; k < 2; k++) {
      const d = this.drivers[n * 2 + k], right = k * 1.1 - 0.5, ahead = 0.75 + k * 0.2, x = w[0] + c * right + s * ahead, z = w[1] - s * right + c * ahead
      if (!d || (missing && !d.idle && Math.hypot(d.node.position.x - x, d.node.position.z - z) < 6)) continue
      if (![...G.npcs].some(n => n.puppet && !n.idle && Math.hypot(n.node.position.x - x, n.node.position.z - z) < 0.8)) d.wait(x, z, yaw + (k ? -0.5 : 0.35))
    }
  }

  /** Whether a motorbike can stand here: level ground below, and nothing in the way from wheel to wheel. */
  private free(x: number, z: number, yaw: number): boolean {
    const s = Math.sin(yaw), c = Math.cos(yaw)
    for (const d of [-0.9, 0, 0.9]) {
      const hit = cast(this.scene, from.set(x + s * d, 2.6, z + c * d), to.set(x + s * d, -1, z + c * d))
      if (!hit || hit.point.y > 0.3) return false
    }
    for (const w of [-0.3, 0.3]) if (cast(this.scene, from.set(x - s * 1.1 + c * w, 0.6, z - c * 1.1 - s * w), to.set(x + s * 1.1 + c * w, 0.6, z + c * 1.1 - s * w))) return false
    return true
  }

  // --- Ways ---------------------------------------------------------------------------------------------------------------
  private choose(car: Vehicle, l: Lane, track: number): Lane | null {
    const { net } = town(), wide = WIDE.test(car.kind), end = net.at(l, l.length).yaw, last = this.tracks(l) - 1
    const options = net.nodes[l.to]!.out.filter(o => o !== l.back && !o.street.quiet)
    if (!options.length) return l.back
    const weights = options.map(o => {
      const turn = angleDelta(end, net.at(o, 0).yaw) * net.hand, straight = Math.abs(turn) < 0.5
      if (Math.abs(turn) > 2.7) return 0.001
      // Turns are made from the lane on that side.
      const side = straight || last === 0 ? 1 : turn > 0 ? (track === last ? 1 : 0.05) : track === 0 ? 1 : 0.05
      return (straight ? 2.2 : 1) * side * (o.street.kind < 2 ? (wide ? 0.002 : l.street.kind < 2 ? 1 : 0.22) : 1)
    })
    let r = Math.random() * weights.reduce((a, b) => a + b, 0)
    return options.find((_, k) => (r -= weights[k]!) < 0) ?? options[0]!
  }
  private plan(car: Vehicle, lane: Lane, track: number): Route {
    const { net } = town(), next = this.choose(car, lane, track), own = net.path(lane, track), way = [...own], stop = way.length - 1
    let nextTrack = 0
    if (next) {
      nextTrack = clamp(this.tracks(next) === this.tracks(lane) ? track : track === 0 ? 0 : this.tracks(next) - 1, 0, this.tracks(next) - 1)
      const to = net.path(next, nextTrack)
      way.push(...net.bend(own, to))
      const begin = way.length
      way.push(...to)
      return { lane, track, next, nextTrack, way, k: 1, stop, begin, blocked: 0, back: 0 }
    }
    return { lane, track, next, nextTrack, way, k: 1, stop, begin: way.length, blocked: 0, back: 0 }
  }
  /** Metres that a place lies beyond the point the route heads for. */
  private along(r: Route, p: Point): number {
    const b = r.way[r.k]!, a = r.way[r.k - 1] ?? b, dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1
    return ((p.x - b.x) * dx + (p.z - b.z) * dz) / l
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
    this.staff()
    // Players who are close together fill the streets together.
    const share = 1 / (1 + (G.online?.company(200) ?? 0))
    if (G.online?.playing) this.refill()
    for (const [list, place] of [[this.fleet, this.placeCar], [this.standing, this.park]] as const) for (const [k, c] of [...list].entries()) {
      if (c.keep || c === player.car) continue
      const { x, y, z } = c.node.position, d = flatDistance(c.node.position, player.position), used = list === this.standing || c.driver === 'traffic'
      // It rolls on with a dead driver, or the hero has shot at it: it stays where it is for a good while.
      const scene = c.runaway > 0 || c.riders.some(r => r.dead) || c.hitByHero
      const strayed = used && list === this.fleet && !this.routes.has(c), stuck = d > 45 && (this.routes.get(c)?.lost ?? 0) > 12, left = d > (scene ? 150 : 90) && (c.wrecked || !used)
      const last = list === this.fleet ? this.wants.fleet : this.wants.standing
      // Helicopters and boats of a mission have no place among parked cars once they are not needed any more.
      const extra = k >= last || c.spec.mode !== 'car'
      if (extra || k >= last * share) {
        // What stands about near the hero may be the car they have just got out of.
        const stays = (scene || c.driver === 'none') && d < (scene ? 150 : 90)
        if (y < -3 || stays || !this.hidden(x, z)) { if (y < -3 && extra) this.retire(c); continue }
        if (extra) this.retire(c); else { c.reset(); c.place(rand(-300, 300), -11, rand(-300, 300), 0); this.routes.delete(c) }
        continue
      }
      // Somebody else is there: they take it over as soon as nobody here is near.
      if (y > -3 && !c.wrecked && G.online?.near(c.node.position, 110)) continue
      // Nothing ever goes away before the eyes of the hero.
      if (d > 215 * this.wide || y < -3 || (((strayed && !scene && d > 40) || stuck || left) && this.hidden(x, z))) place.call(this, c)
    }
    const crowd = Math.ceil(this.crowd.length * share)
    for (const [k, n] of this.crowd.entries()) if (k >= crowd) { if (!n.idle && this.hidden(n.node.position.x, n.node.position.z)) n.remove() } else if (n.idle || (flatDistance(n.node.position, player.position) > 135 && !this.seenByOthers(n)) || (n.down && n.downTime > 14 && this.hidden(n.node.position.x, n.node.position.z))) this.placePerson(n)
    for (const n of this.pool) if (!n.idle && !n.onDown && (flatDistance(n.node.position, player.position) > 170 || (n.down && n.downTime > 20)) && !this.seenByOthers(n)) n.remove()
  }

  private seenByOthers(n: Npc): boolean { return G.online?.watched(n.node.position.x, n.node.position.z) ?? false }

  /** Lane keeping, right of way at traffic lights and distance to whatever is ahead. */
  private steer(car: Vehicle, r: Route, dt: number) {
    const p = car.node.position, { net } = town()
    let beyond = this.along(r, p)
    while (beyond > -0.4 && r.k < r.way.length - 1) { r.k++; beyond = this.along(r, p) }
    if (r.next && r.k > r.begin) { const { next, nextTrack } = r, q = this.plan(car, next, nextTrack); q.k = Math.min(q.stop, r.k - r.begin); Object.assign(r, q, { back: r.back, blocked: r.blocked, lost: r.lost }); while (this.along(r, p) > -0.4 && r.k < r.way.length - 1) r.k++; beyond = this.along(r, p) }
    // The street ends at the edge of the map. Someone else comes from there later.
    if (!r.next && r.k >= r.way.length - 1 && beyond > -3) { this.routes.delete(car); car.throttle = 0; car.handbrake = true; return }

    // A point further ahead on the way.
    const look = (d: number): Point => {
      let x = p.x, z = p.z
      for (let k = r.k; k < r.way.length; k++) {
        const q = r.way[k]!, l = Math.hypot(q.x - x, q.z - z)
        if (l >= d) return { x: x + (q.x - x) * d / l, z: z + (q.z - z) * d / l }
        d -= l; x = q.x; z = q.z
      }
      return { x, z }
    }
    // Back to the line first, then on.
    const from = r.way[r.k - 1]!, on = r.way[r.k]!, l = Math.hypot(on.x - from.x, on.z - from.z) || 1, ahead = 3.6 + car.spec.size[2] * 0.32 + Math.abs(car.speed) * 0.42
    const off = ((p.x - from.x) * (on.z - from.z) - (p.z - from.z) * (on.x - from.x)) / l
    r.lost = Math.max(0, (r.lost ?? 0) + (Math.abs(off) > 4 || car.node.up.y < 0.7 ? dt : -dt * 0.4))
    const to = look(ahead), far = look(ahead + 9)
    const s = Math.max(0, 1 - ahead / Math.max(ahead, -beyond || 0.01)), pull = -beyond > ahead ? off : off * s
    to.x -= (on.z - from.z) / l * pull; to.z += (on.x - from.x) / l * pull
    const bend = angleDelta(car.yaw, Math.atan2(to.x - p.x, to.z - p.z)), curve = Math.abs(angleDelta(Math.atan2(to.x - p.x, to.z - p.z), Math.atan2(far.x - to.x, far.z - to.z)))

    const fear = car.panic > 0, kind = r.lane.street.kind
    let target = Math.min(fear ? 24 : PACE[kind]!, car.spec.top * 0.7)
    if (curve > 0.2) target = Math.min(target, Math.max(fear ? 8 : 5, (fear ? 24 : 15) * (1 - curve)))
    if (Math.abs(bend) > 0.35) target = Math.min(target, 5)
    // Metres to the stop line.
    let stop = -beyond - car.spec.size[2] / 2 - 0.6
    for (let k = r.k; k < r.stop; k++) stop += Math.hypot(r.way[k + 1]!.x - r.way[k]!.x, r.way[k + 1]!.z - r.way[k]!.z)
    if (r.k > r.stop) stop = -99
    const node = net.nodes[r.lane.to]!
    if (!fear && stop > -2 && stop < 26) {
      if (node.signal >= 0) {
        if (net.nodes[r.lane.from]!.signal !== node.signal && !G.game?.mayGo(Math.abs(Math.cos(net.at(r.lane, r.lane.length).yaw)) > 0.7071)) target = Math.min(target, Math.max(0, stop * 0.6))
      } else if (r.next && r.next.street.kind > kind) target = Math.min(target, Math.max(3.2, stop * 0.7))
    }
    const gap = this.gap(car)
    if (gap < 18) target = Math.min(target, Math.max(0, (gap - 1.6) * 0.8))
    // Someone who has waited too long backs up a little and tries again.
    r.blocked = Math.abs(car.speed) < 0.5 && (target > 1 || gap < 3) ? r.blocked + dt : 0
    // Under fire, out of the door.
    if (fear && r.blocked > 1.3 && car.riders.length) { this.ejectDriver(car); car.driver = 'none'; car.throttle = 0; car.handbrake = true; return }
    if (r.blocked > 9 && r.back <= 0) { r.back = 1.4; r.blocked = 0; r.lost += 10 }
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
      if (Math.abs(x) > 26 || Math.abs(z) > 26 || Math.abs(q.y - p.y) > 3) return
      const along = x * s + z * c, across = Math.abs(x * c - z * s)
      if (along > 0 && across < half + car.spec.size[0] / 2 + 0.25) free = Math.min(free, along - front - length)
    }
    for (const o of G.cars) if (o !== car) see(o.node.position, 0.95, 2.2)
    for (const n of G.npcs) if (!n.idle && !n.down) see(n.node.position, 0.35, 0.3)
    if (G.player && !G.player.car) see(G.player.position, 0.35, 0.3)
    return Math.max(0, free)
  }

  /** Somewhere on a road, `least` to `most` metres away and out of view. */
  ambush(least: number, most: number): { x: number; y: number; z: number; yaw: number } | null {
    const p = G.player?.position
    // On a viaduct or under it, but on any slope.
    const high = p ? p.y - landHeight(p.x, p.z) : 0
    for (let n = 0; n < 30 && p; n++) {
      const s = this.spot(least, q => q.lane.street.kind > 1 && Math.abs(q.y - landHeight(q.x, q.z) - high) < 4 && Math.abs(q.y - p.y) < 30, 1)
      if (s && Math.hypot(s.x - p.x, s.z - p.z) < most) { const q = town().net.beside(s, town().net.offset(s.lane, 0)); return { x: q.x, y: q.y, z: q.z, yaw: s.yaw } }
    }
    return null
  }
  /** Height of a person standing on the pavement. */
  readonly floor = CURB + 0.05
}
