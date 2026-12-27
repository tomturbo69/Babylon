import { VertexBuffer } from '@babylonjs/core/Buffers/buffer'
import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { Geometry } from '@babylonjs/core/Meshes/geometry'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { Scene } from '@babylonjs/core/scene'
import { describe, expect, it } from 'vitest'
import { readVertices } from '../src/vertices'

describe('reading vertices', () => {
  const engine = new NullEngine(), scene = new Scene(engine), total = 20, stride = 24
  const bytes = new Uint8Array(8 + total * stride).map((_, i) => (i * 73 + (i >> 3) * 31) % 256)
  for (const type of ['BYTE', 'UNSIGNED_BYTE', 'SHORT', 'UNSIGNED_SHORT'] as const) for (const normalized of [true, false]) for (const part of [false, true])
    it(`${type}${normalized ? ', normalized' : ''}${part ? ', part of a larger file' : ''}: like Babylon`, () => {
      const mesh = new Mesh('m', scene), geometry = new Geometry('g', scene), data = part ? bytes.subarray(8) : bytes.slice(8)
      geometry.setVerticesBuffer(new VertexBuffer(engine, data, 'position', { size: 3, type: VertexBuffer[type], normalized, stride, offset: 4, useBytes: true, updatable: false, postponeInternalCreation: true } as never), total)
      geometry.applyToMesh(mesh)
      expect(mesh.getTotalVertices()).toBe(total)
      const got = readVertices(mesh, 'position')!
      expect(got.length).toBe(total * 3)
      expect([...Array.from(got)]).toEqual([...mesh.getVerticesData('position')!])
    })
  it('floats and missing kinds are left to Babylon', () => {
    const mesh = new Mesh('m', scene)
    mesh.setVerticesData('position', [1, 2, 3, 4, 5, 6])
    expect([...Array.from(readVertices(mesh, 'position')!)]).toEqual([1, 2, 3, 4, 5, 6])
    expect(readVertices(mesh, 'color')).toBeNull()
  })
})
