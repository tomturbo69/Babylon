import type { Mesh, PBRMaterial } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import type { Blip } from './Hud'
import Npc from './Npc'
import type Vehicle from './Vehicle'
import { BKK_EXTRAS, BKK_STORY } from './lib/bangkok-story'
import { NEON_EXTRAS, driveTaxi, type Extra } from './lib/extras'
import { Failed, Job, beacon, beaconMaterial, blip } from './lib/job'
import { CURB } from './lib/layout'
import { personFile } from './lib/people'
import { Sound } from './lib/sound'
import { G, type Attacker } from './lib/state'
import { NEON_BAY, type Mission } from './lib/story'
import { town } from './lib/town'
import { flatDistance } from './lib/util'
import type { WeaponId } from './lib/weapons'

const NAMES = { car: 'car', heli: 'helicopter', boat: 'boat' }
let STORY: readonly Mission[] = NEON_BAY, EXTRAS: readonly Extra[] = NEON_EXTRAS, SAVE = 'neon-bay-1'
interface Saved { done: number; money: number; ammo: [WeaponId, { spare: number; loaded: number }][] }

/** Runs the story: shows where the next mission starts, plays it, pays for it and remembers it. */
export default class Missions extends Behaviour {
  /** Mission to begin with, for testing. 0 continues the saved game. @range 0 12 1 */
  from = 0
  blips: Blip[] = []
  /** Missions passed so far. */
  done = 0

  private job: Job | null = null
  private glow!: PBRMaterial
  private marker!: Mesh
  private extraGlow!: PBRMaterial
  private extras: { mesh: Mesh; rest: number }[] = []
  private loaded = false
  private rest = 2
  private readonly left: Vehicle[] = []
  private readonly givers = new Map<string, Npc>()

  async onStart() {
    G.missions = this
    const { bangkok } = town()
    STORY = bangkok ? BKK_STORY() : NEON_BAY; EXTRAS = bangkok ? BKK_EXTRAS() : NEON_EXTRAS; SAVE = bangkok ? 'neon-bay-bangkok-1' : 'neon-bay-1'
    this.glow = beaconMaterial(this.scene)
    this.marker = beacon(this.scene, this.glow)
    this.marker.setEnabled(false)
    this.extraGlow = beaconMaterial(this.scene)
    this.extraGlow.emissiveColor.set(1.7, 0.85, 0.2)
    this.extras = EXTRAS.map(e => {
      const mesh = beacon(this.scene, this.extraGlow)
      mesh.position.set(e.at.x, 1.7, e.at.z)
      mesh.scaling.set(1.6, 1, 1.6)
      return { mesh, rest: 0 }
    })
    for (const [name, look] of bangkok ? [['Ploy', 'ThPloy'], ['Uncle Lek', 'ThLung']] as const : [['Carmen', 'Violet'], ['Duke', 'Denim']] as const) {
      const n = (await this.instantiate(personFile(look), { x: 0, y: -8, z: 0 })).get(Npc)
      if (n) { n.own = true; this.givers.set(name, n) }
    }
  }
  onDestroy() { this.job?.fail(''); if (G.missions === this) G.missions = null }

  get busy(): boolean { return !!this.job }
  fail(reason: string) { this.job?.fail(reason) }
  enteredCar(car: Vehicle) { if (town().taxis.includes(car.kind) && !this.job) G.hud?.toast('Press E to pick up passengers.') }
  carDestroyed(_car: Vehicle, _by: Attacker) {}

  // --- Saved game -------------------------------------------------------------------------------------------------------
  private load() {
    this.loaded = true
    if (this.from > 0) { this.done = this.from - 1; return }
    try {
      const s = JSON.parse(localStorage.getItem(SAVE) ?? 'null') as Saved | null
      if (!s || !Number.isInteger(s.done)) return
      this.done = Math.min(s.done, STORY.length)
      const p = G.player!
      p.pay(s.money - p.money)
      for (const [id, a] of s.ammo) p.ammo.set(id, a)
    } catch { /* A damaged or forbidden store means a new game. */ }
  }
  private save() {
    const p = G.player!
    const s: Saved = { done: this.done, money: p.money, ammo: [...p.ammo] }
    try { localStorage.setItem(SAVE, JSON.stringify(s)) } catch { /* Private windows may refuse. */ }
  }
  /** Forgets the story, from the console or a menu. */
  jump(to: number) { this.job?.fail(''); this.done = to; this.rest = 0 }
  restart() { this.job?.fail(''); this.done = 0; localStorage.removeItem(SAVE) }

  onUpdate(dt: number) {
    const player = G.player
    if (!player || !G.started || dt <= 0) return
    if (!this.loaded) this.load()
    // The colour pulses, not the alpha, because Babylon walks through the whole scene when a material's alpha changes.
    const pulse = 1 + 0.25 * Math.sin(this.time.elapsed * 4)
    this.glow.emissiveColor.set(1.6 * pulse, 0.42 * pulse, 0.75 * pulse)
    this.clean()
    const free = !this.job && player.state === 'alive'
    this.extras.forEach((e, k) => { e.rest -= dt; e.mesh.setEnabled(free && e.rest < 0 && flatDistance(EXTRAS[k]!.at as never, player.position) < 220) })
    if (this.job) { this.job.update(dt); this.blips = this.job?.blips ?? []; return }
    this.rest -= dt
    const next = STORY[this.done]
    const open = !!next && this.rest < 0 && player.state === 'alive'
    this.marker.setEnabled(open)
    this.blips = free ? this.extras.flatMap((e, k) => e.rest < 0 ? [{ ...blip(EXTRAS[k]!.at, '#ffa23c'), big: false }] : []) : []
    if (open) this.blips.unshift(blip(next.at, '#ff8fd0'))
    if (free && this.startExtra(player.position)) return
    if (!open) return
    this.marker.position.set(next.at.x, 1.7, next.at.z)
    this.marker.scaling.set(1.6, 1, 1.6)
    const giver = this.givers.get(next.giver)
    // Rico hears from Carmen by telephone at first.
    if (giver && this.done > 0 && (giver.idle || giver.down || flatDistance(giver.node.position, next.at as never) > 6) && flatDistance(player.position, next.at as never) > 40) {
      giver.spawn('gang', next.at.x + 2.6, CURB + 0.05, next.at.z + 1.2)
      giver.health = 1e6
    }
    if (giver && !giver.idle) giver.turnTo(Math.atan2(player.position.x - giver.node.position.x, player.position.z - giver.node.position.z))
    if (flatDistance(player.position, next.at as never) < 2.6 && player.speed < 7) {
      if ((G.wanted?.stars ?? 0) > 0) { G.hud?.goal('Lose the police first'); this.rest = 1; return }
      void this.play()
    }
  }

  /** Starts what the hero stands in, if it is one of the side jobs. */
  private startExtra(at: { x: number; z: number }): boolean {
    const player = G.player!, k = EXTRAS.findIndex((e, n) => this.extras[n]!.rest < 0 && flatDistance(at as never, e.at as never) < 2.6), extra = EXTRAS[k]
    if (!extra || player.speed > 7) return false
    if (extra.needs && (player.seat || player.car?.spec.mode !== extra.needs)) { G.hud?.toast(`Come back with a ${NAMES[extra.needs]}.`); this.extras[k]!.rest = 5; return false }
    if ((G.wanted?.stars ?? 0) > 0) { G.hud?.toast('Lose the police first.'); this.extras[k]!.rest = 5; return false }
    void this.playExtra(extra.title, extra.about, extra.reward, job => extra.run(job)).then(() => { this.extras[k]!.rest = 60 })
    return true
  }
  /** E at the wheel of a taxi. */
  taxi(): boolean {
    const car = G.player?.car
    if (this.job || !car || G.player!.seat || !town().taxis.includes(car.kind)) return false
    void this.playExtra(town().bangkok ? 'Taxi-Meter' : 'Neon Cab', 'Get out to end the shift', 0, job => driveTaxi(job, car))
    return true
  }
  private async playExtra(title: string, about: string, reward: number, run: (job: Job) => Promise<void>) {
    const job = this.job = new Job(this.scene, this.glow)
    this.marker.setEnabled(false)
    G.hud?.big(title, '#ffa23c', 3, about)
    let reason: string | null = null
    try { await run(job) } catch (e) {
      if (!(e instanceof Failed)) console.error(e)
      reason = e instanceof Failed ? e.message : 'Something went wrong.'
    }
    this.left.push(...job.close())
    this.job = null
    this.blips = []
    this.rest = Math.max(this.rest, 3)
    if (G.missions !== this) return
    if (reason === null) { G.player!.pay(reward); Sound.passed(); G.hud?.big('WELL DONE', '#8dffb0', 4, `+$${reward.toLocaleString('en-US')}`) }
    else if (reason && G.player?.state === 'alive') { Sound.failed(); G.hud?.big('TOO BAD', '#ff4058', 3, reason) }
  }

  private async play() {
    const mission = STORY[this.done]!, job = this.job = new Job(this.scene, this.glow)
    this.marker.setEnabled(false)
    G.hud?.big(mission.title, '#ff8fd0', 3, `Mission ${this.done + 1} of ${STORY.length}`)
    let reason: string | null = null
    try { await mission.run(job) } catch (e) {
      if (!(e instanceof Failed)) console.error(e)
      reason = e instanceof Failed ? e.message : 'Something went wrong.'
    }
    this.left.push(...job.close())
    this.job = null
    this.blips = []
    if (G.missions !== this) return
    if (reason === null) {
      this.done++
      this.rest = 6
      G.player!.pay(mission.reward)
      G.player!.health = 100
      this.save()
      Sound.passed()
      const end = this.done === STORY.length
      G.hud?.big(end ? town().bangkok ? 'BANGKOK IS YOURS' : 'NEON BAY IS YOURS' : 'MISSION PASSED', '#8dffb0', end ? 9 : 5, `+$${mission.reward.toLocaleString('en-US')}`)
    } else {
      this.rest = 4
      if (reason && G.player?.state === 'alive') { Sound.failed(); G.hud?.big('MISSION FAILED', '#ff4058', 4, reason) }
      else if (reason) G.hud?.toast('Mission failed. Go back to the marker to try again.')
    }
  }
  /** Vehicles of finished missions go once the hero has left them behind. */
  private clean() {
    for (let k = this.left.length - 1; k >= 0; k--) {
      const c = this.left[k]!
      if (c === G.player!.car || flatDistance(c.node.position, G.player!.position) < 140) continue
      this.left.splice(k, 1)
      c.entity.destroy()
    }
  }
}
