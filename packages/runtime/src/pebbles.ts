/** Pebbles: chipped, rounded stones in three levels, painted by the shader. */
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Scene } from '@babylonjs/core/scene'
import { buildingRandom } from './streets/buildings'

type Point = readonly [number, number, number]
interface Shape { corners: Point[]; faces: Point[] }
const unit = ([x, y, z]: Point): Point => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l] }
/** Cuts every triangle into four and pushes the new corners out onto the ball. */
function finer({ corners, faces }: Shape): Shape {
  const all = [...corners], known = new Map<string, number>(), out: Point[] = []
  const middle = (a: number, b: number) => {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`
    let at = known.get(key)
    if (at === undefined) { const p = all[a]!, q = all[b]!; known.set(key, at = all.push(unit([p[0] + q[0], p[1] + q[1], p[2] + q[2]])) - 1) }
    return at
  }
  for (const [a, b, c] of faces) { const d = middle(a, b), e = middle(b, c), f = middle(c, a); out.push([a, d, f], [d, b, e], [f, e, c], [d, e, f]) }
  return { corners: all, faces: out }
}
const G = 1.618
const TWENTY: Shape = {
  corners: ([[-1, G, 0], [1, G, 0], [-1, -G, 0], [1, -G, 0], [0, -1, G], [0, 1, G], [0, -1, -G], [0, 1, -G], [G, 0, -1], [G, 0, 1], [-G, 0, -1], [-G, 0, 1]] as Point[]).map(unit),
  faces: [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]],
}
/** Eighty faces near the camera, then twenty, then eight. */
const SHAPES: readonly Shape[] = [
  finer(TWENTY), TWENTY,
  { corners: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], faces: [[0, 4, 2], [4, 1, 2], [1, 5, 2], [5, 0, 2], [4, 0, 3], [1, 4, 3], [5, 1, 3], [0, 5, 3]] },
]
const STONES = ['#8d877d', '#a49c8e', '#6f6a63', '#9a8b76', '#b5aea2'].map(c => Color3.FromHexString(c).toLinearSpace())
/** Flat faces that are knocked off each stone. */
const CHIPS = 5

/** Corners of one pebble at each level. */
export const pebbleCorners = (level: number): number => SHAPES[level]!.corners.length

/** Pebbles of one rectangle around its middle, half sunk into the ground. */
export function pebbleTile(width: number, depth: number, count: number, min: number, max: number, level: number, seed: number): VertexData {
  const roll = buildingRandom(seed), { corners, faces } = SHAPES[level]!
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = []
  for (let i = 0; i < count; i++) {
    // Every stone takes the same number of rolls at every level, so that it stays where and what it is.
    const x = (roll() - 0.5) * width, z = (roll() - 0.5) * depth, t = roll(), size = min + t * t * (Math.max(min, max) - min)
    const turn = roll() * Math.PI * 2, c = Math.cos(turn), s = Math.sin(turn), long = 0.8 + roll() * 0.5, flat = 0.5 + roll() * 0.35, stone = STONES[Math.floor(roll() * STONES.length)]!
    const chips = Array.from({ length: CHIPS }, () => {
      const up = roll() * 1.3 - 0.3, around = roll() * Math.PI * 2, side = Math.sqrt(1 - up * up)
      return [Math.cos(around) * side, up, Math.sin(around) * side, 0.66 + roll() * 0.24] as const
    })
    const first = positions.length / 3, middle = size * flat * 0.22
    for (const [px, py, pz] of corners) {
      let r = 1
      for (const [nx, ny, nz, off] of chips) { const d = px * nx + py * ny + pz * nz; if (d > off) r = Math.min(r, off / d) }
      const lx = px * r * long * size / 2, lz = pz * r * size / 2
      positions.push(x + c * lx + s * lz, py * r * flat * size / 2 + middle, z - s * lx + c * lz)
      normals.push(0, 0, 0); colors.push(stone.r, stone.g, stone.b, 1)
    }
    for (const face of faces) {
      const [a, b, d] = face.map(k => (first + k) * 3) as [number, number, number], p = positions
      const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!, vx = p[d]! - p[a]!, vy = p[d + 1]! - p[a + 1]!, vz = p[d + 2]! - p[a + 2]!
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      // Outwards from the middle of the stone. Longer for larger faces, which so count for more at the corners.
      const out = nx * (p[a]! - x) + ny * (p[a + 1]! - middle) + nz * (p[a + 2]! - z) >= 0 ? 1 : -1
      nx *= out; ny *= out; nz *= out
      for (const k of [a, b, d]) { normals[k]! += nx; normals[k + 1]! += ny; normals[k + 2]! += nz }
      // Babylon shows the side from which the corners run clockwise, so the right-handed normal has to point into the stone.
      indices.push(a / 3, (out > 0 ? d : b) / 3, (out > 0 ? b : d) / 3)
    }
    for (let k = first * 3; k < normals.length; k += 3) { const l = Math.hypot(normals[k]!, normals[k + 1]!, normals[k + 2]!) || 1; normals[k]! /= l; normals[k + 1]! /= l; normals[k + 2]! /= l }
  }
  const data = new VertexData()
  data.positions = positions; data.normals = normals; data.colors = colors; data.indices = indices
  return data
}

const NOISE = `
float pebbleHash(vec3 p) { p = fract(mod(p, 289.0) * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float pebbleNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(pebbleHash(i), pebbleHash(i + vec3(1, 0, 0)), f.x), mix(pebbleHash(i + vec3(0, 1, 0)), pebbleHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(pebbleHash(i + vec3(0, 0, 1)), pebbleHash(i + vec3(1, 0, 1)), f.x), mix(pebbleHash(i + vec3(0, 1, 1)), pebbleHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`
// Mottling, grain, a pale vein now and then and earth on the lower side. The finest of it is gone before it is smaller than a pixel.
const LOOK = `{
  float pixel = max(length(dFdx(vPositionW)), length(dFdy(vPositionW)));
  if (pixel < 0.02) {
    float near = 1.0 - smoothstep(0.0012, 0.004, pixel), mid = 1.0 - smoothstep(0.006, 0.02, pixel);
    float broad = pebbleNoise(vPositionW * 38.0), rough = pebbleNoise(vPositionW * 110.0 + 7.0), grain = near > 0.0 ? pebbleNoise(vPositionW * 330.0) : 0.5;
    float vein = (1.0 - smoothstep(0.0, 0.035, abs(broad - 0.52))) * step(0.55, pebbleNoise(vPositionW * 6.0 + 3.0));
    surfaceAlbedo *= 1.0 + mid * ((broad - 0.5) * 0.7 + (rough - 0.5) * 0.45 + vein * 0.5) + near * (grain - 0.5) * 0.7;
    surfaceAlbedo = mix(surfaceAlbedo, surfaceAlbedo * vec3(0.42, 0.36, 0.26), (1.0 - smoothstep(-0.25, 0.45, normalW.y + (broad - 0.5) * 0.5)) * 0.75);
    // The slope of the noise, seen in screen space.
    float height = (broad * 0.0035 * mid + rough * 0.0022 * mid + grain * 0.0008 * near);
    vec3 dx = dFdx(vPositionW), dy = dFdy(vPositionW), r1 = cross(dy, normalW), r2 = cross(normalW, dx);
    float det = dot(dx, r1);
    vec3 slope = sign(det) * (dFdx(height) * r1 + dFdy(height) * r2);
    normalW = normalize(abs(det) * normalW - slope);
  }
}`
class PebbleLook extends MaterialPluginBase {
  constructor(material: PBRMaterial) { super(material, 'StudioPebbleLook', 220, {}, true, true) }
  override getClassName() { return 'PebbleLook' }
  override getCustomCode(stage: string) { return stage === 'fragment' ? { CUSTOM_FRAGMENT_DEFINITIONS: NOISE, CUSTOM_FRAGMENT_BEFORE_LIGHTS: LOOK } : null }
}
export function pebbleMaterial(scene: Scene): PBRMaterial {
  const m = new PBRMaterial('Pebbles', scene)
  m.metallic = 0; m.roughness = 0.9; m.metallicF0Factor = 0.4
  new PebbleLook(m)
  return m
}
