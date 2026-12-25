import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine'
import { Constants } from '@babylonjs/core/Engines/constants'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import { CubeTexture } from '@babylonjs/core/Materials/Textures/cubeTexture'
import { HDRFiltering } from '@babylonjs/core/Materials/Textures/Filtering/hdrFiltering'
import { HDRCubeTexture } from '@babylonjs/core/Materials/Textures/hdrCubeTexture'
import { RawCubeTexture } from '@babylonjs/core/Materials/Textures/rawCubeTexture'
import '@babylonjs/core/Materials/Textures/baseTexture.polynomial'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import { CubeMapToSphericalPolynomialTools } from '@babylonjs/core/Misc/HighDynamicRange/cubemapToSphericalPolynomial'
import type { Observer } from '@babylonjs/core/Misc/observable'
import { Scene } from '@babylonjs/core/scene'
import type { AssetSource } from './assets'
import { completeEnvironment } from './defaults'
import type { LogFn } from './log'
import { linearColor, safeSpecular } from './materials'
import type { EnvironmentDef } from './types'

const SIZE = 128

/** Softbox-style studio cube map: bright ceiling, dark floor, a light strip on the walls. Order: +X -X +Y -Y +Z -Z. */
export function studioFaces(size = SIZE): Uint8Array[] {
  return Array.from({ length: 6 }, (_, face) => {
    const data = new Uint8Array(size * size * 4)
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let r: number, g: number, b: number
      if (face === 2) { r = 225; g = 235; b = 255 }
      else if (face === 3) { r = 20; g = 24; b = 30 }
      else {
        const t = 1 - y / size, strip = Math.exp(-(((t - 0.65) * 6) ** 2)) * 165
        r = Math.min(255, 32 + t * 72 + strip); g = Math.min(255, 40 + t * 84 + strip); b = Math.min(255, 56 + t * 105 + strip * 1.05)
      }
      const i = (y * size + x) * 4
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255
    }
    return data
  })
}

async function createStudioTexture(scene: Scene): Promise<BaseTexture> {
  const faces = studioFaces()
  const texture = new RawCubeTexture(scene, faces, SIZE, Constants.TEXTUREFORMAT_RGBA, Constants.TEXTURETYPE_UNSIGNED_BYTE, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE)
  texture.name = 'studio-environment'
  texture.gammaSpace = true
  // Roughness-correct mip levels. Plain ones show the edges of the cube faces in rough reflections.
  await new HDRFiltering(scene.getEngine(), { quality: 1024 }).prefilter(texture).catch(() => {})
  // Diffuse light computed here: reading the texture back from the GPU would stall the first frame.
  texture.sphericalPolynomial = CubeMapToSphericalPolynomialTools.ConvertCubeMapToSphericalPolynomial({
    size: SIZE, right: faces[0]!, left: faces[1]!, up: faces[2]!, down: faces[3]!, front: faces[4]!, back: faces[5]!,
    format: Constants.TEXTUREFORMAT_RGBA, type: Constants.TEXTURETYPE_UNSIGNED_BYTE, gammaSpace: true,
  })
  return texture
}

/** Shaders cannot tell the two apart, so one can take the place of the other without any material being examined. */
function alike(a: BaseTexture | null, b: BaseTexture): boolean {
  return a instanceof HDRCubeTexture && b instanceof HDRCubeTexture && a.getReflectionTextureMatrix().isIdentity() === b.getReflectionTextureMatrix().isIdentity()
}

/** Clear colour, ambient light, image-based lighting, skybox and fog. */
export class EnvironmentController {
  private readonly ambient: HemisphericLight
  private texture: BaseTexture | null = null
  private textureKey: string | null = null
  /** Loaded in advance and kept until the scene goes. */
  private readonly kept = new Map<string, Promise<BaseTexture>>()
  private sky: { mesh: Mesh; material: PBRMaterial; texture: BaseTexture } | null = null
  private def: EnvironmentDef | null = null
  private sequence = 0
  private readonly restored: Observer<AbstractEngine>

  constructor(private readonly scene: Scene, private readonly assets: AssetSource, private readonly supported: boolean, private readonly log: LogFn) {
    this.ambient = new HemisphericLight('__ambient', Vector3.Up(), scene)
    // Filtered textures only ever existed on the GPU.
    this.restored = scene.getEngine().onContextRestoredObservable.add(() => {
      if (!this.def) return
      const paths = [...this.kept.keys()]
      this.dropKept()
      this.textureKey = null
      for (const path of paths) void this.prepare(path)
      void this.apply(this.def)
    })
    this.ambient.specular = safeSpecular(Color3.Black())
  }

  /** Resolves when the image-based lighting is usable. */
  async apply(input: Partial<EnvironmentDef>): Promise<void> {
    const def = completeEnvironment(input)
    this.def = def
    const { scene } = this
    // The post-process chain converts to sRGB, so everything before it is linear.
    scene.clearColor = linearColor(def.clearColor, '#000000').toColor4(1)
    scene.environmentIntensity = def.iblIntensity
    this.ambient.intensity = def.ambientIntensity
    this.ambient.diffuse = linearColor(def.ambientColor)
    this.ambient.groundColor = this.ambient.diffuse.scale(0.12)
    scene.fogMode = def.fog.enabled ? Scene.FOGMODE_EXP2 : Scene.FOGMODE_NONE
    // PBR materials convert this one to linear themselves.
    scene.fogColor = linearColor(def.fog.color, '#000000').toGammaSpace()
    scene.fogDensity = def.fog.density
    const sequence = ++this.sequence
    if (this.supported && def.iblTexture !== this.textureKey) {
      const kept = this.kept.get(def.iblTexture), next = await (kept ?? this.load(def.iblTexture))
      if (sequence !== this.sequence) { if (!kept) next.dispose(); return }
      this.removeSky()
      const { texture: before, textureKey: key } = this
      this.texture = next
      this.textureKey = def.iblTexture
      const guard = scene as unknown as { _blockMaterialDirtyMechanism: boolean }, blocked = guard._blockMaterialDirtyMechanism
      guard._blockMaterialDirtyMechanism = blocked || alike(before, next)
      try { scene.environmentTexture = next } finally { guard._blockMaterialDirtyMechanism = blocked }
      if (before !== next && !this.kept.has(key ?? '')) before?.dispose()
    }
    this.updateSky(def.skybox)
  }
  /** Loads an environment texture in advance and keeps it, so that switching to it later does not interrupt the game. */
  prepare(path: string): Promise<BaseTexture | null> {
    if (!this.supported) return Promise.resolve(null)
    let texture = this.kept.get(path)
    if (!texture) this.kept.set(path, texture = this.texture && this.textureKey === path ? Promise.resolve(this.texture) : this.load(path))
    return texture
  }
  /** The texture in use is left alone: whoever replaces it disposes it. */
  private dropKept(): void {
    const current = this.texture
    for (const texture of this.kept.values()) void texture.then(t => { if (t !== current) t.dispose() })
    this.kept.clear()
  }
  async invalidate(path: string): Promise<void> {
    const kept = this.kept.get(path)
    this.kept.delete(path)
    if (!this.def || this.textureKey !== path) { void kept?.then(t => t.dispose()); return }
    this.textureKey = null
    await this.apply(this.def)
  }

  private load(path: string): Promise<BaseTexture> {
    if (!path) return createStudioTexture(this.scene)
    return new Promise(resolve => {
      const failed = (message?: string) => {
        this.log('error', `Environment ${path}: ${message || 'could not be loaded'}`, { path })
        texture?.dispose()
        resolve(createStudioTexture(this.scene))
      }
      const url = this.assets.url(path)
      const texture: BaseTexture = path.toLowerCase().endsWith('.hdr')
        ? new HDRCubeTexture(url, this.scene, 256, false, true, false, true, () => resolve(texture), message => failed(message))
        : new CubeTexture(url, this.scene, null, false, null, () => resolve(texture), message => failed(message), undefined, true, '.env')
    })
  }

  private updateSky(show: boolean): void {
    if (!show || !this.texture) { this.removeSky(); return }
    if (this.sky) return
    const internal = this.texture.getInternalTexture()
    if (!internal) return
    // A second view of the same GPU texture: it needs its own coordinates mode, and clone() would reload unfiltered data.
    internal.incrementReferences()
    const texture = new BaseTexture(this.scene, internal)
    texture.coordinatesMode = Texture.SKYBOX_MODE
    const mesh = CreateBox('__skybox', { size: 1000 }, this.scene)
    const material = new PBRMaterial('__skybox', this.scene)
    material.backFaceCulling = false
    material.disableLighting = true
    material.twoSidedLighting = true
    material.reflectionTexture = texture
    material.microSurface = 1
    mesh.material = material
    mesh.infiniteDistance = true
    mesh.isPickable = false
    mesh.applyFog = false
    mesh.ignoreCameraMaxZ = true
    this.sky = { mesh, material, texture }
  }
  private removeSky(): void {
    if (!this.sky) return
    this.sky.mesh.dispose()
    this.sky.material.dispose(false, false)
    this.sky.texture.dispose()
    this.sky = null
  }
  dispose(): void {
    this.sequence++
    this.scene.getEngine().onContextRestoredObservable.remove(this.restored)
    this.removeSky()
    this.ambient.dispose()
    if (this.scene.environmentTexture === this.texture) this.scene.environmentTexture = null
    this.dropKept()
    this.texture?.dispose()
    this.texture = null
  }
}
