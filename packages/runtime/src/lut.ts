import { Constants } from '@babylonjs/core/Engines/constants'
import { RawTexture3D } from '@babylonjs/core/Materials/Textures/rawTexture3D'
import type { Scene } from '@babylonjs/core/scene'
import type { AssetSource } from './assets'
import type { LogFn } from './log'

/** A colour table: for every colour of the finished picture the one to show instead. Red varies fastest. */
export interface Lut { size: number; /** size³ × RGB, 0 to 1. */ data: Float32Array }

/** Reads a .cube file with a 3D table, as Resolve, Photoshop and others write them. */
export function parseCube(text: string): Lut {
  let size = 0, n = 0, data = new Float32Array(0), low = [0, 0, 0], high = [1, 1, 1]
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith('TITLE')) continue
    const parts = line.split(/\s+/)
    if (parts[0] === 'LUT_1D_SIZE') throw new Error('only 3D tables are supported')
    if (parts[0] === 'LUT_3D_SIZE') {
      size = Number(parts[1])
      if (!Number.isInteger(size) || size < 2 || size > 65) throw new Error('LUT_3D_SIZE has to be 2 to 65')
      data = new Float32Array(size ** 3 * 3)
    } else if (parts[0] === 'DOMAIN_MIN') low = parts.slice(1, 4).map(Number)
    else if (parts[0] === 'DOMAIN_MAX') high = parts.slice(1, 4).map(Number)
    else if (/^[-+.\d]/.test(line)) {
      if (!size) throw new Error('LUT_3D_SIZE is missing')
      for (let k = 0; k < 3; k++) { const v = Number(parts[k]); if (!Number.isFinite(v)) throw new Error(`cannot read "${line}"`); if (n < data.length) data[n] = v; n++ }
    }
  }
  if (!size || n !== data.length) throw new Error(`${n / 3} colours instead of ${size ** 3}`)
  if (low.some(v => v !== 0) || high.some(v => v !== 1)) throw new Error('only the domain 0 to 1 is supported')
  return { size, data }
}

const SIZE = 25
/** The weighted mean of tables of any size, as bytes with alpha. What the weights lack of 1 is filled with the unchanged picture. */
export function blendLuts(tables: { lut: Lut; weight: number }[], size = SIZE, out = new Uint8Array(size ** 3 * 4)) {
  const total = tables.reduce((s, t) => s + t.weight, 0), scale = total > 1 ? 1 / total : 1, rest = Math.max(0, 1 - total)
  for (let b = 0, i = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++, i += 4) {
    let x = r / (size - 1) * rest, y = g / (size - 1) * rest, z = b / (size - 1) * rest
    for (const { lut: { size: n, data }, weight } of tables) {
      if (weight <= 0) continue
      const w = weight * scale, k = (n - 1) / (size - 1), u = r * k, v = g * k, t = b * k, i0 = Math.min(n - 2, Math.floor(u)), j0 = Math.min(n - 2, Math.floor(v)), k0 = Math.min(n - 2, Math.floor(t))
      for (let c = 0; c < 8; c++) {
        const a = c & 1, d = c >> 1 & 1, e = c >> 2, part = (a ? u - i0 : 1 - u + i0) * (d ? v - j0 : 1 - v + j0) * (e ? t - k0 : 1 - t + k0) * w
        if (part <= 0) continue
        const o = (((k0 + e) * n + j0 + d) * n + i0 + a) * 3
        x += data[o]! * part; y += data[o + 1]! * part; z += data[o + 2]! * part
      }
    }
    out[i] = Math.min(255, Math.max(0, x * 255 + 0.5)); out[i + 1] = Math.min(255, Math.max(0, y * 255 + 0.5)); out[i + 2] = Math.min(255, Math.max(0, z * 255 + 0.5)); out[i + 3] = 255
  }
  return out
}

export interface Grade { /** Path of a .cube file. */ lut: string; weight: number }

/** Loads tables and keeps their mixture in one texture. */
export class Grading {
  private readonly tables = new Map<string, Lut | null>()
  private texture: RawTexture3D | null = null
  private bytes: ReturnType<typeof blendLuts> | null = null
  private shown = ''
  private wanted: Grade[] = []
  constructor(private readonly scene: Scene, private readonly assets: AssetSource, private readonly log: LogFn) {}

  /** The texture for a mixture; null while its first table is loading or when there is none. */
  mix(grades: Grade[]): RawTexture3D | null {
    this.wanted = grades.filter(g => g.lut && g.weight > 0.004)
    for (const g of this.wanted) if (!this.tables.has(g.lut)) this.load(g.lut)
    if (!this.wanted.length) return null
    const ready = this.wanted.filter(g => this.tables.get(g.lut))
    if (ready.length < this.wanted.length) return this.shown ? this.texture : null
    const key = ready.map(g => `${g.lut}:${Math.round(g.weight * 100)}`).join('|')
    if (key !== this.shown) {
      this.shown = key
      this.bytes = blendLuts(ready.map(g => ({ lut: this.tables.get(g.lut)!, weight: Math.round(g.weight * 100) / 100 })), SIZE, this.bytes ?? undefined)
      if (this.texture) this.texture.update(this.bytes)
      else {
        this.texture = new RawTexture3D(this.bytes, SIZE, SIZE, SIZE, Constants.TEXTUREFORMAT_RGBA, this.scene, false, false, Constants.TEXTURE_BILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_UNSIGNED_BYTE)
        this.texture.wrapU = this.texture.wrapV = this.texture.wrapR = Constants.TEXTURE_CLAMP_ADDRESSMODE
      }
    }
    return this.texture
  }
  private load(path: string): void {
    this.tables.set(path, null)
    this.assets.fetch(path).then(r => r.text()).then(t => { this.tables.set(path, parseCube(t)) })
      .catch(e => this.log('error', `Colour table ${path}: ${(e as Error).message}`, { path }))
  }
  /** After a file has changed. */
  drop(path: string): void { if (this.tables.delete(path)) this.shown = '' }
  dispose(): void { this.texture?.dispose(); this.texture = null; this.shown = ''; this.bytes = null }
}
