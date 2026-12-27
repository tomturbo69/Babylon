import { Color3, Mesh, PBRMaterial, VertexData, type Scene, type Vector3 } from '@babylonjs/core'
import { Sound, type Loop } from './sound'
import { clamp, damp, rand } from './util'

/** Edge of the box of drops that repeats round the camera, in metres. */
const TILE = 11
const FALL = 17

/** Showers that come and go: the drops, their sound, thunder, and how wet the ground is. */
export class Rain {
  /** 0 dry, 1 pouring. */
  strength = 0
  /** Follows the rain and dries slowly. */
  wetness = 0
  /** Brightness of a lightning flash. */
  flash = 0
  private pouring = false
  /** Another computer says when it rains. */
  private led = false
  get falling(): boolean { return this.pouring }
  private left = rand(200, 380)
  private fallen = 0
  private bolt = 0
  private thunder = -1
  private readonly drops: Mesh
  private readonly material: PBRMaterial
  private loop: Loop | null = null

  constructor(scene: Scene) {
    const positions: number[] = [], normals: number[] = [], indices: number[] = [], one: number[][] = []
    for (let k = 0; k < 95; k++) one.push([rand(0, TILE), rand(0, TILE), rand(0, TILE), rand(0, Math.PI), rand(0.35, 0.7)])
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let h = -1; h <= 1; h++) for (const [x, y, z, a, l] of one as [number, number, number, number, number][]) {
      const n = positions.length / 3, cx = x + i * TILE, cy = y + h * TILE, cz = z + j * TILE, w = 0.006, dx = Math.cos(a) * w, dz = Math.sin(a) * w
      // A little slant, as in a sea breeze.
      positions.push(cx - dx, cy, cz - dz, cx + dx, cy, cz + dz, cx + 0.05 * l, cy + l, cz + 0.03 * l)
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0)
      indices.push(n, n + 1, n + 2)
    }
    const data = new VertexData()
    data.positions = positions; data.normals = normals; data.indices = indices
    this.drops = new Mesh('rain', scene)
    data.applyToMesh(this.drops)
    const m = this.material = new PBRMaterial('Rain', scene)
    m.unlit = true
    m.alpha = 0.34
    m.backFaceCulling = false
    m.disableDepthWrite = true
    this.drops.material = m
    this.drops.isPickable = false
    this.drops.applyFog = false
    this.drops.alwaysSelectAsActiveMesh = true
    this.drops.setEnabled(false)
  }
  /** Starts a shower now, or ends it. */
  start(on = true) { this.pouring = on; this.left = on ? rand(90, 170) : rand(240, 480) }

  /** From now on somebody else decides about it; null = nobody. */
  follow(on: boolean | null) { this.led = on !== null; if (on !== null && on !== this.pouring) this.start(on) }

  update(dt: number, eye: Vector3 | undefined, light: Color3) {
    if (!this.led && (this.left -= dt) < 0) this.start(!this.pouring)
    this.strength = clamp(this.strength + (this.pouring ? dt / 9 : -dt / 14), 0, 1)
    this.wetness = clamp(this.wetness + (this.strength > 0.15 ? dt / 14 * this.strength : -dt / 75), 0, 1)
    this.flash = damp(this.flash, 0, 9, dt)
    const on = this.strength > 0.02
    if (this.drops.isEnabled(false) !== on) this.drops.setEnabled(on)
    if (!on) { this.loop?.stop(); this.loop = null; return }
    this.loop ??= Sound.rain()
    this.loop.set(this.strength, 1, 0)
    if (eye) {
      this.fallen = (this.fallen + dt * FALL) % TILE
      this.drops.position.set(Math.floor(eye.x / TILE) * TILE, Math.floor((eye.y + this.fallen) / TILE) * TILE - this.fallen, Math.floor(eye.z / TILE) * TILE)
    }
    this.material.albedoColor.copyFrom(light)
    // Fewer drops, not fainter ones: a changing alpha would cost a walk through the whole scene.
    this.drops.subMeshes[0]!.indexCount = Math.floor(this.drops.getTotalIndices() / 3 * this.strength) * 3
    if (this.strength > 0.7 && (this.bolt -= dt) < 0) { this.bolt = rand(14, 40); this.flash = 1; this.thunder = rand(0.6, 3) }
    if (this.thunder > 0 && (this.thunder -= dt) <= 0) Sound.thunder()
  }
  dispose() { this.loop?.stop(); this.loop = null; this.drops.dispose(); this.material.dispose() }
}
