/** Collects triangles. Sides are given by their normal, so callers need not think about the order of corners. */
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'

export type P3 = readonly [x: number, y: number, z: number]
export type Uv = readonly [u: number, v: number]
/** Textures repeat once per 4 metres. */
export const TEXTURE_SCALE = 0.25

const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const minus = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const unit = (a: P3): P3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
export const plus = (p: P3, ...steps: readonly (readonly [dir: P3, by: number])[]): P3 => {
  let [x, y, z] = p
  for (const [d, k] of steps) { x += d[0] * k; y += d[1] * k; z += d[2] * k }
  return [x, y, z]
}
const UP: P3 = [0, 1, 0]

export class Shape {
  readonly positions: number[] = []
  readonly normals: number[] = []
  readonly uvs: number[] = []
  readonly colors: number[] = []
  readonly indices: number[] = []
  /** Colour of what is added next. Only shapes that ever set one have colours. */
  color: readonly [number, number, number] | null = null
  get empty(): boolean { return !this.indices.length }

  private corner(p: P3, n: P3, uv: Uv): number {
    this.positions.push(p[0], p[1], p[2]); this.normals.push(n[0], n[1], n[2]); this.uvs.push(uv[0], uv[1])
    if (this.color) this.colors.push(...this.color, 1)
    return this.positions.length / 3 - 1
  }
  /** Without `uv`, the texture is laid on from the side the face looks to. */
  private planar(p: P3, n: P3): Uv {
    const x = Math.abs(n[0]), y = Math.abs(n[1]), z = Math.abs(n[2]), k = TEXTURE_SCALE
    return y > x && y > z ? [p[0] * k, p[2] * k] : x > z ? [p[2] * k, p[1] * k] : [p[0] * k, p[1] * k]
  }
  tri(a: P3, b: P3, c: P3, face: P3, uv?: readonly [Uv, Uv, Uv], normals?: readonly [P3, P3, P3]): void {
    const n = cross(minus(a, b), minus(c, b)), size = Math.hypot(...n)
    if (size < 1e-7) return
    const f = dot(n, face) >= 0, flat = unit(f ? n : [-n[0], -n[1], -n[2]])
    const i = this.corner(a, normals?.[0] ?? flat, uv?.[0] ?? this.planar(a, flat)), j = this.corner(b, normals?.[1] ?? flat, uv?.[1] ?? this.planar(b, flat)), k = this.corner(c, normals?.[2] ?? flat, uv?.[2] ?? this.planar(c, flat))
    if (f) this.indices.push(i, j, k); else this.indices.push(i, k, j)
  }
  /** Corners in order around the face. */
  quad(a: P3, b: P3, c: P3, d: P3, face: P3, uv?: readonly [Uv, Uv, Uv, Uv], normals?: readonly [P3, P3, P3, P3]): void {
    const n0 = cross(minus(a, b), minus(c, b)), n1 = cross(minus(c, d), minus(a, d)), s0 = Math.hypot(...n0), s1 = Math.hypot(...n1)
    if (s0 < 1e-7 && s1 < 1e-7) return
    const n = s0 >= s1 ? n0 : n1, f = dot(n, face) >= 0, flat = unit(f ? n : [-n[0], -n[1], -n[2]])
    const at = [a, b, c, d].map((p, i) => this.corner(p, normals?.[i] ?? flat, uv?.[i] ?? this.planar(p, flat))) as [number, number, number, number]
    // Each half for itself: where a street bends too tightly, only one of them is turned over.
    if (s0 >= 1e-7) this.indices.push(...(dot(n0, face) >= 0 ? [at[0], at[1], at[2]] : [at[0], at[2], at[1]]))
    if (s1 >= 1e-7) this.indices.push(...(dot(n1, face) >= 0 ? [at[0], at[2], at[3]] : [at[0], at[3], at[2]]))
  }
  /** A block around `center`, turned so that its depth runs along `ahead` (level, length 1). */
  box(center: P3, width: number, height: number, depth: number, ahead: P3 = [0, 0, 1], open: 'bottom' | '' = ''): void {
    const right: P3 = [ahead[2], 0, -ahead[0]], w = width / 2, h = height / 2, d = depth / 2
    const p = (x: number, y: number, z: number) => plus(center, [right, x * w], [UP, y * h], [ahead, z * d])
    const back: P3 = [-ahead[0], 0, -ahead[2]], left: P3 = [-right[0], 0, -right[2]], k = TEXTURE_SCALE, W = width * k, H = height * k, D = depth * k
    this.quad(p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1), ahead, [[0, 0], [W, 0], [W, H], [0, H]])
    this.quad(p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), back, [[0, 0], [W, 0], [W, H], [0, H]])
    this.quad(p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), right, [[0, 0], [D, 0], [D, H], [0, H]])
    this.quad(p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1), left, [[0, 0], [D, 0], [D, H], [0, H]])
    this.quad(p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1), UP, [[0, 0], [W, 0], [W, D], [0, D]])
    if (!open) this.quad(p(-1, -1, 1), p(1, -1, 1), p(1, -1, -1), p(-1, -1, -1), [0, -1, 0], [[0, 0], [W, 0], [W, D], [0, D]])
  }
  /** Upright round column without ends. */
  column(x: number, z: number, bottom: number, top: number, radius: number, sides = 12): void {
    const ring = Array.from({ length: sides + 1 }, (_, i): P3 => { const a = (i / sides) * Math.PI * 2; return [Math.cos(a), 0, Math.sin(a)] }), k = TEXTURE_SCALE, round = Math.max(1, Math.round(radius * 2 * Math.PI * k))
    for (let i = 0; i < sides; i++) {
      const a = ring[i]!, b = ring[i + 1]!, p = (d: P3, y: number): P3 => [x + d[0] * radius, y, z + d[2] * radius], u = (i / sides) * round, v = ((i + 1) / sides) * round
      this.quad(p(a, bottom), p(b, bottom), p(b, top), p(a, top), unit([a[0] + b[0], 0, a[2] + b[2]]), [[u, bottom * k], [v, bottom * k], [v, top * k], [u, top * k]], [a, b, b, a])
    }
  }
  /** A flat round or many-sided plate looking along `face`. */
  disc(center: P3, radius: number, face: P3, sides = 10, turn = 0): void {
    const right = unit(cross(UP, face)), up = cross(face, right)
    const p = (i: number): P3 => { const a = (i / sides) * Math.PI * 2 + turn; return plus(center, [right, Math.cos(a) * radius], [up, Math.sin(a) * radius]) }
    for (let i = 0; i < sides; i++) this.tri(center, p(i), p(i + 1), face)
  }

  vertexData(): VertexData {
    const d = new VertexData()
    d.positions = new Float32Array(this.positions); d.normals = new Float32Array(this.normals); d.uvs = new Float32Array(this.uvs)
    d.indices = this.positions.length / 3 > 65535 ? new Uint32Array(this.indices) : new Uint16Array(this.indices)
    if (this.colors.length) d.colors = new Float32Array(this.colors)
    return d
  }
}
