// A tiny mesh modeller and GLB writer. Models are authored in the engine's axes: +X right, +Y up, +Z forward, metres.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
export const linear = hex => [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2)

export class Shape {
  positions = []; normals = []; colors = []; uvs = []
  /** One quadrangle facing `n`, with a texture coordinate for every corner. Not to be mixed with pieces that have none. */
  quad(corners, n, uvs, color = '#ffffff') {
    const c = linear(color), order = dot(cross(sub(corners[1], corners[0]), sub(corners[2], corners[0])), n) < 0 ? [3, 1, 2, 3, 0, 1] : [0, 2, 1, 0, 3, 2]
    for (const i of order) { const p = corners[i]; this.positions.push(-p[0], p[1], p[2]); this.normals.push(-n[0], n[1], n[2]); this.colors.push(...c); this.uvs.push(...uvs[i]) }
    return this
  }
  /**
   * A flat box turned by `yaw`, showing the rectangle [left, bottom, right, top] of a texture on both broad faces.
   * The narrow faces get texture coordinates below 0. Shapes with boards must consist of nothing else.
   */
  board([x, y, z], [w, h, d], yaw, [left, bottom, right, top]) {
    const a = yaw * Math.PI / 180, X = [Math.cos(a), 0, -Math.sin(a)], Y = [0, 1, 0], Z = [Math.sin(a), 0, Math.cos(a)]
    const quad = (n, u, v, hu, hv, depth, rect) => {
      const at = (i, j) => [0, 1, 2].map(k => [x, y, z][k] + n[k] * depth + u[k] * hu * i + v[k] * hv * j)
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({ p: at(i, j), t: rect ? [i < 0 ? rect[0] : rect[2], j < 0 ? rect[1] : rect[3]] : [-1, -1] }))
      if (dot(cross(sub(corners[1].p, corners[0].p), sub(corners[2].p, corners[0].p)), n) < 0) corners.reverse()
      for (const i of [0, 2, 1, 0, 3, 2]) { const { p, t } = corners[i]; this.positions.push(-p[0], p[1], p[2]); this.normals.push(-n[0], n[1], n[2]); this.colors.push(1, 1, 1); this.uvs.push(...t) }
    }
    const minus = v => v.map(k => -k), rect = [left, bottom, right, top]
    // Right as seen by someone who stands in front of the face.
    quad(Z, minus(X), Y, w / 2, h / 2, d / 2, rect); quad(minus(Z), X, Y, w / 2, h / 2, d / 2, rect)
    quad(X, Z, Y, d / 2, h / 2, w / 2); quad(minus(X), Z, Y, d / 2, h / 2, w / 2); quad(Y, X, Z, w / 2, d / 2, h / 2); quad(minus(Y), X, Z, w / 2, d / 2, h / 2)
    return this
  }
  /** Adds a closed, roughly convex piece. Faces are turned outwards automatically; edges flatter than `crease` degrees are smoothed. */
  piece(faces, color = '#ffffff', { crease = 40, rot, at } = {}) {
    const c = linear(color)
    if (rot || at) faces = faces.map(f => f.map(p => move(p, rot, at)))
    const all = faces.flat(), mid = [0, 1, 2].map(k => all.reduce((s, p) => s + p[k], 0) / all.length)
    const list = []
    for (const f of faces) {
      let n = [0, 0, 0]
      for (let i = 1; i < f.length - 1; i++) { const k = cross(sub(f[i], f[0]), sub(f[i + 1], f[0])); n = [n[0] + k[0], n[1] + k[1], n[2] + k[2]] }
      if (Math.hypot(...n) < 1e-9) continue
      n = unit(n)
      const centre = [0, 1, 2].map(k => f.reduce((s, p) => s + p[k], 0) / f.length)
      if (dot(n, sub(centre, mid)) < 0) { f.reverse(); n = n.map(v => -v) }
      list.push({ f, n })
    }
    const key = p => p.map(v => Math.round(v * 1e4)).join(), touching = new Map()
    for (const e of list) for (const p of e.f) { const k = key(p); if (!touching.has(k)) touching.set(k, []); touching.get(k).push(e.n) }
    const limit = Math.cos(crease * Math.PI / 180)
    const vertex = (p, n) => {
      const sum = [0, 0, 0]
      for (const m of touching.get(key(p))) if (dot(m, n) >= limit) for (let k = 0; k < 3; k++) sum[k] += m[k]
      const s = unit(sum)
      // glTF is right-handed: X is mirrored, and so is the winding below.
      this.positions.push(-p[0], p[1], p[2]); this.normals.push(-s[0], s[1], s[2]); this.colors.push(...c)
    }
    for (const { f, n } of list) for (let i = 1; i < f.length - 1; i++) { vertex(f[0], n); vertex(f[i + 1], n); vertex(f[i], n) }
    return this
  }
  box(center, size, color, { top = [1, 1], shift = [0, 0], ...o } = {}) {
    const [x, y, z] = center, [w, h, d] = size.map(v => v / 2)
    const p = (sx, sy, sz) => [x + sx * w * (sy > 0 ? top[0] : 1) + (sy > 0 ? shift[0] : 0), y + sy * h, z + sz * d * (sy > 0 ? top[1] : 1) + (sy > 0 ? shift[1] : 0)]
    const q = [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1], [-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]].map(s => p(...s))
    return this.hexa(q, color, o)
  }
  /** Eight corners: bottom ring, then top ring. */
  hexa(q, color, o) { return this.piece([[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].map(f => f.map(i => [...q[i]])), color, o) }
  /** Rings of equally many points, joined and closed at both ends. */
  loft(rings, color, o) {
    const n = rings[0].length, faces = [rings[0].map(p => [...p]), rings.at(-1).map(p => [...p])]
    for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < n; i++) { const j = (i + 1) % n; faces.push([[...rings[r][i]], [...rings[r][j]], [...rings[r + 1][j]], [...rings[r + 1][i]]]) }
    return this.piece(faces, color, o)
  }
  /** Turned profile [radius, y] around an axis. */
  lathe(profile, color, { sides = 10, axis = 'y', at = [0, 0, 0], squash = [1, 1], ...o } = {}) {
    const rings = profile.map(([r, y]) => Array.from({ length: sides }, (_, i) => {
      const a = (i + 0.5) / sides * Math.PI * 2, u = Math.cos(a) * r * squash[0], v = Math.sin(a) * r * squash[1]
      const p = axis === 'y' ? [u, y, v] : axis === 'x' ? [y, u, v] : [u, v, y]
      return [p[0] + at[0], p[1] + at[1], p[2] + at[2]]
    }))
    return this.loft(rings, color, o)
  }
  ball(center, radius, color, { sides = 10, rows = 6, squash = [1, 1, 1], crease = 80 } = {}) {
    const rings = Array.from({ length: rows + 1 }, (_, r) => {
      const a = Math.PI * Math.min(Math.max(r / rows, 0.02), 0.98)
      return Array.from({ length: sides }, (_, i) => { const b = i / sides * Math.PI * 2; return [center[0] + Math.sin(a) * Math.cos(b) * radius * squash[0], center[1] - Math.cos(a) * radius * squash[1], center[2] + Math.sin(a) * Math.sin(b) * radius * squash[2]] })
    })
    return this.loft(rings, color, { crease })
  }
  /** Square bar between two points. */
  bar(a, b, t, color) {
    const d = unit(sub(b, a)), up = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], s = unit(cross(up, d)), u = cross(d, s), h = t / 2
    const ring = p => [[-h, -h], [h, -h], [h, h], [-h, h]].map(([i, j]) => [0, 1, 2].map(k => p[k] + s[k] * i + u[k] * j))
    return this.loft([ring(a), ring(b)], color, { crease: 1 })
  }
}
/** Same turning sense as the engine: x = pitch, y = yaw, z = roll in degrees. */
function move(p, rot, at = [0, 0, 0]) {
  let [x, y, z] = p
  if (rot) {
    const [a, b, c] = rot.map(v => v * Math.PI / 180);
    [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
    [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
    [x, z] = [x * Math.cos(b) + z * Math.sin(b), -x * Math.sin(b) + z * Math.cos(b)]
  }
  return [x + at[0], y + at[1], z + at[2]]
}

/** node: { name, at, pitch, mats: { MaterialName: Shape }, children }. Every material becomes a child mesh called "<node>:<material>". */
export function writeGlb(path, nodes, materials) {
  const json = { asset: { version: '2.0', generator: 'tools/build-world.mjs' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [], materials: [] }
  const chunks = []; let bytes = 0
  const names = []
  const accessor = (array, type, bounds) => {
    const data = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
    json.bufferViews.push({ buffer: 0, byteOffset: bytes, byteLength: data.length })
    chunks.push(data); bytes += data.length
    const size = { VEC3: 3, VEC2: 2, SCALAR: 1 }[type], a = { bufferView: json.bufferViews.length - 1, componentType: array instanceof Uint32Array ? 5125 : 5126, count: array.length / size, type }
    if (bounds) { a.min = [0, 1, 2].map(k => { let m = Infinity; for (let i = k; i < array.length; i += 3) m = Math.min(m, array[i]); return m }); a.max = [0, 1, 2].map(k => { let m = -Infinity; for (let i = k; i < array.length; i += 3) m = Math.max(m, array[i]); return m }) }
    json.accessors.push(a)
    return json.accessors.length - 1
  }
  const material = name => {
    if (!names.includes(name)) {
      const m = materials[name] ?? {}
      names.push(name)
      json.materials.push({
        name, pbrMetallicRoughness: { baseColorFactor: [...linear(m.color ?? '#ffffff'), 1], metallicFactor: m.metallic ?? 0, roughnessFactor: m.roughness ?? 0.8 },
        ...(m.emissive ? { emissiveFactor: linear(m.emissive) } : {}),
        ...(m.coat ? { extensions: { KHR_materials_clearcoat: { clearcoatFactor: m.coat, clearcoatRoughnessFactor: 0.05 } } } : {}),
      })
      if (m.coat) json.extensionsUsed = ['KHR_materials_clearcoat']
    }
    return names.indexOf(name)
  }
  const add = n => {
    const node = { name: n.name }, index = json.nodes.push(node) - 1, children = []
    if (n.at) node.translation = [-n.at[0], n.at[1], n.at[2]]
    if (n.pitch) node.rotation = [Math.sin(n.pitch * Math.PI / 360), 0, 0, Math.cos(n.pitch * Math.PI / 360)]
    for (const [name, s] of Object.entries(n.mats ?? {})) {
      if (!s.positions.length) continue
      const count = s.positions.length / 3
      json.meshes.push({ name: `${n.name}:${name}`, primitives: [{ attributes: { POSITION: accessor(new Float32Array(s.positions), 'VEC3', true), NORMAL: accessor(new Float32Array(s.normals), 'VEC3'), COLOR_0: accessor(new Float32Array(s.colors), 'VEC3'), ...(s.uvs.length ? { TEXCOORD_0: accessor(new Float32Array(s.uvs), 'VEC2') } : {}) }, indices: accessor(Uint32Array.from({ length: count }, (_, i) => i), 'SCALAR'), material: material(name) }] })
      children.push(json.nodes.push({ name: `${n.name}:${name}`, mesh: json.meshes.length - 1 }) - 1)
    }
    for (const c of n.children ?? []) children.push(add(c))
    if (children.length) node.children = children
    return index
  }
  for (const n of nodes) json.scenes[0].nodes.push(add(n))
  json.buffers.push({ byteLength: bytes })
  let text = Buffer.from(JSON.stringify(json)); text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 32)])
  const head = Buffer.alloc(20), bin = Buffer.alloc(8)
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + bytes, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16)
  bin.writeUInt32LE(bytes, 0); bin.writeUInt32LE(0x004e4942, 4)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, Buffer.concat([head, text, bin, ...chunks]))
}
