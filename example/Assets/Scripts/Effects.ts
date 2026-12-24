import { Color3, Color4, DynamicTexture, MeshBuilder, ParticleSystem, PBRMaterial, PointLight, SpotLight, Vector3 } from '@babylonjs/core'
import type { Mesh, PhysicsBody } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { Sound } from './lib/sound'
import { G, type Attacker } from './lib/state'
import { cast, rand } from './lib/util'
import type Vehicle from './Vehicle'

export type Puff = 'spark' | 'smoke' | 'fire' | 'blood' | 'dust'
interface Style { colors: [Color4, Color4, Color4]; size: [number, number]; grow: number; life: [number, number]; speed: number; up: number; gravity: number; glow: boolean }
const STYLES: Record<Puff, Style> = {
  spark: { colors: [new Color4(1, 0.85, 0.4, 1), new Color4(1, 0.5, 0.1, 1), new Color4(0.4, 0.1, 0, 0)], size: [0.05, 0.11], grow: 0.4, life: [0.15, 0.5], speed: 5, up: 1.5, gravity: -12, glow: true },
  smoke: { colors: [new Color4(0.16, 0.15, 0.15, 0.55), new Color4(0.28, 0.27, 0.27, 0.4), new Color4(0.4, 0.4, 0.4, 0)], size: [0.5, 1], grow: 3.2, life: [1.2, 2.8], speed: 0.6, up: 1.9, gravity: 0.4, glow: false },
  fire: { colors: [new Color4(1, 0.7, 0.25, 0.9), new Color4(1, 0.35, 0.05, 0.8), new Color4(0.25, 0.04, 0, 0)], size: [0.35, 0.9], grow: 1.6, life: [0.25, 0.75], speed: 1.4, up: 2.2, gravity: 1, glow: true },
  blood: { colors: [new Color4(0.45, 0.01, 0.01, 0.95), new Color4(0.35, 0, 0, 0.9), new Color4(0.2, 0, 0, 0)], size: [0.05, 0.13], grow: 1.2, life: [0.25, 0.55], speed: 2, up: 1, gravity: -9, glow: false },
  dust: { colors: [new Color4(0.75, 0.73, 0.7, 0.3), new Color4(0.7, 0.68, 0.65, 0.22), new Color4(0.7, 0.7, 0.7, 0)], size: [0.25, 0.6], grow: 3, life: [0.4, 1.1], speed: 0.7, up: 0.6, gravity: 0.2, glow: false },
}
interface Rocket { mesh: Mesh; direction: Vector3; by: Attacker; ignore: PhysicsBody | null | undefined; life: number }

/** Bullets, tracers, explosions, particles and the few real lights that move. */
export default class Effects extends Behaviour {
  private readonly systems = {} as Record<Puff, { system: ParticleSystem; queue: Vector3[]; boost: number }>
  private readonly tracers: { mesh: Mesh; life: number }[] = []
  private readonly blasts: { mesh: Mesh; life: number }[] = []
  private readonly rockets: Rocket[] = []
  private readonly flashes: { mesh: Mesh; life: number }[] = []
  private glow!: PBRMaterial
  private blastLight!: PointLight
  private headlight!: SpotLight

  onStart() {
    const { scene } = this
    const texture = new DynamicTexture('puff', 64, scene, true), g = texture.getContext() as CanvasRenderingContext2D
    const round = g.createRadialGradient(32, 32, 0, 32, 32, 32)
    round.addColorStop(0, 'rgba(255,255,255,1)'); round.addColorStop(0.45, 'rgba(255,255,255,.55)'); round.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = round
    g.fillRect(0, 0, 64, 64)
    texture.hasAlpha = true
    texture.update()
    for (const [name, s] of Object.entries(STYLES) as [Puff, Style][]) {
      const system = new ParticleSystem(name, 700, scene), entry = { system, queue: [] as Vector3[], boost: 1 }
      system.particleTexture = texture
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
      system.startPositionFunction = (_m, position) => { position.copyFrom(entry.queue.pop() ?? HIDDEN) }
      system.startDirectionFunction = (_m, direction) => { const k = s.speed * entry.boost; direction.set(rand(-k, k), rand(-0.2, 1) * k + s.up, rand(-k, k)) }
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
    G.effects = this
  }
  onDestroy() { if (G.effects === this) G.effects = null }

  private glowing(mesh: Mesh): Mesh {
    mesh.material = this.glow
    mesh.isPickable = false
    mesh.setEnabled(false)
    return mesh
  }
  puff(kind: Puff, at: Vector3, count: number, radius = 0.12, boost = 1) {
    const s = this.systems[kind]
    if (!s) return
    s.boost = boost
    for (let i = 0; i < count && s.queue.length < 300; i++) s.queue.push(new Vector3(at.x + rand(-radius, radius), at.y + rand(-radius, radius), at.z + rand(-radius, radius)))
  }
  flash(at: Vector3) {
    let f = this.flashes.find(x => x.life <= 0)
    if (!f) this.flashes.push(f = { mesh: this.glowing(MeshBuilder.CreateSphere('muzzle', { diameter: 0.22, segments: 4 }, this.scene)), life: 0 })
    f.life = 0.045
    f.mesh.position.copyFrom(at)
    f.mesh.setEnabled(true)
  }
  private tracer(from: Vector3, to: Vector3) {
    const length = Vector3.Distance(from, to)
    if (length < 2) return
    let t = this.tracers.find(x => x.life <= 0)
    if (!t) this.tracers.push(t = { mesh: this.glowing(MeshBuilder.CreateBox('tracer', { width: 0.022, height: 0.022, depth: 1 }, this.scene)), life: 0 })
    t.life = 0.055
    Vector3.LerpToRef(from, to, 0.5, t.mesh.position)
    t.mesh.lookAt(to)
    t.mesh.scaling.z = length * 0.9
    t.mesh.setEnabled(true)
  }

  /** A shot that hits at once. `from` decides what it hits, `muzzle` is where it seems to come from. */
  bullet(from: Vector3, muzzle: Vector3, direction: Vector3, range: number, damage: number, by: Attacker, ignore?: PhysicsBody | null) {
    const end = from.add(direction.scale(range)), hit = cast(this.scene, from, end, ignore)
    if (hit) end.copyFrom(hit.point)
    this.tracer(muzzle, end)
    if (!hit) return
    const target = hit.id === undefined ? undefined : G.targets.get(hit.id)
    if (target) {
      // Shots at the head count double and a half.
      const head = target.bleeds && end.y - target.node.position.y > 1.5
      target.damage(damage * (head ? 2.5 : 1), by, direction.scale(target.bleeds ? 45 : damage * 6))
      this.puff(target.bleeds ? 'blood' : 'spark', end, target.bleeds ? 9 : 5)
      if (by === 'player') G.hud?.hitMarker(head)
      if (!target.bleeds) Sound.ricochet(this.loud(end, 60))
    } else {
      this.puff('dust', end, 3)
      this.puff('spark', end, 3)
      if (Math.random() < 0.3) Sound.ricochet(this.loud(end, 60))
    }
  }
  rocket(from: Vector3, direction: Vector3, by: Attacker, ignore?: PhysicsBody | null) {
    const mesh = this.glowing(MeshBuilder.CreateCylinder('rocket', { height: 0.5, diameter: 0.13, tessellation: 8 }, this.scene))
    mesh.position.copyFrom(from)
    mesh.setEnabled(true)
    this.rockets.push({ mesh, direction, by, ignore, life: 5 })
  }
  explode(at: Vector3, radius: number, by: Attacker, source?: Vehicle) {
    const centre = at.clone()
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
      if (t === source || !t.node.isEnabled()) continue
      const away = t.node.position.subtract(centre), d = away.length()
      if (d > radius) continue
      const force = 1 - d / radius
      away.y = Math.abs(away.y) + 1.2
      away.normalize().scaleInPlace((t.bleeds ? 620 : 9500) * (0.35 + force))
      t.damage((t.bleeds ? 190 : 900) * (0.25 + force), by, away)
    }
    if (by === 'player') G.wanted?.crime(16)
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
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i]!, next = r.mesh.position.add(r.direction.scale(62 * dt)), hit = cast(this.scene, r.mesh.position, next, r.ignore)
      this.puff('smoke', r.mesh.position, 1, 0.05, 0.3)
      this.puff('fire', r.mesh.position, 2, 0.05, 0.3)
      r.life -= dt
      if (hit || r.life <= 0) {
        this.explode(hit ? hit.point : next, 7.5, r.by)
        r.mesh.dispose()
        this.rockets.splice(i, 1)
      } else r.mesh.position.copyFrom(next)
    }
  }
  onLateUpdate() {
    for (const s of Object.values(this.systems)) s.system.manualEmitCount = s.queue.length
    const car = G.player?.car, night = G.day?.night ?? 0
    this.headlight.intensity = car && !car.wrecked ? night * 900 : 0
    if (car) {
      car.local(0, 0.9, 1.9, this.headlight.position)
      const f = car.local(0, 0.55, 12).subtractInPlace(this.headlight.position)
      this.headlight.direction.copyFrom(f.normalize())
    }
  }
}
const HIDDEN = new Vector3(0, -500, 0)
