// Land for the scene Streets: a plain for the town, hills in the north, a river from north to south, and a coast. Run: node example/tools/terrain.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t) }
const hash = (x, z) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s) }
const noise = (x, z) => { const i = Math.floor(x), j = Math.floor(z), u = smooth(0, 1, x - i), v = smooth(0, 1, z - j); return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v }
const hill = (x, z, cx, cz, r, h) => h * Math.exp(-(((x - cx) ** 2 + (z - cz) ** 2) / (r * r)))
export const riverAt = z => 245 + 26 * Math.sin(z / 150)
export function heightAt(x, z) {
  const north = smooth(130, 330, z) * (hill(x, z, -330, 400, 180, 22) + hill(x, z, -110, 480, 170, 20) + hill(x, z, 90, 400, 130, 11) + hill(x, z, 430, 380, 180, 26) + 4 * (noise(x / 70, z / 70) - 0.3))
  let h = Math.max(0, north) + 0.25 * smooth(150, 260, z) * noise(x / 9, z / 9)
  h += (-10 - h) * (1 - smooth(20, 46, Math.abs(x - riverAt(z))))
  const edge = Math.max(Math.abs(x) - 640, Math.abs(z - 80) - 500) + 34 * (noise(x / 90 + 7, z / 90) - 0.5)
  return h + (-14 - h) * smooth(0, 70, edge)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const W = 1480, D = 1200, CZ = 80, S = 7, nx = Math.round(W / S), nz = Math.round(D / S), count = (nx + 1) * (nz + 1)
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2), idx = new Uint32Array(nx * nz * 6)
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let j = 0, k = 0; j <= nz; j++) for (let i = 0; i <= nx; i++, k++) {
    const x = -W / 2 + (i / nx) * W, z = CZ - D / 2 + (j / nz) * D, y = heightAt(x, z), e = 1.5
    const n = [heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)], l = Math.hypot(...n)
    // glTF is right-handed: X is mirrored.
    const p = [-x, y, z]; pos.set(p, k * 3); nor.set([-n[0] / l, n[1] / l, n[2] / l], k * 3); uv.set([x / 6, z / 6], k * 2)
    for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], Math.fround(p[a])); max[a] = Math.max(max[a], Math.fround(p[a])) }
  }
  for (let j = 0, o = 0; j < nz; j++) for (let i = 0; i < nx; i++, o += 6) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1; idx.set([a, b, c, b, c + 1, c], o) }
  const parts = [pos, nor, uv, idx].map(a => Buffer.from(a.buffer)), views = []
  let at = 0
  for (const [i, b] of parts.entries()) { views.push({ buffer: 0, byteOffset: at, byteLength: b.length, target: i === 3 ? 34963 : 34962 }); at += b.length }
  const json = { asset: { version: '2.0', generator: 'Neon Bay terrain' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Land', mesh: 0 }], materials: [{ name: 'Land', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 } }],
    meshes: [{ name: 'Land', primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }], buffers: [{ byteLength: at }], bufferViews: views,
    accessors: [{ bufferView: 0, componentType: 5126, count, type: 'VEC3', min, max }, { bufferView: 1, componentType: 5126, count, type: 'VEC3' }, { bufferView: 2, componentType: 5126, count, type: 'VEC2' }, { bufferView: 3, componentType: 5125, count: idx.length, type: 'SCALAR' }] }
  let text = Buffer.from(JSON.stringify(json)); text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)])
  const head = Buffer.alloc(20), mid = Buffer.alloc(8)
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + at, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16)
  mid.writeUInt32LE(at, 0); mid.writeUInt32LE(0x004e4942, 4)
  const out = fileURLToPath(new URL('../Assets/Models/Land.glb', import.meta.url))
  mkdirSync(new URL('../Assets/Models/', import.meta.url), { recursive: true }); writeFileSync(out, Buffer.concat([head, text, mid, ...parts]))
  console.log(`${out}: ${count} vertices, ${idx.length / 3} triangles, height ${min[1].toFixed(1)} to ${max[1].toFixed(1)}`)
}
