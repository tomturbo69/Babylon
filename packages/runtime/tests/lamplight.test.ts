import { expect, it } from 'vitest'
import { chooseCasters, type Lamp, packLamps } from '../src/lamplight'

const lamp = (x: number, z: number, over: Partial<Lamp> = {}): Lamp => ({ x, y: 6, z, color: [1, 0.5, 0.2], range: 20, shadows: true, ...over })
/** What the shader does to find the lamps of a place. */
function near({ data }: { data: Float32Array }, x: number, z: number): number[] {
  const column = Math.floor((x - data[0]!) * data[2]!), row = Math.floor((z - data[1]!) * data[2]!)
  if (column < 0 || row < 0 || column >= data[3]! || row >= data[4]!) return []
  const at = (2 + (row * data[3]! + column) * 3) * 4
  return [...data.slice(at, at + 12)].filter(i => i >= 0)
}

it('knows every lamp that can reach a place, the nearest first', () => {
  const lamps = Array.from({ length: 40 }, (_, i) => lamp(i * 14 - 100, i % 2 ? 8.5 : 0)), packed = packLamps(lamps)
  for (let x = -115; x < 460; x += 3.7) for (const z of [-15, 0, 4, 20]) {
    const found = near(packed, x, z)
    lamps.forEach((l, i) => { if (Math.hypot(l.x - x, l.z - z) < l.range) expect(found, `${x} ${z}`).toContain(i) })
  }
  expect(near(packed, 5000, 0)).toEqual([])
  const first = packed.data[5]! * 4
  expect([...packed.data.slice(first + 12, first + 16)]).toEqual([-86, 6, 8.5, 20])
})

it('lets the nearest lamps cast shadows and fades them before another takes over', () => {
  const lamps = [...Array.from({ length: 10 }, (_, i) => lamp(i * 10, 0)), lamp(1, 0, { shadows: false })]
  const at = (x: number) => chooseCasters(lamps, x, 6, 0)
  expect(at(0).map(c => c.lamp)).toEqual([0, 1, 2, 3])
  expect(at(0)[0]!.strength).toBe(1)
  // Whatever comes or goes between two steps was all but invisible.
  let before = at(0)
  for (let x = 0; x <= 90; x += 0.1) {
    const now = at(x)
    for (const [a, b] of [[before, now], [now, before]] as const) for (const c of a) if (!b.some(o => o.lamp === c.lamp)) expect(c.strength).toBeLessThan(0.05)
    before = now
  }
})
