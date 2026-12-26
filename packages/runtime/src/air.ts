import { Constants } from '@babylonjs/core/Engines/constants'
import { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { SpotLight } from '@babylonjs/core/Lights/spotLight'
import type { Effect } from '@babylonjs/core/Materials/effect'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import { RawTexture3D } from '@babylonjs/core/Materials/Textures/rawTexture3D'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import type { Scene } from '@babylonjs/core/scene'

/** What fills the air. `postFx.volumetricFog` and `postFx.clouds` switch it on; scripts change it at any time through `world.air`. */
export class AirSettings {
  /** Multiplies the density of the fog. */
  fog = 1
  /** Height above which the fog thins out, and the metres in which it falls to about a third. */
  fogBase = 0
  fogFalloff = 60
  /** How patchy the fog is, 0 to 1. */
  fogPatches = 0.6
  /** Metres up to which fog is gathered. */
  fogReach = 900
  /** Light the fog receives from all around, linear. Null takes the colour of the scene's fog. */
  fogColor: Color3 | null = null
  /** How strongly the sun lights fog and clouds. */
  sunlight = 1
  /** Multiplies how much of the sky the clouds cover. */
  clouds = 1
  /** Metres between which the clouds hang. */
  cloudBase = 900
  cloudTop = 2100
  /** Light the clouds receive from the sky, linear. Null takes the colour of the scene's fog. */
  cloudColor: Color3 | null = null
  /** How much the clouds dim the ground below them, 0 to 1. */
  cloudShadows = 0.35
  /** Metres per second along x and z. */
  wind: [number, number] = [6, 3]
  /** A picture of the light on the ground seen from above, such as that of street lamps, which makes the fog above it glow. */
  lamps: { texture: BaseTexture; x: number; z: number; width: number; depth: number; color: Color3; height: number } | null = null
}

const BEAMS = 4
export const AIR = /* glsl */`
precision highp float;
precision highp int;
precision highp sampler3D;
precision highp sampler2DArrayShadow;
uniform highp sampler2D depthMap;
uniform highp sampler3D noise;
uniform sampler2D lampMap;
uniform highp sampler2DArrayShadow shadowMap;
uniform vec4 lens;
uniform vec2 full;
uniform mat4 toWorld;
uniform vec3 sunWay;
uniform vec3 sunColor;
uniform vec3 fogLight;
uniform vec3 skyLight;
uniform vec4 fog;     // density per metre, base, falloff, reach
uniform vec4 clouds;  // coverage, base, top, shadows
uniform vec4 drift;   // offset x, offset z, patches, haze density
uniform vec4 lampRect;
uniform vec4 lampColor; // colour, height
uniform mat4 cascades[4];
uniform vec4 splits;
uniform vec4 beamAt[${BEAMS}];  // place, range
uniform vec4 beamWay[${BEAMS}]; // direction, cosine of half the angle
uniform vec4 beamColor[${BEAMS}]; // colour, exponent
float distanceAt(float d) { return 2.0 * lens.z * lens.w / (lens.w + lens.z - (d * 2.0 - 1.0) * (lens.w - lens.z)); }
// Forward scattering; 1 is the same in all directions.
float phase(float c, float g) { float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (k * sqrt(k)); }

float sunAt(vec3 p, float z) {
#ifdef SHADOWS
  int k = z < splits.x ? 0 : z < splits.y ? 1 : z < splits.z ? 2 : 3;
  if (k > 2) return 1.0;
  vec4 c = cascades[k] * vec4(p, 1.0);
  vec3 u = c.xyz * 0.5 + 0.5;
  if (u.x < 0.0 || u.y < 0.0 || u.x > 1.0 || u.y > 1.0) return 1.0;
  return texture(shadowMap, vec4(u.xy, float(k), clamp(u.z, 0.0, 0.9999)));
#else
  return 1.0;
#endif
}
#ifdef CLOUDS
float cover(vec2 p) {
  p += drift.xy;
  float w = textureLod(noise, vec3(p.x / 15000.0, 0.31, p.y / 15000.0), 0.0).r * 0.72 + textureLod(noise, vec3(p.y / 6100.0, 0.77, p.x / 6100.0), 0.0).r * 0.28;
  return smoothstep(0.92 - clouds.x, 1.02 - clouds.x * 0.55, w);
}
float cloudAt(vec3 p, float fine) {
  float c = cover(p.xz);
  if (c <= 0.0) return 0.0;
  // They do not all begin at the same height.
  float base = clouds.y + (clouds.z - clouds.y) * 0.24 * textureLod(noise, vec3(p.zx + drift.yx, 1900.0) / 3900.0, 0.0).r, h = (p.y - base) / (clouds.z - base);
  if (h <= 0.0 || h >= 1.0) return 0.0;
  // Flat below, and the more there is of it the higher it towers.
  float shape = smoothstep(0.0, 0.09, h) * smoothstep(0.30 + 0.70 * c, 0.12 + 0.30 * c, h);
  vec3 q = p + vec3(drift.x, 0.0, drift.y);
  float body = textureLod(noise, q / vec3(2100.0, 1700.0, 2100.0), 0.0).r;
  float d = clamp((body * shape - (1.0 - c) * 0.52 - 0.05) * 2.6, 0.0, 1.0);
  if (d <= 0.0 || fine <= 0.0) return d;
  float wisps = textureLod(noise, q / 430.0 + vec3(0.0, drift.x * 0.0004, 0.0), 0.0).g;
  return clamp(d - (1.0 - d) * wisps * 0.62 * fine, 0.0, 1.0);
}
// Adds what the ray meets to colour and lets the rest through.
void marchClouds(vec3 eye, vec3 way, float far, float order, inout vec3 color, inout float clear) {
  float a = (clouds.y - eye.y) / way.y, b = (clouds.z - eye.y) / way.y;
  if (abs(way.y) < 1e-4) { if (eye.y < clouds.y || eye.y > clouds.z) return; a = -1.0; b = 1e5; }
  float from = max(min(a, b), 0.0), to = min(max(a, b), min(far, 26000.0));
  if (to <= from) return;
  to = min(to, from + 9000.0);
  const int STEPS = 44;
  float c = dot(way, sunWay), lobe = mix(phase(c, 0.72), phase(c, -0.18), 0.55), left = 1.0, middle = 0.0, weight = 0.0;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < STEPS; i++) {
    // Short steps first.
    float s = (float(i) + order) / float(STEPS), t = from + (to - from) * s * (0.35 + 0.65 * s), size = (to - from) / float(STEPS) * (0.35 + 1.3 * s);
    vec3 p = eye + way * t;
    float d = cloudAt(p, 1.0 - smoothstep(5000.0, 11000.0, t));
    if (d <= 0.0) continue;
    float deep = 0.0, reach = 45.0;
    for (int k = 0; k < 4; k++) { p += sunWay * reach; deep += cloudAt(p, 0.0) * reach; reach *= 1.7; }
    float h = clamp((eye.y + way.y * t - clouds.y) / (clouds.z - clouds.y), 0.0, 1.0), tau = deep * 0.022;
    // Light that was scattered several times goes further than Beer's law says, and thin edges are darker than thick ones.
    float lit = (0.72 * exp(-tau) + 0.28 * exp(-tau * 0.22)) * (1.0 - 0.55 * exp(-d * 9.0));
    vec3 glow = sunColor * lit * lobe * 0.40 + skyLight * (0.45 + 0.75 * h);
    float pass = exp(-d * 0.026 * size);
    sum += left * (1.0 - pass) * glow;
    middle += left * (1.0 - pass) * t; weight += left * (1.0 - pass);
    left *= pass;
    if (left < 0.01) { left = 0.0; break; }
  }
  if (weight <= 0.0) return;
  float haze = drift.w * middle / weight, seen = exp(-haze * haze) * (1.0 - smoothstep(14000.0, 26000.0, middle / weight));
  color += clear * sum * seen;
  clear *= 1.0 - (1.0 - left) * seen;
}
#endif
void main(void) {
  ivec2 at = min(ivec2(gl_FragCoord.xy) * COARSE + COARSE / 2, ivec2(full) - 1);
  float depth = texelFetch(depthMap, at, 0).r, z = depth < 1.0 ? distanceAt(depth) : 1e6;
  vec3 view = vec3(((vec2(at) + 0.5) / full * 2.0 - 1.0) * lens.xy, 1.0);
  float stretch = length(view);
  vec3 way = mat3(toWorld) * (view / stretch), eye = toWorld[3].xyz;
  float far = z * stretch;
  ivec2 cell = ivec2(gl_FragCoord.xy) & 3;
  float order = (float((cell.x * 5 + cell.y * 11 + (cell.x ^ cell.y) * 3) & 15) + 0.5) / 16.0;
  vec3 color = vec3(0.0);
  float clear = 1.0;
#ifdef FOG
  {
    const int STEPS = 18;
    float to = min(far, fog.w), c = dot(way, sunWay);
    float lobe = mix(phase(c, 0.68), 1.0, 0.45);
    for (int i = 0; i < STEPS; i++) {
      float s = (float(i) + order) / float(STEPS), t = to * s * s, size = to * 2.0 * s / float(STEPS);
      vec3 p = eye + way * t;
      float patchy = textureLod(noise, vec3(p.x + drift.x * 0.35, p.y * 2.2, p.z + drift.y * 0.35) / 230.0, 0.0).r;
      float d = fog.x * exp(-max(p.y - fog.y, 0.0) / fog.z) * mix(1.0, 2.4 * patchy * patchy, drift.z);
      vec3 light = sunColor * sunAt(p, t / stretch) * lobe * 0.25 + fogLight;
#ifdef LAMPS
      vec2 u = (p.xz - lampRect.xy) * lampRect.zw;
      if (u.x > 0.0 && u.y > 0.0 && u.x < 1.0 && u.y < 1.0) light += textureLod(lampMap, u, 2.0).rgb * lampColor.rgb * exp(-max(p.y - fog.y, 0.0) / lampColor.w);
#endif
      for (int k = 0; k < ${BEAMS}; k++) {
        if (beamAt[k].w <= 0.0) break;
        vec3 v = p - beamAt[k].xyz;
        float r = length(v), cone = dot(v, beamWay[k].xyz) / max(r, 0.01);
        if (r < beamAt[k].w && cone > beamWay[k].w) light += beamColor[k].rgb * smoothstep(beamWay[k].w, mix(beamWay[k].w, 1.0, 0.6), cone) * pow(1.0 - r / beamAt[k].w, 2.0) / (1.0 + r * r * 0.012);
      }
      float pass = exp(-d * size);
      color += clear * (1.0 - pass) * light;
      clear *= pass;
    }
  }
#endif
#ifdef CLOUDS
  marchClouds(eye, way, far, order, color, clear);
  // The shadow of a cloud on the ground.
  if (depth < 1.0 && clouds.w > 0.0 && sunWay.y > 0.05) {
    vec3 p = eye + way * far;
    if (p.y < clouds.y) {
      p += sunWay * ((mix(clouds.y, clouds.z, 0.22) - p.y) / sunWay.y);
      float haze = drift.w * far;
      clear *= 1.0 - clouds.w * smoothstep(0.0, 0.35, cloudAt(p, 0.0)) * exp(-haze * haze);
    }
  }
#endif
  gl_FragColor = vec4(min(color, vec3(60.0)), clear);
}`
/** Puts the sixteen patterns together again, without mixing near and far. */
export const AIR_BLUR = /* glsl */`
precision highp float;
uniform highp sampler2D depthMap;
uniform sampler2D source;
uniform vec4 lens;
uniform vec2 full;
float distanceAt(float d) { return 2.0 * lens.z * lens.w / (lens.w + lens.z - (d * 2.0 - 1.0) * (lens.w - lens.z)); }
void main(void) {
  ivec2 here = ivec2(gl_FragCoord.xy), last = textureSize(source, 0) - 1, edge = ivec2(full) - 1;
  float z = distanceAt(texelFetch(depthMap, min(here * COARSE + COARSE / 2, edge), 0).r), sum = 0.0;
  vec4 all = vec4(0.0);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    ivec2 o = clamp(here + ivec2(x, y), ivec2(0), last);
    float far = distanceAt(texelFetch(depthMap, min(o * COARSE + COARSE / 2, edge), 0).r);
    // Five in a row of which the outer two count half are four.
    float w = (abs(x) == 2 ? 0.5 : 1.0) * (abs(y) == 2 ? 0.5 : 1.0) * max(1.0 - abs(far - z) / (0.12 * z + 0.2), 0.0005);
    all += texelFetch(source, o, 0) * w; sum += w;
  }
  gl_FragColor = all / sum;
}`

const SIZE = 64
/** Red: billows made of rounded cells and gradient noise. Green: finer cells for ragged edges. Repeats seamlessly in all directions. */
export function cloudNoise(size = SIZE): Uint8Array {
  let seed = 1234567
  const roll = () => { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; const t = Math.imul(seed ^ (seed >>> 13), 0x297a2d39); return ((t ^ (t >>> 16)) >>> 0) / 4294967296 }
  const out = new Uint8Array(size ** 3 * 2)
  const cells = (n: number) => {
    const at = new Float32Array(n ** 3 * 3).map(roll), field = new Float32Array(size ** 3), step = n / size
    for (let z = 0, i = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
      const px = (x + 0.5) * step, py = (y + 0.5) * step, pz = (z + 0.5) * step, cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz)
      let best = 9
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const k = (((cz + c + n) % n) * n + ((cy + b + n) % n)) * n + ((cx + a + n) % n)
        const dx = cx + a + at[k * 3]! - px, dy = cy + b + at[k * 3 + 1]! - py, dz = cz + c + at[k * 3 + 2]! - pz, d = dx * dx + dy * dy + dz * dz
        if (d < best) best = d
      }
      field[i] = 1 - Math.min(1, Math.sqrt(best))
    }
    return field
  }
  const values = (n: number) => {
    const at = new Float32Array(n ** 3).map(roll), field = new Float32Array(size ** 3), soft = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
    for (let z = 0, i = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
      const px = x * n / size, py = y * n / size, pz = z * n / size, cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz), u = soft(px - cx), v = soft(py - cy), w = soft(pz - cz)
      const get = (a: number, b: number, c: number) => at[(((cz + c) % n) * n + ((cy + b) % n)) * n + ((cx + a) % n)]!
      const row = (b: number, c: number) => get(0, b, c) * (1 - u) + get(1, b, c) * u, sheet = (c: number) => row(0, c) * (1 - v) + row(1, c) * v
      field[i] = sheet(0) * (1 - w) + sheet(1) * w
    }
    return field
  }
  const [a, b, c, d] = [cells(4), cells(8), cells(16), cells(22)], [p, q, r] = [values(4), values(8), values(16)], red = new Float32Array(size ** 3)
  let low = 9, high = -9
  for (let i = 0; i < red.length; i++) {
    const billow = a[i]! * 0.55 + b[i]! * 0.3 + c[i]! * 0.15, drift = p[i]! * 0.55 + q[i]! * 0.3 + r[i]! * 0.15, v = billow * 0.62 + drift * 0.38
    red[i] = v
    if (v < low) low = v; if (v > high) high = v
  }
  for (let i = 0; i < red.length; i++) { out[i * 2] = (red[i]! - low) / (high - low) * 255; out[i * 2 + 1] = Math.min(255, (1 - (b[i]! * 0.35 + c[i]! * 0.35 + d[i]! * 0.3)) * 290 - 60 > 0 ? (1 - (b[i]! * 0.35 + c[i]! * 0.35 + d[i]! * 0.3)) * 290 - 60 : 0) }
  return out
}
let kept: Uint8Array | null = null
export function createCloudNoise(scene: Scene): RawTexture3D {
  const t = new RawTexture3D(kept ??= cloudNoise(), SIZE, SIZE, SIZE, Constants.TEXTUREFORMAT_RG, scene, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_UNSIGNED_BYTE)
  t.wrapU = t.wrapV = t.wrapR = Constants.TEXTURE_WRAP_ADDRESSMODE
  return t
}

export const AIR_UNIFORMS = ['lens', 'full', 'toWorld', 'sunWay', 'sunColor', 'fogLight', 'skyLight', 'fog', 'clouds', 'drift', 'lampRect', 'lampColor', 'cascades', 'splits', 'beamAt', 'beamWay', 'beamColor']
export const AIR_SAMPLERS = ['depthMap', 'noise', 'lampMap', 'shadowMap']
/** The most fog there is per metre when `postFx.volumetricFog` is 1. */
const THICK = 0.002

interface Cascades { _viewSpaceFrustumsZ: ArrayLike<number>; _transformMatricesAsArray: Float32Array }
/** The cascaded shadows of a light, if it has any that a volume can ask. */
export function cascadesOf(sun: DirectionalLight | null): CascadedShadowGenerator | null {
  const g = sun?.shadowEnabled ? sun.getShadowGenerator() : null
  return g instanceof CascadedShadowGenerator && g.numCascades === 3 && g.getShadowMap()?.depthStencilTexture ? g : null
}

const linear = new Color3(), at = new Float32Array(BEAMS * 4), way = new Float32Array(BEAMS * 4), color = new Float32Array(BEAMS * 4), matrices = new Float32Array(64)
export function bindAir(e: Effect, scene: Scene, air: AirSettings, amount: { fog: number; clouds: number }, sun: DirectionalLight | null, noise: BaseTexture, seconds: number): void {
  e.setMatrix('toWorld', scene.activeCamera!.getWorldMatrix())
  const { x, y, z } = sun?.direction ?? { x: 0, y: -1, z: 0 }, l = -1 / (Math.hypot(x, y, z) || 1), i = (sun?.intensity ?? 0) * air.sunlight, c = sun?.diffuse
  e.setFloat3('sunWay', x * l, y * l, z * l)
  e.setFloat3('sunColor', (c?.r ?? 0) * i, (c?.g ?? 0) * i, (c?.b ?? 0) * i)
  scene.fogColor.toLinearSpaceToRef(linear)
  e.setColor3('fogLight', air.fogColor ?? linear)
  e.setColor3('skyLight', air.cloudColor ?? linear)
  e.setFloat4('fog', amount.fog * air.fog * THICK, air.fogBase, Math.max(1, air.fogFalloff), Math.max(10, air.fogReach))
  e.setFloat4('clouds', Math.min(1, amount.clouds * air.clouds), air.cloudBase, Math.max(air.cloudBase + 50, air.cloudTop), air.cloudShadows * Math.min(1, i / 2.5))
  // Kept small, because shaders count with few digits.
  e.setFloat4('drift', (-air.wind[0] * seconds) % 1.05e7, (-air.wind[1] * seconds) % 1.05e7, air.fogPatches, scene.fogMode ? scene.fogDensity : 0)
  e.setTexture('noise', noise)
  const { lamps } = air
  if (lamps) {
    e.setTexture('lampMap', lamps.texture)
    e.setFloat4('lampRect', lamps.x, lamps.z, 1 / lamps.width, 1 / lamps.depth)
    e.setFloat4('lampColor', lamps.color.r, lamps.color.g, lamps.color.b, Math.max(0.5, lamps.height))
  }
  const csm = cascadesOf(sun)
  if (csm) {
    const inner = csm as unknown as Cascades, far = inner._viewSpaceFrustumsZ
    matrices.set(inner._transformMatricesAsArray.subarray(0, 48))
    e.setMatrices('cascades', matrices)
    e.setFloat4('splits', far[0]!, far[1]!, far[2]!, 0)
    e.setDepthStencilTexture('shadowMap', csm.getShadowMap())
  }
  at.fill(0)
  let k = 0
  for (const light of scene.lights) {
    if (k === BEAMS) break
    if (!(light instanceof SpotLight) || !light.isEnabled() || light.intensity <= 0.01) continue
    const p = light.getAbsolutePosition(), d = light.transformedDirection ?? light.direction, n = 1 / (Math.hypot(d.x, d.y, d.z) || 1), s = light.intensity * 0.05
    at.set([p.x, p.y, p.z, Math.min(light.range, 160)], k * 4)
    way.set([d.x * n, d.y * n, d.z * n, Math.cos(light.angle / 2)], k * 4)
    color.set([light.diffuse.r * s, light.diffuse.g * s, light.diffuse.b * s, light.exponent], k * 4)
    k++
  }
  e.setFloatArray4('beamAt', at); e.setFloatArray4('beamWay', way); e.setFloatArray4('beamColor', color)
}
