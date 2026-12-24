import type { InternalTexture } from '@babylonjs/core/Materials/Textures/internalTexture'
import { registerTextureLoader, unregisterTextureLoader } from '@babylonjs/core/Materials/Textures/Loaders/textureLoaderManager'

/** Decodes every standard TGA type to RGBA, first row at the top. Throws when the file is damaged. */
export function decodeTga(data: Uint8Array): { width: number; height: number; pixels: Uint8Array<ArrayBuffer> } {
  const word = (at: number) => data[at]! | (data[at + 1]! << 8)
  const type = data[2]! & 7, rle = (data[2]! & 8) !== 0
  const width = word(12), height = word(14), depth = data[16]!, flags = data[17]!
  const size = (depth + 7) >> 3
  const valid = type === 1 ? data[1] === 1 && size === 1 : type === 2 ? [15, 16, 24, 32].includes(depth) : type === 3 && (depth === 8 || depth === 16)
  if (data.length < 18 || !width || !height || !valid) throw new Error('not a supported TGA image')

  const first = word(3), entries = data[1] === 1 ? word(5) : 0, entryDepth = data[7]!, entrySize = (entryDepth + 7) >> 3
  const palette = 18 + data[0]!
  let at = palette + entries * entrySize
  const total = width * height, pixels = new Uint8Array(total * 4)
  if (!rle && at + total * size > data.length) throw new Error('the TGA image is cut off')

  const colour = (from: number, bits: number, to: number) => {
    if (bits <= 16) {
      const c = word(from)
      pixels[to] = Math.round(((c >> 10) & 31) * 255 / 31); pixels[to + 1] = Math.round(((c >> 5) & 31) * 255 / 31); pixels[to + 2] = Math.round((c & 31) * 255 / 31); pixels[to + 3] = 255
    } else {
      pixels[to] = data[from + 2]!; pixels[to + 1] = data[from + 1]!; pixels[to + 2] = data[from]!; pixels[to + 3] = bits === 32 ? data[from + 3]! : 255
    }
  }
  const right = (flags & 0x10) !== 0, top = (flags & 0x20) !== 0
  const put = (index: number, from: number) => {
    const x = index % width, y = (index - x) / width
    const to = ((top ? y : height - 1 - y) * width + (right ? width - 1 - x : x)) * 4
    if (type === 2) colour(from, depth, to)
    else if (type === 3) { pixels[to] = pixels[to + 1] = pixels[to + 2] = data[from]!; pixels[to + 3] = size === 2 ? data[from + 1]! : 255 }
    else {
      const entry = data[from]! - first
      if (entry < 0 || entry >= entries) throw new Error('the TGA image uses a colour outside its palette')
      colour(palette + entry * entrySize, entryDepth, to)
    }
  }
  for (let i = 0; i < total;) {
    if (!rle) { put(i++, at); at += size; continue }
    const packet = data[at++]!, count = Math.min((packet & 127) + 1, total - i), repeat = packet >= 128
    if (at + (repeat ? size : count * size) > data.length) throw new Error('the TGA image is cut off')
    for (let n = 0; n < count; n++) { put(i++, at); if (!repeat) at += size }
    if (repeat) at += size
  }
  return { width, height, pixels }
}

type Upload = (texture: InternalTexture, pixels: Uint8Array, face: number, lod: number, format: undefined, ownSize: boolean) => void

// Babylon's loader stretches or crops sizes that aren't powers of two and misreads some compressed and palette files.
unregisterTextureLoader('.tga')
registerTextureLoader('.tga', () => ({
  supportCascades: false,
  loadCubeData() { throw new Error('TGA is not supported for cube maps') },
  loadData(data, texture, callback) {
    let image: ReturnType<typeof decodeTga>
    try { image = decodeTga(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)) } catch { callback(0, 0, false, false, () => {}, true); return }
    callback(image.width, image.height, texture.generateMipMaps, false, () => {
      (texture.getEngine() as unknown as { _uploadDataToTextureDirectly: Upload })._uploadDataToTextureDirectly(texture, image.pixels, 0, 0, undefined, true)
    })
  },
}))
