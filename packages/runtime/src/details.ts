import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine'
import { Constants } from '@babylonjs/core/Engines/constants'
import type { MaterialDefines } from '@babylonjs/core/Materials/materialDefines'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import { RawTexture2DArray } from '@babylonjs/core/Materials/Textures/rawTexture2DArray'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import type { Material } from '@babylonjs/core/Materials/material'
import type { Scene } from '@babylonjs/core/scene'
import type { AssetSource } from './assets'
import type { LogFn } from './log'

/** Scans of one surface: colour; normal x and y with roughness in blue; ambient occlusion, displacement and metal. */
export interface DetailMaps { color: string; normal: string; depth: string }
/** How a material of a model wears one of them. */
export interface Detail {
  /** Name of the surface. */
  surface: string
  /** Metres one picture covers. */
  size: number
  /** 0 to 1: how much of its relief, roughness and shades is seen. */
  strength: number
  /** Metres between the lowest and the highest point of its relief. */
  depth?: number
  /** 0 to 1: how far its colour takes the place of the material's own. */
  color?: number
}
/** Chooses the surface for a material of a model file; null leaves it as it is. */
export type DetailRule = (material: PBRMaterial, model: string) => Detail | null

export const DETAIL_PLUGIN = 'StudioDetail'
const SIZE = 512
/** Metres up to which the relief is drawn. */
const FAR = 38

const VERTEX_DEFINITIONS = 'varying vec3 vDetailP; varying vec3 vDetailN;'
const VERTEX = `vDetailP = positionUpdated;
#ifdef NORMAL
vDetailN = normalUpdated;
#else
vDetailN = vec3(0.0, 1.0, 0.0);
#endif`
const FRAGMENT_DEFINITIONS = /* glsl */`varying vec3 vDetailP; varying vec3 vDetailN;
uniform highp sampler2DArray detailRelief; uniform highp sampler2DArray detailLook; uniform highp sampler2DArray detailSheen;
float detailRough = 1.0; float detailOpen = 1.0; float detailMetal = 1.0;`
/**
 * The model's own coordinates carry the picture, seen from the side the surface faces most, so models need no texture coordinates
 * and nothing swims when they move. Everything else is worked out from how these and the place in the world change from pixel to pixel.
 */
const FRAGMENT = /* glsl */`{
float detailAway = length(vEyePosition.xyz - vPositionW), detailSeen = detailInfo.z * (1.0 - smoothstep(${(FAR * 0.55).toFixed(1)}, ${FAR.toFixed(1)}, detailAway));
vec3 dPx = dFdx(vDetailP), dPy = dFdy(vDetailP), dWx = dFdx(vPositionW), dWy = dFdy(vPositionW);
if (detailSeen > 0.004) {
  vec3 q = vDetailP, face = abs(normalize(vDetailN));
  // One step along the view into the relief.
  float xx = dot(dWx, dWx), yy = dot(dWy, dWy), xy = dot(dWx, dWy), whole = xx * yy - xy * xy, facing = max(dot(viewDirectionW, normalW), 0.25);
  vec3 slant = vec3(0.0);
  if (whole > 1e-16 && detailAway < 9.0) {
    float vx = dot(viewDirectionW, dWx), vy = dot(viewDirectionW, dWy);
    slant = (dPx * ((vx * yy - vy * xy) / whole) + dPy * ((vy * xx - vx * xy) / whole)) / facing;
  }
  int side = face.x > face.y && face.x > face.z ? 0 : face.y > face.z ? 1 : 2;
  vec2 at = side == 0 ? q.zy : side == 1 ? q.xz : q.xy, gx = side == 0 ? dPx.zy : side == 1 ? dPx.xz : dPx.xy, gy = side == 0 ? dPy.zy : side == 1 ? dPy.xz : dPy.xy, lean = side == 0 ? slant.zy : side == 1 ? slant.xz : slant.xy;
  float per = 1.0 / detailInfo.y; at *= per; gx *= per; gy *= per; lean *= per;
  if (detailAway < 9.0) at -= lean * (1.0 - textureGrad(detailLook, vec3(at, detailInfo.x), gx, gy).a) * detailMore.x * (1.0 - detailAway / 9.0);
  vec4 relief = textureGrad(detailRelief, vec3(at, detailInfo.x), gx, gy), look = textureGrad(detailLook, vec3(at, detailInfo.x), gx, gy);
  vec2 slope = (relief.xy * 2.0 - 1.0) * detailSeen;
  // The slope along the two axes of the picture becomes one along the pixels, and that a turn of the normal.
  float hx = dot(slope, gx) * detailInfo.y, hy = dot(slope, gy) * detailInfo.y;
  vec3 r1 = cross(dWy, normalW), r2 = cross(normalW, dWx); float turn = dot(dWx, r1);
  vec3 bent = abs(turn) * normalW + sign(turn) * (hx * r1 + hy * r2);
  if (abs(turn) > 1e-14) normalW = normalize(bent);
  detailRough = mix(1.0, 0.55 + 0.75 * relief.z, detailSeen); detailOpen = mix(1.0, relief.w, detailSeen);
  if (detailMore.w > 0.5) detailMetal = mix(1.0, textureGrad(detailSheen, vec3(at, detailInfo.x), gx, gy).r, detailSeen);
  float shade = dot(look.rgb, vec3(0.3, 0.59, 0.11)) / max(detailMore.z, 0.02);
  surfaceAlbedo *= mix(1.0, clamp(shade, 0.35, 1.8), detailSeen * 0.6);
  surfaceAlbedo = mix(surfaceAlbedo, look.rgb * look.rgb, detailMore.y * detailSeen);
}
}`
const AFTER = `finalAmbient *= detailOpen; finalDiffuse *= mix(1.0, detailOpen, 0.45);
#ifdef REFLECTION
finalIrradiance *= detailOpen; finalRadianceScaled *= detailOpen;
#endif`

class DetailPlugin extends MaterialPluginBase {
  constructor(material: PBRMaterial, private readonly library: DetailLibrary, readonly detail: Detail, private readonly index: number) {
    super(material, DETAIL_PLUGIN, 210, { STUDIO_DETAIL: false }, true, true)
    this.doNotSerialize = true
  }
  get key(): string { const d = this.detail; return `${this.index}/${d.size}/${d.strength}/${d.depth ?? 0}/${d.color ?? 0}` }
  override getClassName(): string { return 'StudioDetailPlugin' }
  override prepareDefines(defines: MaterialDefines): void { defines.STUDIO_DETAIL = true }
  override getSamplers(samplers: string[]): void { samplers.push('detailRelief', 'detailLook', 'detailSheen') }
  override getUniforms() { return { ubo: [{ name: 'detailInfo', size: 4, type: 'vec4' }, { name: 'detailMore', size: 4, type: 'vec4' }], fragment: 'uniform vec4 detailInfo; uniform vec4 detailMore;' } }
  override bindForSubMesh(buffer: UniformBuffer, _scene: Scene, _engine: AbstractEngine): void {
    const d = this.detail
    buffer.updateFloat4('detailInfo', this.index, d.size, this.library.ready ? d.strength : 0, 0)
    buffer.updateFloat4('detailMore', d.depth ?? 0.01, d.color ?? 0, this.library.brightness[this.index] ?? 0.5, this.library.metal[this.index] ? 1 : 0)
    buffer.setTexture('detailRelief', this.library.relief)
    buffer.setTexture('detailLook', this.library.look)
    buffer.setTexture('detailSheen', this.library.sheen)
  }
  override getCustomCode(stage: string): Record<string, string> | null {
    return stage === 'vertex' ? { CUSTOM_VERTEX_DEFINITIONS: VERTEX_DEFINITIONS, CUSTOM_VERTEX_UPDATE_POSITION: VERTEX }
      : stage === 'fragment' ? { CUSTOM_FRAGMENT_DEFINITIONS: FRAGMENT_DEFINITIONS, CUSTOM_FRAGMENT_BEFORE_LIGHTS: FRAGMENT, CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: 'metallicRoughness.r *= detailMetal; metallicRoughness.g = clamp(metallicRoughness.g * detailRough, 0.0, 1.0);', CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: AFTER } : null
  }
  override hasTexture(texture: BaseTexture): boolean { return texture === this.library.relief || texture === this.library.look || texture === this.library.sheen }
}

/** What a material wears, as text that is equal for equal ones; empty when it wears nothing. */
export const detailKey = (m: Material): string => ((m.pluginManager as unknown as { _plugins: object[] } | null)?._plugins.find((p): p is DetailPlugin => p instanceof DetailPlugin))?.key ?? ''
/** Lets a copy wear the same as its original. */
export function copyDetail(from: Material, to: Material): void {
  const plugin = (from.pluginManager as unknown as { _plugins: object[] } | null)?._plugins.find((p): p is DetailPlugin => p instanceof DetailPlugin)
  if (plugin && to instanceof PBRMaterial && !detailKey(to)) wear(to, () => new DetailPlugin(to, plugin['library'], plugin.detail, plugin['index']))
}
function wear(material: PBRMaterial, attach: () => void): void {
  attach()
  const clone = material.clone.bind(material)
  material.clone = (...args) => { const copy = clone(...args); if (copy) copyDetail(material, copy); return copy }
}

/** The surfaces that materials of models can wear. All of them lie in three textures, so that things with different ones can still be drawn at once. */
export class DetailLibrary {
  relief: RawTexture2DArray
  look: RawTexture2DArray
  sheen: RawTexture2DArray
  ready = false
  /** Mean brightness of each picture. */
  brightness: number[] = []
  /** Which of them are metal at least in places. */
  metal: boolean[] = []
  private names: string[] = []
  private rule: DetailRule | null = null
  private disposed = false
  private readonly waiting: { materials: readonly Material[]; model: string }[] = []
  constructor(private readonly scene: Scene, private readonly assets: AssetSource, private readonly log: LogFn) { this.relief = this.look = this.sheen = null as unknown as RawTexture2DArray }

  /** Dresses all models, those that are there and those that come later. */
  async use(maps: Record<string, DetailMaps>, rule: DetailRule): Promise<void> {
    if (!(this.scene.getEngine() as { _gl?: unknown })._gl) return
    this.names = Object.keys(maps)
    this.rule = rule
    for (const t of [this.relief, this.look, this.sheen]) t?.dispose()
    this.sheen = this.create(new Uint8Array([255]), 1, 1, Constants.TEXTUREFORMAT_R)
    this.relief = this.create(new Uint8Array([128, 128, 255, 255]), 1, 1)
    this.look = this.create(new Uint8Array([128, 128, 128, 255]), 1, 1)
    for (const { materials, model } of this.waiting) this.dress(materials, model)
    try {
      const layer = SIZE * SIZE * 4, relief = new Uint8Array(layer * this.names.length), look = new Uint8Array(layer * this.names.length), sheen = new Uint8Array(layer / 4 * this.names.length)
      this.brightness = await Promise.all(Object.values(maps).map(async (m, k) => {
        const [c, n, d] = await Promise.all([m.color, m.normal, m.depth].map(p => this.pixels(p)))
        let sum = 0, metal = 0
        for (let i = 0, o = k * layer; i < layer; i += 4, o += 4) {
          relief[o] = n![i]!; relief[o + 1] = 255 - n![i + 1]!; relief[o + 2] = n![i + 2]!; relief[o + 3] = d![i]!
          look[o] = c![i]!; look[o + 1] = c![i + 1]!; look[o + 2] = c![i + 2]!; look[o + 3] = d![i + 1]!
          metal += sheen[o / 4] = d![i + 2]!
          sum += c![i]! * 0.3 + c![i + 1]! * 0.59 + c![i + 2]! * 0.11
        }
        this.metal[k] = metal / (layer / 4) > 6
        return sum / (layer / 4) / 255
      }))
      if (this.disposed) return
      const before = [this.relief, this.look, this.sheen]
      this.relief = this.create(relief, SIZE, this.names.length); this.look = this.create(look, SIZE, this.names.length); this.sheen = this.create(sheen, SIZE, this.names.length, Constants.TEXTUREFORMAT_R)
      this.ready = true
      for (const t of before) t.dispose()
    } catch (e) { this.log('error', `Surface details: ${(e as Error).message}`) }
  }
  private create(data: Uint8Array, size: number, layers: number, format: number = Constants.TEXTUREFORMAT_RGBA): RawTexture2DArray {
    const t = new RawTexture2DArray(data, size, size, layers, format, this.scene, size > 1, false, size > 1 ? Constants.TEXTURE_TRILINEAR_SAMPLINGMODE : Constants.TEXTURE_NEAREST_SAMPLINGMODE)
    t.wrapU = t.wrapV = Constants.TEXTURE_WRAP_ADDRESSMODE
    t.anisotropicFilteringLevel = 4
    return t
  }
  private async pixels(path: string): Promise<Uint8ClampedArray> {
    const image = await createImageBitmap(await (await this.assets.fetch(path)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none', resizeWidth: SIZE, resizeHeight: SIZE })
    const canvas = new OffscreenCanvas(SIZE, SIZE), g = canvas.getContext('2d', { willReadFrequently: true })!
    g.drawImage(image, 0, 0)
    image.close()
    return g.getImageData(0, 0, SIZE, SIZE).data
  }
  /** Called for every model that arrives. */
  dress(materials: readonly Material[], model: string): void {
    if (!this.rule) { this.waiting.push({ materials, model }); return }
    for (const m of materials) {
      if (!(m instanceof PBRMaterial) || m.unlit || detailKey(m)) continue
      const detail = this.rule(m, model), index = detail ? this.names.indexOf(detail.surface) : -1
      if (detail && index < 0) this.log('warn', `There is no surface called ${detail.surface}`)
      if (detail && index >= 0) wear(m, () => new DetailPlugin(m, this, detail, index))
    }
  }
  dispose(): void { this.disposed = true; for (const t of [this.relief, this.look, this.sheen]) t?.dispose() }
}
