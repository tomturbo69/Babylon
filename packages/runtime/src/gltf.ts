/** Decoder locations are set by installHostGlobals (globals.ts). Loaded on demand, so 
 * games without models do not pay for the glTF loader. */
import '@babylonjs/core/Loading/sceneLoader'
import '@babylonjs/core/Animations/animatable'
import '@babylonjs/loaders/glTF/glTFFileLoader'
import './draco'
import '@babylonjs/loaders/glTF/2.0/glTFLoader'
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_mesh_gpu_instancing'
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_meshopt_compression'
import '@babylonjs/loaders/glTF/2.0/Extensions/EXT_texture_webp'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_draco_mesh_compression'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_lights_punctual'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_anisotropy'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_clearcoat'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_emissive_strength'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_ior'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_iridescence'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_pbrSpecularGlossiness'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_sheen'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_specular'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_transmission'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_unlit'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_materials_volume'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_mesh_quantization'
import '@babylonjs/loaders/glTF/2.0/Extensions/KHR_texture_transform'
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader'
import type { AssetContainer } from '@babylonjs/core/assetContainer'
import type { Scene } from '@babylonjs/core/scene'

interface GltfJson {
  extensionsRequired?: string[]
  textures?: { source?: number; extensions?: Record<string, { source?: number } | undefined> }[]
  images?: { mimeType?: string; uri?: string }[]
}
/** KTX2/Basis textures need a transcoder that is not bundled; Babylon would try to download one from its CDN. */
export function rejectKtx2(json: GltfJson): void {
  const isKtx2 = (index: number | undefined) => {
    const image = index === undefined ? undefined : json.images?.[index]
    return !!image && (image.mimeType === 'image/ktx2' || /\.ktx2$/i.test(image.uri ?? ''))
  }
  const unusable = json.extensionsRequired?.includes('KHR_texture_basisu')
    || json.textures?.some(t => isKtx2(t.extensions?.EXT_texture_webp?.source ?? t.source) || (t.source === undefined && !!t.extensions?.KHR_texture_basisu && !t.extensions.EXT_texture_webp))
  if (unusable) throw new Error('KTX2 (Basis) textures are not supported. Export the model with PNG, JPEG or WebP textures.')
}
export const loadModel = (url: string, extension: string, scene: Scene): Promise<AssetContainer> =>
  LoadAssetContainerAsync(url, scene, { pluginExtension: extension, pluginOptions: { gltf: { onParsed: data => rejectKtx2(data.json as GltfJson) } } })
    // The caller names the file; the internal URL only adds noise.
    .catch((e: Error) => { throw new Error(e.message.replace(`Unable to load from ${url}: `, '')) })
