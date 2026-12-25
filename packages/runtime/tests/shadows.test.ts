import { Matrix } from '@babylonjs/core/Maths/math.vector'
import type { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
import { describe, expect, it } from 'vitest'
import { restCascades } from '../src/shadows'

/** Just the parts of Babylon's generator that are touched. `x` is where the cascades are wanted. */
function fake() {
  const make = () => [0, 1, 2].map(() => Matrix.Identity()), drawn: number[] = [], map = { _renderToTarget: (_f: number, _p: boolean, _d: boolean, layer = 0) => { drawn.push(layer) } }
  const csm = {
    x: 0, numCascades: 3, getShadowMap: () => map,
    _viewMatrices: make(), _projectionMatrices: make(), _transformMatrices: make(), _transformMatricesAsArray: new Float32Array(48),
    _computeMatrices() { this._transformMatrices.forEach((m, k) => { m.copyFrom(Matrix.Translation(this.x, 0, 0)); m.copyToArray(this._transformMatricesAsArray, k * 16) }) },
  }
  let now = 0
  restCascades(csm as unknown as CascadedShadowGenerator, () => now)
  const frame = (x: number, ms = 16) => { now += ms; csm.x = x; drawn.length = 0; csm._computeMatrices(); for (let k = 0; k < 3; k++) map._renderToTarget(0, false, false, k); return [...drawn] }
  return { csm, frame }
}

describe('the shadow cascades', () => {
  it('are drawn less often the farther they are, and keep the matrices they were drawn with', () => {
    const { csm, frame } = fake()
    expect(frame(0.01)).toEqual([0, 1, 2])
    expect(frame(0.02)).toEqual([0])
    expect(csm._transformMatrices[0]!.m[12]).toBeCloseTo(0.02)
    expect(csm._transformMatrices[1]!.m[12]).toBeCloseTo(0.01)
    expect(csm._transformMatrices[2]!.m[12]).toBeCloseTo(0.01)
    expect(csm._transformMatricesAsArray[32 + 12]).toBeCloseTo(0.01)
    expect(frame(0.03)).toEqual([0, 2])
    expect(csm._transformMatrices[2]!.m[12]).toBeCloseTo(0.03)
    expect(frame(0.03)).toEqual([0, 1])
  })
  it('take turns, so that no frame draws two distant ones', () => {
    const { frame } = fake(), seen = [0, 0, 0]
    frame(0)
    for (let i = 0; i < 40; i++) { const drawn = frame(0, 8); expect(drawn.length).toBeLessThan(3); for (const k of drawn) seen[k]!++ }
    expect(seen[0]).toBe(40)
    expect(seen[1]).toBeGreaterThan(9)
    expect(seen[2]).toBeGreaterThan(7)
    expect(seen[1]! + seen[2]!).toBeLessThan(40)
  })
  it('are drawn at once when the view jumps', () => {
    const { csm, frame } = fake()
    frame(0)
    expect(frame(0.5)).toEqual([0, 1, 2])
    expect(csm._transformMatrices[2]!.m[12]).toBeCloseTo(0.5)
    expect(frame(0.5)).toEqual([0])
  })
})
