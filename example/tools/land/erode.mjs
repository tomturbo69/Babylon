/**
 * Carves the mountains: they are pushed up slowly while every drop of rain runs downhill and takes rock along, so that ridges and valleys
 * branch as they do in nature. Stream power law, solved from the mouths upwards (Braun and Willett 2013). node erode.mjs <folder> <cells>
 */
import { readFileSync, writeFileSync } from 'node:fs'
const [, , dir, count] = process.argv, FULL = +count, read = n => { const b = readFileSync(`${dir}/${n}.raw`); return new Float32Array(b.buffer, b.byteOffset, b.length / 4) }
const lift = read('lift'), fixed = read('fixed'), base = read('base')
const D = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
let seed = 7; const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }

function run(n, cell, up, hold, ground, h, rounds, dt, K, steep) {
  const size = n * n, to = new Int32Array(size), far = new Float32Array(size), order = new Int32Array(size), first = new Int32Array(size + 1), kids = new Int32Array(size), area = new Float64Array(size), level = new Float32Array(size), heap = new Int32Array(size + 1), closed = new Uint8Array(size)
  for (let round = 0; round < rounds; round++) {
    // Water finds its way out of hollows over their lowest edge: fill from the fixed cells inwards and remember where each cell was reached from.
    closed.fill(0); let len = 0, got = 0
    const push = i => { let k = len++; while (k) { const u = (k - 1) >> 1; if (level[heap[u]] <= level[i]) break; heap[k] = heap[u]; k = u } heap[k] = i }
    const pop = () => { const top = heap[0], last = heap[--len]; let k = 0; for (;;) { let c = 2 * k + 1; if (c >= len) break; if (c + 1 < len && level[heap[c + 1]] < level[heap[c]]) c++; if (level[last] <= level[heap[c]]) break; heap[k] = heap[c]; k = c } if (len) heap[k] = last; return top }
    for (let i = 0; i < size; i++) {
      to[i] = i
      if (!hold[i]) continue
      closed[i] = 1; level[i] = h[i]
      const x = i % n, z = (i / n) | 0
      if ((x && !hold[i - 1]) || (x < n - 1 && !hold[i + 1]) || (z && !hold[i - n]) || (z < n - 1 && !hold[i + n])) push(i)
    }
    while (len) {
      const i = pop(); order[got++] = i
      const x = i % n, z = (i / n) | 0
      for (const [dx, dz] of D) {
        const a = x + dx, b = z + dz
        if (a < 0 || b < 0 || a >= n || b >= n) continue
        const j = b * n + a
        if (closed[j]) continue
        closed[j] = 1; to[j] = i; far[j] = dx && dz ? cell * 1.4142 : cell
        level[j] = Math.max(h[j], level[i] + 1e-3); push(j)
      }
    }
    // The steepest way down, where there is one.
    for (let k = 0; k < got; k++) {
      const i = order[k]
      if (hold[i]) continue
      const x = i % n, z = (i / n) | 0; let best = (level[i] - level[to[i]]) / far[i]
      for (const [dx, dz] of D) { const a = x + dx, b = z + dz; if (a < 0 || b < 0 || a >= n || b >= n) continue; const j = b * n + a, d = dx && dz ? cell * 1.4142 : cell, s = (level[i] - level[j]) / d; if (s > best * 1.0001) { best = s; to[i] = j; far[i] = d } }
    }
    for (let k = 0; k < got; k++) area[order[k]] = cell * cell
    for (let k = got - 1; k >= 0; k--) { const i = order[k]; if (!hold[i]) area[to[i]] += area[i] }
    for (let k = 0; k < got; k++) {
      const i = order[k]
      if (hold[i]) continue
      const f = K * dt * Math.sqrt(area[i]) / far[i], below = h[to[i]]
      h[i] = Math.max(below, (h[i] + up[i] * dt + f * below) / (1 + f))
      // Slopes that are too steep slide.
      h[i] = Math.min(h[i], below + steep * far[i])
    }
  }
  return area
}
function shrink(a, n, m) { const o = new Float32Array(m * m), s = (n - 1) / (m - 1); for (let z = 0; z < m; z++) for (let x = 0; x < m; x++) o[z * m + x] = a[Math.round(z * s) * n + Math.round(x * s)]; return o }
function grow(a, n, m) {
  const o = new Float32Array(m * m), s = (n - 1) / (m - 1)
  for (let z = 0; z < m; z++) for (let x = 0; x < m; x++) { const fx = Math.min(n - 1.001, x * s), fz = Math.min(n - 1.001, z * s), i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * n + i; o[z * m + x] = (a[k] * (1 - u) + a[k + 1] * u) * (1 - v) + (a[k + n] * (1 - u) + a[k + n + 1] * u) * v }
  return o
}
let n = (FULL - 1) / 4 + 1, h = null, area
for (const [rounds, dt] of [[260, 12], [50, 8], [22, 5]]) {
  const cell = 10 * (FULL - 1) / (n - 1), up = shrink(lift, FULL, n), hold = shrink(fixed, FULL, n), ground = shrink(base, FULL, n)
  h = h ? grow(h, (n - 1) / 2 + 1, n) : up.map((u, i) => ground[i] + u * 0.25 + random() * 6)
  for (let i = 0; i < n * n; i++) if (hold[i]) h[i] = ground[i]; else h[i] += random() * 1.2
  // Pushed up by so much per round that the summits end where the design wants them.
  area = run(n, cell, up.map(u => u * 0.00092), hold, ground, h, rounds, dt, 0.017, 0.75)
  console.log(n, 'cells, highest', Math.max(...shrink(h, n, 156)).toFixed(0))
  n = (n - 1) * 2 + 1
}
writeFileSync(`${dir}/rough.raw`, Buffer.from(h.buffer)); writeFileSync(`${dir}/area.raw`, Buffer.from(Float32Array.from(area).buffer))
