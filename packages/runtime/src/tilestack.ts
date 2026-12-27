/**
 * The tiling stackable material: one PBR texture set as the ground and up to three more over it, each with its own size, offset,
 * opacity and patches. Laid out in metres of the world, so that a long street or a meadow never looks like the same tile again.
 */
import { Constants } from '@babylonjs/core/Engines/constants'
import '@babylonjs/core/Engines/Extensions/engine.rawTexture'
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine'
import type { MaterialDefines } from '@babylonjs/core/Materials/materialDefines'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import { RawTexture2DArray } from '@babylonjs/core/Materials/Textures/rawTexture2DArray'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import type { Scene } from '@babylonjs/core/scene'
import type { SubMesh } from '@babylonjs/core/Meshes/subMesh'
import type { AssetSource } from './assets'
import { completeLayer, MAX_LAYERS } from './defaults'
import type { MaterialLayer } from './types'

/** Every map is brought to this size. */
const SIZE = 1024
const MAPS = ['albedo', 'normal', 'roughness', 'metallic', 'height'] as const

/** Changes when the pictures have to be loaded again; everything else is only a number for the shader. */
export const stackKey = (layers: readonly Partial<MaterialLayer>[]): string => JSON.stringify(layers.slice(0, MAX_LAYERS).map(l => MAPS.map(m => l[m] ?? '')))

export interface StackTextures { color: RawTexture2DArray; data: RawTexture2DArray }

/**
 * Packs the maps of all layers into two texture arrays, colour with height and normal with roughness and metallic. So the whole
 * stack needs two samplers, however many layers there are. A missing map counts as flat, rough, not metallic.
 */
export async function packStack(layers: readonly Partial<MaterialLayer>[], assets: AssetSource, scene: Scene, warn: (path: string, message: string) => void): Promise<StackTextures | null> {
  if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') return null
  const used = layers.slice(0, MAX_LAYERS), count = Math.max(1, used.length)
  const color = new Uint8Array(SIZE * SIZE * 4 * count), data = new Uint8Array(SIZE * SIZE * 4 * count)
  const canvas = new OffscreenCanvas(SIZE, SIZE), context = canvas.getContext('2d', { willReadFrequently: true })!
  const read = async (path: string | undefined): Promise<Uint8ClampedArray | null> => {
    if (!path) return null
    try {
      const response = await fetch(assets.url(path))
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const picture = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
      context.clearRect(0, 0, SIZE, SIZE)
      context.drawImage(picture, 0, 0, SIZE, SIZE)
      picture.close()
      return context.getImageData(0, 0, SIZE, SIZE).data
    } catch (e) { warn(path, (e as Error).message); return null }
  }
  for (const [n, layer] of used.entries()) {
    // One after the other: they share the canvas.
    const albedo = await read(layer.albedo), normal = await read(layer.normal), rough = await read(layer.roughness), metal = await read(layer.metallic), height = await read(layer.height)
    const base = n * SIZE * SIZE * 4
    for (let i = 0; i < SIZE * SIZE * 4; i += 4) {
      color[base + i] = albedo?.[i] ?? 255; color[base + i + 1] = albedo?.[i + 1] ?? 255; color[base + i + 2] = albedo?.[i + 2] ?? 255
      color[base + i + 3] = height?.[i] ?? 128
      data[base + i] = normal?.[i] ?? 128; data[base + i + 1] = normal?.[i + 1] ?? 128
      data[base + i + 2] = rough?.[i] ?? 255; data[base + i + 3] = metal?.[i] ?? 0
    }
  }
  if (scene.isDisposed) return null
  const make = (pixels: Uint8Array) => {
    const texture = new RawTexture2DArray(pixels, SIZE, SIZE, count, Constants.TEXTUREFORMAT_RGBA, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE)
    texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE
    texture.anisotropicFilteringLevel = 8
    return texture
  }
  return { color: make(color), data: make(data) }
}

const DEFINE = 'TILESTACK'
const NAMES = Array.from({ length: MAX_LAYERS }, (_, i) => ['A', 'B', 'C', 'D'].map(k => `ts${k}${i}`)).flat()

const DEFINITIONS = `
#if TILESTACK > 0
uniform highp sampler2DArray tsColor;
uniform highp sampler2DArray tsData;
// Read again where Babylon works out the reflectivity, which is another function.
float tsRough = 1.0, tsMetal = 0.0, tsSpecular = 1.0;
float tsHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float tsNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tsHash(i), tsHash(i + vec2(1.0, 0.0)), f.x), mix(tsHash(i + vec2(0.0, 1.0)), tsHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// About 0 to 1, with ragged edges.
float tsPatch(vec2 p) { return clamp((tsNoise(p) * 0.6 + tsNoise(p * 2.7 + 17.3) * 0.28 + tsNoise(p * 7.1 + 5.1) * 0.12 - 0.5) * 2.2 + 0.5, 0.0, 1.0); }
// With \`untile\`, two copies of the picture that are pushed around by slow noise take turns, so that no repeat can be seen.
void tsFetch(float layer, vec2 uv, vec2 dx, vec2 dy, float untile, out vec4 c, out vec4 d) {
  if (untile < 0.5) { c = textureGrad(tsColor, vec3(uv, layer), dx, dy); d = textureGrad(tsData, vec3(uv, layer), dx, dy); return; }
  float k = tsNoise(uv * 0.53 + layer * 19.1) * 8.0, i = floor(k), f = k - i;
  vec2 a = uv + sin(vec2(3.0, 7.0) * i), b = uv + sin(vec2(3.0, 7.0) * (i + 1.0));
  vec4 ca = textureGrad(tsColor, vec3(a, layer), dx, dy), cb = textureGrad(tsColor, vec3(b, layer), dx, dy);
  float w = smoothstep(0.2, 0.8, f + (cb.a - ca.a) * 0.5);
  c = mix(ca, cb, w);
  d = mix(textureGrad(tsData, vec3(a, layer), dx, dy), textureGrad(tsData, vec3(b, layer), dx, dy), w);
}
// a: 1/size, rotation, offset. b: opacity, coverage, patch size, height blend. c: tint, untile. d: normal strength, roughness, relief, specular.
void tsLayer(float layer, vec4 a, vec4 b, vec4 c, vec4 d, vec2 at, vec2 atDx, vec2 atDy, vec2 eye, bool ground,
    inout vec3 color, inout float height, inout vec2 slope, inout float rough, inout float metal) {
  float mask = 1.0, seed = layer * 37.7;
  if (!ground && b.y < 0.999) {
    float threshold = mix(1.2, -0.2, b.y);
    // Speckled at the rim, so that no patch ends in a drawn line.
    float noise = tsPatch(at / b.z + seed) + (tsNoise(at * 9.0 + seed) - 0.5) * 0.18 + (tsNoise(at * 31.0) - 0.5) * 0.12;
    mask = smoothstep(threshold - 0.2, threshold + 0.2, noise);
  }
  if (!ground && mask * b.x <= 0.0) return;
  float s = sin(a.y), k = cos(a.y);
  mat2 turn = mat2(k, s, -s, k);
  vec2 uv = turn * (at - vec2(a.z, -a.w)) * a.x, dx = turn * atDx * a.x, dy = turn * atDy * a.x;
  vec4 texel, data;
  if (d.z > 0.0) {
    // Low places are seen a little further on than high ones.
    float h = textureGrad(tsColor, vec3(uv, layer), dx, dy).a;
    uv += turn * (vec2(eye.x, -eye.y) * (h - 0.5) * d.z) * a.x;
  }
  tsFetch(layer, uv, dx, dy, c.w, texel, data);
  vec2 n = data.xy * 2.0 - 1.0;
  n = transpose(turn) * vec2(n.x, -n.y);
  n = vec2(n.x, -n.y) * d.x;
  float w = 1.0;
  if (!ground) {
    // With height blending the layer settles in the low places of what is below, or stands out of it where it is higher.
    float fitted = smoothstep(-0.25, 0.25, mask * 2.0 - 1.0 + (texel.a - height) * 2.0) * smoothstep(0.0, 0.04, mask);
    w = mix(mask, fitted, b.w) * b.x;
  }
  color = mix(color, texel.rgb * c.rgb, w);
  height = mix(height, texel.a, w);
  slope = mix(slope, n, w);
  rough = mix(rough, data.z * d.y, w);
  metal = mix(metal, data.w, w);
  tsSpecular = mix(tsSpecular, d.w, w);
}
#endif
`

const layerCall = (i: number) => `tsLayer(${i}.0, tsA${i}, tsB${i}, tsC${i}, tsD${i}, tsAt, tsDx, tsDy, tsEye, ${i === 0}, tsAlbedo, tsHeight, tsSlope, tsRough, tsMetal);`
const BEFORE_LIGHTS = `
#if TILESTACK > 0
vec3 tsN = normalize(normalW), tsT = vec3(1.0, 0.0, 0.0), tsUp = vec3(0.0, 0.0, 1.0);
// Seen from above; walls from the side they face.
vec2 tsAt = vec2(vPositionW.x, -vPositionW.z);
if (abs(tsN.y) <= 0.5) {
  tsUp = vec3(0.0, 1.0, 0.0);
  if (abs(tsN.x) > abs(tsN.z)) { tsT = vec3(0.0, 0.0, 1.0); tsAt = vec2(vPositionW.z, -vPositionW.y); }
  else tsAt = vec2(vPositionW.x, -vPositionW.y);
}
vec2 tsDx = dFdx(tsAt), tsDy = dFdy(tsAt);
vec2 tsEye = vec2(dot(viewDirectionW, tsT), dot(viewDirectionW, tsUp)) / max(abs(dot(viewDirectionW, tsN)), 0.35);
vec3 tsAlbedo = vec3(0.0); float tsHeight = 0.5; vec2 tsSlope = vec2(0.0);
${layerCall(0)}
#if TILESTACK > 1
${layerCall(1)}
#endif
#if TILESTACK > 2
${layerCall(2)}
#endif
#if TILESTACK > 3
${layerCall(3)}
#endif
// Broad lighter and darker parts.
tsAlbedo *= 1.0 + (tsPatch(vPositionW.xz / 17.0 + 3.7) - 0.5) * tsMacro.x;
surfaceAlbedo *= pow(max(tsAlbedo, vec3(0.0)), vec3(2.2));
normalW = normalize(tsN * sqrt(max(1.0 - dot(tsSlope, tsSlope), 0.04)) + tsT * tsSlope.x + tsUp * tsSlope.y);
#endif
`

/** Runs the stack inside Babylon's PBR material, whose metallic, roughness and colour stay in charge as factors. */
export class TileStackPlugin extends MaterialPluginBase {
  private layers: MaterialLayer[] = []
  private values: number[][] = []
  private macro = 0
  private textures: StackTextures | null = null

  constructor(material: PBRMaterial) {
    super(material, 'StudioTileStack', 210, { [DEFINE]: 0 }, false, false)
    this.doNotSerialize = true
    this._pluginManager._addPlugin(this)
    this._enable(true)
  }

  set(layers: readonly Partial<MaterialLayer>[], macro: number): void {
    const count = this.layers.length
    this.layers = layers.slice(0, MAX_LAYERS).map(completeLayer)
    this.macro = macro
    this.values = this.layers.flatMap(l => {
      const tint = Color3.FromHexString(/^#[0-9a-f]{6}$/i.test(l.tint) ? l.tint : '#ffffff')
      return [
        [1 / Math.max(0.05, l.size), l.rotation * Math.PI / 180, l.offsetX, l.offsetZ], [l.opacity, l.coverage, Math.max(0.05, l.patchSize), l.heightBlend],
        [tint.r, tint.g, tint.b, l.untile ? 1 : 0], [l.normalStrength, l.roughnessScale, l.relief, l.specular],
      ]
    })
    if (count !== this.layers.length) this.markAllDefinesAsDirty()
  }
  /** Takes them over and throws away the ones before. */
  setTextures(textures: StackTextures | null): void {
    if (textures === this.textures) return
    this.textures?.color.dispose(); this.textures?.data.dispose()
    this.textures = textures
    this.markAllDefinesAsDirty()
  }

  override getClassName(): string { return 'StudioTileStackPlugin' }
  override getCustomCode(stage: string): Record<string, string> | null {
    return stage !== 'fragment' ? null : {
      CUSTOM_FRAGMENT_DEFINITIONS: DEFINITIONS,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: BEFORE_LIGHTS,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `#if TILESTACK > 0
metallicRoughness = vec2(max(tsMetal, metallicRoughness.r), clamp(tsRough * metallicRoughness.g, 0.0, 1.0));
metallicReflectanceFactors.a *= tsSpecular;
#endif`,
    }
  }
  override getUniforms() {
    const names = [...NAMES, 'tsMacro']
    const plain = names.map(n => `uniform vec4 ${n};\n`).join('')
    return { ubo: names.map(name => ({ name, size: 4, type: 'vec4' })), fragment: plain }
  }
  override getSamplers(samplers: string[]): void { samplers.push('tsColor', 'tsData') }
  override prepareDefines(defines: MaterialDefines): void { defines[DEFINE] = this.textures ? this.layers.length : 0 }
  override isReadyForSubMesh(_defines: MaterialDefines, _scene: Scene, _engine: AbstractEngine, _subMesh: SubMesh): boolean {
    return !this.textures || (this.textures.color.isReady() && this.textures.data.isReady())
  }
  override bindForSubMesh(buffer: UniformBuffer): void {
    this.values.forEach((v, i) => buffer.updateFloat4(NAMES[i]!, v[0]!, v[1]!, v[2]!, v[3]!))
    buffer.updateFloat4('tsMacro', this.macro, 0, 0, 0)
    if (!this.textures) return
    buffer.setTexture('tsColor', this.textures.color)
    buffer.setTexture('tsData', this.textures.data)
  }
  override hasTexture(texture: BaseTexture): boolean { return texture === this.textures?.color || texture === this.textures?.data }
  override getActiveTextures(active: BaseTexture[]): void { if (this.textures) active.push(this.textures.color, this.textures.data) }
  override dispose(): void { this.textures?.color.dispose(); this.textures?.data.dispose(); this.textures = null }
}
