import { expect, it } from 'vitest'
import { defaultGrass, defaultLawn } from '../src/defaults'
import { bladeCorners, grassTile } from '../src/grass'
import { pebbleCorners, pebbleTile } from '../src/pebbles'
import { countOf, densityAt, place, ScatterField } from '../src/scatter'
import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { Scene } from '@babylonjs/core/scene'

const heights = (p: ArrayLike<number>) => Array.from(p).filter((_, i) => i % 3 === 1)

it('simplifies blades and pebbles at every level', () => {
  const def = defaultGrass()
  expect([0, 1, 2].map(level => grassTile(4, 2, 10, def, 3, { min: 0.1, max: 0.2, level: level as 0 | 1 | 2 }).indices!.length / 30)).toEqual([14, 3, 1])
  expect([0, 1, 2].map(level => pebbleTile(4, 2, 10, 0.05, 0.1, level, 3).indices!.length / 30)).toEqual([80, 20, 8])
})

it('keeps blades between the smallest and the largest size', () => {
  const tips = heights(grassTile(4, 2, 200, defaultGrass(), 5, { min: 0.3, max: 0.4 }).positions!)
  expect(Math.max(...tips)).toBeLessThanOrEqual(0.4)
  expect(Math.max(...tips)).toBeGreaterThan(0.3)
})

it('thins with distance without moving what stays', () => {
  const piece = { width: 4, area: { depth: 2 }, seed: 9 }, lawn = defaultLawn()
  const [near, middle, far] = [0, 1, 2].map(level => countOf(piece, densityAt(lawn, level))) as [number, number, number]
  expect(near).toBeGreaterThan(middle)
  expect(middle).toBeGreaterThan(far)
  // The roots of the fewer are the first of the many.
  const roots = (n: number) => Array.from(grassTile(4, 2, n, defaultGrass(), 9, { min: 0.1, max: 0.2 }).positions!).slice(0, far * bladeCorners(0) * 3)
  expect(roots(far)).toEqual(roots(near))
})

it('sets every blade and stone on the ground below, and none where there is no ground', () => {
  const p = { area: { x: 10, y: 0.2, z: 0, yaw: 30, width: 4, depth: 2 }, offset: 0 }, ground = (x: number) => (x > 10.5 ? null : x * 0.1)
  for (const level of [0, 1, 2] as const) for (const [tile, corners, base] of [
    [grassTile(4, 2, 60, defaultGrass(), 7, { min: 0.1, max: 0.2, level }), bladeCorners(level), 2],
    [pebbleTile(4, 2, 60, 0.05, 0.05, level, 7), pebbleCorners(level), pebbleCorners(level)],
  ] as const) {
    const into = { positions: [] as number[], normals: [] as number[], colors: [] as number[], indices: [] as number[] }
    place(into, tile, p, 8, 0, corners, base, (x, _y, z) => { const y = ground(x); return y === null ? null : new Vector3(x, y, z) })
    const count = into.positions.length / 3 / corners
    expect(count).toBeGreaterThan(0)
    expect(count).toBeLessThan(60)
    expect(into.colors.length / 4).toBe(into.positions.length / 3)
    expect(into.indices.length / count).toBe(tile.indices!.length / 60)
    expect(Math.max(...into.indices)).toBe(into.positions.length / 3 - 1)
    for (let k = 0; k < count; k++) {
      let x = 0, y = 0
      for (let i = k * corners; i < k * corners + base; i++) { x += into.positions[i * 3]! / base; y += into.positions[i * 3 + 1]! / base }
      expect(x + 8).toBeLessThanOrEqual(10.5)
      expect(Math.abs(y - (x + 8) * 0.1)).toBeLessThan(0.03)
    }
  }
})

it('lays no floor, follows the ground when it changes and leaves areas far above it bare', () => {
  const scene = new Scene(new NullEngine()), root = new Mesh('grass', scene)
  root.metadata = { entityId: 'grass' }; root.position.y = 1
  const camera = new TargetCamera('eye', new Vector3(0, 2, -3), scene); scene.activeCamera = camera
  let height = 0
  const casters = new Set<unknown>()
  const ground = { version: 1, at: () => height }
  const area = { x: 0, y: 0.2, z: 0, yaw: 0, width: 4, depth: 2 }
  const field = new ScatterField(root, { ...defaultGrass(), areas: [area, { ...area, y: 30 }] }, false, ground, { setFineCaster: (m, on) => { on ? casters.add(m) : casters.delete(m) } })
  const look = () => {
    for (let i = 0; i < 3; i++) scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene)
    const made = scene.meshes.filter(m => m !== root && m.isVisible)
    return { names: [...new Set(made.map(m => m.name))].sort(), low: Math.min(...made.filter(m => m.name === 'Grass blades').flatMap(m => { m.computeWorldMatrix(true); const y = m.getWorldMatrix().m[13]!; return heights(m.getVerticesData('position')!).map(v => v + y) })) }
  }
  const first = look()
  expect(first.names).toEqual(['Grass blades', 'Pebbles'])
  expect(first.low).toBeCloseTo(0)
  expect(casters.size).toBe(2)
  height = 0.5; ground.version++
  expect(look().low).toBeCloseTo(0.5)
  height = -20; ground.version++
  expect(look().names).toEqual([])
  expect(casters.size).toBe(0)
  field.dispose()
  expect(scene.meshes).toEqual([root])
})
