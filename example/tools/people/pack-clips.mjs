// Turns animation-only GLB files from char.py into Assets/Scripts/lib/clips.ts.   node tools/people/pack-clips.mjs <folder with clip_*.glb>
import { readFileSync, writeFileSync } from 'node:fs'
const dir = process.argv[2], J = 'Bip01|Pelvis|Spine|Spine1|Spine2|Neck|Head|L Clavicle|L UpperArm|L Forearm|L Hand|R Clavicle|R UpperArm|R Forearm|R Hand|L Thigh|L Calf|L Foot|R Thigh|R Calf|R Foot'.split('|').map((n, i) => (i ? `Bip01 ${n}` : n))
const PARENT = [-1, 0, 1, 2, 3, 4, 5, 5, 7, 8, 9, 5, 11, 12, 13, 2, 15, 16, 2, 18, 19]
const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]]
const turn = (q, v) => { const [x, y, z] = mul(mul(q, [...v, 0]), [-q[0], -q[1], -q[2], q[3]]); return [x, y, z] }
const nlerp = (a, b, t) => { const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1, q = a.map((v, i) => v * (1 - t) + b[i] * s * t), l = Math.hypot(...q); return q.map(v => v / l) }
function load(name) {
  const b = readFileSync(`${dir}/clip_${name}.glb`), n = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + n)), bin = b.subarray(28 + n)
  const read = i => { const a = j.accessors[i], v = j.bufferViews[a.bufferView], w = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type], o = (v.byteOffset ?? 0) + (a.byteOffset ?? 0); return Array.from({ length: a.count }, (_, k) => Array.from({ length: w }, (_, c) => bin.readFloatLE(o + (k * w + c) * 4))) }
  const nodes = J.map(x => j.nodes.findIndex(y => y.name === x)), anim = j.animations[0], frames = Math.max(...anim.samplers.map(s => j.accessors[s.input].count))
  const track = (node, path, still) => { const c = anim.channels.find(c => c.target.node === node && c.target.path === path), v = c ? read(anim.samplers[c.sampler].output) : [still]; return Array.from({ length: frames }, (_, k) => v[Math.min(k, v.length - 1)]) }
  const helper = j.nodes.findIndex(x => x.name === 'MotionExtractionHelper'), motion = helper < 0 ? [[0, 0, 0]] : track(helper, 'translation', j.nodes[helper].translation ?? [0, 0, 0])
  return { rot: nodes.map(i => track(i, 'rotation', j.nodes[i].rotation ?? [0, 0, 0, 1])), y: track(nodes[0], 'translation', j.nodes[nodes[0]].translation).map(v => v[1]), bone: nodes.map(i => j.nodes[i].translation ?? [0, 0, 0]), frames, motion }
}
const lines = []
let bytes = 0
for (const [name, step, seconds, gait] of [['m_idle', 3, 11, 0], ['f_idle', 3, 12, 0], ['m_talk', 3, 14, 0], ['m_phone', 3, 12, 0], ['m_sit', 3, 6, 0], ['m_walk', 1, 9, 1], ['f_walk', 1, 9, 1], ['m_run', 1, 9, 1], ['f_run', 1, 9, 1], ['m_sprint', 1, 9, 1]]) {
  const c = load(name), leg = (Math.hypot(...c.bone[16]) + Math.hypot(...c.bone[17])) / 100
  // The last frame repeats the first in the walking loops.
  let count = gait ? c.frames - 1 : Math.min(c.frames, seconds * 30), start = 0, walked = 0
  const foot = (k, hip) => { let q = [0, 0, 0, 1], p = [0, 0, 0]; const chain = []; for (let i = hip + 2; i >= 0; i = PARENT[i]) chain.unshift(i); for (const i of chain) { if (i) p = p.map((v, a) => v + turn(q, c.bone[i])[a] / 100); q = mul(q, c.rot[i][k]) } return p }
  if (gait) {
    const lead = Array.from({ length: count }, (_, k) => foot(k, 15)[2] - foot(k, 18)[2])
    start = lead.indexOf(Math.max(...lead))
    // While a foot is on the ground it moves back at the speed of the body.
    const back = []
    for (const hip of [15, 18]) for (let k = 0; k < count; k++) { const a = foot(k, hip), b = foot((k + 1) % count, hip), low = a[1] + c.y[k]; back.push([low, (a[2] - b[2]) * 30]) }
    const low = back.sort((a, b) => a[0] - b[0]).slice(0, Math.round(count * 0.4)).map(x => x[1]).sort((a, b) => a - b)
    walked = low[Math.floor(low.length / 2)] * count / 30
  }
  const out = [], n = Math.floor(count / step), fade = gait ? 0 : Math.round(20 / step)
  let last = null
  for (let f = 0; f < n; f++) {
    const at = k => ({ q: c.rot.map(r => r[k]), y: c.y[k] }), k = gait ? (start + f) % count : f * step
    let { q, y } = at(k)
    // Standing loops flow back into their beginning.
    if (fade && f >= n - fade) { const t = (f - (n - fade) + 1) / (fade + 1), a = at(0); q = q.map((r, i) => nlerp(r, a.q[i], t)); y = y * (1 - t) + a.y * t }
    if (last) q = q.map((r, i) => (r.reduce((s, v, x) => s + v * last[i][x], 0) < 0 ? r.map(v => -v) : r))
    last = q
    out.push(...q.flat().map(v => Math.round(v * 32767)), Math.round(y / leg * 10000))
  }
  const data = Buffer.from(Int16Array.from(out).buffer).toString('base64')
  bytes += data.length
  lines.push(`  ${name}: { frames: ${n}, rate: ${30 / step}, metres: ${walked.toFixed(3)}, data: '${data}' },`)
  console.log(name, n, 'frames', gait ? `${walked.toFixed(2)} m per cycle, ${(walked / count * 30).toFixed(2)} m/s, start ${start}` : '')
}
writeFileSync(new URL('../../Assets/Scripts/lib/clips.ts', import.meta.url), `// Made by tools/people/pack-clips.mjs from Microsoft Rocketbox animations (MIT licence, see CREDITS.md).
/** Per frame: a quaternion for each joint and the height of the hips in leg lengths, as 16-bit integers. */
export interface Clip { frames: number; rate: number; /** Ground covered in one cycle; 0 = in place. */ metres: number; data: string }
export const JOINTS = ${JSON.stringify(J).replaceAll('"', "'").replaceAll(',', ', ')} as const
export const PARENTS = ${JSON.stringify(PARENT).replaceAll(',', ', ')} as const
export const CLIPS = {
${lines.join('\n')}
} satisfies Record<string, Clip>
`)
console.log((bytes / 1024).toFixed(0), 'KB')
