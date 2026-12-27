import { Matrix } from '@babylonjs/core/Maths/math.vector'
import { expect, it } from 'vitest'
import { defaultStreets } from '@studio/runtime/defaults'
import type { BuildingMesh, GrassArea } from '@studio/runtime/types'
import { generateBuildings } from './generate'
import { fillGrass } from './grassfill'
import { addStreet, STYLES } from './ops'

const p = (x: number, z: number) => ({ x, y: 0.08, z })
const covers = (areas: GrassArea[], x: number, z: number) => areas.some(a => {
  const t = (a.yaw * Math.PI) / 180, dx = x - a.x, dz = z - a.z
  return Math.abs(dx * Math.cos(t) - dz * Math.sin(t)) <= a.width / 2 && Math.abs(dx * Math.sin(t) + dz * Math.cos(t)) <= a.depth / 2
})

it('grows from the pavement to the walls and between the buildings, but not on streets', () => {
  const def = defaultStreets()
  addStreet(def, [p(0, 0), p(120, 0)], 'line', STYLES[0]!.style)
  addStreet(def, [p(60, -40), p(60, 40)], 'line', STYLES[0]!.style)
  def.buildings.density = 1
  const made = generateBuildings(def).map(e => { const m = e.components.mesh as BuildingMesh; return { x: e.transform.position.x, z: e.transform.position.z, yaw: (e.transform.rotation.y * Math.PI) / 180, width: m.width, depth: m.depth } })
  const areas = fillGrass(def, Matrix.Identity(), made)
  const half = 3.5 + 0.35 + STYLES[0]!.style.sidewalk!, front = half + def.buildings.setback
  expect(areas.length).toBeGreaterThan(0)
  for (let x = 8; x < 48; x += 0.37) for (const side of [-1, 1]) {
    // No bare line in front of the walls, nor along the pavement.
    expect(covers(areas, x, side * (half + 0.05)), `pavement at ${x}`).toBe(true)
    expect(covers(areas, x, side * (front - 0.05)), `front at ${x}`).toBe(true)
  }
  for (let x = 1; x < 119; x += 0.9) expect(covers(areas, x, 0), 'on the street').toBe(false)
  for (let z = -39; z < 39; z += 0.9) expect(covers(areas, 60, z), 'on the cross street').toBe(false)
})
