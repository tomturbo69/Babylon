import { CreateBoxVertexData } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { CreateCapsuleVertexData } from '@babylonjs/core/Meshes/Builders/capsuleBuilder'
import { CreateCylinderVertexData } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import { CreateGroundVertexData } from '@babylonjs/core/Meshes/Builders/groundBuilder'
import { CreatePlaneVertexData } from '@babylonjs/core/Meshes/Builders/planeBuilder'
import { CreateSphereVertexData } from '@babylonjs/core/Meshes/Builders/sphereBuilder'
import { CreateTorusVertexData } from '@babylonjs/core/Meshes/Builders/torusBuilder'
import { Geometry } from '@babylonjs/core/Meshes/geometry'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Scene } from '@babylonjs/core/scene'
import type { PrimitiveShape } from './types'

const BUILDERS: Record<PrimitiveShape, () => VertexData> = {
  box: () => CreateBoxVertexData({ size: 1 }),
  sphere: () => CreateSphereVertexData({ diameter: 1, segments: 24 }),
  cylinder: () => CreateCylinderVertexData({ height: 1.2, diameter: 1, tessellation: 32 }),
  cone: () => CreateCylinderVertexData({ height: 1.2, diameterTop: 0, diameterBottom: 1, tessellation: 32 }),
  capsule: () => CreateCapsuleVertexData({ height: 2, radius: 0.5, tessellation: 24, capSubdivisions: 8, subdivisions: 1 }),
  torus: () => CreateTorusVertexData({ diameter: 1.2, thickness: 0.32, tessellation: 40 }),
  plane: () => CreatePlaneVertexData({ size: 1 }),
  // Subdivided so that vertex shaders have something to displace.
  ground: () => CreateGroundVertexData({ width: 4, height: 4, subdivisions: 32 }),
}

type VertexWrite = 'setVerticesData' | 'updateVerticesData' | 'setVerticesBuffer' | 'removeVerticesData' | 'setIndices' | 'updateIndices'
const WRITES: VertexWrite[] = ['setVerticesData', 'updateVerticesData', 'setVerticesBuffer', 'removeVerticesData', 'setIndices', 'updateIndices']
const separate = new WeakSet<Geometry>()
const GUARDS = Object.fromEntries(WRITES.map(name => [name, {
  configurable: true, writable: true,
  value(this: Mesh, ...args: unknown[]) {
    const { geometry } = this
    if (geometry && !separate.has(geometry)) {
      const own = geometry.copy(`${geometry.id}:${this.id}`)
      separate.add(own)
      own.applyToMesh(this)
    }
    return (Object.getPrototypeOf(this) as Record<VertexWrite, (...a: unknown[]) => unknown>)[name].apply(this, args)
  },
}]))
/** Entities share vertex data; a script that edits the vertices of this mesh gets a copy first. */
export function protectGeometry(mesh: Mesh): void { Object.defineProperties(mesh, GUARDS) }

/** One GPU geometry per shape, shared by every entity. Babylon frees it with its last mesh. */
export class GeometryLibrary {
  private readonly cache = new Map<string, Geometry>()
  constructor(private readonly scene: Scene) {}
  apply(shape: PrimitiveShape, mesh: Mesh): void { this.share(`primitive:${shape}`, BUILDERS[shape] ?? BUILDERS.box, mesh) }
  /** Gives the mesh the geometry with this key, which is only built if no mesh has it. */
  share(key: string, build: () => VertexData, mesh: Mesh): void {
    let geometry = this.cache.get(key)
    if (!geometry || geometry.isDisposed()) this.cache.set(key, geometry = new Geometry(key, this.scene, build(), false))
    geometry.applyToMesh(mesh)
  }
}
