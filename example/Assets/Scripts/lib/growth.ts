import { Material, MaterialPluginBase, Matrix, Mesh, PBRMaterial, Quaternion, Vector3, VertexData, type Scene, type UniformBuffer } from '@babylonjs/core'

/** The same numbers at every visit. */
export function dice(seed: number): () => number {
  let s = seed | 0
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

/** Collects corners with a colour each. */
class Shape {
  private readonly p: number[] = []
  private readonly n: number[] = []
  private readonly t: number[] = []
  private readonly c: number[] = []
  private readonly i: number[] = []
  get next(): number { return this.p.length / 3 }
  point(x: number, y: number, z: number, n: readonly [number, number, number], c: readonly [number, number, number], u = 0, v = 0): number {
    this.p.push(x, y, z); this.n.push(...n); this.c.push(...c, 1); this.t.push(u, v)
    return this.next - 1
  }
  face(...corners: number[]): void { this.i.push(...corners) }
  data(): VertexData {
    const d = new VertexData()
    d.positions = this.p; d.normals = this.n; d.colors = this.c; d.uvs = this.t; d.indices = this.i
    return d
  }
}
type Colour = readonly [number, number, number]
const mix = (a: Colour, b: Colour, t: number): Colour => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

function blade(s: Shape, x: number, z: number, face: number, wide: number, high: number, lean: number, low: Colour, top: Colour): void {
  const cx = Math.cos(face), cz = Math.sin(face), at = (side: number, up: number) => {
    const bend = lean * up * up
    // Lit from above like the ground around it, or a meadow would look like bristles.
    return s.point(x + cx * wide * side - cz * bend, high * up * (1 - 0.18 * up * lean / high), z + cz * wide * side + cx * bend, [-cz * 0.35, 0.9, cx * 0.35], mix(low, top, up))
  }
  const a = at(-1, 0), b = at(1, 0), c = at(-0.8, 0.5), d = at(0.8, 0.5), e = at(0, 1)
  s.face(a, b, c, b, d, c, c, d, e)
}
/** Wild grass, green ones and dry ones. One metre high; the instances say how high it really is. */
export function tuft(blades: number, broad: number): VertexData {
  const roll = dice(5), s = new Shape()
  for (let k = 0; k < blades; k++) {
    const a = roll() * 6.283, r = Math.sqrt(roll()) * 0.30, dry = roll() < 0.16
    blade(s, Math.cos(a) * r, Math.sin(a) * r, roll() * 3.14, (0.007 + roll() * 0.007) * broad, 0.55 + roll() * 0.45, 0.1 + roll() * 0.34,
      dry ? [0.14, 0.12, 0.05] : [0.045, 0.07, 0.018], dry ? [0.46, 0.38, 0.18] : mix([0.17, 0.29, 0.05], [0.30, 0.38, 0.09], roll()))
  }
  return s.data()
}
/** A few flowers on thin stems. */
export function flowers(): VertexData {
  const roll = dice(23), s = new Shape(), colours: Colour[] = [[0.85, 0.83, 0.76], [0.9, 0.55, 0.05], [0.62, 0.14, 0.5], [0.85, 0.83, 0.76]]
  for (let k = 0; k < 4; k++) {
    const a = roll() * 6.283, r = roll() * 0.34, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.6 + roll() * 0.4, petals = 6
    blade(s, x, z, roll() * 3.14, 0.006, h, 0.02, [0.05, 0.08, 0.02], [0.14, 0.2, 0.05])
    for (let i = 0; i < petals; i++) {
      const b = i / petals * 6.283, w = 0.3, R = 0.055, c = colours[k]!, n = [0, 1, 0] as const
      const m = s.point(x, h, z, n, [0.6, 0.38, 0.04]), l = s.point(x + Math.cos(b - w) * R, h + 0.02, z + Math.sin(b - w) * R, n, c), q = s.point(x + Math.cos(b + w) * R, h + 0.02, z + Math.sin(b + w) * R, n, c)
      s.face(m, l, q)
    }
  }
  return s.data()
}
/** A fern of the fronds in Trees.png. */
export function fern(): VertexData {
  const roll = dice(41), s = new Shape(), u0 = 1030 / 2048, u1 = 1786 / 2048, v0 = 1 - 6 / 2048, v1 = 1 - 250 / 2048
  for (let k = 0; k < 9; k++) {
    const a = k * 2.399963 + roll() * 0.3, dx = Math.cos(a), dz = Math.sin(a), long = 0.75 + roll() * 0.35, w = 0.17, rise = 0.95 - k * 0.055
    let x = 0, y = 0.02, z = 0, turn = rise, last: [number, number] | null = null
    for (let j = 0; j <= 4; j++) {
      const f = j / 4, u = u0 + (u1 - u0) * f, shade = 0.45 + 0.55 * f, n: Colour = [dx * 0.35, 0.93, dz * 0.35], c: Colour = [shade, shade, shade]
      const l = s.point(x + dz * w, y, z - dx * w, n, c, u, v0), r = s.point(x - dz * w, y, z + dx * w, n, c, u, v1)
      if (last) s.face(last[0], last[1], l, last[1], r, l)
      last = [l, r]
      x += dx * Math.cos(turn) * long / 4; z += dz * Math.cos(turn) * long / 4; y += Math.sin(turn) * long / 4
      turn -= 0.5
    }
  }
  return s.data()
}
/** A weathered stone with broken faces, about a metre across. */
export function stone(seed: number, rings: number): VertexData {
  const roll = dice(seed), p: number[] = [], n: number[] = [], c: number[] = [], index: number[] = [], sides = rings * 2
  // Planes that have cut pieces off it.
  const cuts = Array.from({ length: 11 }, () => { const y = roll() * 2 - 1, a = roll() * 6.283, r = Math.sqrt(1 - y * y); return [Math.cos(a) * r, y, Math.sin(a) * r, 0.66 + roll() * 0.28] as const })
  for (let i = 0; i <= rings; i++) for (let j = 0; j <= sides; j++) {
    const v = i / rings * Math.PI, u = (j % sides) / sides * 6.283, x = Math.sin(v) * Math.cos(u), y = Math.cos(v), z = Math.sin(v) * Math.sin(u)
    let r = 1 + 0.05 * Math.sin(x * 5 + seed) * Math.sin(y * 6) * Math.sin(z * 5 + 1)
    for (const [a, b, d, far] of cuts) { const along = x * a + y * b + z * d; if (along * r > far) r = r * 0.12 + far / along * 0.88 }
    p.push(x * r * 0.5, y * r * 0.36, z * r * 0.5)
    const light = 0.55 + 0.45 * Math.min(1, Math.max(0, y + 0.75))
    c.push(light, light, light, 1)
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) { const a = i * (sides + 1) + j, b = a + sides + 1; index.push(a, b, a + 1, a + 1, b, b + 1) }
  VertexData.ComputeNormals(p, index, n)
  for (let i = 0; i <= rings; i++) for (let k = 0; k < 3; k++) { const a = (i * (sides + 1)) * 3 + k, b = a + sides * 3, m = (n[a]! + n[b]!) / 2; n[a] = n[b] = m }
  const d = new VertexData()
  d.positions = p; d.normals = n; d.colors = c; d.indices = index
  return d
}

/** Lets what grows bend in the wind, the higher the more. */
export class Sway extends MaterialPluginBase {
  static time = 0
  static wind = 1
  constructor(material: PBRMaterial, private readonly bend: number) { super(material, 'Sway', 205, { SWAY: false }, true, true); this.doNotSerialize = true }
  override getClassName(): string { return 'Sway' }
  override prepareDefines(defines: Record<string, unknown>): void { defines.SWAY = true }
  override getUniforms() { return { ubo: [{ name: 'swayBy', size: 2, type: 'vec2' }], vertex: 'uniform vec2 swayBy;' } }
  override bindForSubMesh(buffer: UniformBuffer): void { buffer.updateFloat2('swayBy', Sway.time, this.bend * Sway.wind) }
  override getCustomCode(stage: string): Record<string, string> | null {
    return stage !== 'vertex' ? null : { CUSTOM_VERTEX_UPDATE_POSITION: `
#ifdef THIN_INSTANCES
{ vec2 at = world3.xz; float gust = 0.55 + 0.45 * sin(swayBy.x * 0.7 + at.x * 0.07 + at.y * 0.05), up = positionUpdated.y * positionUpdated.y * swayBy.y;
positionUpdated.xz += up * gust * vec2(sin(swayBy.x * 1.9 + at.x * 0.6 + at.y * 0.4) + 0.5, cos(swayBy.x * 1.6 + at.x * 0.5 - at.y * 0.7)) ; }
#endif
` }
  }
}

const m = new Matrix(), size = new Vector3(), at = new Vector3()
/** Writes one thing at a time into the part of the buffer that belongs to a cell. */
export class Bed {
  count = 0
  constructor(private readonly buffer: Float32Array, private readonly start: number, private readonly most: number) {}
  put(x: number, y: number, z: number, wide: number, high: number, q: Quaternion): void {
    if (this.count >= this.most) return
    Matrix.ComposeToRef(size.set(wide, high, wide), q, at.set(x, y, z), m)
    m.copyToArray(this.buffer, (this.start + this.count++) * 16)
  }
  /** Forgets what was there before. */
  close(): void { this.buffer.fill(0, (this.start + this.count) * 16, (this.start + this.most) * 16) }
}

/** Many copies of one thing around the camera, in cells that always go to the same part of one buffer: a single draw call. */
export class Patch {
  readonly mesh: Mesh
  private readonly buffer: Float32Array
  private readonly side: number
  private readonly held: string[]
  private readonly count: number[]
  /** `reach` cells of `cell` metres to each side, `most` things in each. */
  constructor(name: string, scene: Scene, shape: VertexData, material: Material, readonly cell: number, readonly reach: number, private readonly most: number, private readonly plant: (bed: Bed, a: number, b: number, roll: () => number) => void) {
    this.side = reach * 2 + 1
    this.held = new Array<string>(this.side ** 2).fill(''); this.count = new Array<number>(this.side ** 2).fill(0)
    this.buffer = new Float32Array(this.side ** 2 * most * 16)
    const mesh = this.mesh = new Mesh(name, scene)
    shape.applyToMesh(mesh)
    mesh.material = material; mesh.receiveShadows = true; mesh.isPickable = false; mesh.alwaysSelectAsActiveMesh = true; mesh.isVisible = false
    mesh.thinInstanceSetBuffer('matrix', this.buffer, 16, false)
    mesh.freezeWorldMatrix()
  }
  /** Plants up to `haste` cells, the nearest first. */
  update(eye: Vector3, haste: number, reach = this.reach): void {
    const { cell, side } = this, ci = Math.floor(eye.x / cell), cj = Math.floor(eye.z / cell)
    let changed = false
    for (let ring = 0; ring <= reach && haste > 0; ring++) for (let i = -ring; i <= ring && haste > 0; i++) for (let j = -ring; j <= ring && haste > 0; j += Math.abs(i) === ring ? 1 : ring * 2) {
      const a = ci + i, b = cj + j, slot = ((a % side) + side) % side * side + ((b % side) + side) % side, key = `${a},${b}`
      if (this.held[slot] === key) continue
      this.held[slot] = key
      const bed = new Bed(this.buffer, slot * this.most, this.most), before = this.count[slot]!
      this.plant(bed, a, b, dice(a * 73856093 ^ b * 19349663))
      bed.close()
      haste--
      this.count[slot] = bed.count
      if (!bed.count && !before) continue
      changed = true
      this.mesh.thinInstancePartialBufferUpdate('matrix', this.most, slot * this.most)
    }
    if (changed) this.mesh.isVisible = this.count.some(n => n > 0)
  }
  dispose(): void { this.mesh.dispose() }
}
