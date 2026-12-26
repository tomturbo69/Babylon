import { Color3, Material, PBRMaterial, PhysicsBody, PhysicsMotionType, PhysicsShapeSphere, Quaternion, Texture, TransformNode, Vector3 } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { Quality } from './lib/graphics'
import { fern, flowers, Patch, stone, Sway, tuft, type Bed } from './lib/growth'
import { field, forest, lakeAt, landHeight, landReady, wild } from './lib/land'
import { G } from './lib/state'
import { town } from './lib/town'
import { cast, WORLD } from './lib/util'

/** Metres between the places where the ground is measured, and how many of them a cell of grass has along each side. */
const CELL = 6, RAYS = 3, STEP = CELL / RAYS
/** Side of a cell of boulders in metres. */
const FIELD = 32
/** Tufts of grass in a cell. */
const MANY = 130
/** Boulders one can run into at the same time. */
const SOLID = 10
interface Spot { y: number; nx: number; ny: number; nz: number; ok: boolean }
const from = new Vector3(), to = new Vector3(), q = new Quaternion(), tilt = new Quaternion(), axis = new Vector3(), STILL = Quaternion.Identity()

/** Small things of the open country around the camera: wild grass, flowers, ferns under the trees, stones, and boulders one can climb. */
export default class Undergrowth extends Behaviour {
  private patches: Patch[] = []
  private boulders: Patch | null = null
  private readonly solid: { node: TransformNode; body: PhysicsBody; key: string }[] = []
  private readonly rocks = new Map<string, { x: number; y: number; z: number; r: number }[]>()
  private readonly materials: PBRMaterial[] = []
  /** The ground of the cells measured last; several patches ask for the same one. */
  private readonly ground = new Map<string, Spot[]>()
  private wait = 0

  onStart() {
    const { scene } = this, make = (name: string, roughness: number) => {
      const m = new PBRMaterial(name, scene)
      m.metallic = 0; m.roughness = roughness; m.albedoColor = Color3.White()
      this.materials.push(m)
      return m
    }
    const grass = make('Wild grass', 0.78), leaves = make('Ferns', 1), rock = make('Boulder', 1)
    grass.backFaceCulling = leaves.backFaceCulling = false
    new Sway(grass, 0.13); new Sway(leaves, 0.05)
    const picture = new Texture(this.world.assets.url('Assets/Textures/Trees.png'), scene)
    picture.hasAlpha = true; picture.anisotropicFilteringLevel = 4
    leaves.albedoTexture = picture; leaves.albedoColor = new Color3(1.5, 1.5, 1.25); leaves.transparencyMode = Material.MATERIAL_ALPHATEST; leaves.alphaCutOff = 0.4
    const set = (path: string) => { const t = new Texture(this.world.assets.url(path), scene); t.anisotropicFilteringLevel = 4; return t }
    leaves.bumpTexture = set('Assets/Textures/Trees_n.jpg'); leaves.metallicTexture = set('Assets/Textures/Trees_orm.jpg')
    leaves.useAmbientOcclusionFromMetallicTextureRed = leaves.useRoughnessFromMetallicTextureGreen = leaves.useMetallnessFromMetallicTextureBlue = true; leaves.useRoughnessFromMetallicTextureAlpha = false
    rock.albedoColor = new Color3(0.42, 0.385, 0.33)
    this.world.dressMaterials([rock], 'Boulder')

    this.patches = [
      new Patch('Wild grass', scene, tuft(24, 1), grass, CELL, 3, MANY, (bed, a, b, roll) => this.meadow(bed, a, b, roll)),
      // Further away fewer and broader blades look the same.
      new Patch('Far grass', scene, tuft(9, 2.1), grass, CELL, 8, MANY, (bed, a, b, roll) => this.meadow(bed, a, b, roll)),
      new Patch('Flowers', scene, flowers(), grass, CELL, 5, 8, (bed, a, b, roll) => this.bloom(bed, a, b, roll)),
      new Patch('Ferns', scene, fern(), leaves, CELL, 6, 14, (bed, a, b, roll) => this.shade(bed, a, b, roll)),
      new Patch('Stones', scene, stone(3, 5), rock, CELL, 5, 16, (bed, a, b, roll) => this.gravel(bed, a, b, roll)),
    ]
    this.boulders = new Patch('Boulders', scene, stone(8, 12), rock, FIELD, 8, 5, (bed, a, b, roll) => this.tumble(bed, a, b, roll))
    for (let k = 0; k < SOLID; k++) {
      const node = new TransformNode('Boulder', scene)
      node.position.set(k * 3, -320, 0)
      const body = new PhysicsBody(node, PhysicsMotionType.STATIC, false, scene)
      body.disablePreStep = false
      this.solid.push({ node, body, key: '' })
    }
  }
  onDestroy() {
    for (const p of this.patches) p.dispose()
    this.boulders?.dispose()
    for (const s of this.solid) { s.body.shape?.dispose(); s.body.dispose(); s.node.dispose() }
    for (const m of this.materials) m.dispose(false, false)
  }

  /** What the ground is like, measured where the wheels would stand, because the map is coarser than the ground. */
  private measure(a: number, b: number): Spot[] | null {
    const key = `${a},${b}`, known = this.ground.get(key)
    if (known) return known
    const x0 = a * CELL, z0 = b * CELL, { inCity } = town(), out: Spot[] = []
    if (!wild(x0 + CELL / 2, z0 + CELL / 2) || inCity({ x: x0, z: z0 }) || landHeight(x0, z0) < 0.3) { this.remember(key, out); return out }
    let hits = 0
    for (let i = 0; i < RAYS; i++) for (let j = 0; j < RAYS; j++) {
      const x = x0 + (i + 0.5) * STEP, z = z0 + (j + 0.5) * STEP, y = landHeight(x, z), hit = cast(this.scene, from.set(x, y + 4, z), to.set(x, y - 4, z), null, WORLD)
      if (hit) hits++
      const ok = !!hit && Math.abs(hit.point.y - y) < 1.6 && wild(x, z) && lakeAt(x, z) === null
      out.push({ y: hit?.point.y ?? y, nx: hit?.normal.x ?? 0, ny: hit?.normal.y ?? 1, nz: hit?.normal.z ?? 0, ok })
    }
    // Ground that cannot be hit yet has not been loaded: once more later.
    if (!hits) return null
    this.remember(key, out)
    return out
  }
  private remember(key: string, spots: Spot[]) {
    this.ground.set(key, spots)
    if (this.ground.size > 700) for (const k of this.ground.keys()) { this.ground.delete(k); if (this.ground.size < 500) break }
  }
  /** Calls back for `n` random places of a cell with the height of the ground there. */
  private scatter(a: number, b: number, n: number, roll: () => number, each: (x: number, y: number, z: number, s: Spot) => void) {
    const spots = this.measure(a, b)
    if (!spots?.length) return
    for (let k = 0; k < n; k++) {
      const u = roll() * RAYS, v = roll() * RAYS, i = Math.floor(u), j = Math.floor(v), s = spots[i * RAYS + j]!
      const dx = (u - i - 0.5) * STEP, dz = (v - j - 0.5) * STEP
      if (s.ok && s.ny > 0.3) each((a * RAYS + u) * STEP, s.y - (s.nx * dx + s.nz * dz) / s.ny, (b * RAYS + v) * STEP, s)
    }
  }
  /** Turned at random, and leaning with the slope as far as `lean` says. */
  private pose(turn: number, s: Spot, lean: number): Quaternion {
    Quaternion.RotationYawPitchRollToRef(turn, 0, 0, q)
    const flat = Math.hypot(s.nx, s.nz)
    if (flat > 0.02) { Quaternion.RotationAxisToRef(axis.set(s.nz / flat, 0, -s.nx / flat), Math.atan2(flat, s.ny) * lean, tilt); tilt.multiplyToRef(q, q) }
    return q
  }

  private meadow(bed: Bed, a: number, b: number, roll: () => number) {
    this.scatter(a, b, MANY, roll, (x, y, z, s) => {
      const wood = forest(x, z), crop = field(x, z), luck = roll(), tall = roll(), turn = roll() * 6.283
      // In tufts, not evenly like a carpet.
      const thick = 0.5 + 0.5 * Math.sin(x * 0.31 + Math.sin(z * 0.23) * 2) * Math.sin(z * 0.27 + 1.3)
      if (y < 1.7 || s.ny < 0.8 || luck > (wood > 0.4 ? 0.22 : 0.35 + 0.65 * thick)) return
      const high = (crop > 0.5 ? 0.16 + tall * 0.16 : 0.14 + tall * tall * 0.42 * (0.4 + thick)) * (wood > 0.4 ? 0.8 : 1)
      bed.put(x, y - 0.02, z, 0.7 + tall * 0.6, high, this.pose(turn, s, 0.5))
    })
  }
  private bloom(bed: Bed, a: number, b: number, roll: () => number) {
    if (Math.sin(a * 1.7) * Math.cos(b * 1.3 + a * 0.4) < 0.15) return
    this.scatter(a, b, 8, roll, (x, y, z, s) => { const h = 0.22 + roll() * 0.26; if (y > 2.6 && s.ny > 0.85 && forest(x, z) < 0.4 && field(x, z) < 0.5) bed.put(x, y - 0.01, z, 0.9, h, this.pose(roll() * 6.283, s, 0.3)) })
  }
  private shade(bed: Bed, a: number, b: number, roll: () => number) {
    this.scatter(a, b, 14, roll, (x, y, z, s) => { const wood = forest(x, z), k = 0.55 + roll() * 0.8, luck = roll(); if (y > 3 && s.ny > 0.68 && wood > 0.3 && luck < wood * 0.8) bed.put(x, y - 0.03, z, k, k, this.pose(roll() * 6.283, s, 0.7)) })
  }
  private gravel(bed: Bed, a: number, b: number, roll: () => number) {
    this.scatter(a, b, 16, roll, (x, y, z, s) => {
      const steep = 1 - s.ny, luck = roll(), k = 0.05 + roll() ** 4 * 0.5, share = field(x, z) > 0.5 ? 0.04 : y < 2.4 ? 0.12 : 0.22 + steep * 2.4 + forest(x, z) * 0.12
      if (luck < share) bed.put(x, y - k * 0.1, z, k, k * (0.7 + roll() * 0.6), this.pose(roll() * 6.283, s, 1))
    })
  }
  /** Boulders lie where the mountains are, and a few on the shore. */
  private tumble(bed: Bed, a: number, b: number, roll: () => number) {
    const list: { x: number; y: number; z: number; r: number }[] = [], { inCity } = town()
    for (let k = 0; k < 5; k++) {
      const x = (a + roll()) * FIELD, z = (b + roll()) * FIELD, luck = roll(), size = 0.8 + roll() ** 2 * 2.6, turn = roll() * 6.283, y = landHeight(x, z)
      if (y < 0.8 || !wild(x, z) || !wild(x + 7, z) || !wild(x - 7, z) || !wild(x, z + 7) || !wild(x, z - 7) || inCity({ x, z }) || lakeAt(x, z) !== null || field(x, z) > 0.2) continue
      const slope = Math.hypot(landHeight(x + 4, z) - landHeight(x - 4, z), landHeight(x, z + 4) - landHeight(x, z - 4)) / 8
      if (luck > (y > 22 ? 0.16 + slope * 0.6 : 0.05 + slope * 0.4)) continue
      const low = Math.min(y, landHeight(x + size / 2, z), landHeight(x - size / 2, z), landHeight(x, z + size / 2), landHeight(x, z - size / 2)), middle = low + size * 0.12
      bed.put(x, middle, z, size, size * (0.8 + roll() * 0.5), Quaternion.RotationYawPitchRollToRef(turn, (roll() - 0.5) * 0.5, (roll() - 0.5) * 0.5, q))
      list.push({ x, y: middle, z, r: size * 0.42 })
    }
    const key = `${a},${b}`
    if (list.length) this.rocks.set(key, list); else this.rocks.delete(key)
  }
  private harden() {
    const p = G.player?.position
    if (!p) return
    const a = Math.floor(p.x / FIELD), b = Math.floor(p.z / FIELD), near: { x: number; y: number; z: number; r: number; d: number }[] = []
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) for (const rock of this.rocks.get(`${a + i},${b + j}`) ?? []) near.push({ ...rock, d: (rock.x - p.x) ** 2 + (rock.z - p.z) ** 2 })
    near.sort((x, y) => x.d - y.d)
    this.solid.forEach((s, k) => {
      const rock = near[k], key = rock ? `${rock.x},${rock.z}` : ''
      if (key === s.key) return
      s.key = key
      if (rock) { s.body.shape?.dispose(); s.body.shape = new PhysicsShapeSphere(Vector3.Zero(), rock.r, this.scene) }
      s.node.position.set(rock?.x ?? k * 3, rock?.y ?? -320, rock?.z ?? 0)
      s.body.setTargetTransform(s.node.position, STILL)
    })
  }

  onUpdate(dt: number) {
    Sway.time += dt
    Sway.wind = 1 + (G.day?.rain?.strength ?? 0) * 1.6
    const eye = G.camera?.node.position
    if (!eye || !landReady() || !this.boulders) return
    const fast = Quality.choice === 'fast', high = eye.y - landHeight(eye.x, eye.z)
    for (const p of this.patches) {
      const on = high < 45
      if (p.mesh.isEnabled(false) !== on) p.mesh.setEnabled(on)
      if (on) p.update(eye, 3, fast ? Math.ceil(p.reach / 2) : p.reach)
    }
    this.boulders.update(eye, 6)
    if ((this.wait -= dt) < 0) { this.wait = 0.25; this.harden() }
  }
}
