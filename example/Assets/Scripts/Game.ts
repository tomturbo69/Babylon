import { Color3, DynamicTexture, Mesh, MeshBuilder, PBRMaterial, Quaternion, Vector3, VertexBuffer } from '@babylonjs/core'
import type { Scene, TransformNode } from '@babylonjs/core'
import { Behaviour, type Entity } from '@studio/runtime'
import { lampLit } from './lib/lamplight'
import { CURB } from './lib/layout'
import { length } from './lib/net'
import { town } from './lib/town'
import { Sound } from './lib/sound'
import { G } from './lib/state'
import { flatDistance, rand } from './lib/util'
import { WEAPONS, type WeaponId } from './lib/weapons'

type Goods = 'cash' | 'health' | 'armor' | WeaponId
interface Pickup { goods: Goods; amount: number; mesh: Mesh; /** Seconds until it returns; Infinity = once only. */ again: number; wait: number; life: number }
interface Prop { entity: Entity; node: TransformNode; home: Vector3; turn: Quaternion; state: 'up' | 'flying' | 'gone'; velocity: Vector3; axis: Vector3; angle: number; spin: number; time: number }

const COLORS: Record<string, string> = { cash: '#3ddc6a', health: '#ff4058', armor: '#3f9cff' }
const CELL = 12

/** Things without a brain: street furniture that can be knocked over, traffic lights, pickups and shops. */
export default class Game extends Behaviour {
  private readonly pickups: Pickup[] = []
  private readonly grid = new Map<string, Prop[]>()
  private readonly loose = new Set<Prop>()
  private readonly signals: { red: TransformNode; green: TransformNode; ns: boolean }[] = []
  private readonly materials = new Map<string, PBRMaterial>()
  private phase = -1

  onStart() {
    G.game = this
    Sound.open()
    const start = (e: Event) => { if (e.target instanceof Element && e.target.closest('input,button,select,.nb-lobby')) return; Sound.unlock(); if (!G.started || G.hud?.paused) G.player?.hold(); if (G.started) G.hud?.resume(); if (!G.started) { G.started = true; this.input.lockPointer() } }
    const canvas = this.scene.getEngine().getRenderingCanvas()
    canvas?.addEventListener('pointerdown', start)
    window.addEventListener('keydown', start)
    const lock = () => { if (G.started) G.hud?.setPaused(!document.pointerLockElement) }
    document.addEventListener('pointerlockchange', lock)
    this.onCleanup(() => {
      canvas?.removeEventListener('pointerdown', start)
      window.removeEventListener('keydown', start)
      document.removeEventListener('pointerlockchange', lock)
      Sound.close()
      G.started = false
      if (G.game === this) G.game = null
    })

    for (const e of this.findByTag('lit')) lampLit(e.meshes)
    for (const e of this.findByTag('breakable')) {
      if (!e.name.startsWith('Lamp')) lampLit(e.meshes)
      const { node } = e, turn = Quaternion.FromEulerVector(node.rotation)
      node.rotationQuaternion = turn.clone()
      const prop: Prop = { entity: e, node, home: node.position.clone(), turn, state: 'up', velocity: new Vector3(), axis: new Vector3(1, 0, 0), angle: 0, spin: 0, time: 0 }
      const key = this.key(node.position.x, node.position.z)
      const cell = this.grid.get(key)
      if (cell) cell.push(prop); else this.grid.set(key, [prop])
      if (e.tags.some(t => t.startsWith('signal'))) {
        const nodes = node.getChildTransformNodes(false), red = nodes.find(n => n.name === 'Red'), green = nodes.find(n => n.name === 'Green')
        if (red && green) this.signals.push({ red, green, ns: e.hasTag('signal-ns') })
      }
    }

    for (const [goods, x, z] of town().goods) this.drop(goods as Goods, new Vector3(x, CURB, z), 0, 90)
  }

  // --- Pickups and shops ------------------------------------------------------------------------------------------------
  private material(color: string): PBRMaterial {
    let m = this.materials.get(color)
    if (!m) {
      m = new PBRMaterial(`pickup ${color}`, this.scene)
      m.albedoColor = Color3.FromHexString(color).toLinearSpace()
      m.emissiveColor = m.albedoColor.scale(0.7)
      m.metallic = 0.2
      m.roughness = 0.35
      this.materials.set(color, m)
    }
    return m
  }
  drop(goods: Goods, at: Vector3, amount: number, again = Infinity) {
    const { scene } = this, material = this.material(COLORS[goods] ?? '#ffb020')
    const mesh = goods === 'cash' ? banknotes(scene)
      : goods === 'health' ? MeshBuilder.CreateBox('health', { width: 0.5, height: 0.17, depth: 0.17 }, scene)
      : goods === 'armor' ? MeshBuilder.CreateCylinder('armor', { height: 0.5, diameterTop: 0.5, diameterBottom: 0.24, tessellation: 5 }, scene)
      : MeshBuilder.CreateBox('weapon', { width: 0.62, height: 0.26, depth: 0.3 }, scene)
    if (goods === 'health') { const bar = MeshBuilder.CreateBox('health', { width: 0.17, height: 0.5, depth: 0.17 }, scene); bar.parent = mesh; bar.material = material }
    if (goods !== 'cash') mesh.material = material
    mesh.position.set(at.x, at.y + (goods === 'cash' ? 0.015 : 0.8), at.z)
    this.pickups.push({ goods, amount, mesh, again, wait: 0, life: again === Infinity ? 40 : Infinity })
  }
  private take(p: Pickup): boolean {
    const player = G.player!, { goods } = p
    if (goods === 'cash') { player.pay(p.amount); G.hud?.toast(`+$${p.amount}`) }
    else if (goods === 'health') { if (player.health >= 100) return false; player.health = 100; G.hud?.toast('Health restored') }
    else if (goods === 'armor') { if (player.armor >= 100) return false; player.armor = 100; G.hud?.toast('Body armour') }
    else { player.give(goods); G.hud?.toast(`${WEAPONS[goods].name} +${WEAPONS[goods].pack}`) }
    Sound.pickup()
    return true
  }
  /** E or F at a shop. False when there is nothing to do here. */
  interact(talk: boolean): boolean {
    const player = G.player
    if (!player) return false
    if (player.car) return talk && (G.missions?.taxi() ?? false)
    if (flatDistance(player.position, town().places.guns) < 4) { G.hud?.openShop(); return true }
    if (this.stand()) return this.ride()
    if (player.train) { if (player.train.boarding) player.alight(); else G.hud?.toast(`Next station: ${player.train.station}. Press E there to get off.`); return true }
    for (const train of G.trains) if (train.takes(player.position)) {
      if (player.money < 2) { G.hud?.toast('The skytrain costs $2.'); return true }
      player.pay(-2)
      player.board(train)
      G.hud?.toast('BTS Skytrain: $2. Press E at a station to get off.')
      return true
    }
    return false
  }
  /** Whether the hero is at a stand of motorcycle taxis where somebody waits. */
  private stand(): boolean {
    const p = G.player!.position
    return !!G.traffic?.stands.some(([x, z]) => Math.hypot(x - p.x, z - p.z) < 3.4) && [...G.npcs].some(n => n.waits && !n.idle && !n.down && flatDistance(n.node.position, p) < 6)
  }
  private riding = false
  /** A ride on the back of a motorbike to the place marked on the map. */
  private ride(): boolean {
    const player = G.player!, to = G.hud?.destination
    if (this.riding) return true
    if (!to) { G.hud?.toast('Motorcycle taxi: mark a place on the map (M) first, then press E here.'); return true }
    if ((G.wanted?.stars ?? 0) > 0) { G.hud?.toast('Not with the police behind you.'); return true }
    if (G.missions?.busy) { G.hud?.toast('Not in the middle of a job.'); return true }
    const far = length(town().net.route(player.position, to)), fare = Math.round(2 + far / 100)
    if (player.money < fare) { G.hud?.toast(`The ride costs $${fare}.`); return true }
    this.riding = true
    this.startCoroutine(this.travel(to, fare, far))
    return true
  }
  private *travel(to: { x: number; z: number }, fare: number, far: number) {
    G.hud?.fade(true)
    Sound.starter()
    yield 0.8
    const player = G.player!, { walks } = town()
    let best = to, least = Infinity
    for (const [w, k] of walks.near(to, 90)) { const p = walks.point(w, k), d = Math.hypot(p.x - to.x, p.z - to.z); if (d < least) { least = d; best = p } }
    player.pay(-fare)
    player.warp(best.x, best.z, Math.atan2(to.x - best.x, to.z - best.z))
    // Among others the day goes on as it does for everyone.
    if (G.day && !G.online?.playing) G.day.hour = (G.day.hour + far / 1000 * 0.06) % 24
    if (G.hud) G.hud.destination = null
    yield 0.9
    G.hud?.fade(false)
    G.hud?.toast(`Motorcycle taxi, ${(far / 1000).toFixed(1)} km: $${fare}.`)
    this.riding = false
  }
  /** Calls out the stations, and puts everyone out where the line ends. */
  private called = ''
  private skytrain() {
    const player = G.player!, { train } = player
    if (!train) {
      for (const t of G.trains) if (t.takes(player.position) && this.called !== t.station) { this.called = t.station; G.hud?.toast(`BTS ${t.station}: press E to get in.`) }
      return
    }
    if (train.ends) { player.alight(); G.hud?.toast(`${train.station}: the train ends here.`); return }
    if (!train.rides || player.state !== 'alive') { player.alight(); return }
    const call = `${train.station} ${train.boarding}`
    if (call === this.called || !train.station) return
    this.called = call
    G.hud?.toast(train.boarding ? `${train.station}. Press E to get off.` : `Next station: ${train.station}`)
  }
  /** Tells once what a stand is for. */
  private hinted = false
  private hint() { if (!this.hinted && this.stand()) { this.hinted = true; G.hud?.toast('Motorcycle taxi: press E for a ride to the place marked on the map.') } }
  private garageWait = 0
  private updateGarage(dt: number) {
    const player = G.player, car = player?.car
    this.garageWait -= dt
    // Whoever only rides along has nothing to repair.
    if (!player || !car || player.seat || this.garageWait > 0 || flatDistance(player.position, town().places.garage) > 7 || Math.abs(car.speed) > 3) return
    this.garageWait = 12
    if (player.money < 200) { G.hud?.toast('A respray costs $200.'); return }
    player.pay(-200)
    car.repair()
    G.wanted?.clear()
    Sound.reload()
    G.hud?.toast('Repaired and resprayed. The police lost your trail.')
  }

  // --- Street furniture -------------------------------------------------------------------------------------------------
  private key(x: number, z: number): string { return `${Math.floor(x / CELL)},${Math.floor(z / CELL)}` }
  private *around(x: number, z: number, reach: number): Iterable<Prop> {
    for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++) for (let j = Math.floor((z - reach) / CELL); j <= Math.floor((z + reach) / CELL); j++) {
      const cell = this.grid.get(`${i},${j}`)
      if (cell) for (const p of cell) if (p.state === 'up') yield p
    }
  }
  /** Keeps people from walking through posts and trees. */
  pushOut(p: Vector3, radius: number) {
    for (const t of this.around(p.x, p.z, 1)) {
      const dx = p.x - t.home.x, dz = p.z - t.home.z, d = Math.hypot(dx, dz), reach = radius + 0.16
      if (d < reach && d > 0.001) { p.x += dx / d * (reach - d); p.z += dz / d * (reach - d) }
    }
  }
  private knock(t: Prop, vx: number, vz: number) {
    const v = Math.hypot(vx, vz) || 1
    t.entity.static = false
    t.state = 'flying'
    t.time = 0
    t.angle = 0
    t.velocity.set(vx * 0.55, Math.min(7, 1.5 + v * 0.2), vz * 0.55)
    t.axis.set(vz / v, 0, -vx / v)
    t.spin = rand(1.5, 3) + v * 0.06
    this.loose.add(t)
    if (G.camera) Sound.crash(0.5 * Sound.falloff(Vector3.Distance(G.camera.node.position, t.home), 90))
    G.effects?.puff('spark', t.home.add(new Vector3(0, 0.6, 0)), 6)
  }
  knockAround(at: Vector3, radius: number) {
    for (const t of [...this.around(at.x, at.z, radius)]) if (Math.hypot(t.home.x - at.x, t.home.z - at.z) < radius) this.knock(t, (t.home.x - at.x) * 2.5, (t.home.z - at.z) * 2.5)
  }

  onUpdate(dt: number) {
    const player = G.player
    if (!player || dt <= 0) return
    const t = this.time.elapsed
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i]!
      if (p.wait > 0) { if ((p.wait -= dt) <= 0) p.mesh.setEnabled(true); continue }
      if (p.goods !== 'cash') p.mesh.rotation.y = t * 2 + i
      p.life -= dt
      const close = player.state === 'alive' && flatDistance(player.position, p.mesh.position) < 1.3 && Math.abs(player.position.y - p.mesh.position.y) < 2
      if ((close && this.take(p)) || p.life <= 0) {
        if (p.again === Infinity) { p.mesh.dispose(); this.pickups.splice(i, 1) } else { p.wait = p.again; p.mesh.setEnabled(false) }
      }
    }
    this.updateGarage(dt)
    if (!player.car && town().wins.length) { this.hint(); this.skytrain() }

    for (const car of G.cars) {
      if (Math.abs(car.speed) < 2.5) continue
      const p = car.node.position, yaw = car.yaw, s = Math.sin(yaw), c = Math.cos(yaw), [w, , l] = car.spec.size
      if (p.y > 4) continue
      for (const prop of this.around(p.x, p.z, 4)) {
        const dx = prop.home.x - p.x, dz = prop.home.z - p.z
        if (Math.abs(dx * c - dz * s) < w / 2 + 0.15 && Math.abs(dx * s + dz * c) < l / 2 + 0.25) {
          this.knock(prop, s * car.speed, c * car.speed)
          const v = car.puppet ? null : car.body?.getLinearVelocity()
          if (v) car.body!.setLinearVelocity(v.scaleInPlace(0.94))
          if (car === player.car) G.camera?.shake(0.25)
        }
      }
    }
    for (const prop of this.loose) {
      prop.time += dt
      if (prop.state === 'flying') {
        const { node } = prop
        prop.velocity.y -= 9.81 * dt
        node.position.addInPlace(prop.velocity.scale(dt))
        prop.angle = Math.min(Math.PI / 2, prop.angle + prop.spin * dt)
        if (node.position.y < prop.home.y + 0.05) { node.position.y = prop.home.y + 0.05; prop.velocity.x *= 0.9; prop.velocity.z *= 0.9; prop.velocity.y = Math.abs(prop.velocity.y) * 0.25 }
        node.rotationQuaternion = Quaternion.RotationAxis(prop.axis, prop.angle).multiply(prop.turn)
        if (prop.time > 9) { prop.state = 'gone'; node.setEnabled(false) }
      } else if (prop.time > 60 && flatDistance(player.position, prop.home) > 130) {
        prop.state = 'up'
        prop.entity.static = true
        prop.node.position.copyFrom(prop.home)
        prop.node.rotationQuaternion = prop.turn.clone()
        prop.node.setEnabled(true)
        this.loose.delete(prop)
      }
    }

    const phase = this.signalPhase()
    if (phase !== this.phase) {
      this.phase = phase
      for (const s of this.signals) { const go = phase === (s.ns ? 0 : 2); s.green.setEnabled(go); s.red.setEnabled(!go) }
    }
  }
  /** 0 = north-south may go, 2 = east-west may go, 1 and 3 = everyone waits. */
  private signalPhase(): number { const t = (G.online?.clock ?? this.time.elapsed) % 24; return t < 9 ? 0 : t < 12 ? 1 : t < 21 ? 2 : 3 }
  mayGo(northSouth: boolean): boolean { return this.signalPhase() === (northSouth ? 0 : 2) }
}

const notes = new WeakMap<Scene, Mesh>()
/** What falls out of a wallet: a few bills on the ground. */
function banknotes(scene: Scene): Mesh {
  let first = notes.get(scene)
  if (!first || first.isDisposed()) {
    const list = Array.from({ length: 7 }, (_, k) => {
      const m = MeshBuilder.CreateGround('note', { width: 0.156, height: 0.066, subdivisionsX: 6, subdivisionsY: 1, updatable: true }, scene), at = m.getVerticesData(VertexBuffer.PositionKind)!, bend = rand(0.2, 1)
      // Paper never lies quite flat.
      for (let i = 0; i < at.length; i += 3) at[i + 1] = 0.014 * bend * (at[i]! / 0.078) ** 2
      m.updateVerticesData(VertexBuffer.PositionKind, at)
      m.position.set(k < 3 ? rand(-0.03, 0.03) : rand(-0.3, 0.3), k * 0.0015, k < 3 ? rand(-0.03, 0.03) : rand(-0.3, 0.3))
      m.rotation.set(0, rand(0, 6.28), 0)
      return m
    })
    first = Mesh.MergeMeshes(list, true)!
    const texture = new DynamicTexture('note', { width: 256, height: 108 }, scene, true), g = texture.getContext() as CanvasRenderingContext2D
    g.fillStyle = '#c9ceb2'; g.fillRect(0, 0, 256, 108)
    g.strokeStyle = '#4c6a4a'; g.lineWidth = 7; g.strokeRect(9, 9, 238, 90); g.lineWidth = 1.5
    for (let k = 0; k < 26; k++) { g.beginPath(); g.ellipse(128, 54, 30 + k * 3.4, 12 + k * 1.3, 0, 0, 7); g.globalAlpha = 0.28; g.stroke() }
    g.globalAlpha = 1
    g.fillStyle = '#9fae8c'; g.beginPath(); g.ellipse(128, 54, 25, 33, 0, 0, 7); g.fill()
    g.fillStyle = '#4f6350'; g.beginPath(); g.ellipse(128, 47, 11, 15, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(128, 80, 19, 13, 0, 3.14, 6.28); g.fill()
    g.fillStyle = '#35533a'; g.font = 'bold 27px Georgia'; g.textAlign = 'center'
    for (const [x, y] of [[36, 38], [220, 38], [36, 92], [220, 92]] as const) g.fillText('20', x, y)
    texture.update()
    const m = new PBRMaterial('note', scene)
    m.albedoTexture = texture; m.metallic = 0; m.roughness = 0.85; m.backFaceCulling = false; m.twoSidedLighting = true
    // Just enough to be found at night.
    m.emissiveTexture = texture; m.emissiveColor = new Color3(0.05, 0.055, 0.045)
    first.material = m
    first.setEnabled(false)
    first.receiveShadows = true
    notes.set(scene, first)
  }
  const mesh = first.clone('cash')
  mesh.setEnabled(true)
  mesh.rotation.y = rand(0, 6.28)
  return mesh
}
