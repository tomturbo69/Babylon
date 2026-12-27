/**
 * The light of hundreds of lamps. Babylon gives each mesh a handful of lights; here every surface looks up, in a map of the ground, the
 * lamps that can reach it. The nearest few to the camera also cast shadows, drawn from each lamp into one texture array.
 */
import { Constants } from '@babylonjs/core/Engines/constants'
import type { Engine } from '@babylonjs/core/Engines/engine'
import { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { Material } from '@babylonjs/core/Materials/material'
import type { MaterialDefines } from '@babylonjs/core/Materials/materialDefines'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { RegisterMaterialPlugin } from '@babylonjs/core/Materials/materialPluginManager'
import { PBRBaseMaterial } from '@babylonjs/core/Materials/PBR/pbrBaseMaterial'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { SubMesh } from '@babylonjs/core/Meshes/subMesh'
import type { Scene } from '@babylonjs/core/scene'
import type { ShadowController } from './shadows'

export interface Lamp {
  x: number; y: number; z: number
  /** Linear. The brighter, the stronger. */
  color: readonly [number, number, number]
  /** Metres at which nothing is left of the light. */
  range: number
  /** Where it shines; straight down if left out. */
  way?: readonly [number, number, number]
  /** Degrees from the middle of the light to its edge. */
  angle?: number
  /** 0 to 1: how much more of the light goes to the sides than straight on, as from the glass of a street lamp, which evens out the ground between two of them. */
  spread?: number
  /** Whether it can cast shadows. Those that shine down from above should. */
  shadows?: boolean
}

/** Lamps that cast shadows at the same time: as many as a cascaded shadow map has layers. */
const CASTING = 4
const MAP = 1024
/** Degrees from the middle to the edge of a shadow map. Wider makes the shadows coarse. */
const WIDEST = 66
/** Metres. What is nearer to a lamp is part of it. */
const NEAR = 0.3
/** Metres of a square of the map, and the most lamps it knows. */
const CELL = 12, PER_CELL = 12
const WIDTH = 1024
const HEADER = 2, TEXELS = 3
/** Dynamic part: a matrix for each shadow, then which lamps they belong to, how strong they are, and the power. */
const NOW = CASTING * 4 + 3

const reachOf = (l: Lamp) => l.range

/** Everything that does not change, as one row of texels: header, the lamps of each square, the lamps. */
export function packLamps(lamps: readonly Lamp[]): { data: Float32Array<ArrayBuffer>; height: number } {
  const x0 = Math.min(...lamps.map(l => l.x - reachOf(l))), z0 = Math.min(...lamps.map(l => l.z - reachOf(l)))
  const wide = Math.max(...lamps.map(l => l.x + reachOf(l))) - x0, deep = Math.max(...lamps.map(l => l.z + reachOf(l))) - z0
  // A country full of lamps gets larger squares rather than a huge texture.
  const cell = Math.max(CELL, Math.sqrt((wide * deep) / 60000)), columns = Math.ceil(wide / cell), rows = Math.ceil(deep / cell)
  const per = PER_CELL / 4, first = HEADER + columns * rows * per, height = Math.ceil((first + lamps.length * TEXELS) / WIDTH), data = new Float32Array(WIDTH * height * 4)
  data.set([x0, z0, 1 / cell, columns, rows, first, 0, 0])
  const cells: { lamp: number; far: number }[][] = Array.from({ length: columns * rows }, () => [])
  lamps.forEach((l, i) => {
    const r = reachOf(l)
    for (let row = Math.floor((l.z - r - z0) / cell); row <= Math.floor((l.z + r - z0) / cell); row++) for (let column = Math.floor((l.x - r - x0) / cell); column <= Math.floor((l.x + r - x0) / cell); column++) {
      const left = x0 + column * cell, low = z0 + row * cell, far = Math.hypot(Math.max(left - l.x, 0, l.x - left - cell), Math.max(low - l.z, 0, l.z - low - cell))
      if (far < r) cells[row * columns + column]?.push({ lamp: i, far: far / r })
    }
    const way = new Vector3(...(l.way ?? [0, -1, 0])).normalize()
    data.set([l.x, l.y, l.z, r, ...l.color, l.spread ?? 0, way.x, way.y, way.z, Math.cos(((l.angle ?? 65) * Math.PI) / 180)], (first + i * TEXELS) * 4)
  })
  cells.forEach((list, k) => {
    list.sort((a, b) => a.far - b.far)
    for (let i = 0; i < PER_CELL; i++) data[(HEADER + k * per) * 4 + i] = list[i]?.lamp ?? -1
  })
  return { data, height }
}

/** The lamps nearest to a place, and how strong their shadows are: the last one fades out before another takes its turn. */
export function chooseCasters(lamps: readonly Lamp[], x: number, y: number, z: number, count = CASTING): { lamp: number; strength: number; far: number }[] {
  const best: { lamp: number; far: number }[] = []
  lamps.forEach((l, lamp) => {
    if (!l.shadows) return
    const far = Math.hypot(l.x - x, (l.y - y) * 1.5, l.z - z)
    if (best.length > count && far >= best[count]!.far) return
    let at = best.length
    while (at > 0 && best[at - 1]!.far > far) at--
    best.splice(at, 0, { lamp, far })
    if (best.length > count + 1) best.pop()
  })
  const limit = Math.min(70, best[count]?.far ?? Infinity)
  return best.slice(0, count).filter(b => b.far < limit).map(b => ({ ...b, strength: Math.min(1, (limit - b.far) / 5) }))
}

interface CascadeInternals {
  _computeMatrices(): void; _computeShadowCastersBoundingInfo(): void
  _viewMatrices: Matrix[]; _projectionMatrices: Matrix[]; _transformMatrices: Matrix[]; _transformMatricesAsArray: Float32Array
}
interface MapInternals { _renderToTarget(face: number, postProcess: boolean, dump: boolean, layer?: number, pass?: number): void }
interface Slot { lamp: number; strength: number; far: number; drawn: number; draw: boolean }

const fields = new WeakMap<Scene, LampField>()

export class LampField {
  /** 0 = off, as by day; 1 = lit. */
  power = 0
  private lamps: readonly Lamp[] = []
  private data: RawTexture | null = null
  private pixels = new Float32Array(0)
  private readonly nowPixels = new Float32Array(NOW * 4)
  private now: RawTexture | null = null
  private generator: CascadedShadowGenerator | null = null
  private readonly slots: Slot[] = Array.from({ length: CASTING }, () => ({ lamp: -1, strength: 0, far: 0, drawn: -1, draw: false }))
  private frame = 0

  constructor(private readonly scene: Scene, private readonly shadows: ShadowController, private readonly gpu: boolean) {
    fields.set(scene, this)
    register()
  }
  get count(): number { return this.lamps.length }
  /** Takes the place of all lamps that were there. */
  place(lamps: readonly Lamp[]): void {
    this.data?.dispose(); this.data = null
    this.lamps = [...lamps]
    for (const s of this.slots) s.lamp = -1
    if (this.gpu && lamps.length) {
      const { data, height } = packLamps(lamps)
      const texture = (pixels: Float32Array, width: number, rows: number) => new RawTexture(pixels, width, rows, Constants.TEXTUREFORMAT_RGBA, this.scene, false, false, Texture.NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_FLOAT)
      this.pixels = data
      this.data = texture(data, WIDTH, height)
      this.now ??= texture(this.nowPixels, NOW, 1)
      this.generator ??= this.createGenerator()
    }
    this.scene.markAllMaterialsAsDirty(Constants.MATERIAL_AllDirtyFlag)
  }
  /** Puts out one lamp, for instance one that a car has run over. */
  put(out: number): void {
    const l = this.lamps[out]
    if (!l) return
    this.lamps = this.lamps.map((o, i) => (i === out ? { ...o, color: [0, 0, 0], shadows: false } : o))
    if (!this.data) return
    this.pixels.fill(0, (this.pixels[5]! + out * TEXELS + 1) * 4, (this.pixels[5]! + out * TEXELS + 1) * 4 + 3)
    this.data.update(this.pixels)
  }

  /** Once per frame, before anything is drawn. */
  update(): void {
    const { generator, now } = this
    if (!now || !generator || !this.lamps.length) return
    const map = generator.getShadowMap()!, custom = this.scene.customRenderTargets, at = custom.indexOf(map), eye = this.scene.activeCamera
    const lit = this.power > 0.01 && !!eye
    if (lit !== at >= 0) { if (lit) custom.push(map); else custom.splice(at, 1) }
    this.nowPixels[(NOW - 1) * 4] = lit ? this.power : 0
    if (lit) this.assign(eye!.globalPosition.add(eye!.getForwardRay(1).direction.scale(7)))
    now.update(this.nowPixels)
  }
  /** Lamps keep their layer as long as they cast. The nearest is drawn in every frame, the others take turns. */
  private assign(from: Vector3): void {
    const chosen = chooseCasters(this.lamps, from.x, from.y, from.z)
    this.frame++
    for (const s of this.slots) if (!chosen.some(c => c.lamp === s.lamp)) { s.lamp = -1; s.strength = 0; s.drawn = -1 }
    for (const c of chosen) Object.assign(this.slots.find(s => s.lamp === c.lamp) ?? this.slots.find(s => s.lamp < 0)!, c)
    const near = chosen[0]?.lamp
    let oldest: Slot | null = null
    for (const s of this.slots) {
      s.draw = s.lamp >= 0 && (s.drawn < 0 || s.lamp === near)
      if (s.lamp >= 0 && !s.draw && (!oldest || s.drawn < oldest.drawn)) oldest = s
    }
    if (oldest) oldest.draw = true
    // Before the surfaces get to know them, not first when the maps are drawn.
    ;(this.generator as unknown as CascadeInternals)._computeMatrices()
    this.slots.forEach((s, k) => { this.nowPixels[CASTING * 16 + k] = s.lamp; this.nowPixels[CASTING * 16 + 4 + k] = s.strength })
  }
  private createGenerator(): CascadedShadowGenerator | null {
    if (!CascadedShadowGenerator.IsSupported) return null
    // Not part of the scene, whose materials would count it as one more light.
    const light = new DirectionalLight('lamp shadows', Vector3.Down(), this.scene, true), g = new CascadedShadowGenerator(MAP, light), c = g as unknown as CascadeInternals
    g.numCascades = CASTING
    g.filter = ShadowGenerator.FILTER_PCF
    // Clamping would press what is behind a lamp onto its glass.
    g.depthClamp = false
    g.bias = 0; g.normalBias = 0
    c._computeShadowCastersBoundingInfo = () => {}
    c._computeMatrices = () => this.slots.forEach((s, k) => {
      const l = this.lamps[s.lamp]
      if (!l || !s.draw) return
      const at = new Vector3(l.x, l.y, l.z), way = new Vector3(...(l.way ?? [0, -1, 0])).normalize()
      Matrix.LookAtLHToRef(at, at.add(way), Math.abs(way.y) > 0.9 ? Vector3.Forward() : Vector3.Up(), c._viewMatrices[k]!)
      Matrix.PerspectiveFovLHToRef((WIDEST * 2 * Math.PI) / 180, 1, NEAR, l.range, c._projectionMatrices[k]!, true, this.scene.getEngine().isNDCHalfZRange)
      c._viewMatrices[k]!.multiplyToRef(c._projectionMatrices[k]!, c._transformMatrices[k]!)
      c._transformMatrices[k]!.copyToArray(c._transformMatricesAsArray, k * 16)
      c._transformMatrices[k]!.copyToArray(this.nowPixels, k * 16)
    })
    const map = g.getShadowMap()!, visible: AbstractMesh[] = [], inner = map as unknown as MapInternals, render = inner._renderToTarget.bind(map)
    map.getCustomRenderList = (layer, list, length) => {
      visible.length = 0
      const l = this.lamps[this.slots[layer]!.lamp]
      if (!list || !l) return visible
      for (let i = 0; i < length; i++) {
        const mesh = list[i]!
        if (mesh.isDisposed()) continue
        const { centerWorld: p, radiusWorld: r } = mesh.getBoundingInfo().boundingSphere
        if ((p.x - l.x) ** 2 + (p.y - l.y) ** 2 + (p.z - l.z) ** 2 < (l.range + r) ** 2) visible.push(mesh)
      }
      return visible
    }
    inner._renderToTarget = (face, postProcess, dump, layer = 0, ...rest) => {
      const s = this.slots[layer]
      if (!s?.draw) return
      s.drawn = this.frame
      render(face, postProcess, dump, layer, ...rest)
    }
    this.shadows.follow(g)
    return g
  }
  /** For the plugin. */
  get ready(): boolean { return !!this.data && !!this.generator }
  bind(subMesh: SubMesh): void {
    const { effect } = subMesh
    if (!effect || !this.data || !this.now || !this.generator) return
    effect.setTexture('lampData', this.data)
    effect.setTexture('lampNow', this.now)
    effect.setDepthStencilTexture('lampShadow', this.generator.getShadowMap())
  }
  dispose(): void {
    fields.delete(this.scene)
    const { generator } = this
    if (generator) { this.shadows.unfollow(generator); const at = this.scene.customRenderTargets.indexOf(generator.getShadowMap()!); if (at >= 0) this.scene.customRenderTargets.splice(at, 1); const light = generator.getLight(); generator.dispose(); light.dispose() }
    this.data?.dispose(); this.now?.dispose()
    this.generator = this.data = this.now = null
  }
}

const DEFINITIONS = `
#ifdef STUDIOLAMPS
uniform highp sampler2D lampData;
uniform highp sampler2D lampNow;
uniform highp sampler2DArrayShadow lampShadow;
vec4 lampTexel(int i) { return texelFetch(lampData, ivec2(i % ${WIDTH}, i / ${WIDTH}), 0); }
float lampShade(int id, vec3 p, vec3 n, vec3 l, float far) {
  vec4 ids = texelFetch(lampNow, ivec2(${CASTING * 4}, 0), 0), strengths = texelFetch(lampNow, ivec2(${CASTING * 4 + 1}, 0), 0);
  for (int k = 0; k < ${CASTING}; k++) {
    if (int(ids[k]) != id) continue;
    // Off the surface, by more where a texel of the map covers more of it.
    vec3 q = p + n * (0.012 + 0.006 * far) + l * 0.02;
    mat4 m = mat4(texelFetch(lampNow, ivec2(k * 4, 0), 0), texelFetch(lampNow, ivec2(k * 4 + 1, 0), 0), texelFetch(lampNow, ivec2(k * 4 + 2, 0), 0), texelFetch(lampNow, ivec2(k * 4 + 3, 0), 0));
    vec4 c = m * vec4(q, 1.0);
    vec3 u = c.xyz / c.w * 0.5 + 0.5;
    if (c.w <= 0.0 || u.x <= 0.0 || u.y <= 0.0 || u.x >= 1.0 || u.y >= 1.0) return 1.0;
    // A disc of samples, turned differently in every pixel, softens the edge as the size of the lamp does.
    float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853, sum = 0.0;
    for (int i = 0; i < 10; i++) {
      float r = sqrt((float(i) + 0.5) / 10.0) * ${(2.6 / MAP).toFixed(6)}, a = float(i) * 2.399963 + turn;
      sum += texture(lampShadow, vec4(u.xy + vec2(cos(a), sin(a)) * r, float(k), min(u.z, 0.99999)));
    }
    return mix(1.0, sum / 10.0, strengths[k]);
  }
  return 1.0;
}
vec3 lampLight(vec3 p, vec3 n, vec3 v, vec3 albedo, float rough, vec3 f0, vec3 f90) {
  float power = texelFetch(lampNow, ivec2(${NOW - 1}, 0), 0).x;
  if (power <= 0.0) return vec3(0.0);
  vec4 head = lampTexel(0), more = lampTexel(1);
  vec2 cell = floor((p.xz - head.xy) * head.z);
  if (cell.x < 0.0 || cell.y < 0.0 || cell.x >= head.w || cell.y >= more.x) return vec3(0.0);
  int at = ${HEADER} + (int(cell.y) * int(head.w) + int(cell.x)) * ${PER_CELL / 4}, first = int(more.y);
  float a = max(rough * rough, 0.02), a2 = a * a, nv = max(dot(n, v), 0.02);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${PER_CELL}; i++) {
    int id = int(lampTexel(at + i / 4)[i % 4]);
    if (id < 0) break;
    vec4 place = lampTexel(first + id * ${TEXELS});
    vec3 d = place.xyz - p;
    float d2 = dot(d, d), share = d2 / (place.w * place.w);
    if (share >= 1.0) continue;
    vec4 color = lampTexel(first + id * ${TEXELS} + 1), way = lampTexel(first + id * ${TEXELS} + 2);
    float far = sqrt(d2);
    vec3 l = d / far;
    float window = 1.0 - share * share, fall = window * window / (d2 + 0.6), cone = dot(-l, way.xyz);
    // What the lit ground sends back up to the walls and into the shade.
    sum += albedo * color.rgb * fall * (0.022 + 0.03 * max(-n.y, 0.0) + 0.012 * (1.0 - abs(n.y)));
    float nl = dot(n, l);
    if (nl <= 0.0 || cone <= way.w) continue;
    float light = fall * nl * smoothstep(way.w, mix(way.w, 1.0, 0.55), cone);
    light *= mix(1.0, 1.0 / (cone * cone + 0.12), color.w);
    if (light <= 0.0002) continue;
    light *= lampShade(id, p, n, l, far);
    vec3 h = normalize(l + v);
    float nh = max(dot(n, h), 0.0), e = nh * nh * (a2 - 1.0) + 1.0, mirror = a2 / (e * e) * 0.25 / mix(2.0 * nl * nv, nl + nv, a) * 2.0;
    vec3 fresnel = f0 + (f90 - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
    sum += color.rgb * light * (albedo + fresnel * min(mirror, 24.0) * 0.32);
  }
  return sum * power;
}
#endif
`
const ADD = `
#if defined(STUDIOLAMPS) && !defined(UNLIT) && defined(NORMAL)
{
  vec3 lampAlbedo = surfaceAlbedo;
#ifdef METALLICWORKFLOW
  lampAlbedo *= 1.0 - reflectivityOut.metallic;
#endif
  finalDiffuse += lampLight(vPositionW, normalW, viewDirectionW, lampAlbedo, roughness, reflectivityOut.colorReflectanceF0, reflectivityOut.colorReflectanceF90) * aoOut.ambientOcclusionColor;
}
#endif
`
class LampPlugin extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, LAMPS, 240, { STUDIOLAMPS: false }, false, false)
    this.doNotSerialize = true
    // Has to be known before it is switched on.
    this.registerForExtraEvents = true
    this._pluginManager._addPlugin(this)
    this._enable(true)
  }
  private get field(): LampField | undefined { return fields.get(this._material.getScene()) }
  override getClassName(): string { return 'StudioLampPlugin' }
  override prepareDefines(defines: MaterialDefines): void { defines['STUDIOLAMPS'] = this.field?.ready ?? false }
  override getSamplers(samplers: string[]): void { samplers.push('lampData', 'lampNow', 'lampShadow') }
  override getCustomCode(stage: string): Record<string, string> | null {
    return stage === 'fragment' ? { CUSTOM_FRAGMENT_DEFINITIONS: DEFINITIONS, CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: ADD } : null
  }
  override hardBindForSubMesh(_buffer: UniformBuffer, _scene: Scene, _engine: Engine, subMesh: SubMesh): void { this.field?.bind(subMesh) }
}
/** Name of the plugin that every PBR material has. */
export const LAMPS = 'StudioLamps'
let registered = false
function register(): void {
  if (registered) return
  registered = true
  RegisterMaterialPlugin(LAMPS, material => (material instanceof PBRBaseMaterial ? new LampPlugin(material) : null))
}
