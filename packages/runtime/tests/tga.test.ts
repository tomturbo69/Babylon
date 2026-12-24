import { describe, expect, it } from 'vitest'
import { decodeTga } from '../src/tga'

/** 3x2, stored bottom row first unless `flags` says otherwise. */
const file = (type: number, depth: number, body: number[], { flags = 0, map = [] as number[], first = 0, entries = 0, bits = 0, id = [] as number[] } = {}) =>
  new Uint8Array([id.length, entries ? 1 : 0, type, first, 0, entries, 0, bits, 0, 0, 0, 0, 3, 0, 2, 0, depth, flags, ...id, ...map, ...body])
const reds = (data: Uint8Array) => { const { pixels } = decodeTga(data); return Array.from({ length: 6 }, (_, i) => pixels[i * 4]) }
const grey = [1, 2, 3, 4, 5, 6]

describe('TGA', () => {
  it('honours all four origins', () => {
    expect(reds(file(3, 8, grey))).toEqual([4, 5, 6, 1, 2, 3])
    expect(reds(file(3, 8, grey, { flags: 0x20 }))).toEqual(grey)
    expect(reds(file(3, 8, grey, { flags: 0x10 }))).toEqual([6, 5, 4, 3, 2, 1])
    expect(reds(file(3, 8, grey, { flags: 0x30, id: [9, 9] }))).toEqual([3, 2, 1, 6, 5, 4])
  })
  it('reads colour depths and alpha', () => {
    const six = (...p: number[]) => Array.from({ length: 6 }, () => p).flat()
    const pixel = (d: Uint8Array) => [...decodeTga(d).pixels.slice(0, 4)]
    expect(pixel(file(2, 24, six(10, 20, 30)))).toEqual([30, 20, 10, 255])
    expect(pixel(file(2, 32, six(10, 20, 30, 40), { flags: 8 }))).toEqual([30, 20, 10, 40])
    expect(pixel(file(2, 16, six(0x00, 0xfc)))).toEqual([255, 0, 0, 255])
    expect(pixel(file(3, 16, six(7, 8)))).toEqual([7, 7, 7, 8])
  })
  it('reads run-length data even when it is larger than the pixels', () => {
    expect(reds(file(11, 8, grey.flatMap(v => [0, v]), { flags: 0x20 }))).toEqual(grey)
    expect(reds(file(11, 8, [0x83, 9, 1, 5, 6], { flags: 0x20 }))).toEqual([9, 9, 9, 9, 5, 6])
  })
  it('reads palettes of any depth and offset', () => {
    expect(reds(file(1, 8, [2, 3, 2, 3, 2, 3], { flags: 0x20, first: 2, entries: 2, bits: 32, map: [0, 0, 50, 255, 0, 0, 60, 255] }))).toEqual([50, 60, 50, 60, 50, 60])
  })
  it('rejects damaged files', () => {
    expect(() => decodeTga(file(2, 24, [1, 2, 3]))).toThrow('cut off')
    expect(() => decodeTga(file(11, 8, [0x81]))).toThrow('cut off')
    expect(() => decodeTga(file(1, 8, [5, 0, 0, 0, 0, 0], { entries: 1, bits: 24, map: [1, 2, 3] }))).toThrow('palette')
    expect(() => decodeTga(new Uint8Array(4))).toThrow('not a supported')
  })
})
