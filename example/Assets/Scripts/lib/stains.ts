import { Color3, Color4, DynamicTexture, Matrix, Mesh, MeshBuilder, ParticleSystem, PBRMaterial, Quaternion, Vector3, type Scene } from '@babylonjs/core'
import { G } from './state'
import { cast, rand } from './util'

const MOST = 90, SHAPES = 3
interface Stain { at: Vector3; turn: Quaternion; size: number; long: number; age: number; wait: number; grow: number; life: number }
const a = new Vector3(), b = new Vector3(), scale = new Vector3(), matrix = new Matrix(), spin = new Quaternion(), tilt = new Quaternion()

function paint(scene: Scene, shape: number): DynamicTexture {
  const size = 256, texture = new DynamicTexture(`blood ${shape}`, size, scene, true), g = texture.getContext() as CanvasRenderingContext2D
  g.fillStyle = '#fff'
  const drop = (x: number, y: number, r: number, stretch = 1, turn = 0) => { g.beginPath(); g.ellipse(x, y, r * stretch, r, turn, 0, 7); g.fill() }
  if (shape === 0) {
    // A pool: one uneven outline that has crept further along the joints of the ground here and there.
    const waves = Array.from({ length: 9 }, (_, k) => [k + 2, rand(0, 6.28), rand(0.4, 1) * 17 / (k + 1.6)] as const)
    g.beginPath()
    for (let k = 0; k < 220; k++) {
      const t = k / 220 * Math.PI * 2, r = 84 + waves.reduce((sum, [n, at, much]) => sum + Math.sin(n * t + at) * much, 0)
      g.lineTo(128 + Math.cos(t) * r, 128 + Math.sin(t) * r)
    }
    g.fill()
    for (let k = 0; k < 9; k++) { const t = rand(0, 6.28); drop(128 + Math.cos(t) * rand(100, 118), 128 + Math.sin(t) * rand(100, 118), rand(1.5, 4)) }
  } else {
    const many = shape === 1 ? 46 : 26, ahead = shape === 2
    drop(128, 128, shape === 1 ? 26 : 17); for (let k = 0; k < 9; k++) drop(128 + rand(-22, 22), 128 + rand(-22, 22), rand(8, 17))
    for (let k = 0; k < many; k++) {
      // Splashes point away from the middle; thrown ones all fly the same way.
      const t = ahead ? rand(-0.38, 0.38) : rand(0, 6.28), d = 24 + Math.random() ** 1.5 * 92, r = rand(1.5, 8) * (1.2 - d / 150)
      drop(128 + Math.cos(t) * d - (ahead ? 40 : 0), 128 + Math.sin(t) * d, Math.max(1.1, r), rand(1.2, ahead ? 4 : 2.4), t)
    }
  }
  texture.hasAlpha = true
  texture.update()
  return texture
}

/** Blood that has left the body: drops in the air, splashes on ground and walls, and pools that spread. Three draw calls for all stains. */
export class Stains {
  private readonly sets: { mesh: Mesh; list: Stain[]; next: number; matrices: Float32Array; shades: Float32Array }[] = []
  private readonly drops: ParticleSystem
  private readonly queue: { at: Vector3; way: Vector3 }[] = []
  private taken: { at: Vector3; way: Vector3 } | undefined

  constructor(private readonly scene: Scene) {
    for (let shape = 0; shape < SHAPES; shape++) {
      const material = new PBRMaterial(`Blood ${shape}`, scene)
      material.albedoColor = new Color3(0.06, 0.0013, 0.001)
      material.metallic = 0
      material.roughness = 0.24
      // Less of the blue sky in it, or it turns purple.
      material.metallicF0Factor = 0.45
      material.opacityTexture = paint(scene, shape)
      material.alpha = 0.999
      material.disableDepthWrite = true
      material.zOffset = -3
      const mesh = MeshBuilder.CreateGround('blood', { width: 1, height: 1 }, scene)
      mesh.material = material
      mesh.isPickable = false
      mesh.receiveShadows = true
      mesh.alwaysSelectAsActiveMesh = true
      mesh.isVisible = false
      mesh.hasVertexAlpha = true
      const matrices = new Float32Array(MOST * 16), shades = new Float32Array(MOST * 4).fill(1)
      mesh.thinInstanceSetBuffer('matrix', matrices, 16, false)
      mesh.thinInstanceSetBuffer('color', shades, 4, false)
      this.sets.push({ mesh, list: [], next: 0, matrices, shades })
    }
    const round = new DynamicTexture('drop', 32, scene, true), g = round.getContext() as CanvasRenderingContext2D
    g.fillStyle = '#fff'; g.beginPath(); g.arc(16, 16, 13, 0, 7); g.fill()
    round.hasAlpha = true
    round.update()
    const p = this.drops = new ParticleSystem('blood drops', 500, scene)
    p.particleTexture = round
    p.blendMode = ParticleSystem.BLENDMODE_STANDARD
    p.billboardMode = ParticleSystem.BILLBOARDMODE_STRETCHED
    p.minSize = 0.006; p.maxSize = 0.024
    p.minScaleY = 1; p.maxScaleY = 2.6
    p.minLifeTime = 0.35; p.maxLifeTime = 0.8
    p.gravity = new Vector3(0, -9.8, 0)
    p.emitter = Vector3.Zero()
    p.minEmitPower = p.maxEmitPower = 1
    p.updateSpeed = 1 / 60
    p.manualEmitCount = 0
    p.startPositionFunction = (_m, position) => { this.taken = this.queue.pop(); position.copyFrom(this.taken?.at ?? HIDDEN) }
    p.startDirectionFunction = (_m, direction) => { direction.copyFrom(this.taken?.way ?? Vector3.ZeroReadOnly) }
    p.start()
  }

  /** Blood flies from `at` along `way`, a unit vector, and marks what it lands on. */
  spurt(at: Vector3, way: Vector3, power: number): void {
    const drops = Math.round(18 + power * 62), dark = 1 - 0.75 * (G.day?.night ?? 0)
    this.drops.color1 = new Color4(0.62 * dark, 0.012 * dark, 0.012 * dark, 1)
    this.drops.color2 = new Color4(0.4 * dark, 0.006 * dark, 0.006 * dark, 1)
    this.drops.colorDead = new Color4(0.34 * dark, 0.004, 0.004, 0.8)
    for (let k = 0; k < drops && this.queue.length < 240; k++) {
      const v = rand(0.6, 2.2 + power * 3.2), wide = rand(0.1, 0.55)
      this.queue.push({ at: at.add(new Vector3(rand(-0.03, 0.03), rand(-0.03, 0.03), rand(-0.03, 0.03))), way: new Vector3(way.x * v + rand(-wide, wide) * v, way.y * v + rand(-0.3, 0.9) * (0.5 + power), way.z * v + rand(-wide, wide) * v) })
    }
    // A wall behind the victim catches a thrown splash.
    const wall = cast(this.scene, a.copyFrom(at).addInPlaceFromFloats(way.x * 0.45, 0, way.z * 0.45), b.copyFrom(at).addInPlaceFromFloats(way.x * (1.4 + power), 0.1, way.z * (1.4 + power)))
    if (wall && Math.abs(wall.normal.y) < 0.4 && !G.targets.has(wall.id ?? '')) for (let k = Math.round(1 + power * 2); k > 0; k--) this.add(1 + k % 2, wall.point.add(new Vector3(rand(-0.25, 0.25) * wall.normal.z, rand(-0.3, 0.25), -rand(-0.25, 0.25) * wall.normal.x)), wall.normal, rand(0.25, 0.5 + power * 0.4), rand(0, 6.28), wall.distance / 5)
    const heading = Math.atan2(way.x, way.z)
    for (let k = Math.round(1 + power * 4); k > 0; k--) {
      const far = rand(0.2, 0.7 + power * 1.5), turn = heading + rand(-0.6, 0.6)
      this.drip(a.set(at.x + Math.sin(turn) * far, at.y, at.z + Math.cos(turn) * far), rand(0.1, 0.24 + power * 0.42), turn, 0.25 + far * 0.12, far > 0.7 ? 2 : 1)
    }
  }
  /** Drops fall as slowly as everything else. */
  set pace(scale: number) { this.drops.updateSpeed = scale / 60 }
  /** One splash on the ground below. */
  drip(from: Vector3, size: number, heading = rand(0, 6.28), wait = 0.3, shape = 1): void {
    const ground = cast(this.scene, a.copyFrom(from), b.set(from.x, from.y - 3, from.z))
    if (ground && !G.targets.has(ground.id ?? '') && ground.normal.y > 0.5) this.add(shape, ground.point.clone(), ground.normal.clone(), size, heading, wait)
  }
  /** Spreads slowly under someone who does not get up. */
  pool(at: Vector3, size: number): void {
    const ground = cast(this.scene, a.set(at.x, at.y + 0.1, at.z), b.set(at.x, at.y - 2, at.z))
    const y = ground && !G.targets.has(ground.id ?? '') ? ground.point.y : at.y
    this.add(0, new Vector3(at.x, y, at.z), ground && ground.normal.y > 0.5 && !G.targets.has(ground.id ?? '') ? ground.normal.clone() : Vector3.Up(), size, rand(0, 6.28), 0.8, 9)
  }
  private add(shape: number, at: Vector3, normal: Vector3, size: number, heading: number, wait: number, grow = 0.08): void {
    const set = this.sets[shape]!
    Quaternion.FromUnitVectorsToRef(Vector3.UpReadOnly, normal, tilt)
    // The thrown shape flies along its own +X.
    Quaternion.RotationAxisToRef(Vector3.UpReadOnly, heading - Math.PI / 2, spin)
    set.list[set.next] = { at: at.addInPlace(normal.scale(0.006 + set.next * 0.0001)), turn: tilt.multiply(spin), size, long: rand(0.85, 1.2), age: 0, wait, grow, life: rand(70, 110) }
    set.next = (set.next + 1) % MOST
  }
  update(dt: number): void {
    this.drops.manualEmitCount = this.queue.length
    // Rain washes it away.
    const pace = 1 + (G.day?.rain?.strength ?? 0) * 9
    for (const set of this.sets) {
      let n = 0, seen = false
      for (const s of set.list) {
        const o = n * 16
        s.age += dt * (s.age > s.wait + s.grow ? pace : 1)
        const t = Math.min(1, Math.max(0, (s.age - s.wait) / s.grow)), size = t > 0 && s.age < s.life ? s.size * (0.25 + 0.75 * Math.sqrt(t)) : 0
        if (size > 0) seen = true
        scale.set(size * s.long, 1, size)
        Matrix.ComposeToRef(scale, s.turn, s.at, matrix)
        matrix.copyToArray(set.matrices, o)
        set.shades[n * 4 + 3] = Math.min(1, Math.max(0, (s.life - s.age) / 14))
        n++
      }
      set.mesh.isVisible = seen
      set.mesh.thinInstanceCount = n
      if (!seen) continue
      set.mesh.thinInstanceBufferUpdated('matrix')
      set.mesh.thinInstanceBufferUpdated('color')
    }
  }
  clear(): void { for (const s of this.sets) { s.list.length = 0; s.next = 0 } }
  dispose(): void { this.drops.dispose() }
  get count(): number { return this.sets.reduce((n, s) => n + s.list.filter(x => x.age > x.wait && x.age < x.life).length, 0) }
}
const HIDDEN = new Vector3(0, -500, 0)
