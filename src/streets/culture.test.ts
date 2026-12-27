import { expect, it } from 'vitest'
import { defaultStreets } from '@studio/runtime/defaults'
import { buildBuilding, visitDecalReceivers } from '@studio/runtime/streets/buildings'
import { generateParts } from '@studio/runtime/streets/parts'
import type { BuildingMesh, BuildingStyle } from '@studio/runtime/types'
import { erased } from './areas'
import { generateBuildings } from './generate'
import { addStreet, STYLES } from './ops'

const p = (x: number, z: number) => ({ x, y: 0.08, z })
const STYLE_LIST: BuildingStyle[] = ['office', 'apartment', 'deco', 'house', 'warehouse']

it('builds every Thai style, with signs, out of finite geometry', () => {
  for (const style of STYLE_LIST) for (const floors of [1, 4]) {
    const mesh: BuildingMesh = { kind: 'building', culture: 'Thai', style, width: 12, depth: 10, floors, seed: 7 }
    const shapes = buildBuilding(mesh)
    for (const s of [shapes.walls, shapes.glass, shapes.metal, shapes.signs]) expect(s.positions.every(Number.isFinite), style).toBe(true)
    expect(generateParts({ mesh }).some(part => part.name === 'walls'), style).toBe(true)
    let receivers = 0
    visitDecalReceivers(mesh, () => receivers++)
    expect(receivers, style).toBeGreaterThan(0)
  }
  expect(buildBuilding({ kind: 'building', culture: 'Thai', style: 'apartment', width: 12, depth: 10, floors: 3 }).signs.empty).toBe(false)
  expect(buildBuilding({ kind: 'building', style: 'apartment', width: 12, depth: 10, floors: 3 }).signs.empty).toBe(true)
})

it('takes the culture from the painted area, and lines Thai shophouses up wall to wall', () => {
  const def = defaultStreets()
  addStreet(def, [p(0, 0), p(300, 0)], 'line', STYLES[0]!.style)
  def.buildings.density = 1
  def.areas = [
    { center: p(50, 0), radius: 55, area: 'City', use: 'Neighborhood', floors: 3, depth: 12, culture: 'Thai' },
    { center: p(160, 0), radius: 45, area: 'City', use: 'Police Station', floors: 3, depth: 18, culture: 'Thai' },
  ]
  const made = generateBuildings(def), meshes = made.map(e => e.components.mesh as BuildingMesh)
  expect(made.some(e => e.name.startsWith('Thai City Shophouse'))).toBe(true)
  expect(meshes.some(m => m.sign === 'police' && m.culture === 'Thai')).toBe(true)
  expect(meshes.some(m => m.culture === undefined)).toBe(true)
  const row = made.filter(e => e.name.includes('Shophouse') && e.transform.position.z > 0 && e.transform.position.x < 100).sort((a, b) => a.transform.position.x - b.transform.position.x)
  for (let i = 1; i < row.length; i++) {
    const [a, b] = [row[i - 1]!, row[i]!], width = (e: typeof a) => (e.components.mesh as BuildingMesh).width
    expect(width(a) % 4).toBe(0)
    expect(b.transform.position.x - a.transform.position.x - (width(a) + width(b)) / 2).toBeLessThan(0.2)
  }
})

it('erases the painted spots under the brush and no others', () => {
  const spot = { center: p(0, 0), radius: 80, area: 'City', use: 'Neighborhood', floors: 3, depth: 12 } as const
  expect(erased(spot, p(0, 0), [p(30, 0)], 10)).toBe(true)
  expect(erased(spot, p(0, 0), [p(70, 0)], 10)).toBe(false)
  expect(erased(spot, p(0, 0), [p(70, 0)], 100)).toBe(true)
})
