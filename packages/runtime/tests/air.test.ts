import { describe, expect, it } from 'vitest'
import { cloudNoise } from '../src/air'
import { blendLuts, parseCube } from '../src/lut'

const cube = (f: (r: number, g: number, b: number) => number[], n = 3) => {
  const lines = [`TITLE "t"`, '# comment', `LUT_3D_SIZE ${n}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1']
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) lines.push(f(r / (n - 1), g / (n - 1), b / (n - 1)).join(' '))
  return lines.join('\r\n')
}

describe('colour tables', () => {
  it('reads .cube files with red varying fastest', () => {
    const { size, data } = parseCube(cube((r, g, b) => [r, g * 0.5, b * 0.25]))
    expect(size).toBe(3)
    expect([...data.slice(3, 6)]).toEqual([0.5, 0, 0])
    expect([...data.slice(-3)]).toEqual([1, 0.5, 0.25])
  })
  it('says what is wrong with a file', () => {
    expect(() => parseCube('LUT_1D_SIZE 4')).toThrow('3D')
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0')).toThrow('1 colours instead of 8')
  })
  it('mixes tables and fills up with the unchanged picture', () => {
    const black = parseCube(cube(() => [0, 0, 0], 2)), same = parseCube(cube((r, g, b) => [r, g, b], 5))
    const at = (d: Uint8Array, r: number, g: number, b: number) => [...d.slice(((b * 5 + g) * 5 + r) * 4, ((b * 5 + g) * 5 + r) * 4 + 4)]
    expect(at(blendLuts([], 5), 4, 2, 0)).toEqual([255, 128, 0, 255])
    expect(at(blendLuts([{ lut: same, weight: 1 }], 5), 1, 2, 3)).toEqual([64, 128, 191, 255])
    expect(at(blendLuts([{ lut: black, weight: 0.5 }], 5), 4, 4, 4)).toEqual([128, 128, 128, 255])
    // More than 1 altogether is shared out.
    expect(at(blendLuts([{ lut: black, weight: 1 }, { lut: same, weight: 1 }], 5), 4, 4, 4)).toEqual([128, 128, 128, 255])
  })
})

describe('cloud noise', () => {
  it('uses the whole range and repeats without a seam', () => {
    const n = 16, d = cloudNoise(n), red = Array.from({ length: n ** 3 }, (_, i) => d[i * 2]!)
    expect(Math.min(...red)).toBe(0)
    expect(Math.max(...red)).toBeGreaterThan(253)
    let inside = 0, seam = 0
    for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) { const row = (z * n + y) * n; seam += Math.abs(red[row]! - red[row + n - 1]!); inside += Math.abs(red[row + 7]! - red[row + 8]!) }
    expect(seam).toBeLessThan(inside * 1.5)
  })
})
