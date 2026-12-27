import { Color3, Color4, DynamicTexture, MeshBuilder, ParticleSystem, PBRMaterial, PointLight, SpotLight, StandardMaterial, Vector3 } from '@babylonjs/core'
import type { Mesh, PhysicsBody, TransformNode } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { ContactShadows } from './lib/contact'
import { LampLight } from './lib/lamplight'
import { Sound } from './lib/sound'
import { Skids } from './lib/skids'
import { HARM } from './lib/body'
import { paneOf, type Passage } from './lib/bodywork'
import type { BodyHit } from './lib/human'
import { Marks } from './lib/marks'
import { Stains } from './lib/stains'
import { G, type Attacker } from './lib/state'
import { trace, type Shooter, type Strike } from './lib/trace'
import { cast, rand } from './lib/util'
import type Vehicle from './Vehicle'

export type Puff = 'spark' | 'smoke' | 'fire' | 'blood' | 'mist' | 'shard' | 'dust' | 'spray'
interface Style { colors: [Color4, Color4, Color4]; size: [number, number]; grow: number; life: [number, number]; speed: number; up: number; gravity: number; glow: boolean }
const STYLES: Record<Puff, Style> = {
  spark: { colors: [new Color4(1, 0.85, 0.4, 1), new Color4(1, 0.5, 0.1, 1), new Color4(0.4, 0.1, 0, 0)], size: [0.05, 0.11], grow: 0.4, life: [0.15, 0.5], speed: 5, up: 1.5, gravity: -12, glow: true },
  smoke: { colors: [new Color4(0.07, 0.065, 0.06, 0.6), new Color4(0.17, 0.16, 0.155, 0.45), new Color4(0.4, 0.4, 0.4, 0)], size: [0.5, 1], grow: 3.2, life: [1.2, 2.8], speed: 0.6, up: 1.9, gravity: 0.4, glow: false },
  fire: { colors: [new Color4(2.6, 1.25, 0.36, 0.75), new Color4(2.2, 0.62, 0.1, 0.65), new Color4(0.4, 0.05, 0, 0)], size: [0.7, 1.35], grow: 0.45, life: [0.35, 0.95], speed: 1, up: 2.3, gravity: 1.6, glow: true },
  blood: { colors: [new Color4(0.45, 0.01, 0.01, 0.95), new Color4(0.35, 0, 0, 0.9), new Color4(0.2, 0, 0, 0)], size: [0.05, 0.13], grow: 1.2, life: [0.25, 0.55], speed: 2, up: 1, gravity: -9, glow: false },
  mist: { colors: [new Color4(0.36, 0.012, 0.01, 0.7), new Color4(0.26, 0.006, 0.006, 0.5), new Color4(0.2, 0.004, 0.004, 0)], size: [0.05, 0.13], grow: 3.6, life: [0.18, 0.5], speed: 0.35, up: 0, gravity: -1.6, glow: false },
  shard: { colors: [new Color4(0.82, 0.93, 0.95, 0.9), new Color4(0.55, 0.68, 0.7, 0.75), new Color4(0.7, 0.8, 0.82, 0.5)], size: [0.008, 0.026], grow: 1, life: [0.35, 0.8], speed: 1.1, up: 0.5, gravity: -9.8, glow: false },
  dust: { colors: [new Color4(0.75, 0.73, 0.7, 0.3), new Color4(0.7, 0.68, 0.65, 0.22), new Color4(0.7, 0.7, 0.7, 0)], size: [0.25, 0.6], grow: 3, life: [0.4, 1.1], speed: 0.7, up: 0.6, gravity: 0.2, glow: false },
  spray: { colors: [new Color4(0.95, 0.97, 1, 0.5), new Color4(0.85, 0.92, 0.96, 0.35), new Color4(0.8, 0.9, 0.95, 0)], size: [0.3, 0.8], grow: 2.4, life: [0.4, 1], speed: 1.6, up: 2.2, gravity: -6, glow: false },
}
interface Rocket { mesh: Mesh; direction: Vector3; by: Attacker; ignore: PhysicsBody | null | undefined; life: number; speed: number; radius: number }
interface Bomb { kind: 'grenade' | 'molotov' | 'c4'; mesh: Mesh; velocity: Vector3; by: Attacker; fuse: number; /** Somebody else has thrown it; here it is only seen. */ shown: boolean; stuck: boolean; to: TransformNode | null; offset: Vector3 }

/** Bullets, tracers, explosions, particles and the few real lights that move. */
export default class Effects extends Behaviour {
  private readonly systems = {} as Record<Puff, { system: ParticleSystem; queue: { at: Vector3; way: Vector3 | null }[]; boost: number }>
  private readonly tracers: { mesh: Mesh; life: number }[] = []
  private readonly blasts: { mesh: Mesh; life: number }[] = []
  private readonly rockets: Rocket[] = []
  private readonly bombs: Bomb[] = []
  /** `foe`: the player on another computer whose fire it is. */
  private readonly fires: { at: Vector3; radius: number; left: number; by: Attacker; tick: number; shown: boolean; foe: number }[] = []
  private readonly flashes: { mesh: Mesh; life: number }[] = []
  private glow!: PBRMaterial
  private blastLight!: PointLight
  private headlight!: SpotLight
  private lamp!: LampLight
  private contact!: ContactShadows
  stains!: Stains
  marks!: Marks
  skids!: Skids

  onStart() {
    const { scene } = this
    const texture = new DynamicTexture('puff', 64, scene, true), g = texture.getContext() as CanvasRenderingContext2D
    const round = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    round.addColorStop(0, 'rgba(255,255,255,1)'); round.addColorStop(0.45, 'rgba(255,255,255,.55)'); round.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = round
    g.fillRect(0, 0, 64, 64)
    texture.hasAlpha = true
    texture.update()
    // Ragged clouds for flames and smoke, so that they don't look like bubbles.
    const cloud = new DynamicTexture('cloud', 128, scene, true), c = cloud.getContext() as CanvasRenderingContext2D
    for (let k = 0; k < 70; k++) {
      const a = rand(0, 6.28), d = Math.sqrt(Math.random()) * 40, r = rand(7, 22) * (1.25 - d / 50), x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d
      const soft = c.createRadialGradient(x, y, 0, x, y, r), light = Math.round(rand(150, 255))
      soft.addColorStop(0, `rgba(${light},${light},${light},.34)`); soft.addColorStop(1, `rgba(${light},${light},${light},0)`)
      c.fillStyle = soft
      c.fillRect(0, 0, 128, 128)
    }
    cloud.hasAlpha = true
    cloud.update()
    const splinter = new DynamicTexture('splinter', 32, scene, true), h = splinter.getContext() as CanvasRenderingContext2D
    h.fillStyle = '#fff'; h.beginPath(); h.moveTo(5, 3); h.lineTo(28, 12); h.lineTo(20, 29); h.lineTo(3, 21); h.fill()
    splinter.hasAlpha = true
    splinter.update()
    for (const [name, s] of Object.entries(STYLES) as [Puff, Style][]) {
      const system = new ParticleSystem(name, 700, scene), entry = { system, queue: [] as { at: Vector3; way: Vector3 | null }[], boost: 1 }
      let next: { at: Vector3; way: Vector3 | null } | undefined
      system.particleTexture = name === 'fire' || name === 'smoke' || name === 'mist' ? cloud : name === 'shard' ? splinter : texture
      system.maxInitialRotation = Math.PI * 2
      system.minAngularSpeed = -1.4
      system.maxAngularSpeed = 1.4
      system.blendMode = s.glow ? ParticleSystem.BLENDMODE_ADD : ParticleSystem.BLENDMODE_STANDARD
      ;[system.color1, system.color2, system.colorDead] = s.colors
      ;[system.minSize, system.maxSize] = s.size
      ;[system.minLifeTime, system.maxLifeTime] = s.life
      system.addSizeGradient(0, s.size[0], s.size[1])
      system.addSizeGradient(1, s.size[0] * s.grow, s.size[1] * s.grow)
      system.gravity = new Vector3(0, s.gravity, 0)
      system.emitter = Vector3.Zero()
      system.minEmitPower = system.maxEmitPower = 1
      system.updateSpeed = 1 / 60
      system.manualEmitCount = 0
      // One system serves every place at once: each new particle takes the next queued position.
      system.startPositionFunction = (_m, position) => { next = entry.queue.pop(); position.copyFrom(next?.at ?? HIDDEN) }
      system.startDirectionFunction = (_m, direction) => { const k = s.speed * entry.boost; direction.set(rand(-k, k), rand(-0.2, 1) * k + s.up, rand(-k, k)); if (next?.way) direction.addInPlace(next.way) }
      system.start()
      this.systems[name] = entry
      this.onCleanup(() => system.dispose(false))
    }
    this.glow = new PBRMaterial('glow', scene)
    this.glow.unlit = true
    this.glow.albedoColor = new Color3(4, 2.6, 1.1)
    this.glow.disableLighting = true
    this.blastLight = new PointLight('blast', Vector3.Zero(), scene)
    this.blastLight.diffuse = new Color3(1, 0.55, 0.2)
    this.blastLight.range = 45
    this.blastLight.intensity = 0
    this.headlight = new SpotLight('headlight', Vector3.Zero(), Vector3.Forward(), 1.25, 12, scene)
    this.headlight.diffuse = new Color3(1, 0.93, 0.78)
    this.headlight.range = 55
    this.headlight.intensity = 0
    this.lamp = new LampLight(scene)
    this.contact = new ContactShadows(scene)
    this.stains = new Stains(scene)
    this.onCleanup(() => this.stains.dispose())
    this.marks = new Marks(scene)
    this.skids = new Skids(scene)
    G.effects = this
  }
  onDestroy() { if (G.effects === this) G.effects = null }

  private glowing(mesh: Mesh): Mesh {
    mesh.material = this.glow
    mesh.isPickable = false
    mesh.setEnabled(false)
    return mesh
  }
  /** `way` is a speed that all particles share. */
  puff(kind: Puff, at: Vector3, count: number, radius = 0.12, boost = 1, way: Vector3 | null = null) {
    const s = this.systems[kind]
    if (!s) return
    s.boost = boost
    for (let i = 0; i < count && s.queue.length < 300; i++) s.queue.push({ at: new Vector3(at.x + rand(-radius, radius), at.y + rand(-radius, radius), at.z + rand(-radius, radius)), way: way && way.scale(rand(0.25, 1)) })
  }
  flash(at: Vector3) {
    let f = this.flashes.find(x => x.life <= 0)
    if (!f) this.flashes.push(f = { mesh: this.star(), life: 0 })
    f.life = 0.045
    f.mesh.position.copyFrom(at)
    // No flame like the one before.
    f.mesh.rotation.z = rand(0, 6.283)
    f.mesh.scaling.setAll(rand(0.75, 1.3))
    f.mesh.setEnabled(true)
  }
  private flame: StandardMaterial | null = null
  /** Burning powder in front of a barrel: a hot core and torn tongues, always turned to the camera. */
  private star(): Mesh {
    if (!this.flame) {
      const size = 128, m = size / 2, texture = new DynamicTexture('flame', size, this.scene, true), g = texture.getContext() as CanvasRenderingContext2D
      g.fillStyle = '#000'; g.fillRect(0, 0, size, size)
      g.globalCompositeOperation = 'lighter'
      const glow = (r: number, stops: [number, string][]) => { const c = g.createRadialGradient(m, m, 0, m, m, r); for (const [at, colour] of stops) c.addColorStop(at, colour); g.fillStyle = c }
      glow(m, [[0, 'rgba(255,150,50,.55)'], [0.35, 'rgba(255,96,20,.2)'], [1, 'rgba(0,0,0,0)']]); g.fillRect(0, 0, size, size)
      for (let k = 0; k < 9; k++) {
        const a = k * 0.698 + rand(-0.25, 0.25), long = m * rand(0.45, 0.95), wide = rand(0.1, 0.2)
        glow(long, [[0, 'rgba(255,225,160,.9)'], [0.5, 'rgba(255,150,50,.5)'], [1, 'rgba(120,30,0,0)']])
        g.beginPath(); g.moveTo(m + Math.cos(a - wide * 2) * 9, m + Math.sin(a - wide * 2) * 9); g.lineTo(m + Math.cos(a) * long, m + Math.sin(a) * long); g.lineTo(m + Math.cos(a + wide * 2) * 9, m + Math.sin(a + wide * 2) * 9); g.fill()
      }
      glow(20, [[0, 'rgba(255,255,235,1)'], [0.5, 'rgba(255,220,150,.7)'], [1, 'rgba(0,0,0,0)']]); g.fillRect(0, 0, size, size)
      texture.update()
      const flame = this.flame = new StandardMaterial('Flame', this.scene)
      flame.emissiveTexture = texture
      flame.diffuseColor = flame.specularColor = Color3.Black()
      flame.disableLighting = true
      flame.alphaMode = 1
      flame.alpha = 0.999
      flame.backFaceCulling = false
      flame.fogEnabled = false
    }
    const mesh = MeshBuilder.CreatePlane('muzzle', { size: 0.42 }, this.scene)
    mesh.material = this.flame
    mesh.billboardMode = 7
    mesh.isPickable = false
    return mesh
  }
  private tracer(from: Vector3, to: Vector3) {
    const length = Vector3.Distance(from, to)
    if (length < 2) return
    let t = this.tracers.find(x => x.life <= 0)
    if (!t) this.tracers.push(t = { mesh: this.glowing(MeshBuilder.CreateBox('tracer', { width: 0.012, height: 0.012, depth: 1 }, this.scene)), life: 0 })
    t.life = 0.055
    Vector3.LerpToRef(from, to, 0.5, t.mesh.position)
    t.mesh.lookAt(to)
    t.mesh.scaling.z = length * 0.9
    t.mesh.setEnabled(true)
  }

  /** A shot that hits at once. `from` decides what it hits, `muzzle` is where it seems to come from. */
  bullet(from: Vector3, muzzle: Vector3, direction: Vector3, range: number, damage: number, by: Attacker, shooter: Shooter = {}) {
    const s = trace(this.scene, from, direction, range, shooter)
    G.online?.bullet(muzzle, s ? s.point : from.add(direction.scale(range)), shooter.person && !shooter.car?.spec.armed ? shooter.person.weapon : 'rifle', shooter)
    this.tracer(muzzle, s ? s.point : from.add(direction.scale(range)))
    if (!s) return
    for (const t of s.through) this.enterCar(t.car, t.passage, direction, damage, by, s.distance)
    if (s.person && s.hit) {
      const { person, hit } = s
      person.shot(hit, direction, damage * HARM[hit.zone], by)
      this.bleed(hit, direction, damage)
      if (by === 'player') G.hud?.hitMarker(hit.zone === 'head')
    } else if (s.car && s.passage) this.enterCar(s.car, s.passage, direction, damage, by, s.distance)
    else if (s.target) {
      s.target.damage(damage, by, direction.scale(damage * 6))
      this.puff('spark', s.point, 5)
      if (by === 'player') G.hud?.hitMarker(false)
      Sound.ricochet(this.loud(s.point, 60))
    } else if (s.distance < range - 0.01) this.chip(s)
  }
  /** Somebody else's bullet: how it looks and sounds here. What it does is decided where it was fired. */
  seen(from: Vector3, to: Vector3) {
    const way = to.subtract(from), range = way.length()
    if (range < 0.5) return
    way.scaleInPlace(1 / range)
    this.tracer(from, to)
    const hit = cast(this.scene, to.subtract(way.scale(0.4)), to.add(way.scale(0.4)))
    if (!hit) return
    const target = G.targets.get(hit.id ?? '')
    if (target?.bleeds) { this.puff('mist', to, 8, 0.02, 1, way.scale(2.6)); Sound.flesh(this.loud(to, 50)); return }
    this.puff('spark', to, 4, 0.02, 0.7, hit.normal.scale(1.5))
    if (!target) { this.puff('dust', to, 4, 0.04, 0.8, hit.normal.scale(1.4)); if (this.loud(to, 60) > 0) this.marks.add('chip', null, hit.point.clone(), hit.normal.clone(), rand(0.07, 0.11)) }
    if (Math.random() < 0.3) Sound.ricochet(this.loud(to, 60))
  }
  /** Stone, plaster, asphalt. */
  private chip(s: Strike) {
    this.puff('dust', s.point, 4, 0.04, 0.8, s.normal.scale(1.4))
    this.puff('spark', s.point, 2, 0.02, 0.7, s.normal.scale(1.5))
    // Behind the hero's back nobody looks for holes.
    if (G.camera && Vector3.DistanceSquared(G.camera.node.position, s.point) < 60 ** 2) this.marks.add('chip', null, s.point, s.normal, rand(0.07, 0.11))
    if (Math.random() < 0.3) Sound.ricochet(this.loud(s.point, 60))
  }
  /** Fine mist and drops, a little where the bullet goes in and most of it where it comes out. */
  bleed(hit: BodyHit, direction: Vector3, damage: number) {
    const strong = Math.min(1, 0.25 + damage / 80) * (hit.zone === 'head' ? 1.3 : hit.zone === 'chest' || hit.zone === 'belly' ? 1 : 0.6), out = hit.point.add(direction.scale(hit.depth))
    Sound.flesh(this.loud(hit.point, 50))
    this.puff('mist', hit.point, 3, 0.012, 1, direction.scale(-0.9))
    if (this.time.elapsed - this.lastSplash < 0.05) return
    this.lastSplash = this.time.elapsed
    this.puff('mist', out, Math.round(6 + 12 * strong), 0.02, 1, direction.scale(2.4 + 2 * strong))
    this.stains.spurt(out, direction, Math.min(0.95, strong * 0.8))
  }
  /** Glass, sheet metal and whoever sits behind them. */
  private enterCar(car: Vehicle, { panes, holes, end }: Passage, direction: Vector3, damage: number, by: Attacker, reach: number) {
    const out = new Vector3()
    for (const p of panes) if (p.distance <= reach) car.hitPane(p.pane, p.at, p.normal, direction)
    for (const h of holes) { this.marks.add('hole', car.frame, h.at, h.normal, rand(0.034, 0.044)); this.puff('spark', car.onFrame(h.at.x, h.at.y, h.at.z, out), 4) }
    if (by === 'player') car.alarm()
    if (!end) return
    if (end.rider || end.hero) {
      if (end.hero) G.player?.shotInCar(damage * end.harm)
      else if (end.rider) { car.hitRider(end.rider, end.part ?? 0, end.at, damage * end.harm, by); if (by === 'player') G.hud?.hitMarker(end.part === 0) }
      car.local(end.at.x, end.at.y, end.at.z, out)
      Sound.flesh(this.loud(out, 50))
      const v = car.body?.getLinearVelocity() ?? Vector3.ZeroReadOnly
      this.puff('mist', out.addInPlace(direction.scale(0.15)), 9, 0.04, 0.8, direction.scale(1.1).addInPlace(v))
      // What flies on lands on the window behind.
      if (end.behind && (end.part === 0 || Math.random() < 0.5)) this.marks.add('smear', car.frame, end.behind.at, end.behind.normal, rand(0.3, 0.46), end.behind.pane)
      return
    }
    car.damage(damage, by, direction.scale(damage * 6))
    this.marks.add('hole', car.frame, end.at, end.normal, rand(0.034, 0.044))
    car.local(end.at.x, end.at.y, end.at.z, out)
    this.puff('spark', out, 5, 0.03)
    Sound.ricochet(this.loud(out, 60))
    if (by === 'player') G.hud?.hitMarker(false)
  }
  /** A pane bursts into crumbs. Points are in the axes of the car. */
  shatter(car: Vehicle, pane: number, direction: Vector3) {
    const p = paneOf(car, pane), v = car.body?.getLinearVelocity() ?? Vector3.ZeroReadOnly
    if (!p) return
    this.marks.clear(car.frame, pane)
    for (let k = 0; k < 46; k++) {
      // Somewhere on one of its triangles.
      const t = Math.floor(Math.random() * p.triangles.length) * 9, a = Math.sqrt(Math.random()), b = Math.random(), q = p.points, at = (i: number) => q[t + i]! * (1 - a) + q[t + 3 + i]! * a * (1 - b) + q[t + 6 + i]! * a * b
      this.puff('shard', car.onFrame(at(0), at(1), at(2), spot), 1, 0.01, 0.5, direction.scale(1.6).addInPlace(v))
    }
    Sound.glass(this.loud(car.node.position, 60), true)
  }
  loudAt(at: Vector3, range: number): number { return this.loud(at, range) }
  /** Makes room for one more of what others have sent; the oldest goes first. What this computer has fired itself always stays. */
  private spare<T extends { by: Attacker; mesh?: Mesh }>(list: T[], foreign: (x: T) => boolean, most: number) {
    if (list.filter(foreign).length < most) return
    const [old] = list.splice(list.findIndex(foreign), 1)
    old?.mesh?.dispose()
  }
  /** `shown`: somebody else has fired it. It flies here as well, but its explosion comes from there. */
  rocket(from: Vector3, direction: Vector3, by: Attacker, ignore?: PhysicsBody | null, speed = 62, radius = 7.5, shown = false) {
    if (!shown) G.online?.launched('rocket', { at: from, way: direction, speed, car: [...G.cars].find(c => ignore && c.body === ignore) })
    else this.spare(this.rockets, r => !r.radius, 20)
    const mesh = this.glowing(MeshBuilder.CreateCylinder('rocket', { height: 0.5, diameter: 0.13, tessellation: 8 }, this.scene))
    mesh.position.copyFrom(from)
    mesh.setEnabled(true)
    this.rockets.push({ mesh, direction, by, ignore, life: 5, speed, radius: shown ? 0 : radius })
  }
  /** Grenades bounce, bottles break and plastic explosive sticks. */
  toss(kind: Bomb['kind'], from: Vector3, velocity: Vector3, by: Attacker, shown = false) {
    if (!shown) G.online?.launched('toss', { kind, at: from, speed: velocity })
    else this.spare(this.bombs, b => b.shown, 40)
    const { scene } = this
    const mesh = kind === 'grenade' ? MeshBuilder.CreateSphere('grenade', { diameterX: 0.09, diameterY: 0.12, diameterZ: 0.09, segments: 8 }, scene) : kind === 'c4' ? MeshBuilder.CreateBox('c4', { width: 0.2, height: 0.07, depth: 0.13 }, scene) : MeshBuilder.CreateCylinder('bottle', { height: 0.26, diameterTop: 0.03, diameterBottom: 0.08, tessellation: 10 }, scene)
    let m = scene.getMaterialByName(`bomb ${kind}`) as PBRMaterial | null
    if (!m) { m = new PBRMaterial(`bomb ${kind}`, scene); m.albedoColor = Color3.FromHexString(kind === 'grenade' ? '#3a4128' : kind === 'c4' ? '#b9a77a' : '#4d5a24').toLinearSpace(); m.metallic = 0; m.roughness = kind === 'molotov' ? 0.15 : 0.7 }
    mesh.material = m
    mesh.isPickable = false
    mesh.position.copyFrom(from)
    this.bombs.push({ kind, mesh, velocity, by, fuse: kind === 'grenade' ? 2.6 : shown ? 180 : Infinity, shown, stuck: false, to: null, offset: new Vector3() })
  }
  get planted(): number { return this.bombs.filter(b => b.kind === 'c4' && !b.shown).length }
  detonate() {
    let wait = 0
    for (const b of this.bombs) if (b.kind === 'c4' && !b.shown) { b.fuse = wait; wait += 0.12 }
  }
  /** A burning puddle. */
  burn(at: Vector3, radius: number, seconds: number, by: Attacker, shown = false, foe = 0) {
    if (!shown) G.online?.launched('burn', { at, radius, seconds, by })
    else this.spare(this.fires, f => f.shown, 12)
    this.fires.push({ at: at.clone(), radius, left: seconds, by, tick: 0, shown, foe })
  }
  private updateBombs(dt: number) {
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const b = this.bombs[i]!, p = b.mesh.position
      if (b.to) { b.to.rotationQuaternion ? b.offset.rotateByQuaternionToRef(b.to.rotationQuaternion, p) : p.copyFrom(b.offset); p.addInPlace(b.to.position) }
      else if (!b.stuck) {
        b.velocity.y -= 9.81 * dt
        const next = p.add(b.velocity.scale(dt)), hit = cast(this.scene, p, next.add(b.velocity.scale(0.01)), G.player?.body)
        b.mesh.rotation.x += dt * 9
        if (b.kind === 'molotov') this.puff('fire', p, 1, 0.03, 0.2)
        if (!hit) p.copyFrom(next)
        else if (b.kind === 'molotov') b.fuse = 0
        else if (b.kind === 'c4') {
          b.stuck = true
          p.copyFrom(hit.point).addInPlace(hit.normal.scale(0.04))
          b.mesh.rotation.set(Math.abs(hit.normal.y) > 0.6 ? 0 : Math.PI / 2, Math.atan2(hit.normal.x, hit.normal.z), 0)
          const target = G.targets.get(hit.id ?? '')
          if (target) { b.to = target.node; p.subtractToRef(target.node.position, b.offset); if (target.node.rotationQuaternion) b.offset.rotateByQuaternionToRef(target.node.rotationQuaternion.conjugate(), b.offset) }
          Sound.click()
        } else {
          const out = Vector3.Dot(b.velocity, hit.normal)
          b.velocity.subtractInPlace(hit.normal.scale(out * 1.4)).scaleInPlace(0.62)
          if (Math.abs(out) > 1.5) Sound.ricochet(0.4 * this.loud(p, 40))
        }
      }
      if ((b.fuse -= dt) > 0 && p.y > -10) continue
      this.bombs.splice(i, 1)
      const at = p.clone()
      b.mesh.dispose()
      if (b.shown) continue
      if (b.kind === 'molotov') { Sound.crash(0.5 * this.loud(at, 60)); this.burn(at, 3.4, 9, b.by); if (b.by === 'player') G.wanted?.crime(12) }
      else this.explode(at.addInPlaceFromFloats(0, 0.3, 0), b.kind === 'c4' ? 10 : 7.5, b.by)
    }
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i]!
      if ((f.left -= dt) <= 0) { this.fires.splice(i, 1); continue }
      const r = f.radius * Math.min(1, f.left / 2)
      if ((f.tick -= dt) > 0) continue
      f.tick = 0.05
      for (let k = 0; k < 9; k++) { const a = rand(0, 6.28), d = Math.sqrt(Math.random()) * r; spot.set(f.at.x + Math.cos(a) * d, f.at.y + 0.1, f.at.z + Math.sin(a) * d); this.puff('fire', spot, 1, 0.1, 0.4) }
      if (Math.random() < 0.3) this.puff('smoke', f.at, 1, r * 0.5, 0.6)
      for (const t of G.targets.values()) if (!t.puppet && t.node.isEnabled() && Math.abs(t.node.position.y - f.at.y) < 2 && Math.hypot(t.node.position.x - f.at.x, t.node.position.z - f.at.z) < r + (t.bleeds ? 0.3 : 1.2)) { G.online?.harmed(t, f.foe); t.damage(t.bleeds ? 1.6 : 7, f.by) }
    }
  }
  /** `foe`: the player on another computer whose doing it is. */
  explode(at: Vector3, radius: number, by: Attacker, source?: Vehicle, shown = false, foe = 0) {
    const centre = at.clone()
    // Everybody hurts what they move themselves.
    if (!shown) G.online?.launched('boom', { at: centre, radius, car: source, by, foe })
    else for (const c of this.bombs) if (c.shown && Vector3.DistanceSquared(c.mesh.position, centre) < 2.5) c.fuse = 0
    let b = this.blasts.find(x => x.life <= 0)
    if (!b) this.blasts.push(b = { mesh: this.glowing(MeshBuilder.CreateSphere('blast', { diameter: 2, segments: 8 }, this.scene)), life: 0 })
    b.life = 0.22
    b.mesh.position.copyFrom(centre)
    b.mesh.setEnabled(true)
    this.blastLight.position.copyFrom(centre).y += 1.5
    this.blastLight.intensity = 2600
    this.puff('fire', centre, 90, radius * 0.3, 4)
    this.puff('smoke', centre, 45, radius * 0.35, 3)
    this.puff('spark', centre, 60, 0.4, 2.2)
    Sound.explosion(0.25 + this.loud(centre, 220))
    const eye = G.camera
    if (eye) eye.shake(1.1 - Vector3.Distance(eye.node.position, centre) / 45)
    G.game?.knockAround(centre, radius)
    for (const t of [...G.targets.values()]) {
      if (t === source || t.puppet || !t.node.isEnabled()) continue
      const away = t.node.position.subtract(centre), d = away.length()
      if (d > radius) continue
      const force = 1 - d / radius
      away.y = Math.abs(away.y) + 1.2
      away.normalize().scaleInPlace((t.bleeds ? 620 : 9500) * (0.35 + force))
      G.online?.harmed(t, foe)
      t.damage((t.bleeds ? 190 : 900) * (0.25 + force), by, away)
    }
    if (by === 'player') G.wanted?.crime(16)
  }
  private lastSplash = 0
  private slowed = 0
  private slowUntil = 0
  /** Holds the world for a moment, so that a heavy blow can be felt. Counted in real milliseconds. */
  hold(milliseconds: number, pace: number) {
    // Among others time cannot stop.
    if (G.online?.playing || this.time.scale !== 1 && this.time.scale !== this.slowed) return
    this.slowed = this.time.scale = pace
    this.slowUntil = performance.now() + milliseconds
  }
  private loud(at: Vector3, range: number): number { return G.camera ? Sound.falloff(Vector3.Distance(G.camera.node.position, at), range) : 0 }

  onUpdate(dt: number) {
    if (dt <= 0) return
    for (const list of [this.tracers, this.flashes]) for (const t of list) if (t.life > 0 && (t.life -= dt) <= 0) t.mesh.setEnabled(false)
    for (const b of this.blasts) if (b.life > 0) {
      b.life -= dt
      b.mesh.scaling.setAll(0.6 + (0.22 - b.life) * 13)
      if (b.life <= 0) b.mesh.setEnabled(false)
    }
    this.blastLight.intensity = Math.max(0, this.blastLight.intensity - dt * 6500)
    this.updateBombs(dt)
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i]!, next = r.mesh.position.add(r.direction.scale(r.speed * dt)), hit = cast(this.scene, r.mesh.position, next, r.ignore)
      this.puff('smoke', r.mesh.position, 1, 0.05, 0.3)
      this.puff('fire', r.mesh.position, 2, 0.05, 0.3)
      r.life -= dt
      if (hit || r.life <= 0) {
        if (r.radius) this.explode(hit ? hit.point : next, r.radius, r.by)
        r.mesh.dispose()
        this.rockets.splice(i, 1)
      } else r.mesh.position.copyFrom(next)
    }
  }
  onLateUpdate() {
    if (this.slowed && performance.now() > this.slowUntil) { if (this.time.scale === this.slowed) this.time.scale = 1; this.slowed = 0 }
    this.contact.update(G.camera?.node.position)
    this.stains.update(this.time.delta)
    this.skids.update()
    for (const s of Object.values(this.systems)) { s.system.manualEmitCount = s.queue.length; s.system.updateSpeed = this.time.scale / 60 }
    this.stains.pace = this.time.scale
    const car = G.player?.car, night = G.day?.night ?? 0
    this.headlight.intensity = car && !car.wrecked ? night * 900 : 0
    if (G.player) this.lamp.update(car?.node.position ?? G.player.node.position, night)
    if (car) {
      car.local(0, 0.9, 1.9, this.headlight.position)
      const f = car.local(0, 0.55, 12).subtractInPlace(this.headlight.position)
      this.headlight.direction.copyFrom(f.normalize())
    }
  }
}
const HIDDEN = new Vector3(0, -500, 0), spot = new Vector3()
