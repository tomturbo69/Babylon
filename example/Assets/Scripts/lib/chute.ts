import { Color3, Mesh, MeshBuilder, PBRMaterial, TransformNode, Vector3, VertexData, type LinesMesh, type Scene } from '@babylonjs/core'
import { clamp, damp } from './util'

/** Half the span and the depth of the wing in metres, its height above the shoulders, and its cells. */
const SPAN = 4.6, CHORD = 3.1, HIGH = 5.6, CELLS = 9
const STRIPES = ['#d8242f', '#f2efe6', '#1f4f9f'] as const

/** A square parachute: the pack on the back, the wing with its lines, and how it unfolds and falls down again. */
export class Chute {
  private readonly pack: Mesh
  private readonly wing: TransformNode
  private readonly lines: LinesMesh
  private readonly cloth: PBRMaterial
  private readonly bag: PBRMaterial
  /** 0 = in the pack, 1 = full of air. */
  open = 0
  private flying = false
  /** Seconds since it was let go. */
  private loose = 9
  private bank = 0

  constructor(private readonly scene: Scene) {
    this.wing = new TransformNode('Parachute', scene)
    this.bag = new PBRMaterial('Parachute pack', scene)
    this.bag.albedoColor = Color3.FromHexString('#27303a').toLinearSpace(); this.bag.metallic = 0; this.bag.roughness = 0.85
    this.pack = MeshBuilder.CreateBox('Parachute pack', { width: 0.33, height: 0.46, depth: 0.17 }, scene)
    this.pack.material = this.bag; this.pack.isPickable = false; this.pack.rotationQuaternion = null
    this.cloth = new PBRMaterial('Parachute', scene)
    this.cloth.metallic = 0; this.cloth.roughness = 0.6; this.cloth.backFaceCulling = false; this.cloth.twoSidedLighting = true
    // The sun shines through the cloth.
    this.cloth.emissiveColor = new Color3(0.05, 0.05, 0.05)
    const mesh = this.sew(); mesh.parent = this.wing; mesh.material = this.cloth; mesh.isPickable = false
    const cords: Vector3[][] = []
    for (let k = 0; k <= CELLS; k += 1) for (const c of [0.12, 0.72]) { const [x, y] = this.arc(k / CELLS); cords.push([new Vector3(x, y - 0.02, (0.5 - c) * CHORD), new Vector3(Math.sign(x || 1) * 0.24, 0.05, c < 0.5 ? 0.06 : -0.06)]) }
    this.lines = MeshBuilder.CreateLineSystem('Parachute lines', { lines: cords }, scene)
    this.lines.color = new Color3(0.75, 0.75, 0.72); this.lines.isPickable = false; this.lines.parent = this.wing
    this.pack.setEnabled(false); this.wing.setEnabled(false)
  }
  dispose() { this.pack.dispose(); this.wing.dispose(false); this.cloth.dispose(); this.bag.dispose() }

  private arc(f: number): [number, number] { const a = (f - 0.5) * 1.5; return [Math.sin(a) * SPAN / Math.sin(0.75), HIGH - (1 - Math.cos(a)) * SPAN * 1.25] }
  /** Cells full of air, open at the front. */
  private sew(): Mesh {
    const p: number[] = [], c: number[] = [], index: number[] = [], steps = 5, profile = [0, 0.14, 0.42, 0.72, 1]
    for (let cell = 0; cell < CELLS; cell++) {
      const color = Color3.FromHexString(STRIPES[Math.min(cell, CELLS - 1 - cell) % 3]!).toLinearSpace()
      for (const top of [1, 0]) {
        const base = p.length / 3
        for (let i = 0; i < steps; i++) for (const z of profile) {
          const f = (cell + i / (steps - 1)) / CELLS, [x, y] = this.arc(f), puff = Math.sin(i / (steps - 1) * Math.PI) * 0.17, thick = 0.42 * Math.sin(Math.PI * Math.min(1, z * 0.86 + 0.2)) ** 0.8
          p.push(x, y + (top ? thick + puff : -puff * 0.25), (0.5 - z) * CHORD)
          c.push(color.r, color.g, color.b, 1)
        }
        const n = profile.length
        for (let i = 0; i < steps - 1; i++) for (let j = 0; j < n - 1; j++) { const k = base + i * n + j; index.push(k, k + 1, k + n, k + 1, k + n + 1, k + n) }
      }
    }
    const mesh = new Mesh('Parachute wing', this.scene), data = new VertexData(), normals: number[] = []
    VertexData.ComputeNormals(p, index, normals)
    data.positions = p; data.indices = index; data.normals = normals; data.colors = c
    data.applyToMesh(mesh)
    return mesh
  }

  get ready(): boolean { return !this.flying && this.loose > 3 }
  unfold() { this.flying = true; this.open = 0.02; this.wing.setEnabled(true) }
  /** The wing loses its air and sinks to the ground. */
  drop() { if (this.flying) { this.flying = false; this.loose = 0 } }

  /** `turn`: -1 to 1, where it is steered to. `dive`: how far the body lies on the air instead of standing upright. */
  update(dt: number, at: Vector3, yaw: number, worn: boolean, turn: number, brake: number, dive: number) {
    const s = Math.sin(yaw), c = Math.cos(yaw), { pack, wing } = this, back = 0.19, up = 1.24
    pack.setEnabled(worn)
    if (worn) {
      // It lies on the back also when the body tips over.
      const t = dive * 1.25, y = 0.95 + (up - 0.95) * Math.cos(t) + back * Math.sin(t), z = (up - 0.95) * Math.sin(t) - back * Math.cos(t)
      pack.position.set(at.x + s * z, at.y + y, at.z + c * z)
      pack.rotation.set(t, yaw, 0)
    }
    if (this.flying) {
      this.open = damp(this.open, 1, 3.4, dt)
      this.bank = damp(this.bank, turn, 3, dt)
      const o = this.open, sway = Math.sin(performance.now() * 0.0013) * 0.025
      wing.position.set(at.x, at.y + 1.5, at.z)
      wing.rotation.set(0.05 - brake * 0.16 + sway * 0.6 + (1 - o) * -0.5, yaw, -this.bank * 0.34 + sway)
      wing.scaling.set(0.08 + 0.92 * o ** 1.5, 0.55 + 0.45 * Math.min(1, o * 1.6), 0.3 + 0.7 * o)
    } else if (this.loose < 3) {
      this.loose += dt
      const f = clamp(this.loose / 1.3, 0, 1)
      wing.scaling.set(1 - 0.35 * f, Math.max(0.04, 1 - f * 0.97), 1)
      wing.rotation.x = -0.9 * f
      wing.position.y = Math.max(at.y - 40, wing.position.y - dt * 1.1)
      this.lines.setEnabled(f < 0.5)
      if (this.loose >= 3) { wing.setEnabled(false); this.lines.setEnabled(true) }
    }
  }
}
