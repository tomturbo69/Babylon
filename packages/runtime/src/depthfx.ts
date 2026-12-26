import type { Camera } from '@babylonjs/core/Cameras/camera'
import { Constants } from '@babylonjs/core/Engines/constants'
import type { InternalTexture } from '@babylonjs/core/Materials/Textures/internalTexture'
import type { RenderTargetWrapper } from '@babylonjs/core/Engines/renderTargetWrapper'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { EffectRenderer, EffectWrapper } from '@babylonjs/core/Materials/effectRenderer'
import type { Effect } from '@babylonjs/core/Materials/effect'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { Observer } from '@babylonjs/core/Misc/observable'
import type { Scene } from '@babylonjs/core/scene'
import { AIR, AIR_BLUR, AIR_SAMPLERS, AIR_UNIFORMS, type AirSettings, bindAir, cascadesOf, createCloudNoise } from './air'

export interface DepthFxSettings {
  /** Fog that light falls through, and clouds, 0 to 1 each. */ fog: number; clouds: number
  /** Darkens creases and the places where things touch. */ occlusion: boolean
  /** Light that streams past the edges of things in front of the sun, 0 to 1. */ sunShafts: number
}

const HEAD = /* glsl */`
precision highp float;
uniform highp sampler2D depthMap;
// 1 / projection scale, near, far
uniform vec4 lens;
float distanceAt(float d) { return 2.0 * lens.z * lens.w / (lens.w + lens.z - (d * 2.0 - 1.0) * (lens.w - lens.z)); }
`
/** Half the resolution. Red = light that arrives, green = distance, blue = shafts. */
const GATHER = `${HEAD}
uniform vec2 full;
uniform vec3 sun;
uniform vec4 amount; // occlusion, radius in metres, shafts, projection scale in pixels
varying vec2 vUV;
vec3 placeAt(ivec2 at) {
  at = clamp(at, ivec2(0), ivec2(full) - 1);
  float z = distanceAt(texelFetch(depthMap, at, 0).r);
  return vec3(((vec2(at) + 0.5) / full * 2.0 - 1.0) * lens.xy * z, z);
}
void main(void) {
  ivec2 here = ivec2(gl_FragCoord.xy) * 2;
  float depth = texelFetch(depthMap, min(here, ivec2(full) - 1), 0).r;
  // Sixteen patterns side by side, which the blur puts together again.
  ivec2 cell = ivec2(gl_FragCoord.xy) & 3;
  float order = float((cell.x * 5 + cell.y * 11 + (cell.x ^ cell.y) * 3) & 15) / 16.0;
  vec3 p = placeAt(here);
  float light = 1.0;
  float size = amount.y * amount.w / p.z;
  if (amount.x > 0.0 && depth < 1.0 && size > 2.0) {
    vec3 a = placeAt(here - ivec2(1, 0)), b = placeAt(here + ivec2(1, 0)), c = placeAt(here - ivec2(0, 1)), d = placeAt(here + ivec2(0, 1));
    vec3 dx = abs(a.z - p.z) < abs(b.z - p.z) ? p - a : b - p, dy = abs(c.z - p.z) < abs(d.z - p.z) ? p - c : d - p;
    vec3 n = normalize(cross(dx, dy));
    if (dot(n, p) > 0.0) n = -n;
    // Close to the camera the radius would cover half the picture.
    float reach = min(size, full.y * 0.16), r2 = amount.y * reach / size, sum = 0.0;
    r2 *= r2;
    for (int i = 0; i < 14; i++) {
      float turn = float(i) * 2.39996 + order * 6.28318, far = sqrt((float(i) + 0.3 + 0.7 * order) / 14.0) * reach;
      vec3 v = placeAt(here + ivec2(vec2(cos(turn), sin(turn)) * max(far, 1.5))) - p;
      float vv = dot(v, v), near = max(1.0 - vv / r2, 0.0);
      sum += near * max(dot(v, n) - 0.012 - p.z * 0.0022, 0.0) / (sqrt(vv) + 0.04);
    }
    light = clamp(1.0 - amount.x * sum / 14.0, 0.0, 1.0);
    light = mix(1.0, light, smoothstep(2.0, 6.0, size));
  }
  float shaft = 0.0;
  if (amount.z > 0.0) {
    vec2 to = sun.xy - vUV;
    to *= min(1.0, 0.55 / max(length(to), 1e-4));
    float open = 0.0, total = 0.0;
    for (int i = 0; i < 18; i++) {
      float t = (float(i) + order) / 18.0, w = 1.0 - 0.75 * t;
      vec2 at = vUV + to * t;
      if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) { open += w * 0.35; total += w; continue; }
      open += w * step(1.0, texelFetch(depthMap, ivec2(at * full), 0).r); total += w;
    }
    vec2 round = (sun.xy - vUV) * vec2(full.x / full.y, 1.0);
    float glow = exp(-dot(round, round) * 3.2);
    // The air in front of something close holds little light.
    float air = depth < 1.0 ? 1.0 - exp(-p.z * 0.022) : 0.45;
    shaft = open / total * glow * air * sun.z;
  }
  gl_FragColor = vec4(light, min(p.z, 6.0e4), shaft, 1.0);
}`
const BLUR = /* glsl */`
precision highp float;
uniform sampler2D source;
varying vec2 vUV;
void main(void) {
  ivec2 here = ivec2(gl_FragCoord.xy), last = textureSize(source, 0) - 1;
  float z = texelFetch(source, here, 0).g, light = 0.0, sum = 0.0, shaft = 0.0;
  for (int y = -2; y < 2; y++) for (int x = -2; x < 2; x++) {
    vec3 s = texelFetch(source, clamp(here + ivec2(x, y), ivec2(0), last), 0).rgb;
    float w = max(1.0 - abs(s.g - z) / (0.06 * z + 0.05), 0.001);
    light += s.r * w; sum += w; shaft += s.b;
  }
  gl_FragColor = vec4(light / sum, z, shaft / 16.0, 1.0);
}`
/** Laid over the picture: colour is added, and what was there is dimmed by alpha. */
const LAY = `${HEAD}
uniform sampler2D source;
uniform vec4 tint; // colour of the shafts, density of the fog
#ifdef AIR
uniform sampler2D air;
#endif
varying vec2 vUV;
void main(void) {
  float d = texture2D(depthMap, vUV).r, z = distanceAt(d);
  vec2 size = vec2(textureSize(source, 0)), at = vUV * size - 0.5, f = fract(at);
  ivec2 from = ivec2(floor(at)), last = ivec2(size) - 1;
  float light = 0.0, sum = 0.0, shaft = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 o = ivec2(k & 1, k >> 1);
    vec3 s = texelFetch(source, clamp(from + o, ivec2(0), last), 0).rgb;
    float even = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y), w = even / (0.02 + abs(s.g - z) / z) + 1e-5;
    light += s.r * w; sum += w; shaft += s.b * even;
  }
  light = d < 1.0 ? light / sum : 1.0;
  // What the haze adds in front is not darkened.
  float haze = tint.w * z;
  gl_FragColor = vec4(tint.rgb * shaft, (1.0 - light) * exp(-haze * haze));
#ifdef AIR
  vec2 spot = gl_FragCoord.xy / float(COARSE) - 0.5, g = fract(spot);
  ivec2 base = ivec2(floor(spot)), end = textureSize(air, 0) - 1, edge = textureSize(depthMap, 0) - 1;
  vec4 all = vec4(0.0);
  float weight = 0.0;
  for (int k = 0; k < 4; k++) {
    ivec2 o = clamp(base + ivec2(k & 1, k >> 1), ivec2(0), end);
    float far = distanceAt(texelFetch(depthMap, min(o * COARSE + COARSE / 2, edge), 0).r), w = ((k & 1) == 1 ? g.x : 1.0 - g.x) * ((k >> 1) == 1 ? g.y : 1.0 - g.y) / (0.03 + abs(far - z) / z) + 1e-5;
    all += texelFetch(air, o, 0) * w; weight += w;
  }
  all /= weight;
  gl_FragColor = vec4(gl_FragColor.rgb + all.rgb, 1.0 - (1.0 - gl_FragColor.a) * all.a);
#endif
}`

interface GlTarget extends RenderTargetWrapper { _framebuffer: WebGLFramebuffer; _MSAAFramebuffer: WebGLFramebuffer | null; _depthStencilBuffer: WebGLRenderbuffer | null }
interface GlEngine {
  _gl?: WebGL2RenderingContext; webGLVersion?: number; _currentFramebuffer: WebGLFramebuffer | null; _currentRenderTarget: GlTarget | null
}
interface Group { onBeforeTransparentRendering?: (() => void) | null }

/**
 * Effects that need to know how far away everything is. The picture has just been drawn, and with it its depth; that is copied instead of
 * drawing the whole scene once more. The result is laid over the picture before particles and glass are drawn.
 */
export class DepthFx {
  settings: DepthFxSettings = { occlusion: false, sunShafts: 0, fog: 0, clouds: 0 }
  private readonly renderer: EffectRenderer
  private readonly gather: EffectWrapper
  private readonly blur: EffectWrapper
  private readonly lay: EffectWrapper
  /** One shader for each combination of what is in the air. */
  private readonly airs = new Map<string, EffectWrapper>()
  private airBlur: EffectWrapper | null = null
  private airLay: EffectWrapper | null = null
  private noise: ReturnType<typeof createCloudNoise> | null = null
  private depth: RenderTargetWrapper | null = null
  private small: RenderTargetWrapper[] = []
  private quarter: RenderTargetWrapper[] = []
  private pending = false
  private readonly observers: Observer<Scene>[]
  private readonly hook = () => this.apply()
  private readonly sun = new Vector3()
  private broken = false

  static supported(scene: Scene): boolean {
    const engine = scene.getEngine() as unknown as GlEngine
    return !!engine._gl && engine.webGLVersion === 2 && !!scene.getEngine().getCaps().textureHalfFloatRender
  }

  constructor(private readonly scene: Scene, private readonly camera: Camera, private readonly air: AirSettings, private readonly clock: () => number, private readonly failed: (message: string) => void) {
    const engine = scene.getEngine(), { wrap } = this
    this.renderer = new EffectRenderer(engine)
    this.gather = wrap('studio-gather', GATHER, ['lens', 'full', 'sun', 'amount'], ['depthMap'])
    this.blur = wrap('studio-blur', BLUR, [], ['source'])
    this.lay = wrap('studio-lay', LAY, ['lens', 'tint'], ['depthMap', 'source'])
    this.observers = [
      scene.onBeforeDrawPhaseObservable.add(() => {
        this.pending = scene.activeCamera === this.camera
        // Babylon makes the groups when something is drawn in them for the first time.
        const group = (scene as unknown as { _renderingManager: { _renderingGroups: (Group | undefined)[] } })._renderingManager._renderingGroups[0]
        if (group && group.onBeforeTransparentRendering !== this.hook) group.onBeforeTransparentRendering = this.hook
      })!,
      // Particles come first.
      scene.onBeforeParticlesRenderingObservable.add(this.hook)!,
      scene.onAfterDrawPhaseObservable.add(this.hook)!,
    ]
  }

  private readonly wrap = (name: string, fragmentShader: string, uniformNames: string[], samplerNames: string[], defines = '') =>
    new EffectWrapper({ engine: this.scene.getEngine(), name, fragmentShader, uniformNames, samplerNames, defines, useShaderStore: false })
  /** Every so many pixels along and across the air is worked out: large pictures have pixels to spare. */
  private coarse = 0
  private setCoarse(height: number): void {
    const coarse = height > 1000 ? 3 : 2
    if (coarse === this.coarse) return
    this.coarse = coarse
    for (const w of [this.airBlur, this.airLay, ...this.airs.values()]) w?.dispose()
    this.airBlur = this.airLay = null
    this.airs.clear()
  }
  /** What draws the air as it is set at the moment; null while there is none or its shader compiles. */
  private airShader(sun: DirectionalLight | null): EffectWrapper | null {
    const { settings: { fog, clouds }, air } = this, thick = fog * air.fog > 0, covered = clouds * air.clouds > 0
    if (!thick && !covered) return null
    const coarse = `#define COARSE ${this.coarse}\n`, defines = `${coarse}${thick ? '#define FOG\n' : ''}${covered ? '#define CLOUDS\n' : ''}${thick && cascadesOf(sun) ? '#define SHADOWS\n' : ''}${thick && air.lamps?.texture.isReady() ? '#define LAMPS\n' : ''}`
    let wrapper = this.airs.get(defines)
    if (!wrapper) this.airs.set(defines, wrapper = this.wrap('studio-air', AIR, AIR_UNIFORMS, AIR_SAMPLERS, defines))
    this.airBlur ??= this.wrap('studio-air-blur', AIR_BLUR, ['lens', 'full'], ['depthMap', 'source'], coarse)
    this.airLay ??= this.wrap('studio-air-lay', LAY, ['lens', 'tint'], ['depthMap', 'source', 'air'], `#define AIR\n${coarse}`)
    this.noise ??= createCloudNoise(this.scene)
    return [wrapper, this.airBlur, this.airLay].every(w => w.effect.isReady()) && this.noise.isReady() ? wrapper : null
  }

  private apply(): void {
    if (!this.pending || this.broken) return
    const { scene, camera, settings } = this, engine = scene.getEngine(), gl = engine as unknown as GlEngine, target = gl._currentRenderTarget
    // Shadow maps and mirrors are drawn in between.
    if (!target || !target._depthStencilBuffer || camera._postProcesses.find(p => p)?.inputTexture !== target) return
    this.pending = false
    this.setCoarse(target.height)
    const sun = this.brightest(), shafts = this.findSun(sun, settings.sunShafts), air = this.airShader(sun)
    if ((!settings.occlusion && !shafts && !air) || ![this.gather, this.blur, this.lay].every(w => w.effect.isReady())) return
    try {
      this.prepare(target)
      this.copyDepth(target)
      const p = camera.getProjectionMatrix().m, { width, height } = target, depth = this.depth!.depthStencilTexture!, [first, second] = this.small as [RenderTargetWrapper, RenderTargetWrapper]
      const lens = (e: Effect) => { e._bindTexture('depthMap', depth); e.setFloat4('lens', 1 / p[0]!, 1 / p[5]!, camera.minZ, camera.maxZ) }
      // Leaving a target resolves its samples, which is only needed at the very end.
      gl._currentRenderTarget = null
      this.pass(this.gather, first, e => {
        lens(e)
        e.setFloat2('full', width, height)
        e.setVector3('sun', this.sun)
        e.setFloat4('amount', settings.occlusion ? 5.5 : 0, 2, shafts ? 1 : 0, p[5]! * height / 2)
      })
      this.pass(this.blur, second, e => e._bindTexture('source', first.texture))
      if (air) {
        const [rough, smooth] = this.quarter as [RenderTargetWrapper, RenderTargetWrapper]
        this.pass(air, rough, e => { lens(e); e.setFloat2('full', width, height); bindAir(e, scene, this.air, settings, sun, this.noise!, this.clock()) })
        this.pass(this.airBlur!, smooth, e => { lens(e); e.setFloat2('full', width, height); e._bindTexture('source', rough.texture) })
      }
      gl._currentRenderTarget = null
      engine.bindFramebuffer(target)
      engine.setAlphaMode(Constants.ALPHA_PREMULTIPLIED)
      this.pass(air ? this.airLay! : this.lay, null, e => {
        if (air) e._bindTexture('air', this.quarter[1]!.texture)
        lens(e)
        e._bindTexture('source', second.texture)
        const c = shafts?.diffuse, i = shafts ? shafts.intensity * 0.17 * settings.sunShafts : 0
        e.setFloat4('tint', (c?.r ?? 0) * i, (c?.g ?? 0) * i, (c?.b ?? 0) * i, scene.fogMode ? scene.fogDensity : 0)
      })
      engine.setAlphaMode(Constants.ALPHA_DISABLE)
      engine.setDepthWrite(true)
      engine.setViewport(camera.viewport)
    } catch (e) {
      // One picture without the effect is better than none at all.
      this.broken = true
      gl._currentRenderTarget = null
      engine.bindFramebuffer(target)
      this.failed((e as Error).message)
    }
  }
  private pass(wrapper: EffectWrapper, target: RenderTargetWrapper | null, bind: (effect: Effect) => void): void {
    const engine = this.scene.getEngine(), { renderer } = this
    if (target) { engine.bindFramebuffer(target); (engine as unknown as GlEngine)._currentRenderTarget = null }
    renderer.saveStates()
    renderer.setViewport()
    renderer.applyEffectWrapper(wrapper)
    engine.setDepthWrite(false)
    bind(wrapper.effect)
    renderer.draw()
    renderer.restoreStates()
  }

  private brightest(): DirectionalLight | null {
    let best: DirectionalLight | null = null
    for (const l of this.scene.lights) if (l instanceof DirectionalLight && l.isEnabled() && l.intensity > (best?.intensity ?? 0.05)) best = l
    return best
  }
  /** Where it stands in the picture; null when it is out of sight. */
  private findSun(best: DirectionalLight | null, strength: number): DirectionalLight | null {
    if (strength <= 0 || !best) return null
    const { sun, camera } = this, p = camera.getProjectionMatrix().m
    Vector3.TransformNormalToRef(best.direction, camera.getViewMatrix(), sun)
    sun.normalize().scaleInPlace(-1)
    if (sun.z < 0.12) return null
    const x = sun.x / sun.z * p[0]! * 0.5 + 0.5, y = sun.y / sun.z * p[5]! * 0.5 + 0.5, off = Math.max(Math.abs(x - 0.5), Math.abs(y - 0.5))
    if (off > 1.6) return null
    // Fades away while the sun leaves the picture.
    sun.set(x, y, Math.min(1, (1.6 - off) / 0.8))
    return best
  }

  private prepare(target: GlTarget): void {
    const engine = this.scene.getEngine(), { width, height } = target, { _gl } = engine as unknown as GlEngine, gl = _gl!
    if (this.depth?.width === width && this.depth.height === height) return
    this.release()
    gl.bindRenderbuffer(gl.RENDERBUFFER, target._depthStencilBuffer)
    const internal = gl.getRenderbufferParameter(gl.RENDERBUFFER, gl.RENDERBUFFER_INTERNAL_FORMAT) as number
    gl.bindRenderbuffer(gl.RENDERBUFFER, null)
    // Depth can only be copied between equal formats.
    const formats: Record<number, number> = {
      [gl.DEPTH24_STENCIL8]: Constants.TEXTUREFORMAT_DEPTH24_STENCIL8, [gl.DEPTH_COMPONENT32F]: Constants.TEXTUREFORMAT_DEPTH32_FLOAT,
      [gl.DEPTH_COMPONENT16]: Constants.TEXTUREFORMAT_DEPTH16, [gl.DEPTH_COMPONENT24]: Constants.TEXTUREFORMAT_DEPTH24, [gl.DEPTH32F_STENCIL8]: Constants.TEXTUREFORMAT_DEPTH32FLOAT_STENCIL8,
    }
    const format = formats[internal] ?? Constants.TEXTUREFORMAT_DEPTH24_STENCIL8
    this.depth = engine.createRenderTargetTexture({ width, height }, { generateDepthBuffer: false, generateStencilBuffer: false, generateMipMaps: false, samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE })
    this.depth.createDepthStencilTexture(0, false, format === Constants.TEXTUREFORMAT_DEPTH24_STENCIL8 || format === Constants.TEXTUREFORMAT_DEPTH32FLOAT_STENCIL8, 1, format)
    this.small = [0, 1].map(() => engine.createRenderTargetTexture({ width: Math.max(1, width >> 1), height: Math.max(1, height >> 1) }, {
      generateDepthBuffer: false, generateStencilBuffer: false, generateMipMaps: false, type: Constants.TEXTURETYPE_HALF_FLOAT, format: Constants.TEXTUREFORMAT_RGBA, samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE,
    }))
    this.setCoarse(height)
    this.quarter = [0, 1].map(() => engine.createRenderTargetTexture({ width: Math.ceil(width / this.coarse), height: Math.ceil(height / this.coarse) }, {
      generateDepthBuffer: false, generateStencilBuffer: false, generateMipMaps: false, type: Constants.TEXTURETYPE_HALF_FLOAT, format: Constants.TEXTUREFORMAT_RGBA, samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE,
    }))
    // Binding attaches the texture; and neither of the two may be resolved by it.
    const bound = engine as unknown as GlEngine
    bound._currentRenderTarget = null
    engine.bindFramebuffer(this.depth)
    bound._currentRenderTarget = null
    engine.bindFramebuffer(target)
  }
  private copyDepth(target: GlTarget): void {
    const engine = this.scene.getEngine() as unknown as GlEngine, gl = engine._gl!, { width, height } = target
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target._MSAAFramebuffer ?? target._framebuffer)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, (this.depth as GlTarget)._framebuffer)
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.DEPTH_BUFFER_BIT, gl.NEAREST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, engine._currentFramebuffer)
  }
  /** For tests and scripts that want to read distances. */
  get depthTexture(): InternalTexture | null { return this.depth?.depthStencilTexture ?? null }

  private release(): void {
    this.depth?.dispose(); this.depth = null
    for (const t of [...this.small, ...this.quarter]) t.dispose()
    this.small = []; this.quarter = []
  }
  dispose(): void {
    const { scene } = this
    scene.onBeforeDrawPhaseObservable.remove(this.observers[0]!)
    scene.onBeforeParticlesRenderingObservable.remove(this.observers[1]!)
    scene.onAfterDrawPhaseObservable.remove(this.observers[2]!)
    for (const group of (scene as unknown as { _renderingManager?: { _renderingGroups: (Group | undefined)[] } })._renderingManager?._renderingGroups ?? []) if (group?.onBeforeTransparentRendering === this.hook) group.onBeforeTransparentRendering = null
    this.release()
    this.renderer.dispose()
    this.noise?.dispose()
    for (const w of [this.gather, this.blur, this.lay, this.airBlur, this.airLay, ...this.airs.values()]) w?.dispose()
  }
}
