import { DynamicTexture, Matrix, MeshBuilder, PBRMaterial, Quaternion, Vector3, type InstancedMesh, type Mesh, type Scene, type TransformNode } from '@babylonjs/core'
import { rand } from './util'

/** A hole in sheet metal, a chip in stone, cracks around a hole in glass, blood on glass. */
export type Mark = 'hole' | 'chip' | 'crack' | 'smear'
const MOST: Record<Mark, number> = { hole: 60, chip: 60, crack: 36, smear: 20 }

function paint(scene: Scene, kind: Mark): DynamicTexture {
  const size = kind === 'crack' || kind === 'smear' ? 256 : 64, texture = new DynamicTexture(`mark ${kind}`, size, scene, true), g = texture.getContext() as CanvasRenderingContext2D, m = size / 2
  const blob = (r: number, rough: number, fill: string) => { g.fillStyle = fill; g.beginPath(); for (let k = 0; k < 26; k++) { const t = k / 26 * 6.283, d = r * (1 + rand(-rough, rough)); g.lineTo(m + Math.cos(t) * d, m + Math.sin(t) * d) } g.fill() }
  if (kind === 'hole') { blob(23, 0.2, 'rgba(120,122,126,.95)'); blob(17, 0.12, 'rgba(196,198,202,1)'); blob(12, 0.1, 'rgba(8,8,9,1)') }
  else if (kind === 'chip') { blob(28, 0.3, 'rgba(150,146,140,.45)'); blob(19, 0.3, 'rgba(120,116,110,.9)'); blob(9, 0.2, 'rgba(26,25,24,1)') }
  else if (kind === 'crack') {
    // Rays that bend and fork, rings between them, and a white crushed edge around the hole.
    g.lineCap = 'round'
    const rays = Array.from({ length: 15 }, (_, k) => ({ t: k / 15 * 6.283 + rand(-0.16, 0.16), long: rand(56, 122) }))
    const line = (x: number, y: number, t: number, long: number, w: number, strong: number) => {
      let d = 0
      while (d < long) { const s = rand(7, 15), nx = x + Math.cos(t) * s, ny = y + Math.sin(t) * s; g.strokeStyle = `rgba(235,244,248,${strong * (1 - d / long * 0.75)})`; g.lineWidth = w * (1 - d / long * 0.6); g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke(); x = nx; y = ny; t += rand(-0.2, 0.2); d += s; if (Math.random() < 0.09) line(x, y, t + rand(0.4, 0.8) * (Math.random() < 0.5 ? -1 : 1), (long - d) * 0.5, w * 0.7, strong * 0.8) }
    }
    for (const r of rays) line(m + Math.cos(r.t) * 9, m + Math.sin(r.t) * 9, r.t, r.long, 2.1, 0.95)
    for (const d of [17, 27, 41, 60]) for (let k = 0; k < rays.length; k++) if (Math.random() < 1 - d / 110) { const p = rays[k]!, q = rays[(k + 1) % rays.length]!; g.strokeStyle = `rgba(228,240,245,${0.8 - d / 110})`; g.lineWidth = 1.4; g.beginPath(); g.moveTo(m + Math.cos(p.t) * d, m + Math.sin(p.t) * d); g.lineTo(m + Math.cos(q.t) * (d + rand(-3, 3)), m + Math.sin(q.t) * (d + rand(-3, 3))); g.stroke() }
    const white = g.createRadialGradient(m, m, 4, m, m, 24); white.addColorStop(0, 'rgba(245,250,252,.95)'); white.addColorStop(0.45, 'rgba(235,244,248,.6)'); white.addColorStop(1, 'rgba(235,244,248,0)')
    g.fillStyle = white; g.fillRect(0, 0, size, size)
    blob(5, 0.2, 'rgba(6,8,9,1)')
  } else {
    const drop = (x: number, y: number, r: number) => { g.fillStyle = `rgba(150,8,8,${rand(0.75, 0.97)})`; g.beginPath(); g.ellipse(x, y, r * rand(0.8, 1.3), r, rand(0, 3), 0, 7); g.fill() }
    for (let k = 0; k < 16; k++) drop(m + rand(-24, 24), m + rand(-24, 24), rand(7, 17))
    for (let k = 0; k < 90; k++) { const t = rand(0, 6.283), d = 20 + Math.random() ** 1.7 * 98; drop(m + Math.cos(t) * d, m + Math.sin(t) * d, rand(0.8, 6.5) * (1.15 - d / 130)) }
    // It runs down.
    for (let k = 0; k < 7; k++) { const x = m + rand(-26, 26), long = rand(24, 88); g.fillStyle = 'rgba(135,6,6,.85)'; g.fillRect(x, m, rand(2, 4.5), long); drop(x + 1.5, m + long, 3.2) }
  }
  texture.hasAlpha = true
  texture.update()
  return texture
}

interface Entry { mesh: InstancedMesh; owner: TransformNode | null; pane: number }
/** Traces of bullets. One draw call per kind; the oldest one gives way to a new one. */
export class Marks {
  private readonly sets = {} as Record<Mark, { source: Mesh; list: Entry[]; next: number }>
  constructor(scene: Scene) {
    for (const kind of Object.keys(MOST) as Mark[]) {
      const m = new PBRMaterial(`Mark ${kind}`, scene), glass = kind === 'crack' || kind === 'smear'
      m.albedoTexture = paint(scene, kind)
      m.useAlphaFromAlbedoTexture = true
      m.transparencyMode = 2
      m.metallic = kind === 'hole' ? 0.5 : 0
      m.roughness = kind === 'chip' ? 0.95 : kind === 'smear' ? 0.25 : 0.45
      m.backFaceCulling = !glass
      m.disableDepthWrite = true
      m.zOffset = -2
      const source = MeshBuilder.CreatePlane(`mark ${kind}`, { size: 1 }, scene)
      source.material = m
      source.isPickable = false
      source.isVisible = false
      // After the panes themselves.
      source.alphaIndex = glass ? 1e6 : 1e5
      this.sets[kind] = { source, list: [], next: 0 }
    }
  }
  /** `at` and `normal` are given in the axes of `owner`, or in the world. */
  add(kind: Mark, owner: TransformNode | null, at: Vector3, normal: Vector3, size: number, pane = -1): void {
    const set = this.sets[kind]
    let e = set.list[set.next]
    if (!e) set.list[set.next] = e = { mesh: set.source.createInstance(`mark ${kind}`), owner, pane }
    set.next = (set.next + 1) % MOST[kind]
    e.owner = owner; e.pane = pane
    const { mesh } = e
    mesh.isPickable = false
    mesh.parent = owner
    mesh.position.copyFrom(at).addInPlace(normal.scale(0.004))
    // The picture faces against its own Z; blood runs down, everything else is turned at random.
    const z = normal.scale(-1), x = Vector3.Cross(Math.abs(z.y) > 0.95 ? Vector3.Right() : Vector3.Up(), z).normalize(), y = Vector3.Cross(z, x)
    mesh.rotationQuaternion = Quaternion.FromRotationMatrix(Matrix.FromXYZAxesToRef(x, y, z, new Matrix()))
    if (kind !== 'smear') mesh.rotationQuaternion = mesh.rotationQuaternion.multiply(Quaternion.RotationAxis(Vector3.Forward(), rand(0, 6.283)))
    mesh.scaling.setAll(size)
    mesh.setEnabled(true)
  }
  /** Takes away what is on a car, or only what is on one of its panes. */
  clear(owner: TransformNode, pane?: number): void {
    for (const s of Object.values(this.sets)) for (const e of s.list) if (e.owner === owner && (pane === undefined || e.pane === pane)) { e.owner = null; e.mesh.parent = null; e.mesh.setEnabled(false) }
  }
  get count(): number { return Object.values(this.sets).reduce((n, s) => n + s.list.filter(e => e.mesh.isEnabled(false)).length, 0) }
}
