import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder'
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { Scene } from '@babylonjs/core/scene'
import { createEntity } from '@studio/runtime/defaults'
import type { World } from '@studio/runtime/world'
import { expect, it } from 'vitest'
import { GroundFinder } from './ground'

it('finds the ground below things, on slopes and in layers', () => {
  const scene = new Scene(new NullEngine()), entities = new Map<string, unknown>()
  const add = (id: string, mesh: ReturnType<typeof CreateBox>, tags?: string[]) => entities.set(id, { def: createEntity({ id, name: id, tags, components: { mesh: { kind: 'primitive', shape: 'box' } } }), node: mesh, meshes: [mesh] })
  const land = CreateGround('land', { width: 200, height: 200, subdivisions: 40 }, scene), at = land.getVerticesData('position')!
  land.setVerticesData('position', at.map((v, i) => (i % 3 === 1 ? at[i - 1]! * 0.1 : v))); land.refreshBoundingInfo()
  add('land', land)
  const tower = CreateBox('tower', { width: 10, depth: 10, height: 40 }, scene); add('tower', tower)
  const deck = CreateBox('deck', { width: 30, depth: 30, height: 1 }, scene); deck.position.set(50, 20, 0); add('deck', deck)
  const ground = new GroundFinder({ entities } as unknown as World)
  expect(ground.at(0, 0)).toBeCloseTo(0)
  expect(ground.at(33.3, -71.2)).toBeCloseTo(3.33)
  expect(ground.at(50, 0)).toBeCloseTo(20.5)
  expect(ground.at(50, 0, 6)).toBeCloseTo(5)
  expect(ground.at(500, 0)).toBeNull()
  const { version } = ground
  // Something else has changed.
  tower.position.x = 3; ground.forget()
  expect(ground.version).toBe(version)
  land.position.y = 2; ground.forget()
  expect(ground.version).not.toBe(version)
  expect(ground.at(33.3, -71.2)).toBeCloseTo(5.33)
})
