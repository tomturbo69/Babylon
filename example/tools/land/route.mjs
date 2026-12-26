/**
 * Finds the way for roads: short, no steeper than allowed, without sharp corners, not through water. Hairpins come by themselves where a slope asks for them.
 * node route.mjs <folder>   reads height.raw (float), block.raw (byte: 0 free, 1 costly, 2 closed, 3 water that may be bridged) and wishes.json, writes ways.json
 */
import { readFileSync, writeFileSync } from 'node:fs'
const dir = process.argv[2], raw = n => { const b = readFileSync(`${dir}/${n}.raw`); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }
const { ox, oz, cell, n, wishes } = JSON.parse(readFileSync(`${dir}/wishes.json`, 'utf8')), H = new Float32Array(raw('height')), B = new Uint8Array(raw('block')), W = new Float32Array(raw('wander')), used = new Uint8Array(n * n)
// Sixteen directions, in order around the compass.
const D = [[1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [-1, 2], [-1, 1], [-2, 1], [-1, 0], [-2, -1], [-1, -1], [-1, -2], [0, -1], [1, -2], [1, -1], [2, -1]], L = D.map(([x, z]) => Math.hypot(x, z) * cell)
const cost = new Float32Array(n * n * 16), came = new Int32Array(n * n * 16), stamp = new Uint8Array(n * n * 16)
function find([x0, z0], [x1, z1], { grade, along = 1, bridge = false, from, to, side = 1 }) {
  cost.fill(Infinity); stamp.fill(0)
  const at = (x, z) => Math.round((z - oz) / cell) * n + Math.round((x - ox) / cell), start = at(x0, z0), goal = at(x1, z1), gx = goal % n, gz = (goal / n) | 0
  let heap = [], keys = []
  const push = (k, v) => { let i = heap.length; heap.push(v); keys.push(k); while (i) { const u = (i - 1) >> 1; if (keys[u] <= k) break; heap[i] = heap[u]; keys[i] = keys[u]; i = u } heap[i] = v; keys[i] = k }
  const pop = () => { const v = heap[0], a = heap.pop(), k = keys.pop(); if (heap.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && keys[c + 1] < keys[c]) c++; if (keys[c] >= k) break; heap[i] = heap[c]; keys[i] = keys[c]; i = c } heap[i] = a; keys[i] = k } return v }
  const turnTo = (v, d) => { const a = Math.atan2(D[d][1], D[d][0]), b = Math.atan2(v[1], v[0]); return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) }
  for (let d = 0; d < 16; d++) if (!from || turnTo(from, d) < 0.5) { const s = start * 16 + d; cost[s] = 0; came[s] = -1; push(0, s) }
  let end = -1
  while (heap.length) {
    const s = pop()
    if (stamp[s]) continue
    stamp[s] = 1
    const i = s >> 4, d = s & 15, x = i % n, z = (i / n) | 0
    if (i === goal && (!to || turnTo(to, d) < 0.5)) { end = s; break }
    for (let t = -2; t <= 2; t++) {
      const e = (d + t + 16) & 15, a = x + D[e][0], b = z + D[e][1]
      if (a < 1 || b < 1 || a >= n - 1 || b >= n - 1) continue
      const j = b * n + a, w = B[j]
      if (w === 2 || (w === 3 && !bridge)) continue
      const q = j * 16 + e
      if (stamp[q]) continue
      const l = L[e], g = w === 3 || B[i] === 3 ? 0 : Math.abs(H[j] - H[i]) / l, ex = -D[e][1] / L[e] * cell, ez = D[e][0] / L[e] * cell
      // How the slope falls to the side: a road along a steep one needs deep cuts.
      const cross = w === 3 ? 0 : Math.abs(H[Math.min(n - 1, Math.max(0, Math.round(b + ez))) * n + Math.min(n - 1, Math.max(0, Math.round(a + ex)))] - H[Math.min(n - 1, Math.max(0, Math.round(b - ez))) * n + Math.min(n - 1, Math.max(0, Math.round(a - ex)))]) / (2 * cell)
      let c = l * (1 + W[j] + 2.2 * Math.min(1, g / grade) ** 2 + (g > grade ? 60 * (g - grade) / grade : 0) + side * 1.3 * cross + (w === 1 ? 1.5 : 0) + (w === 3 ? 5 : 0)) + Math.abs(t) * (t % 2 ? 3 : 7)
      if (used[j]) c += l * 7
      const v = cost[s] + c
      if (v < cost[q]) { cost[q] = v; came[q] = s; push(v + Math.hypot(a - gx, b - gz) * cell, q) }
    }
  }
  if (end < 0) return null
  const out = []
  for (let s = end; s >= 0; s = came[s]) out.push([ox + (s >> 4) % n * cell, oz + (((s >> 4) / n) | 0) * cell])
  return out.reverse()
}
const ways = []
/** Later roads keep some distance, and so do later parts of the same one, except near both ends, where they meet. */
const mark = way => way.forEach(([x, z], k) => { if (k < 6 || k > way.length - 7) return; const i = Math.round((x - ox) / cell), j = Math.round((z - oz) / cell); for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) used[(j + b) * n + i + a] = 1 })
for (const w of wishes) {
  const way = []; let bad = 0
  for (let k = 1; k < w.via.length; k++) {
    const a = w.via[k - 1], b = w.via[k], back = way.length > 1 ? [way.at(-1)[0] - way.at(-2)[0], way.at(-1)[1] - way.at(-2)[1]] : w.from, part = find(a, b, { ...w, from: back, to: k === w.via.length - 1 ? w.to : undefined })
    if (!part) { bad++; console.log('no way', w.name, a, b); continue }
    way.push(...(way.length ? part.slice(1) : part)); mark(part)
  }
  ways.push(way); let l = 0; way.forEach((p, k) => { if (k) l += Math.hypot(p[0] - way[k - 1][0], p[1] - way[k - 1][1]) }); console.log(w.name, (l / 1000).toFixed(1), 'km', bad ? 'BROKEN' : '')
}
writeFileSync(`${dir}/ways.json`, JSON.stringify(ways))
