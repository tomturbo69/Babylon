import { describe, expect, it } from 'vitest'
import { Pacer } from '../src/pacer'

const spread = (v: number[]) => Math.max(...v) - Math.min(...v)
describe('pacer', () => {
  it('evens out frames that arrive early or late, without losing time', () => {
    const pacer = new Pacer(), given = Array.from({ length: 600 }, (_, i) => 0.0167 + (i % 3 - 1) * 0.004), steps = given.map(g => pacer.next(g))
    expect(spread(steps.slice(60))).toBeLessThan(spread(given) * 0.25)
    expect(Math.abs(steps.reduce((a, b) => a + b) - given.reduce((a, b) => a + b))).toBeLessThan(0.03)
  })
  it('passes a hitch on as it is and goes on as before', () => {
    const pacer = new Pacer()
    for (let i = 0; i < 50; i++) pacer.next(0.016)
    expect(pacer.next(0.1)).toBe(0.1)
    expect(pacer.next(0.016)).toBeCloseTo(0.016, 4)
  })
  it('adapts to another frame rate and never returns nothing', () => {
    const pacer = new Pacer()
    for (let i = 0; i < 50; i++) pacer.next(0.033)
    let last = 0
    for (let i = 0; i < 80; i++) { last = pacer.next(0.007); expect(last).toBeGreaterThan(0) }
    expect(last).toBeCloseTo(0.007, 3)
  })
})
