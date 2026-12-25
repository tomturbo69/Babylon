/** Cars that keep their lane, their distance and the rules: limits, lights, stop signs, right of way, and never blocking a junction. */
import { Lane, type LaneLink, type LanePoint, type StreetGraph, type Track } from './lanes'

export interface StreetObstacle { x: number; y: number; z: number; radius: number; /** Speed along its own way in m/s, if it moves. */ vx?: number; vz?: number }
/** m/s². What drivers use, and the most brakes can do. */
const ACCELERATE = 2.6, BRAKE = 2.4, HARD = 8.5
/** Metres between bumpers at a standstill, and seconds behind the car in front. */
const DISTANCE = 2.2, HEADWAY = 1.3
/** Seconds a change of lanes takes. */
const CHANGE = 2.6
const STEP = 0.05

export class StreetCar {
  /** Where its middle is: `s` metres along `on`. */
  on: Track
  s: number
  /** Metres per second. */
  v = 0
  a = 0
  /** Which way it takes at the end of its lane. */
  next: LaneLink | null = null
  /** Ways to take after that; without any it wanders. */
  route: LaneLink[] = []
  /** The junction way it has been cleared for. */
  pass: LaneLink | null = null
  /** The speed it wants to have now, for cars that something else moves. */
  target = 0
  /** Set to move the car yourself: call `follow` with its real place and drive towards `aim()` with `target` speed. */
  driven = false
  /** At the end of a street that leads nowhere. */
  done = false
  /** Seconds it has stood at a junction. */
  wait = 0
  /** Has come to a halt at the line, and when. */
  halted = false
  arrived = 0
  /** Metres it still is to the right of its lane while changing. */
  offset = 0
  offsetFrom = 0
  changing = 0
  cool = 0
  blocked = false
  /** Multiplies speed limits: people differ. */
  temper = 1
  constructor(lane: Lane, s: number, readonly length = 4.6, readonly width = 1.9) { this.on = lane; this.s = s }
  get lane(): Lane | null { return this.on instanceof Lane ? this.on : null }
  get front(): number { return this.s + this.length / 2 }
  get rear(): number { return this.s - this.length / 2 }

  /** Where the car is, from both axles, so that it turns like one. */
  pose(out: LanePoint): LanePoint {
    const half = this.length * 0.3, a = this.ahead(half), b = this.ahead(-half)
    const dx = a.x - b.x, dz = a.z - b.z, flat = Math.hypot(dx, dz) || 1e-6
    out.x = (a.x + b.x) / 2; out.y = (a.y + b.y) / 2; out.z = (a.z + b.z) / 2
    out.yaw = Math.atan2(dx, dz); out.pitch = -Math.atan2(a.y - b.y, flat)
    if (this.offset) {
      out.x += (dz / flat) * this.offset; out.z -= (dx / flat) * this.offset
      const t = 1 - this.changing / CHANGE, sideways = (-this.offsetFrom * 6 * t * (1 - t)) / CHANGE
      out.yaw += Math.atan2(sideways, Math.max(4, this.v))
    }
    return out
  }
  private before: Track | null = null
  /** A place `d` metres further along its way (or behind it). */
  ahead(d: number): LanePoint {
    let on = this.on, s = this.s + d
    if (s < 0) { const { before } = this; return before ? before.at(Math.max(0, before.length + s)) : on.at(0) }
    let next = this.next
    while (s > on.length) {
      const after: Track | null = on instanceof Lane ? next : (on as LaneLink).to
      if (!after) break
      s -= on.length
      if (on instanceof Lane) next = null
      on = after
    }
    return on.at(Math.min(s, on.length))
  }
  /** For driven cars: the point to steer at. */
  aim(distance = 6 + this.v * 0.55): LanePoint { return this.ahead(distance) }
  /** For driven cars: tells where the car really is and how fast. */
  follow(x: number, z: number, speed: number): void {
    this.v = Math.max(0, speed)
    const here = this.on.nearest(x, z)
    if (here.s > this.on.length - 0.5) {
      const after = this.on instanceof Lane ? this.next : (this.on as LaneLink).to, there = after?.nearest(x, z)
      if (there && there.distance <= here.distance + 0.3) { this.s = this.on.length + Math.max(0.01, there.s); return }
    }
    this.s = here.s
  }
  /** @internal */
  enter(on: Track): void { this.before = this.on; this.on = on }
}

export class StreetTraffic {
  readonly cars: StreetCar[] = []
  /** Things on the road that are not part of the traffic, e.g. people and the player. Replaced by the game as often as it likes. */
  obstacles: readonly StreetObstacle[] = []
  time = 0
  private readonly on = new Map<Track, StreetCar[]>()
  private left = 0
  constructor(readonly graph: StreetGraph, private readonly random: () => number = Math.random) {}

  /** Puts a car on a lane. Without one: somewhere free, `least` to `most` metres from a place if given. Null if there is no room. */
  spawn(options: { lane?: Lane; s?: number; length?: number; width?: number; near?: { x: number; z: number }; least?: number; most?: number; hidden?: (x: number, z: number) => boolean } = {}): StreetCar | null {
    const car = new StreetCar(options.lane ?? this.graph.lanes[0]!, options.s ?? 0, options.length, options.width)
    if (options.lane) this.settle(car, options.lane, options.s ?? car.length)
    else if (!this.graph.lanes.length || !this.place(car, options)) return null
    car.temper = 0.88 + this.random() * 0.2
    this.cars.push(car)
    return car
  }
  remove(car: StreetCar): void { const i = this.cars.indexOf(car); if (i >= 0) this.cars.splice(i, 1) }
  /** Moves a car to another free place. */
  place(car: StreetCar, { near, least = 0, most = Infinity, hidden }: { near?: { x: number; z: number }; least?: number; most?: number; hidden?: (x: number, z: number) => boolean } = {}): boolean {
    const { lanes } = this.graph, total = lanes.reduce((n, l) => n + l.length, 0)
    for (let tries = 0; tries < 40; tries++) {
      let r = this.random() * total, lane = lanes[lanes.length - 1]!
      for (const l of lanes) if ((r -= l.length) <= 0) { lane = l; break }
      const a = car.length, b = lane.length - lane.stopLine - car.length
      if (b <= a) continue
      const s = a + this.random() * (b - a), p = lane.at(s)
      if (near) { const d = Math.hypot(p.x - near.x, p.z - near.z); if (d < least || d > most || hidden?.(p.x, p.z) === false) continue }
      if (this.cars.some(c => c !== car && c.on === lane && Math.abs(c.s - s) < 7 + (c.length + car.length) / 2)) continue
      if (this.obstacles.some(o => Math.hypot(o.x - p.x, o.z - p.z) < 8)) continue
      this.settle(car, lane, s)
      // Slow enough to stop at the end of the lane.
      car.v = Math.min(lane.speedAt(s) * 0.6, Math.sqrt(2 * BRAKE * Math.max(0, b - s)))
      return true
    }
    return false
  }
  private settle(car: StreetCar, lane: Lane, s: number): void {
    car.on = lane; car.s = s; car.pass = null; car.route = []; car.done = car.halted = car.blocked = false
    car.offset = car.changing = car.wait = 0; car.cool = 2
    car.enter(lane)
    this.choose(car)
  }
  private choose(car: StreetCar): void {
    const { lane } = car
    car.halted = false; car.wait = 0
    if (!lane) return
    const planned = car.route[0]
    if (planned && planned.from.segment === lane.segment && planned.from.forward === lane.forward) { car.next = planned; return }
    car.route = []
    // Mostly what this lane allows, now and then what needs another lane.
    const links = this.random() < 0.7 || !lane.links.length ? lane.links : [...lane.links, ...(lane.left?.links ?? []), ...(lane.right?.links ?? [])]
    const weight = (l: LaneLink) => (l.turn === 'straight' ? 3 : l.turn === 'back' ? 0.2 : 1)
    let r = this.random() * links.reduce((n, l) => n + weight(l), 0)
    car.next = links.find(l => (r -= weight(l)) <= 0) ?? links[0] ?? null
  }

  /** Advances everything by `dt` seconds. */
  step(dt: number): void {
    this.left = Math.min(this.left + dt, 0.25)
    while (this.left >= STEP - 1e-9) { this.left -= STEP; this.advance(STEP) }
  }

  private advance(dt: number): void {
    this.time += dt
    this.on.clear()
    for (const c of this.cars) { this.pass(c); const list = this.on.get(c.on); if (list) list.push(c); else this.on.set(c.on, [c]) }
    for (const list of this.on.values()) list.sort((a, b) => a.s - b.s)
    // Whoever is nearest to the junction decides first.
    for (const c of [...this.cars].sort((a, b) => a.on.length - a.s - (b.on.length - b.s))) this.plan(c, dt)
    for (const c of this.cars) {
      if (c.changing > 0) { c.changing = Math.max(0, c.changing - dt); const t = 1 - c.changing / CHANGE; c.offset = c.offsetFrom * (1 - t * t * (3 - 2 * t)) }
      if (c.driven) continue
      const v = Math.max(0, c.v + c.a * dt)
      c.s += ((c.v + v) / 2) * dt
      c.v = v
    }
  }
  /** Hands a car over to what comes after its lane or link. */
  private pass(c: StreetCar): void {
    while (c.s > c.on.length) {
      const lane = c.lane, after: Track | null = lane ? c.next : (c.on as LaneLink).to
      if (!after) { c.s = c.on.length; c.v = 0; c.done = true; break }
      c.s -= c.on.length
      c.enter(after)
      if (lane) { if (c.route[0] === after) c.route.shift() } else this.choose(c)
    }
    if (c.pass && c.on === c.pass.to && c.rear > 0) c.pass = null
  }

  private plan(c: StreetCar, dt: number): void {
    const lane = c.lane
    c.cool -= dt
    if (lane) this.considerLanes(c, lane)
    // Drivers look half a second ahead, or they would always brake a little late.
    const soon = c.v * 0.5, link = lane ? c.next : null, rest = c.on.length - c.s
    let limit = Math.min(c.on.speedAt(c.s), c.on.speedAt(Math.min(c.on.length, c.s + soon))) * c.temper
    if (link) limit = Math.min(limit, Math.sqrt(link.speedAt(0) ** 2 + 2 * BRAKE * Math.max(0, rest - soon)))
    else if (lane) limit = Math.min(limit, Math.sqrt(2 * BRAKE * Math.max(0, rest - c.length / 2)))
    let a = this.follow(c.v, limit, Infinity, 0)
    const lead = this.leader(c), thing = this.obstacle(c)
    if (lead) a = Math.min(a, this.follow(c.v, limit, lead.gap, lead.v))
    if (thing) a = Math.min(a, this.follow(c.v, limit, thing.gap, thing.v))
    // The junction.
    if (link && link.arm >= 0) {
      const d = rest - link.from.stopLine - c.length / 2
      if (c.v < 0.4 && d < 2.5) { c.wait += dt; if (!c.halted) { c.halted = true; c.arrived = this.time } }
      // What it was cleared for no longer holds if the light changes, or if it is held up before the line.
      if (c.pass === link && d > 0 && ((c.v < 0.3 && a < 0.05) || this.stopsFor(c, link, d))) c.pass = null
      if (c.pass !== link && d < (c.v * c.v) / (2 * BRAKE) + 10) {
        if (!(c.v < 0.3 && a < 0.05) && this.mayEnter(c, link, d)) { c.pass = link; c.blocked = false } else { c.blocked = true; a = Math.min(a, this.follow(c.v, limit, d + DISTANCE - 0.4, 0)) }
      }
    }
    c.a = Math.max(-HARD, a)
    c.target = a < 0 ? Math.max(0, c.v + c.a * 0.8) : limit
    if (a < -0.2 && c.v < 0.3) c.target = 0
  }
  /** Intelligent driver model: free road, and what is `gap` metres ahead at speed `lead`. */
  private follow(v: number, limit: number, gap: number, lead: number): number {
    const free = v <= limit ? ACCELERATE * (1 - (v / Math.max(0.1, limit)) ** 4) : -Math.min(BRAKE * 1.5, (v - limit) * 2)
    if (gap === Infinity) return free
    if (gap < 0.2) return -HARD
    const want = DISTANCE + Math.max(0, v * HEADWAY + (v * (v - lead)) / (2 * Math.sqrt(ACCELERATE * BRAKE)))
    // Close in fully at low speed instead of creeping for ever.
    const closing = free - ACCELERATE * (want / gap) ** 2
    return v < 0.05 && gap <= DISTANCE + 0.05 ? Math.min(0, closing) : closing
  }
  /** Who drives in front on the same way. */
  private leader(c: StreetCar): { gap: number; v: number } | null {
    const reach = 25 + (c.v * c.v) / (2 * BRAKE)
    let on: Track | null = c.on, base = -c.s, next = c.next
    while (on && base < reach) {
      for (const o of this.on.get(on) ?? []) if (o !== c && base + o.s > 0.001) return { gap: base + o.rear - c.length / 2, v: o.v }
      const end = base + on.length
      if (on instanceof Lane) {
        // The tail of someone who turns off elsewhere is still in the way.
        for (const l of on.links) if (l !== next) for (const o of this.on.get(l) ?? []) if (o.rear < 2.5) return { gap: end + o.rear - c.length / 2, v: o.v }
        on = next; next = null
      } else on = (on as LaneLink).to
      base = end
    }
    return null
  }
  private obstacle(c: StreetCar): { gap: number; v: number } | null {
    if (!this.obstacles.length) return null
    const reach = Math.min(45, 9 + (c.v * c.v) / (2 * BRAKE)), here = c.on.at(c.s), near = this.obstacles.filter(o => Math.abs(o.y - here.y) < 3 && Math.hypot(o.x - here.x, o.z - here.z) < reach + o.radius + 3)
    if (!near.length) return null
    for (let d = c.length / 2; d < c.length / 2 + reach; d += 1) {
      const p = c.ahead(d), fx = Math.sin(p.yaw), fz = Math.cos(p.yaw)
      for (const o of near) {
        const x = o.x - p.x, z = o.z - p.z, along = x * fx + z * fz, across = x * fz - z * fx
        if (Math.abs(along) <= 0.6 + o.radius && Math.abs(across) < c.width / 2 + o.radius + 0.35) return { gap: Math.max(0, d - c.length / 2 + along - o.radius), v: Math.max(0, (o.vx ?? 0) * fx + (o.vz ?? 0) * fz) }
      }
    }
    return null
  }

  /** Whether the light tells a car `d` metres before the line to stop, and it still can. */
  private stopsFor(c: StreetCar, link: LaneLink, d: number): boolean {
    const light = this.graph.signalFor(link, this.time)
    return light === 'red' ? c.pass !== link || (c.v * c.v) / (2 * 7.5) < d : light === 'amber' && (c.v * c.v) / (2 * 3.4) < d
  }
  private mayEnter(c: StreetCar, link: LaneLink, d: number): boolean {
    const { graph } = this
    // Not in the right lane yet.
    if (link.from !== c.on) return false
    if (this.stopsFor(c, link, d)) return false
    if (graph.mustStop(link) && !(c.halted && this.time - c.arrived > 0.7)) return false
    // Room to leave the junction again.
    let room = Infinity
    const last = this.on.get(link.to)?.[0]
    if (last && last.v < 4) room = last.rear + last.v * 1.5
    for (const o of this.cars) if (o !== c && o.pass && o.pass !== link && o.pass.to === link.to && o.on !== link.to) room -= o.length + DISTANCE
    for (const o of this.cars) if (o !== c && o.pass === link && o.on !== link.to) room -= o.length + DISTANCE
    if (room < c.length + 1) return false
    const clear = (end: number) => { const way = Math.max(0, d) + end + c.length, v = Math.max(c.v, 1); return way / Math.max(3, Math.min(9, (v + Math.sqrt(v * v + 2 * ACCELERATE * way)) / 2)) }
    const mine = graph.rank(link)
    for (const o of this.cars) {
      if (o === c) continue
      if (o.pass && link.conflicts.has(o.pass)) { if (!(o.on === o.pass.to || (o.on === o.pass && o.rear > (o.pass.conflicts.get(link) ?? Infinity)))) return false; continue }
      const other = o.lane ? o.next : null
      if (!other || o.pass || c.wait > 40) continue
      const end = link.conflicts.get(other)
      if (end === undefined) continue
      const theirs = graph.rank(other), to = o.on.length - other.from.stopLine - o.front
      if (graph.mustStop(other) && theirs <= mine) { if (o.halted && o.arrived < c.arrived && c.wait < 12 && theirs === mine) return false; continue }
      if (theirs <= mine || (graph.signalFor(other, this.time) ?? 'green') !== 'green' || to > 70) continue
      // Whoever cannot move on themselves keeps nobody waiting.
      if (o.blocked && o.v < 0.4 && c.wait > 2) continue
      if (to / Math.max(o.v, 2) < clear(end) + (c.wait > 20 ? 0 : 1.2)) return false
    }
    return true
  }

  // --- Changing lanes ------------------------------------------------------------------------------------------------
  private considerLanes(c: StreetCar, lane: Lane): void {
    const { next } = c, rest = lane.length - lane.stopLine - c.front
    if (next && next.from !== lane) {
      const side = next.from.index < lane.index ? lane.left : lane.right
      if (rest < 14) { c.route = []; c.next = lane.links[Math.floor(this.random() * lane.links.length)] ?? null; return }
      if (c.changing <= 0 && c.s > 4 && side && this.free(c, side, lane)) this.change(c, lane, side)
      return
    }
    if (c.driven || c.changing > 0 || c.cool > 0 || c.pass || (!lane.left && !lane.right) || rest < 45 || c.s < 8) return
    c.cool = 1.5
    const want = lane.speedAt(c.s) * c.temper, lead = this.leader(c)
    if (lead && lead.gap < 12 + c.v * 2 && lead.v < want - 2.5) {
      for (const side of [lane.left, lane.right]) if (side && this.free(c, side, lane, lead.gap + 15)) { this.change(c, lane, side); return }
    } else if (lane.right && lane.index > -1 && c.v > want * 0.8 && this.random() < 0.25 && this.free(c, lane.right, lane, 60)) this.change(c, lane, lane.right)
  }
  private free(c: StreetCar, side: Lane, lane: Lane, ahead = 0): boolean {
    const s = (c.s * side.length) / lane.length
    for (const o of this.on.get(side) ?? []) {
      const d = o.s - s, gap = Math.abs(d) - (o.length + c.length) / 2
      if (d >= 0 ? gap < Math.max(ahead, 3 + Math.max(0, c.v - o.v) * 2 + c.v * 0.35) : gap < 3 + Math.max(0, o.v - c.v) * 2.5 + o.v * 0.35) return false
    }
    return true
  }
  private change(c: StreetCar, lane: Lane, side: Lane): void {
    const a = lane.at(c.s), s = (c.s * side.length) / lane.length, b = side.at(s)
    c.offsetFrom = c.offset = (a.x - b.x) * Math.cos(b.yaw) - (a.z - b.z) * Math.sin(b.yaw)
    c.changing = CHANGE; c.cool = 7
    const from = this.on.get(lane), to = this.on.get(side)
    from?.splice(from.indexOf(c), 1)
    c.on = side; c.s = s; c.halted = false
    if (to) { to.push(c); to.sort((x, y) => x.s - y.s) } else this.on.set(side, [c])
    if (!c.next || c.next.from !== side) c.next = c.route[0]?.from === side ? c.route[0] : pickStraight(side) ?? null
  }
}
const pickStraight = (lane: Lane): LaneLink | undefined => lane.links.find(l => l.turn === 'straight') ?? lane.links[0]
