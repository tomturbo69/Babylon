import { Color4, DynamicTexture, ParticleSystem, Vector3, type Scene } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { Quality } from './lib/graphics'
import { forest, landHeight, landReady, wild } from './lib/land'
import { G } from './lib/state'
import { town } from './lib/town'
import { clamp, rand } from './lib/util'

type Draw = (g: CanvasRenderingContext2D) => void
const SOFT: Draw = g => { const r = g.createRadialGradient(16, 16, 0, 16, 16, 16); r.addColorStop(0, '#fff'); r.addColorStop(0.35, 'rgba(255,255,255,.6)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 32, 32) }
const LEAF: Draw = g => { g.fillStyle = '#fff'; g.beginPath(); g.moveTo(16, 1); g.quadraticCurveTo(29, 13, 16, 31); g.quadraticCurveTo(3, 13, 16, 1); g.fill(); g.strokeStyle = 'rgba(120,120,120,1)'; g.beginPath(); g.moveTo(16, 3); g.lineTo(16, 30); g.stroke() }

/** What floats in the air around the camera: dust in the sun, leaves that fall in the jungle, fireflies by night, and dust behind wheels on open ground. */
export default class Motes extends Behaviour {
  private dust!: ParticleSystem
  private leaves!: ParticleSystem
  private flies!: ParticleSystem
  private readonly middle = new Vector3()
  private readonly behind = new Vector3()
  private trail = 0

  onStart() {
    const { scene } = this
    this.dust = this.cloud(scene, 'motes', 320, SOFT, 9, [0.008, 0.022], [3, 7])
    this.dust.gravity.set(0.05, -0.02, 0.03)
    this.dust.blendMode = ParticleSystem.BLENDMODE_ADD
    this.leaves = this.cloud(scene, 'falling leaves', 90, LEAF, 14, [0.045, 0.085], [5, 9])
    this.leaves.gravity.set(0.12, -0.16, 0.05)
    this.leaves.minAngularSpeed = -2.5; this.leaves.maxAngularSpeed = 2.5
    this.flies = this.cloud(scene, 'fireflies', 130, SOFT, 16, [0.03, 0.06], [1.6, 3.4])
    this.flies.blendMode = ParticleSystem.BLENDMODE_ADD
    this.flies.color1 = new Color4(1.1, 1.7, 0.3, 1); this.flies.color2 = new Color4(1.6, 1.6, 0.4, 1)
  }

  /** Particles that are born anywhere in a box around the camera, and fade in and out. */
  private cloud(scene: Scene, name: string, most: number, draw: Draw, wide: number, size: [number, number], life: [number, number]): ParticleSystem {
    const system = new ParticleSystem(name, most, scene), picture = new DynamicTexture(name, 32, scene, true)
    draw(picture.getContext() as CanvasRenderingContext2D)
    picture.hasAlpha = true
    picture.update()
    system.particleTexture = picture
    system.emitter = this.middle
    system.minEmitBox = new Vector3(-wide, -wide * 0.3, -wide); system.maxEmitBox = new Vector3(wide, wide * 0.45, wide)
    system.direction1 = new Vector3(-0.12, -0.06, -0.12); system.direction2 = new Vector3(0.12, 0.08, 0.12)
    ;[system.minSize, system.maxSize] = size
    ;[system.minLifeTime, system.maxLifeTime] = life
    system.maxInitialRotation = 6.283
    system.minEmitPower = 0.5; system.maxEmitPower = 1.5
    system.updateSpeed = 1 / 60
    system.colorDead = new Color4(0, 0, 0, 0)
    system.blendMode = ParticleSystem.BLENDMODE_STANDARD
    system.addVelocityGradient(0, 1)
    system.addLimitVelocityGradient(0, 0.6)
    system.emitRate = 0
    system.start()
    this.onCleanup(() => system.dispose(true))
    return system
  }

  onUpdate(dt: number) {
    const eye = G.camera?.node.position, { day } = G
    if (!eye || !day) return
    const night = day.night, wet = day.rain?.strength ?? 0, share = Quality.choice === 'fast' ? 0.35 : 1, low = landReady() ? eye.y - landHeight(eye.x, eye.z) < 25 : eye.y < 25
    const out = landReady() && low && !town().inCity(eye), wood = out ? forest(eye.x, eye.z) : 0, dry = (1 - wet) * share * (low ? 1 : 0)
    this.middle.copyFrom(eye)
    for (const s of [this.dust, this.leaves, this.flies]) s.updateSpeed = clamp(dt, 0.001, 0.05)
    this.dust.emitRate = (out ? 55 : 30) * dry * (1 - night)
    const sun = 0.55 * (1 - night)
    this.dust.color1.set(sun, sun * 0.9, sun * 0.7, 0.5); this.dust.color2.set(sun * 0.8, sun * 0.76, sun * 0.6, 0.3)
    this.leaves.emitRate = wood > 0.35 ? 11 * wood * share * (low ? 1 : 0) : 0
    const light = 0.12 + 0.88 * (1 - night)
    this.leaves.color1.set(0.30 * light, 0.26 * light, 0.06 * light, 1); this.leaves.color2.set(0.36 * light, 0.17 * light, 0.05 * light, 1)
    this.flies.emitRate = out && eye.y > 1 ? 40 * dry * clamp(night * 2 - 1, 0, 1) * (0.35 + wood) : 0
    this.wheels(dt, wet)
  }

  /** Dry earth rises behind a car that leaves the road. */
  private wheels(dt: number, wet: number) {
    const car = G.player?.car, fast = Math.abs(car?.speed ?? 0)
    if (!car || !G.effects || fast < 5 || !car.grounded || wet > 0.3 || !landReady() || (this.trail -= dt) > 0) return
    const { position: p } = car.node
    this.trail = 0.05
    if (!wild(p.x, p.z) || town().inCity(p)) return
    car.node.getDirectionToRef(Vector3.LeftHandedBackwardReadOnly, this.behind)
    this.behind.scaleInPlace(Math.sign(car.speed) * 1.7).addInPlace(p)
    this.behind.y += 0.25 + rand(0, 0.1)
    G.effects.puff('dust', this.behind, Math.min(5, 1 + Math.floor(fast / 7)), 0.7, 1.4)
  }
}
