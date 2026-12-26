import { Color3, Material, Matrix, Mesh, PBRMaterial, PhysicsBody, PhysicsMotionType, PhysicsShapeCylinder, Quaternion, Texture, TransformNode, Vector3, VertexData } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { Quality } from './lib/graphics'
import { field, forest, lakeAt, landHeight, landReady, wild } from './lib/land'
import { G } from './lib/state'
import { town } from './lib/town'

interface Shape { p: number[]; n: number[]; t: number[]; c: number[] }
type Kind = 'broad' | 'slim' | 'palm' | 'bush'
const KINDS: readonly Kind[] = ['broad', 'slim', 'palm', 'bush']
/** Side of a square of forest in metres, places for a tree along it, and how thick the trunks are. */
const BLOCK = 96, STEPS = 17, TRUNK: Record<Kind, number> = { broad: 0.5, slim: 0.27, palm: 0.27, bush: 0 }
/** Trunks one can run into at the same time. */
const SOLID = 20
interface Tree { kind: Kind; x: number; y: number; z: number; size: number }
interface Block { i: number; j: number; trees: Tree[]; near: Mesh[]; far: Mesh[]; close: boolean }
const m = new Matrix(), q = new Quaternion(), s = new Vector3(), at = new Vector3()
const ONE = Quaternion.Identity()

function dice(seed: number): () => number {
  let n = seed | 0
  return () => { n = (n + 0x6d2b79f5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

/** Lets the jungle grow around the camera: whole trees close by, pictures of them behind, and further away the ground looks like tree tops. */
export default class Forest extends Behaviour {
  /** Metres. @range 200 2000 50 */
  reach = 900
  /** Metres within which trees are whole. @range 40 300 10 */
  whole = 135

  private readonly shapes = new Map<string, Mesh>()
  private readonly blocks = new Map<string, Block>()
  private readonly trunks: { node: TransformNode; body: PhysicsBody }[] = []
  private material: PBRMaterial | null = null
  private wait = 0

  async onStart() {
    const data = await this.world.assets.json<Record<string, Shape>>('Assets/Data/Trees.json'), look = this.material = new PBRMaterial('Forest trees', this.scene)
    const leaves = new Texture(this.world.assets.url('Assets/Textures/Trees.png'), this.scene)
    leaves.hasAlpha = true; leaves.anisotropicFilteringLevel = 4
    look.albedoTexture = leaves; look.albedoColor = new Color3(2.7, 2.55, 2.1); look.metallic = 0; look.roughness = 1; look.transparencyMode = Material.MATERIAL_ALPHATEST; look.alphaCutOff = 0.36; look.backFaceCulling = false; look.twoSidedLighting = false; look.environmentIntensity = 0.75; look.specularIntensity = 0.25
    const set = (path: string) => { const t = new Texture(this.world.assets.url(path), this.scene); t.anisotropicFilteringLevel = 4; return t }
    look.bumpTexture = set('Assets/Textures/Trees_n.jpg'); look.metallicTexture = set('Assets/Textures/Trees_orm.jpg')
    look.useAmbientOcclusionFromMetallicTextureRed = look.useRoughnessFromMetallicTextureGreen = look.useMetallnessFromMetallicTextureBlue = true; look.useRoughnessFromMetallicTextureAlpha = false
    for (const [name, d] of Object.entries(data)) {
      const mesh = new Mesh(`Tree ${name}`, this.scene), v = new VertexData()
      v.positions = d.p; v.normals = d.n; v.uvs = d.t; v.colors = d.c.flatMap(c => [c, c, c, 1]); v.indices = d.c.map((_, k) => k)
      v.applyToMesh(mesh); mesh.material = look; mesh.isPickable = false; mesh.setEnabled(false)
      this.shapes.set(name, mesh)
    }
    const shape = new PhysicsShapeCylinder(new Vector3(0, -1, 0), new Vector3(0, 6, 0), 0.4, this.scene)
    for (let k = 0; k < SOLID; k++) {
      const node = new TransformNode('Trunk', this.scene), body = new PhysicsBody(node, PhysicsMotionType.STATIC, false, this.scene)
      node.position.set(k * 3, -300, 0); body.shape = shape; body.disablePreStep = false
      this.trunks.push({ node, body })
    }
  }
  onDestroy() {
    for (const b of this.blocks.values()) this.clear(b)
    for (const t of this.trunks) { t.body.dispose(); t.node.dispose() }
    for (const mesh of this.shapes.values()) mesh.dispose()
    this.material?.dispose()
  }
  private clear(b: Block) { for (const mesh of [...b.near, ...b.far]) mesh.dispose(); b.near = []; b.far = [] }

  /** The same trees at every visit. */
  private sow(i: number, j: number): Tree[] {
    const roll = dice(i * 73856093 ^ j * 19349663), out: Tree[] = [], step = BLOCK / STEPS, { inCity } = town()
    for (let a = 0; a < STEPS; a++) for (let b = 0; b < STEPS; b++) {
      const x = i * BLOCK + (a + 0.15 + roll() * 0.7) * step, z = j * BLOCK + (b + 0.15 + roll() * 0.7) * step, luck = roll(), kind = roll(), size = roll(), y = landHeight(x, z), dense = forest(x, z)
      if (y < 0.4 || inCity({ x, z }) || !wild(x, z) || lakeAt(x, z) !== null) continue
      // Single trees also stand between fields and in meadows.
      const lonely = dense < 0.25 && field(x, z) < 0.5 ? 0.02 : field(x, z) > 0.5 ? 0.004 : 0
      if (luck > dense * 0.82 + lonely || (dense < 0.12 && !lonely)) continue
      const low = y < 5 ? 0.5 : y < 25 ? 0.14 : 0.03, which: Kind = kind < low ? 'palm' : kind < low + (1 - low) * 0.42 ? 'broad' : kind < low + (1 - low) * 0.74 ? 'slim' : 'bush'
      out.push({ kind: which, x, y: y - 0.25, z, size: (which === 'bush' ? 0.8 : 0.72) + size * (which === 'palm' ? 0.4 : 0.62) })
    }
    return out
  }
  private grow(b: Block, close: boolean): Mesh[] {
    const out: Mesh[] = []
    for (const kind of KINDS) {
      const trees = b.trees.filter(t => t.kind === kind)
      if (!trees.length || (kind === 'bush' && !close)) continue
      const mesh = this.shapes.get(close ? kind : kind + 'Far')!.clone(`Forest ${kind}`), buffer = new Float32Array(trees.length * 16)
      mesh.makeGeometryUnique()
      mesh.position.set(b.i * BLOCK, 0, b.j * BLOCK)
      trees.forEach((t, k) => {
        Quaternion.RotationYawPitchRollToRef((t.x * 7.3 + t.z * 3.1) % 6.283, 0, 0, q)
        Matrix.ComposeToRef(s.set(t.size, t.size * (0.9 + (t.x * 1.7 % 0.25)), t.size), q, at.set(t.x - mesh.position.x, t.y, t.z - mesh.position.z), m)
        m.copyToArray(buffer, k * 16)
      })
      mesh.thinInstanceSetBuffer('matrix', buffer, 16, true)
      mesh.thinInstanceRefreshBoundingInfo(false)
      mesh.isPickable = false; mesh.setEnabled(true); mesh.freezeWorldMatrix()
      out.push(mesh)
    }
    return out
  }

  onUpdate(dt: number) {
    const eye = G.camera?.node.position
    if (!eye || !this.shapes.size || !landReady() || (this.wait -= dt) > 0) return
    this.wait = 0.12
    const reach = this.reach * (Quality.choice === 'fast' ? 0.5 : 1), r = Math.ceil(reach / BLOCK), ci = Math.floor(eye.x / BLOCK), cj = Math.floor(eye.z / BLOCK)
    const away = (i: number, j: number) => Math.hypot(Math.max(0, Math.abs((i + 0.5) * BLOCK - eye.x) - BLOCK / 2), Math.max(0, Math.abs((j + 0.5) * BLOCK - eye.z) - BLOCK / 2), Math.max(0, eye.y - landHeight(eye.x, eye.z) - 30))
    for (const [key, b] of this.blocks) if (away(b.i, b.j) > reach + BLOCK) { this.clear(b); this.blocks.delete(key) }
    // The nearest first, a few at a time.
    const todo: { i: number; j: number; d: number }[] = []
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      const d = away(i, j), b = this.blocks.get(`${i},${j}`)
      if (d < reach && (!b || (b.trees.length && b.close !== d < this.whole - (b.close ? 0 : 14)))) todo.push({ i, j, d })
    }
    let left = 7
    for (const { i, j, d } of todo.sort((a, b) => a.d - b.d)) {
      const key = `${i},${j}`, close = d < this.whole
      let b = this.blocks.get(key)
      if (!b) this.blocks.set(key, b = { i, j, trees: this.sow(i, j), near: [], far: [], close: !close })
      b.close = close
      if (!b.trees.length) continue
      const list = close ? b.near : b.far
      if (!list.length) { list.push(...this.grow(b, close)); left-- }
      for (const mesh of b.near) mesh.setEnabled(close)
      for (const mesh of b.far) mesh.setEnabled(!close)
      if (left <= 0) break
    }
    this.stand()
  }
  /** The nearest trunks become solid. */
  private stand() {
    const p = G.player?.position
    if (!p) return
    const i = Math.floor(p.x / BLOCK), j = Math.floor(p.z / BLOCK), near: { t: Tree; d: number }[] = []
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const t of this.blocks.get(`${i + a},${j + b}`)?.trees ?? []) { const d = (t.x - p.x) ** 2 + (t.z - p.z) ** 2; if (d < 2500 && TRUNK[t.kind]) near.push({ t, d }) }
    near.sort((a, b) => a.d - b.d)
    this.trunks.forEach(({ node, body }, k) => {
      const t = near[k]?.t
      if (t ? node.position.x === t.x && node.position.z === t.z : node.position.y < -200) return
      node.position.set(t?.x ?? k * 3, t?.y ?? -300, t?.z ?? 0)
      body.setTargetTransform(node.position, ONE)
    })
  }
}
