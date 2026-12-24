import type { Camera } from '@babylonjs/core/Cameras/camera'
import { Constants } from '@babylonjs/core/Engines/constants'
import { DepthOfFieldEffectBlurLevel } from '@babylonjs/core/PostProcesses/depthOfFieldEffect'
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration'
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline'
import '@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent'
import '@babylonjs/core/Rendering/depthRendererSceneComponent'
import type { SSAO2RenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline'
import type { Scene } from '@babylonjs/core/scene'
import type { LogFn } from './log'
import type { PostFx } from './types'

const TONE_MAPPING = {
  standard: ImageProcessingConfiguration.TONEMAPPING_STANDARD,
  aces: ImageProcessingConfiguration.TONEMAPPING_ACES,
  neutral: ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL,
} as const

/** Applies PostFx to whichever camera is active. */
export class PostFxController {
  private pipeline: DefaultRenderingPipeline | null = null
  private ssao: SSAO2RenderingPipeline | null = null
  private camera: Camera | null = null
  private applied = ''
  private ssaoSequence = 0
  constructor(private readonly scene: Scene, private readonly supported: boolean, private readonly log: LogFn) {}

  /** Cheap when nothing changed; called every frame. `key` must change whenever `fx` does. */
  update(camera: Camera | null, fx: PostFx, key: string): void {
    if (!this.supported || (camera === this.camera && key === this.applied)) return
    // Every setting below would make Babylon search all meshes once for each material. Once at the end is enough.
    const scene = this.scene as unknown as { _blockMaterialDirtyMechanism: boolean }, blocked = scene._blockMaterialDirtyMechanism
    scene._blockMaterialDirtyMechanism = true
    try { this.apply(camera, fx, key) } finally {
      scene._blockMaterialDirtyMechanism = blocked
      // While the scene loads, its end marks everything anyway.
      if (!blocked) this.scene.markAllMaterialsAsDirty(Constants.MATERIAL_ImageProcessingDirtyFlag | Constants.MATERIAL_PrePassDirtyFlag)
    }
    void this.updateSsao(fx.ssao)
  }

  private apply(camera: Camera | null, fx: PostFx, key: string): void {
    if (camera !== this.camera) {
      this.clear()
      this.camera = camera
      if (camera) this.pipeline = new DefaultRenderingPipeline('studio', true, this.scene, [camera])
    }
    this.applied = key
    const p = this.pipeline
    if (!p) return
    p.samples = fx.msaaSamples
    p.fxaaEnabled = fx.fxaa
    p.bloomEnabled = fx.bloom && fx.bloomWeight > 0
    if (p.bloomEnabled) { p.bloomWeight = fx.bloomWeight; p.bloomThreshold = fx.bloomThreshold; p.bloomKernel = 64; p.bloomScale = 0.5 }
    p.imageProcessingEnabled = true
    const image = p.imageProcessing
    if (image) {
      image.toneMappingEnabled = fx.toneMapping !== 'none'
      if (fx.toneMapping !== 'none') image.toneMappingType = TONE_MAPPING[fx.toneMapping]
      image.exposure = fx.exposure
      image.contrast = fx.contrast
      image.vignetteEnabled = fx.vignette && fx.vignetteWeight > 0
      image.vignetteWeight = fx.vignetteWeight
      image.vignetteColor.set(0, 0, 0, 0)
    }
    p.chromaticAberrationEnabled = fx.chromaticAberration > 0
    if (p.chromaticAberrationEnabled) p.chromaticAberration.aberrationAmount = fx.chromaticAberration
    p.grainEnabled = fx.grain > 0
    if (p.grainEnabled) { p.grain.intensity = fx.grain; p.grain.animated = true }
    p.depthOfFieldEnabled = fx.depthOfField
    if (fx.depthOfField) {
      p.depthOfFieldBlurLevel = DepthOfFieldEffectBlurLevel.Medium
      p.depthOfField.focusDistance = fx.focusDistance * 1000 // millimetres
      p.depthOfField.focalLength = 50
      p.depthOfField.fStop = 1.4
    }
  }

  private async updateSsao(enabled: boolean): Promise<void> {
    const sequence = ++this.ssaoSequence
    if (!enabled) { this.ssao?.dispose(false); this.ssao = null; return }
    if (this.ssao || !this.camera) return
    const camera = this.camera
    try {
      const [{ SSAO2RenderingPipeline: Pipeline }] = await Promise.all([
        import('@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline'),
        import('@babylonjs/core/Rendering/geometryBufferRendererSceneComponent'),
        import('@babylonjs/core/Rendering/prePassRendererSceneComponent'),
      ])
      if (sequence !== this.ssaoSequence || this.scene.isDisposed) return
      const ssao = new Pipeline('studio-ssao', this.scene, { ssaoRatio: 0.5, blurRatio: 1 }, [camera])
      ssao.radius = 1.5
      ssao.totalStrength = 1.1
      ssao.samples = 16
      this.ssao = ssao
    } catch (e) { this.log('warn', `Ambient occlusion is unavailable: ${(e as Error).message}`) }
  }

  private clear(): void {
    this.ssaoSequence++
    this.ssao?.dispose(false); this.ssao = null
    this.pipeline?.dispose(); this.pipeline = null
    this.camera = null
    this.applied = ''
  }
  get renderingPipeline(): DefaultRenderingPipeline | null { return this.pipeline }
  dispose(): void { this.clear() }
}
