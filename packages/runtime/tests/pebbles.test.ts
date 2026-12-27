import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import { expect, it } from 'vitest'
import { pebbleTile } from '../src/pebbles'

it('winds every face of a pebble the way Babylon shows the side its normal points to', () => {
  for (const level of [0, 1, 2]) {
    const tile = pebbleTile(4, 4, 30, 0.05, 0.3, level, 7), seen: number[] = []
    VertexData.ComputeNormals(tile.positions!, tile.indices!, seen)
    for (let i = 0; i < seen.length; i += 3) {
      const n = tile.normals!
      expect(seen[i]! * n[i]! + seen[i + 1]! * n[i + 1]! + seen[i + 2]! * n[i + 2]!).toBeGreaterThan(0.9)
    }
  }
})
