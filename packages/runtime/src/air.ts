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
  cloudTop = 2700
  /** Light the clouds receive from the sky, linear. Null takes the colour of the scene's fog. */
  cloudColor: Color3 | null = null
  /** How much the clouds dim the ground below them, 0 to 1. */
  cloudShadows = 0.35
  /** Metres per second along x and z. May change at any time: what is in the air goes on from where it is. */
  wind: [number, number] = [6, 3]
  /** Metres the air has moved so far, and the seconds it has had to change its shapes. */
  readonly travel: [number, number] = [0, 0]
  age = 0
  private last = NaN
  /** Once per frame, with the time of the world in seconds. */
  advance(seconds: number): void {
    const dt = seconds - this.last
    this.last = seconds
    if (!(dt > 0)) return
    this.travel[0] += this.wind[0] * dt; this.travel[1] += this.wind[1] * dt; this.age += dt
  }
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
uniform float age;    // seconds in which the shapes have been changing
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
// How cloudy it is above a place. The noise is spread evenly, so the share of covered sky follows the setting. It changes over many minutes.
float cover(vec2 p) {
  p += drift.xy;
  float w = textureLod(noise, vec3(p.x / 17000.0, 0.31 + age / 7000.0, p.y / 17000.0), 0.0).a * 0.62 + textureLod(noise, vec3(p.y / 5300.0, 0.77 + age / 2900.0, p.x / 5300.0), 0.0).a * 0.38;
  return smoothstep(0.84 - clouds.x * 0.84, 1.26 - clouds.x * 0.84, w);
}
float cloudAt(vec3 p, float fine) {
  float c = cover(p.xz);
  if (c <= 0.0) return 0.0;
  // They do not all begin at the same height.
  float base = clouds.y + (clouds.z - clouds.y) * 0.16 * textureLod(noise, vec3(p.zx + drift.yx, 1900.0) / 4700.0, 0.0).a, h = (p.y - base) / (clouds.z - base);
  if (h <= 0.0 || h >= 1.0) return 0.0;
  // Flat below, round above, and the more there is of it the higher it towers.
  float top = 0.16 + 0.84 * c * (0.55 + 0.45 * c), shape = smoothstep(0.0, 0.07, h) * sqrt(max(0.0, 1.0 - pow(h / top, 3.0)));
  if (shape <= 0.0) return 0.0;
  // The wind is stronger above, and new billows rise out of the old ones.
  vec3 q = p + vec3(drift.x - h * 260.0, -age * 0.9, drift.y - h * 130.0);
  float body = textureLod(noise, q / vec3(3300.0, 2500.0, 3300.0), 0.0).r * 0.68 + textureLod(noise, q.zyx / 1270.0 + 0.37, 0.0).g * 0.32;
  float d = clamp((body * (0.62 + 0.38 * shape) * smoothstep(0.0, 0.16, shape) - 0.46 + 0.36 * c - 0.20 * h * (1.0 - c)) * 3.3, 0.0, 1.0);
  if (d <= 0.0) return d;
  float bulge = textureLod(noise, q.yzx / 760.0 + 0.61, 0.0).g;
  d = clamp((d - (1.0 - bulge) * 0.52) / 0.62, 0.0, 1.0);
  if (d <= 0.0 || fine <= 0.0) return d;
  vec3 r = q + vec3(0.0, -age * 1.6, 0.0);
  float billow = textureLod(noise, r / 410.0, 0.0).b * 0.65 + textureLod(noise, r.yzx / 137.0, 0.0).b * 0.35;
  // Torn to wisps below, cauliflower above.
  float eaten = mix(billow, 1.0 - billow, smoothstep(0.05, 0.3, h)) * 0.95 * fine * (1.0 - d * 0.62);
  return clamp((d - eaten) / (1.0 - eaten), 0.0, 1.0);
}
// Light that is thrown forwards, a little of it backwards.
float lobes(float c, float k) { return mix(phase(c, 0.74 * k), phase(c, -0.22 * k), 0.62); }
// Adds what the ray meets to colour and lets the rest through.
void marchClouds(vec3 eye, vec3 way, float far, float order, inout vec3 color, inout float clear) {
  float a = (clouds.y - eye.y) / way.y, b = (clouds.z - eye.y) / way.y;
  if (abs(way.y) < 1e-4) { if (eye.y < clouds.y || eye.y > clouds.z) return; a = -1.0; b = 1e5; }
  float from = max(min(a, b), 0.0), to = min(max(a, b), min(far, 30000.0));
  if (to <= from) return;
  to = min(to, from + 12000.0);
  const int STEPS = 64;
  float c = dot(way, sunWay), left = 1.0, middle = 0.0, weight = 0.0;
  // Light that was scattered several times goes further and comes from everywhere.
  vec3 lobe = vec3(lobes(c, 1.0), 0.5 * lobes(c, 0.5), 0.25 * lobes(c, 0.25)), sum = vec3(0.0);
  // Moonlight is too faint for the eye to see much colour in it.
  float strength = dot(sunColor, vec3(0.2126, 0.7152, 0.0722));
  vec3 tone = mix(vec3(strength), sunColor, 0.35 + 0.65 * smoothstep(0.5, 2.0, strength));
  // Long strides through clear air, short ones inside.
  float stride = clamp((to - from) / 40.0, 28.0, 300.0), t = from + stride * order;
  bool inside = false;
  float deep = 0.0, open = 1.0;
  int lap = 0;
  for (int i = 0; i < STEPS; i++) {
    if (t > to) break;
    vec3 p = eye + way * t;
    float d = cloudAt(p, 1.0 - smoothstep(9000.0, 24000.0, t));
    if (d <= 0.0) { inside = false; t += stride; continue; }
    if (!inside) { inside = true; lap = 0; t = max(from, t - stride * 0.65); continue; }
    float size = stride * 0.35;
    // Light changes slowly inside: every other step will do.
    if ((lap++ & 1) == 0) {
      // How much of the sky is hidden by what hangs above.
      open = exp(-0.0085 * (cloudAt(p + vec3(0.0, 70.0, 0.0), 0.0) * 70.0 + cloudAt(p + vec3(0.0, 230.0, 0.0), 0.0) * 200.0));
      // The first steps see every bump, which is what gives the surface its relief.
      float reach = 26.0;
      deep = 0.0;
      for (int k = 0; k < 6; k++) { p += sunWay * reach; deep += cloudAt(p, k < 2 ? 1.0 : 0.0) * reach; reach *= 1.8; if (deep > 260.0) break; }
    }
    float h = clamp((eye.y + way.y * t - clouds.y) / (clouds.z - clouds.y), 0.0, 1.0), tau = deep * 0.030;
    float lit = dot(lobe, exp(-tau * vec3(1.0, 0.34, 0.11))) * mix(1.0 - 0.6 * exp(-d * 7.0), 1.0, smoothstep(0.2, 0.95, c));
    vec3 glow = tone * lit * 0.46 + skyLight * (0.34 + 0.50 * open) * (0.75 + 0.45 * h) * (1.0 - 0.35 * d);
    float pass = exp(-d * 0.045 * size);
    sum += left * (1.0 - pass) * glow;
    middle += left * (1.0 - pass) * t; weight += left * (1.0 - pass);
    left *= pass;
    if (left < 0.025) { left = 0.0; break; }
    t += size;
  }
  if (weight <= 0.0) return;
  // Haze lies low; most of the way up there leads through clear air.
  float haze = min(drift.w, 0.00006 + 0.06 * drift.w) * middle / weight, seen = exp(-haze * haze) * (1.0 - smoothstep(15000.0, 29000.0, middle / weight));
  color += clear * sum * seen;
  clear *= 1.0 - (1.0 - left) * seen;
}
// A veil of ice far above, combed by the wind.
void highVeil(vec3 eye, vec3 way, inout vec3 color, inout float clear) {
  float height = clouds.z + 5200.0 - eye.y;
  if (way.y < 0.03 || height < 0.0) return;
  float t = height / way.y;
  vec2 p = (eye + way * t).xz + drift.xy * 1.6;
  p = vec2(p.x * 0.894 + p.y * 0.447, p.y * 0.894 - p.x * 0.447);
  float bend = textureLod(noise, vec3(p / 26000.0, age / 9000.0), 0.0).a;
  p.y += bend * 2600.0;
  float strands = 0.0, share = 0.42, size = 1.0;
  for (int i = 0; i < 5; i++) { strands += textureLod(noise, vec3(p.x / 31000.0, p.y / 9000.0, 0.13 * float(i) + age / 6000.0) * size, 0.0).a * share; share *= 0.62; size *= 2.13; }
  // Thick in some places, absent in most.
  float where = textureLod(noise, vec3(p.yx / 38000.0, 0.55), 0.0).a;
  float d = smoothstep(0.42, 1.0, strands) * smoothstep(0.35, 0.9, where) * 0.50 * min(1.0, clouds.x * 1.6) * smoothstep(0.03, 0.22, way.y);
  float c = dot(way, sunWay);
  color += clear * d * (sunColor * (0.13 + 0.05 * min(phase(c, 0.6), 6.0)) + skyLight * 0.7);
  clear *= 1.0 - d;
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
      // Banks, swathes in them and shreds of those, each at its own pace, so that it rolls instead of sliding past.
      vec3 q = vec3(p.x + drift.x * 0.35, p.y * 2.4, p.z + drift.y * 0.35);
      float patchy = textureLod(noise, vec3(q.xz / 830.0, age / 420.0), 0.0).a * 0.40
        + textureLod(noise, (q + vec3(0.0, -age * 0.5, 0.0)) / 270.0, 0.0).a * 0.38
        + textureLod(noise, (q.zyx + vec3(drift.y * 0.2, -age * 0.9, drift.x * 0.2)) / 83.0, 0.0).a * 0.22;
      float d = fog.x * exp(-max(p.y - fog.y, 0.0) / fog.z) * mix(1.0, 2.6 * smoothstep(0.26, 0.80, patchy), drift.z);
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
  if (depth >= 1.0) highVeil(eye, way, color, clear);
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
/**
 * Four fields that repeat seamlessly in all directions. Red: Perlin noise swollen by rounded cells, the bodies of clouds. Green: large
 * billows. Blue: small ones for the edges. Alpha: Perlin noise alone, spread so that every value is equally frequent.
 */
export function cloudNoise(size = SIZE): Uint8Array {
  let seed = 1234567
  const roll = () => { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; const t = Math.imul(seed ^ (seed >>> 13), 0x297a2d39); return ((t ^ (t >>> 16)) >>> 0) / 4294967296 }
  const count = size ** 3
  /** Adds one minus the distance to the next of n x n x n scattered points. */
  const cells = (into: Float32Array, n: number, share: number) => {
    const at = new Float32Array(n ** 3 * 3).map(roll), step = n / size
    for (let z = 0, i = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
      const px = (x + 0.5) * step, py = (y + 0.5) * step, pz = (z + 0.5) * step, cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz)
      let best = 9
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const k = (((cz + c + n) % n) * n + ((cy + b + n) % n)) * n + ((cx + a + n) % n)
        const dx = cx + a + at[k * 3]! - px, dy = cy + b + at[k * 3 + 1]! - py, dz = cz + c + at[k * 3 + 2]! - pz, d = dx * dx + dy * dy + dz * dz
        if (d < best) best = d
      }
      into[i]! += (1 - Math.min(1, Math.sqrt(best))) * share
    }
  }
  /** Adds Perlin's gradient noise with n x n x n slopes. */
  const slopes = (into: Float32Array, n: number, share: number) => {
    const at = new Float32Array(n ** 3 * 3), soft = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
    for (let i = 0; i < at.length; i += 3) { const up = roll() * 2 - 1, turn = roll() * Math.PI * 2, flat = Math.sqrt(1 - up * up); at[i] = Math.cos(turn) * flat; at[i + 1] = up; at[i + 2] = Math.sin(turn) * flat }
    for (let z = 0, i = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
      const px = (x + 0.5) * n / size, py = (y + 0.5) * n / size, pz = (z + 0.5) * n / size, cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz), fx = px - cx, fy = py - cy, fz = pz - cz, u = soft(fx), v = soft(fy), w = soft(fz)
      let sum = 0
      for (let c = 0; c < 2; c++) for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) {
        const k = ((((cz + c) % n) * n + ((cy + b) % n)) * n + ((cx + a) % n)) * 3
        sum += (at[k]! * (fx - a) + at[k + 1]! * (fy - b) + at[k + 2]! * (fz - c)) * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w)
      }
      into[i]! += sum * share
    }
  }
  /** To 0...255, by value or by rank. */
  const spread = (field: Float32Array, evenly = false): Float32Array => {
    let low = Infinity, high = -Infinity
    for (const v of field) { if (v < low) low = v; if (v > high) high = v }
    const unit = field.map(v => (v - low) / (high - low))
    if (!evenly) return unit
    const bins = 2048, below = new Float64Array(bins + 1)
    for (const v of unit) below[Math.min(bins, Math.floor(v * bins) + 1)]!++
    for (let i = 1; i <= bins; i++) below[i]! += below[i - 1]!
    return unit.map(v => { const at = Math.min(bins - 1, Math.floor(v * bins)); return (below[at]! + (below[at + 1]! - below[at]!) * (v * bins - at)) / count })
  }
  const perlin = new Float32Array(count), large = new Float32Array(count), small = new Float32Array(count)
  for (const [n, share] of [[3, 0.5], [6, 0.27], [12, 0.15], [24, 0.08]] as const) slopes(perlin, n, share)
  for (const [n, share] of [[4, 0.6], [8, 0.28], [16, 0.12]] as const) cells(large, n, share)
  for (const [n, share] of [[7, 0.55], [14, 0.3], [24, 0.15]] as const) cells(small, n, share)
  const billows = spread(large), edges = spread(small), waves = spread(perlin), even = spread(perlin, true)
  const body = spread(waves.map((v, i) => v + billows[i]! * 0.75 * (1 - v)))
  const out = new Uint8Array(count * 4)
  for (let i = 0; i < count; i++) { out[i * 4] = Math.round(body[i]! * 255); out[i * 4 + 1] = Math.round(billows[i]! * 255); out[i * 4 + 2] = Math.round(edges[i]! * 255); out[i * 4 + 3] = Math.round(even[i]! * 255) }
  return out
}
let kept: Uint8Array | null = null
export function createCloudNoise(scene: Scene): RawTexture3D {
  const t = new RawTexture3D(kept ??= cloudNoise(), SIZE, SIZE, SIZE, Constants.TEXTUREFORMAT_RGBA, scene, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_UNSIGNED_BYTE)
  t.wrapU = t.wrapV = t.wrapR = Constants.TEXTURE_WRAP_ADDRESSMODE
  return t
}

export const AIR_UNIFORMS = ['lens', 'full', 'toWorld', 'sunWay', 'sunColor', 'fogLight', 'skyLight', 'fog', 'clouds', 'drift', 'age', 'lampRect', 'lampColor', 'cascades', 'splits', 'beamAt', 'beamWay', 'beamColor']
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
export function bindAir(e: Effect, scene: Scene, air: AirSettings, amount: { fog: number; clouds: number }, sun: DirectionalLight | null, noise: BaseTexture): void {
  e.setMatrix('toWorld', scene.activeCamera!.getWorldMatrix())
  const { x, y, z } = sun?.direction ?? { x: 0, y: -1, z: 0 }, l = -1 / (Math.hypot(x, y, z) || 1), i = (sun?.intensity ?? 0) * air.sunlight, c = sun?.diffuse
  e.setFloat3('sunWay', x * l, y * l, z * l)
  e.setFloat3('sunColor', (c?.r ?? 0) * i, (c?.g ?? 0) * i, (c?.b ?? 0) * i)
  scene.fogColor.toLinearSpaceToRef(linear)
  e.setColor3('fogLight', air.fogColor ?? linear)
  e.setColor3('skyLight', air.cloudColor ?? linear)
  e.setFloat4('fog', amount.fog * air.fog * THICK, air.fogBase, Math.max(1, air.fogFalloff), Math.max(10, air.fogReach))
  e.setFloat4('clouds', Math.min(1, amount.clouds * air.clouds), air.cloudBase, Math.max(air.cloudBase + 50, air.cloudTop), air.cloudShadows * Math.min(1, i / 2.5))
  e.setFloat4('drift', -air.travel[0], -air.travel[1], air.fogPatches, scene.fogMode ? scene.fogDensity : 0)
  e.setFloat('age', air.age)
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
