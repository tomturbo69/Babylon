import { Color3, DynamicTexture, MeshBuilder, PBRMaterial, Vector3 } from '@babylonjs/core'
import type { Mesh, Scene } from '@babylonjs/core'
import type { Blip } from '../Hud'
import type Npc from '../Npc'
import type Vehicle from '../Vehicle'
import { CURB } from './layout'
import type { Role } from '../Npc'
import type { Part } from './people'
import { Sound } from './sound'
import { G } from './state'
import { flatDistance, rand } from './util'
import type { WeaponId } from './weapons'

export interface Spot { x: number; z: number; y?: number }
export type Line = readonly [who: string, text: string]
interface Wait { test: () => boolean; goal: string | (() => string); blips?: () => Blip[]; seconds?: number; late?: string }

/** Thrown into a mission's script when the mission ends early. */
export class Failed extends Error {}

const YELLOW = '#ffd84d', RED = '#ff4d5e', BLUE = '#5ab4ff'
export const blip = (p: Spot, color = YELLOW): Blip => ({ x: p.x, z: p.z, color, big: true })

/** The tools a mission's script works with. Scripts read from top to bottom and wait with `await`; see story.ts. */
export class Job {
  blips: Blip[] = []
  private wait: (Wait & { left: number; done: () => void; stop: (e: Failed) => void }) | null = null
  private failure: string | null = null
  private lines: Line[] = []
  private lineTime = 0
  private readonly cars: Vehicle[] = []
  private readonly people: Npc[] = []
  private readonly meshes: Mesh[] = []
  private readonly always: (() => void)[] = []
  private beam: Mesh | null = null

  constructor(private readonly scene: Scene, private readonly material: PBRMaterial) {}

  // --- Talking and waiting ----------------------------------------------------------------------------------------------
  /** Lines one after another, while the game goes on. */
  chat(...lines: Line[]) { this.lines.push(...lines) }
  /** The same, but the script waits for the end. */
  async talk(...lines: Line[]) { this.chat(...lines); await this.until({ goal: '', test: () => !this.lines.length && this.lineTime <= 0 }) }
  until(w: Wait): Promise<void> {
    if (this.failure !== null) return Promise.reject(new Failed(this.failure))
    return new Promise((done, stop) => { this.wait = { ...w, left: w.seconds ?? Infinity, done, stop } })
  }
  pause(seconds: number) { let end = -1; return this.until({ goal: '', test: () => { if (end < 0) end = seconds; return (end -= G.camera?.time.delta ?? 0.016) <= 0 } }) }
  fail(reason: string) {
    if (this.failure !== null) return
    this.failure = reason
    const { wait } = this
    this.wait = null
    wait?.stop(new Failed(reason))
  }
  /** Runs every frame until the mission is over. */
  each(run: () => void) { this.always.push(run) }

  update(dt: number) {
    if (this.lineTime > 0) this.lineTime -= dt
    else if (this.lines.length) {
      const [who, text] = this.lines.shift()!
      this.lineTime = 1.1 + text.length * 0.05
      G.hud?.say(who, text, this.lineTime)
    }
    for (const run of this.always) run()
    const { wait } = this
    if (!wait) return
    this.blips = wait.blips?.() ?? []
    let goal = typeof wait.goal === 'string' ? wait.goal : wait.goal()
    if (wait.left !== Infinity) {
      wait.left -= dt
      const t = Math.max(0, Math.ceil(wait.left))
      goal += `  ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
    }
    G.hud?.goal(goal)
    if (wait.test()) { this.wait = null; this.blips = []; this.mark(null); G.hud?.goal(''); wait.done() }
    else if (wait.left <= 0) this.fail(wait.late ?? 'Time is up.')
  }
  /** Clears the stage. Vehicles stay until nobody looks. */
  close() {
    this.mark(null)
    this.beam?.dispose()
    for (const m of this.meshes) m.dispose()
    for (const n of this.people) { n.onDown = null; if (!n.down) n.hostile = false }
    G.hud?.goal('')
    return this.cars
  }

  // --- Things to do -----------------------------------------------------------------------------------------------------
  private mark(p: Spot | null, radius = 3) {
    if (!p) { this.beam?.setEnabled(false); return }
    this.beam ??= beacon(this.scene, this.material)
    this.beam.setEnabled(true)
    this.beam.position.set(p.x, (p.y ?? 0.1) + 1.6, p.z)
    this.beam.scaling.set(radius, 1, radius)
  }
  /** Go somewhere, if need be in a given vehicle or without the police. */
  go(to: Spot, goal: string, o: { radius?: number; car?: Vehicle; onFoot?: boolean; calm?: boolean; seconds?: number; late?: string; stop?: boolean } = {}) {
    const radius = o.radius ?? 4, { car } = o
    const away = () => !!car && G.player!.car !== car
    const hot = () => !!o.calm && (G.wanted?.stars ?? 0) > 0
    return this.until({
      goal: () => away() ? `Get back into the ${car!.title}` : hot() ? 'Lose the police first' : o.onFoot && G.player!.car && flatDistance(G.player!.position, to) < radius + 8 ? 'Get out of the vehicle' : goal,
      blips: () => { const lost = away(); this.mark(lost ? null : to, radius); return [lost ? blip(car!.node.position, BLUE) : blip(to)] },
      test: () => { if (car?.wrecked) { this.fail(`The ${car.title} was destroyed.`); return false } const p = G.player!; return !away() && !hot() && !(o.onFoot && p.car) && flatDistance(p.position, to) < radius && (o.stop === false || p.speed < 6) },
      seconds: o.seconds, late: o.late,
    })
  }
  enter(car: Vehicle, goal: string) {
    return this.until({ goal, blips: () => [blip(car.node.position, BLUE)], test: () => { if (car.wrecked) this.fail(`The ${car.title} was destroyed.`); return G.player!.car === car } })
  }
  kill(list: readonly Npc[], goal: string, o: { seconds?: number } = {}) {
    const left = () => list.filter(n => !n.down && !n.idle)
    return this.until({ goal: () => `${goal}  (${left().length} left)`, blips: () => left().map(n => blip(n.node.position, RED)), test: () => !left().length, ...o })
  }
  wreck(list: readonly Vehicle[], goal: string, o: { seconds?: number; late?: string } = {}) {
    const left = () => list.filter(c => !c.wrecked && c.node.position.y > -8)
    return this.until({ goal: () => `${goal}  (${left().length} left)`, blips: () => left().map(c => blip(c.node.position, RED)), test: () => !left().length, ...o })
  }
  calm(goal = 'Lose the police') { return this.until({ goal, test: () => (G.wanted?.stars ?? 0) === 0 }) }
  /** Passes through all the points in their order. The next one is lit. */
  async course(points: readonly Spot[], goal: string, o: { seconds: number; radius: number; car?: Vehicle; late?: string }) {
    const rings = points.map(p => p.y === undefined ? beacon(this.scene, this.material) : hoop(this.scene, this.material, o.radius))
    this.meshes.push(...rings)
    points.forEach((p, k) => {
      const ring = rings[k]!, from = points[k - 1] ?? points[k + 1] ?? p
      ring.position.set(p.x, p.y ?? 1.7, p.z)
      if (p.y === undefined) ring.scaling.set(o.radius, 1.6, o.radius); else ring.rotation.set(Math.PI / 2, Math.atan2(p.x - from.x, p.z - from.z), 0)
    })
    let next = 0
    const show = () => rings.forEach((r, k) => r.setEnabled(k === next || k === next + 1))
    show()
    await this.until({
      goal: () => o.car && G.player!.car !== o.car ? `Get back into the ${o.car.title}` : `${goal}  ${next}/${points.length}`, seconds: o.seconds, late: o.late,
      blips: () => points.slice(next, next + 2).map((p, k) => blip(p, k ? '#b98a2a' : YELLOW)),
      test: () => {
        if (o.car?.wrecked) { this.fail(`The ${o.car.title} was destroyed.`); return false }
        const p = points[next]!, q = G.player!.position
        if ((!o.car || G.player!.car === o.car) && flatDistance(q, p) < o.radius && (p.y === undefined || Math.abs(q.y - p.y) < o.radius)) { next++; Sound.pickup(); show() }
        return next >= points.length
      },
    })
  }

  // --- Cast -------------------------------------------------------------------------------------------------------------
  async car(kind: string, at: Spot, yaw: number, color?: string): Promise<Vehicle> {
    const car = await G.traffic?.create(kind)
    if (this.failure !== null || !car) throw new Failed(this.failure ?? 'Nobody came.')
    car.keep = true
    car.reset(color)
    car.place(at.x, at.y ?? 0.15, at.z, yaw)
    this.cars.push(car)
    return car
  }
  /** One of the vehicles that stand in the city. */
  standing(kind: string, near: Spot): Vehicle {
    const list = [...G.cars].filter(c => c.kind === kind && c.parked && !c.wrecked).sort((a, b) => flatDistance(a.node.position, near as Vector3) - flatDistance(b.node.position, near as Vector3))
    if (!list[0]) throw new Failed('The vehicle is gone.')
    return list[0]
  }
  crew(count: number, at: Spot, spread: number, weapons: readonly WeaponId[], hostile = false, part: Part = 'gang', role: Role = 'gang'): Npc[] {
    const out: Npc[] = []
    for (let k = 0; k < count; k++) {
      const a = k / count * Math.PI * 2 + rand(-0.3, 0.3), r = count > 1 ? spread * rand(0.55, 1) : 0
      const n = G.traffic?.recruit(role, new Vector3(at.x + Math.sin(a) * r, at.y ?? CURB + 0.05, at.z + Math.cos(a) * r), weapons[k % weapons.length]!, part)
      if (!n) continue
      n.hostile = hostile
      n.onDown = () => {}       // Reserved: keeps Traffic from sending them home.
      out.push(n)
      this.people.push(n)
    }
    return out
  }
  /** They attack as soon as the hero comes close or hurts one of them. */
  guard(list: readonly Npc[], range = 26) {
    let alarm = false
    this.each(() => {
      if (alarm) return
      const p = G.player!.position
      if (list.some(n => n.hostile || n.down || flatDistance(n.node.position, p) < range)) { alarm = true; for (const n of list) n.hostile = true }
    })
  }
  mesh(m: Mesh): Mesh { m.material = this.material; this.meshes.push(m); return m }
}

/** The glow that marks a place. */
export function beaconMaterial(scene: Scene): PBRMaterial {
  const m = new PBRMaterial('beacon', scene)
  m.albedoColor = Color3.Black()
  m.emissiveColor = new Color3(1.6, 0.42, 0.75)
  // Bright at the ground, gone at the top.
  const fade = new DynamicTexture('beacon fade', { width: 4, height: 128 }, scene, true), g = fade.getContext() as CanvasRenderingContext2D, ramp = g.createLinearGradient(0, 0, 0, 128)
  ramp.addColorStop(0, 'rgba(255,255,255,0)'); ramp.addColorStop(0.5, 'rgba(255,255,255,.05)'); ramp.addColorStop(0.94, 'rgba(255,255,255,.5)'); ramp.addColorStop(1, 'rgba(255,255,255,1)')
  g.fillStyle = ramp
  g.fillRect(0, 0, 4, 128)
  fade.hasAlpha = true
  fade.wrapV = 0
  fade.update()
  m.opacityTexture = fade
  m.alpha = 0.7
  m.metallic = 0
  m.roughness = 1
  m.backFaceCulling = false
  m.disableDepthWrite = true
  return m
}
export function beacon(scene: Scene, material: PBRMaterial): Mesh {
  const m = MeshBuilder.CreateCylinder('beacon', { height: 3.2, diameter: 2, tessellation: 40, cap: 0 }, scene)
  m.material = material
  m.isPickable = false
  return m
}
function hoop(scene: Scene, material: PBRMaterial, radius: number): Mesh {
  const m = MeshBuilder.CreateTorus('hoop', { diameter: radius * 2, thickness: 1.5, tessellation: 48 }, scene), glow = material.clone('hoop')
  glow.opacityTexture = null
  glow.alpha = 0.9
  glow.emissiveColor = new Color3(3.2, 0.9, 1.6)
  m.material = glow
  m.onDisposeObservable.add(() => glow.dispose())
  m.isPickable = false
  return m
}
