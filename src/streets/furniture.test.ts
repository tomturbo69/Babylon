import { describe, expect, it } from 'vitest'
import { defaultStreets } from '@studio/runtime/defaults'
import { layStreets } from '@studio/runtime/streets/layout'
import type { PropKind } from '@studio/runtime/types'
import { generateFurniture } from './furniture'
import { addStreet, STYLES } from './ops'

const p = (x: number, z: number) => ({ x, y: 0.08, z })
const town = () => {
  const d = defaultStreets()
  addStreet(d, [p(-100, 0), p(100, 0)], 'line', { ...STYLES[0]!.style, sidewalk: 2.5 })
  addStreet(d, [p(0, -100), p(0, 100)], 'line', { ...STYLES[0]!.style, sidewalk: 2.5 })
  return d
}
const kind = (e: ReturnType<typeof generateFurniture>[number]) => (e.components.mesh as { prop: PropKind }).prop

describe('street furniture', () => {
  it('stands lamps on both pavements at about the wanted distance, and nothing on a road', () => {
    const d = town()
    d.buildings.furniture = { spacing: 20, bins: 4, bags: 4, benches: 2, planters: 2 }
    const made = generateFurniture(d), lamps = made.filter(e => kind(e) === 'lamp')
    const north = lamps.filter(e => e.transform.position.x < -10 && e.transform.position.z > 0).map(e => e.transform.position.x).sort((a, b) => a - b)
    const south = lamps.filter(e => e.transform.position.x < -10 && e.transform.position.z < 0)
    expect(south).toHaveLength(north.length)
    expect(north.length).toBeGreaterThanOrEqual(3)
    for (let i = 1; i < north.length; i++) expect(north[i]! - north[i - 1]!).toBeGreaterThan(15)
    for (let i = 1; i < north.length; i++) expect(north[i]! - north[i - 1]!).toBeLessThan(25)
    const roads = [...layStreets(d).segments.values()]
    for (const e of made) for (const l of roads) expect(l.path.nearest(e.transform.position.x, e.transform.position.z).distance).toBeGreaterThan(Math.max(l.section.right, -l.section.left))
    expect(new Set(made.map(kind))).toEqual(new Set(['lamp', 'bin', 'bags', 'bench', 'planter']))
    expect(made.every(e => e.tags?.includes('breakable'))).toBe(true)
  })
  it('makes only what is asked for, the same each time', () => {
    const d = town()
    d.buildings.furniture = { lamps: false, bins: 3, bags: 0, benches: 0, planters: 0 }
    const made = generateFurniture(d)
    expect(made.length).toBeGreaterThan(5)
    expect(made.every(e => kind(e) === 'bin')).toBe(true)
    expect(generateFurniture(d).map(e => e.transform)).toEqual(made.map(e => e.transform))
  })
})
