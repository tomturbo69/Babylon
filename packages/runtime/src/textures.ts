import { Constants } from '@babylonjs/core/Engines/constants'
import '@babylonjs/core/Engines/Extensions/engine.rawTexture'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import type { Scene } from '@babylonjs/core/scene'
import './tga'

export interface ProceduralTextureDef { pattern: string; primary: string; secondary: string }
const SIZE = 256

const bytes = (hex: string): [number, number, number] => {
  const c = Color3.FromHexString(/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#ff00ff')
  return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)]
}

/** RGBA pixels of a template-style pattern. No canvas involved, so results are identical everywhere. */
export function proceduralPixels({ pattern, primary, secondary }: ProceduralTextureDef, size = SIZE): Uint8Array {
  const data = new Uint8Array(size * size * 4)
  const a = bytes(primary), b = bytes(secondary)
  const gap = bytes('#111827'), dark = bytes('#1f2937'), light = bytes('#374151')
  const cell = size / 8, weave = size / 32
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let c = b
    if (pattern === 'grid') { if (x % cell < 1 || y % cell < 1 || x % cell >= cell - 1 || y % cell >= cell - 1) c = a }
    else if (pattern === 'checker') { if ((Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0) c = a }
    else if (pattern === 'carbon') {
      const edge = x % weave === 0 || y % weave === 0
      c = edge ? gap : (Math.floor(x / weave) + Math.floor(y / weave)) % 2 === 0 ? dark : light
    }
    const i = (y * size + x) * 4
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255
  }
  return data
}

export function createProceduralTexture(def: ProceduralTextureDef, scene: Scene): Texture {
  const texture = RawTexture.CreateRGBATexture(proceduralPixels(def), SIZE, SIZE, scene, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE)
  texture.name = `procedural:${def.pattern}`
  texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE
  texture.gammaSpace = true
  texture.anisotropicFilteringLevel = 8
  return texture
}

export function createPixelTexture(name: string, data: Uint8Array, size: number, gamma: boolean, scene: Scene): Texture {
  const texture = RawTexture.CreateRGBATexture(data, size, size, scene, true, false, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE)
  texture.name = name
  texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE
  texture.gammaSpace = gamma
  texture.anisotropicFilteringLevel = 16
  return texture
}

/** GPU data is shared by Babylon between textures with the same URL; each caller owns (and disposes) its own wrapper. */
export function createImageTexture(url: string, scene: Scene, onError: (message: string) => void): Texture {
  const texture = new Texture(url, scene, false, true, Texture.TRILINEAR_SAMPLINGMODE, null, (message, exception) => onError(message || (exception as Error | undefined)?.message || 'could not be decoded'))
  texture.anisotropicFilteringLevel = 8
  return texture
}

export function createSolidTexture(scene: Scene, r: number, g: number, b: number): Texture {
  return RawTexture.CreateRGBATexture(new Uint8Array([r, g, b, 255]), 1, 1, scene, false, false, Constants.TEXTURE_NEAREST_SAMPLINGMODE)
}
