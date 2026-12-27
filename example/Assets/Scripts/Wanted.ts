import { Vector3 } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import type { Point } from './lib/net'
import { G } from './lib/state'
import { landHeight } from './lib/land'
import { town } from './lib/town'
import { angleDelta, cast, clamp, flatDistance } from './lib/util'
import Aircraft from './Aircraft'
import type Npc from './Npc'
import type Vehicle from './Vehicle'

/** Heat needed for each star. */
const STARS = [0, 14, 60, 140, 260, 430]
interface Patrol { car: Vehicle; /** The way to the hero, the point of it that is next, and seconds until it is worked out again. */ route: { way: Point[]; k: number; rest: number } | null; crew: number; officers: Npc[]; stuck: number; back: number; look: number; sees: boolean }
const a = new Vector3(), b = new Vector3()

/** Crimes raise the heat, heat brings police, and staying out of sight cools it down. */
export default class Wanted extends Behaviour {
  /** Seconds out of sight before a star is lost. @range 3 60 1 */
  patience = 13

  stars = 0
  private heat = 0
  private unseen = 0
  private grip = 0
  private readonly patrols: Patrol[] = []
  private building = false
  private dispatch = 0

  onStart() { G.wanted = this }
  onDestroy() { if (G.wanted === this) G.wanted = null }

  get searching(): boolean { return this.stars > 0 && this.unseen > 3 }
  crime(heat: number) {
    if (G.player?.state !== 'alive') return
    // Small offences only count while somebody is around.
    if (this.stars === 0 && heat < 10 && ![...G.npcs].some(n => !n.idle && !n.down && flatDistance(n.node.position, G.player!.position) < 30)) return
    this.heat = Math.min(600, this.heat + heat)
    this.unseen = 0
    this.update()
  }
  /** At least this many stars, for missions. */
  raise(stars: number) { this.heat = Math.max(this.heat, STARS[stars] ?? 0); this.unseen = 0; this.update() }
  clear() { this.heat = 0; this.stars = 0; this.grip = 0; for (const p of this.patrols) this.standDown(p) }
  spotted() { this.unseen = 0 }
  private lastShot = -9
  shotFired(at: Vector3) {
    let heard = 0
    for (const n of G.npcs) if (!n.idle && !n.down && flatDistance(n.node.position, at) < 45) { n.scare(at); heard++ }
    if (heard && this.time.elapsed - this.lastShot > 1.2) { this.lastShot = this.time.elapsed; this.crime(3) }
  }
  /** An officer has a hand on the hero. */
  arrest(dt: number) { if ((this.grip += dt * 1.6) > 1.7) { this.grip = 0; G.player?.end('busted') } }

  private update() {
    let s = 0
    while (s < 5 && this.heat >= STARS[s + 1]!) s++
    if (s > this.stars) G.hud?.flashStars()
    this.stars = s
  }

  onUpdate(dt: number) {
    const player = G.player
    if (!player || dt <= 0) return
    this.grip = Math.max(0, this.grip - dt * 0.6)
    if (this.stars > 0) {
      this.unseen += dt
      if (this.unseen > this.patience + this.stars * 2) {
        this.unseen = 5
        this.heat = this.stars > 1 ? STARS[this.stars - 1]! : 0
        this.stars--
        if (this.stars === 0) { this.clear(); G.hud?.toast('You lost the police.') }
      }
    } else this.heat = Math.max(0, this.heat - dt * 1.5)

    this.updateHeli(dt)
    const wanted = [0, 1, 2, 4, 5, 6][this.stars]!
    if (this.patrols.length < wanted && !this.building && (this.dispatch -= dt) < 0) void this.reinforce()
    let active = 0
    for (const p of this.patrols) {
      const far = flatDistance(p.car.node.position, player.position)
      const useless = p.car.wrecked || !!p.car.puppet || p.car.driver === 'player' || p.car.node.position.y < -3
      if (this.stars > 0 && active < wanted && !useless) active++
      if (this.stars > 0 && (useless ? far > 60 || p.car.node.position.y < -3 : far > 240) && p.car !== player.car) this.send(p)
      if (!useless) this.chase(p, dt, far)
    }
  }
  private async reinforce() {
    this.building = true
    this.dispatch = 2.5
    try {
      const car = await G.traffic?.create(this.stars >= 5 && !this.patrols.some(q => q.car.kind === 'Tank') ? 'Tank' : this.stars >= 4 && !this.patrols.some(q => q.car.kind === 'Swatvan') ? 'Swatvan' : town().police)
      if (!car) return
      const p: Patrol = { car, route: null, crew: 0, officers: [], stuck: 0, back: 0, look: 0, sees: false }
      this.patrols.push(p)
      this.send(p)
    } finally { this.building = false }
  }
  private send(p: Patrol) {
    const at = G.traffic?.ambush(75, 170)
    if (!at) return
    for (const o of p.officers) if (!o.down) o.remove()
    p.officers.length = 0
    p.car.reset()
    p.car.place(at.x, at.y + 0.15, at.z, at.yaw)
    p.car.driver = 'cop'
    p.car.handbrake = false
    p.car.siren = true
    p.crew = p.car.kind === 'Tank' ? 0 : p.car.kind === 'Swatvan' ? 4 : 2
    p.route = null
    p.stuck = p.back = 0
  }
  /** Another player has it now. */
  forget(car: Vehicle) { if (this.heli === car) this.heli = null; const k = this.patrols.findIndex(p => p.car === car); if (k >= 0) this.patrols.splice(k, 1) }
  private standDown(p: Patrol) { p.car.siren = false }

  // --- Police helicopter, from four stars ---------------------------------------------------------------------------------
  private heli: Aircraft | null = null
  private heliBusy = false
  private heliWait = 0
  private circle = 0
  private salvo = 0
  private async callHeli() {
    this.heliBusy = true
    try {
      if (this.heli?.puppet) this.heli = null
      this.heli ??= (await G.traffic?.create('PoliceHeli')) as Aircraft | null
      const p = G.player?.position, h = this.heli
      if (!p || !h) return
      const a = Math.random() * 6.28
      h.reset()
      const x = p.x + Math.sin(a) * 210, z = p.z + Math.cos(a) * 210
      h.place(x, Math.max(70, p.y + 45, landHeight(x, z) + 45), z, a + Math.PI)
      h.driver = 'cop'
      h.revs = 1
    } finally { this.heliBusy = false }
  }
  /** The highest ground on the next 300 m of the way to a place. */
  private hills(h: Aircraft, x: number, z: number): number {
    const { x: x0, z: z0 } = h.node.position, d = Math.hypot(x - x0, z - z0) || 1, n = Math.min(d, 300)
    let top = -Infinity
    for (let k = 0; k <= 6; k++) { const s = n * k / 6 / d; top = Math.max(top, landHeight(x0 + (x - x0) * s, z0 + (z - z0) * s)) }
    return top
  }
  private updateHeli(dt: number) {
    const h = this.heli, player = G.player!
    this.heliWait -= dt
    if (this.stars >= 4 && !this.heliBusy && this.heliWait < 0 && (!h || h.wrecked || h.puppet || h.driver !== 'cop' || h.node.position.y < -3) && (!h || h !== player.car)) { this.heliWait = 45; void this.callHeli() }
    if (!h || h.wrecked || h.puppet || h.driver !== 'cop') return
    const p = player.position
    if (this.stars < 4) { h.steerTo(p.x + 600, Math.max(120, this.hills(h, p.x + 600, p.z + 600) + 60), p.z + 600, p.x + 600, p.z + 600); if (flatDistance(h.node.position, p) > 400) { h.driver = 'none'; h.place(0, -40, 0, 0) } return }
    this.circle += dt * 0.22
    const x = p.x + Math.sin(this.circle) * 34, z = p.z + Math.cos(this.circle) * 34, q = h.node.position
    // Rooftops first, then come down to the street.
    const roof = cast(this.scene, a.set(q.x, q.y - 3, q.z), b.set(q.x, 0, q.z), h.body)
    h.steerTo(x, Math.max(p.y + 24, this.hills(h, x, z) + 20, (roof && roof.point.y > 3 ? roof.point.y + 14 : 0)), z, p.x, p.z)
    if (flatDistance(q, p) > 95) return
    const hit = cast(this.scene, a.set(q.x, q.y - 1, q.z), b.set(p.x, p.y + 1.1, p.z), h.body)
    if (hit && !G.targets.get(hit.id ?? '')) return
    this.spotted()
    this.salvo -= dt
    if (this.salvo < 0) this.salvo = 4.5
    if (this.salvo > 3.2) h.shoot('npc', b.set(p.x, p.y + 1, p.z), 0.022 + player.speed * 0.002)
  }

  private chase(p: Patrol, dt: number, far: number) {
    const { car } = p, player = G.player!, target = player.position
    // The crew is back on board.
    for (const o of [...p.officers]) {
      const lost = o.idle || o.down || o.role !== 'cop'
      const home = !lost && (this.stars === 0 || far > 55) && flatDistance(o.node.position, car.node.position) < 4
      if (home) { o.remove(); p.crew++ }
      if (lost || home) p.officers.splice(p.officers.indexOf(o), 1)
      else o.car = this.stars === 0 || far > 55 ? car : null
    }
    // Officers who were shot in their seats.
    if (car.losses) { p.crew = Math.max(0, p.crew - car.losses); car.losses = 0 }
    if (car.runaway > 0) return
    const lost = !!car.chauffeur?.dead
    if (lost && p.crew === 0 && car.driver === 'cop') car.driver = 'none'
    if (car.driver !== 'cop' && !(lost && p.crew > 0)) { if (p.crew > 0 && car.driver === 'none' && this.stars > 0) car.driver = 'cop'; else return }
    if (this.stars === 0) { car.throttle = car.speed > 1 ? -0.4 : 0; car.steer = 0; car.handbrake = car.speed < 1; return }

    if ((p.look -= dt) < 0) {
      p.look = 0.4
      const q = car.node.position
      const hit = far < 90 ? cast(this.scene, a.set(q.x, q.y + 1.7, q.z), b.set(target.x, target.y + 1.2, target.z), car.body) : null
      p.sees = far < 90 && (!hit || !!G.targets.get(hit.id ?? ''))
      if (p.sees) this.spotted()
    }
    const slow = player.speed < 4
    if (((far < (player.car ? 13 : 22) && slow) || lost) && p.crew > 0) {
      car.throttle = car.speed > 0.8 ? -1 : 0
      car.handbrake = car.speed < 6
      if (Math.abs(car.speed) < 2.5) {
        for (const side of [-1, 1]) {
          if (p.crew <= 0) break
          const o = G.traffic?.recruit('cop', car.local(side * 1.7, 0.15, p.crew > 2 ? -1 : 0.6), car.kind === 'Swatvan' || this.stars >= 4 ? 'rifle' : this.stars >= 3 ? 'smg' : 'pistol', car.kind === 'Swatvan' ? 'swat' : 'cop')
          if (o) { p.officers.push(o); p.crew--; const r = car.riders.find(q => !q.dead && !q.driver) ?? car.riders.find(q => !q.dead); if (r) car.leave(r) }
        }
        if (p.crew === 0 && car.kind !== 'Tank') car.driver = 'none'
      }
      return
    }

    let tx = target.x, tz = target.z, speed = 30
    if (!p.sees || far > 60) {
      const q = car.node.position
      if (!p.route || (p.route.rest -= dt) < 0) p.route = { way: town().net.route(q, target, false, q.y), k: 1, rest: 3.5 }
      const { way } = p.route
      while (p.route.k < way.length - 1 && Math.hypot(way[p.route.k]!.x - q.x, way[p.route.k]!.z - q.z) < 9 + car.speed * 0.25) p.route.k++
      const next = way[p.route.k]!, after = way[p.route.k + 1] ?? next
      tx = next.x; tz = next.z
      if (Math.abs(angleDelta(Math.atan2(tx - q.x, tz - q.z), Math.atan2(after.x - tx, after.z - tz))) > 0.6 && after !== next) speed = Math.min(speed, 9 + Math.hypot(tx - q.x, tz - q.z) * 0.35)
    } else {
      p.route = null
      const v = player.car?.body?.getLinearVelocity()
      if (v) { tx += v.x * 0.5; tz += v.z * 0.5 }
      if (!player.car) speed = clamp(far * 0.8, 5, 30)
    }
    const q = car.node.position, bend = angleDelta(car.yaw, Math.atan2(tx - q.x, tz - q.z))
    if (Math.abs(bend) > 0.5) speed = Math.min(speed, 11)
    p.stuck = Math.abs(car.speed) < 1 ? p.stuck + dt : 0
    if (p.stuck > 1.6) { p.back = 1.3; p.stuck = 0 }
    car.handbrake = false
    if (p.back > 0) { p.back -= dt; car.throttle = -1; car.steer = clamp(-bend * 2, -1, 1); return }
    car.steer = clamp(bend * 1.9, -1, 1)
    car.throttle = clamp((speed - car.speed) * 0.4, -1, 1)
  }

  /** For the minimap. */
  get police(): readonly { node: { position: Vector3 }; car: boolean }[] {
    return [...(this.heli && this.heli.driver === 'cop' && !this.heli.wrecked && this.stars > 0 ? [{ node: this.heli.node, car: true }] : []), ...this.patrols.filter(p => p.car.siren && !p.car.wrecked).map(p => ({ node: p.car.node, car: true })), ...this.patrols.flatMap(p => p.officers.filter(o => !o.down && !o.idle).map(o => ({ node: o.node, car: false })))]
  }
}
