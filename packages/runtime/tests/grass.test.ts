import { expect, it } from 'vitest'
import { defaultGrass } from '../src/defaults'
import { grassTile } from '../src/grass'

it('makes one centered folded blade at the specified width and height', () => {
  const def = { ...defaultGrass(), single: true, bladeWidth: 0.08, bladeHeight: 0.51 }
  const tile = grassTile(1,1,1,def,31)
  const p = tile.positions!
  expect(tile.indices).toHaveLength(42)
  // Broadest a little above the root.
  expect(Math.hypot(p[9]!-p[15]!,p[11]!-p[17]!)).toBeCloseTo(def.bladeWidth)
  expect(p[0]!+p[6]!).toBeCloseTo(0)
  expect(p[2]!+p[8]!).toBeCloseTo(0)
  expect(p[37]).toBeCloseTo(def.bladeHeight)
  expect(p[1]).toBe(0)
})
it('keeps the distribution stable while varying the seed changes the patch', () => {
  const def = defaultGrass()
  const make = (seed: number) => grassTile(4,4,24,def,seed)
  expect(make(1).positions).toEqual(make(1).positions)
  expect(make(2).positions).not.toEqual(make(1).positions)
  expect(make(1).indices).toHaveLength(24*42)
  expect(grassTile(4,4,0,def,1).indices).toHaveLength(0)
})
