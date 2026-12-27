import { describe, expect, it } from 'vitest'
import { AirSettings, cloudNoise } from '../src/air'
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
    const n = 16, d = cloudNoise(n), red = Array.from({ length: n ** 3 }, (_, i) => d[i * 4]!)
    expect(Math.min(...red)).toBe(0)
    expect(Math.max(...red)).toBeGreaterThan(253)
    let inside = 0, seam = 0
    for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) { const row = (z * n + y) * n; seam += Math.abs(red[row]! - red[row + n - 1]!); inside += Math.abs(red[row + 7]! - red[row + 8]!) }
    expect(seam).toBeLessThan(inside * 1.5)
  })
  it('spreads the plain noise evenly, so that a share of cover is that share of the sky', () => {
    const d = cloudNoise(16), even = Array.from({ length: 16 ** 3 }, (_, i) => d[i * 4 + 3]!)
    for (const share of [0.25, 0.5, 0.75]) expect(even.filter(v => v < share * 255).length / even.length).toBeCloseTo(share, 1)
  })
})

describe('wind', () => {
  it('carries on from where the air is when it changes', () => {
    const air = new AirSettings()
    air.wind = [10, 0]; air.advance(5); air.advance(7)
    expect(air.travel).toEqual([20, 0])
    air.wind = [0, 2]; air.advance(8)
    expect(air.travel).toEqual([20, 2])
    // A world that starts again does not blow anything back.
    air.advance(0)
    expect(air.travel).toEqual([20, 2])
    expect(air.age).toBe(3)
  })
})
