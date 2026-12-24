import { Matrix } from '@babylonjs/core/Maths/math.vector'
import type { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
import { describe, expect, it } from 'vitest'
import { restLastCascade } from '../src/shadows'

/** Just the parts of Babylon's generator that are touched. `x` is where the cascades are wanted. */
function fake() {
  const make = () => [0, 1, 2].map(() => Matrix.Identity()), drawn: number[] = [], map = { _renderToTarget: (_f: number, _p: boolean, _d: boolean, layer = 0) => { drawn.push(layer) } }
  const csm = {
    x: 0, numCascades: 3, getShadowMap: () => map,
    _viewMatrices: make(), _projectionMatrices: make(), _transformMatrices: make(), _transformMatricesAsArray: new Float32Array(48),
    _computeMatrices() { this._transformMatrices.forEach((m, k) => { m.copyFrom(Matrix.Translation(this.x, 0, 0)); m.copyToArray(this._transformMatricesAsArray, k * 16) }) },
  }
  restLastCascade(csm as unknown as CascadedShadowGenerator)
  const frame = (x: number) => { csm.x = x; drawn.length = 0; csm._computeMatrices(); for (let k = 0; k < 3; k++) map._renderToTarget(0, false, false, k); return [...drawn] }
  return { csm, frame }
}

describe('the last shadow cascade', () => {
  it('is drawn every other frame and keeps the matrix it was drawn with', () => {
    const { csm, frame } = fake()
    expect(frame(0.01)).toEqual([0, 1, 2])
    expect(frame(0.02)).toEqual([0, 1])
    expect(csm._transformMatrices[1]!.m[12]).toBeCloseTo(0.02)
    expect(csm._transformMatrices[2]!.m[12]).toBeCloseTo(0.01)
    expect(csm._transformMatricesAsArray[32 + 12]).toBeCloseTo(0.01)
    expect(frame(0.03)).toEqual([0, 1, 2])
    expect(csm._transformMatrices[2]!.m[12]).toBeCloseTo(0.03)
  })
  it('is drawn at once when the view jumps', () => {
    const { csm, frame } = fake()
    frame(0)
    expect(frame(0.5)).toEqual([0, 1, 2])
    expect(csm._transformMatrices[2]!.m[12]).toBeCloseTo(0.5)
    expect(frame(0.5)).toEqual([0, 1])
  })
})
