/** Finds the ground: large, flat things that do not move. Buildings, props, cars and streets do not count. */
import { Ray } from '@babylonjs/core/Culling/ray'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { EntityDef } from '@studio/runtime/types'
import type { World } from '@studio/runtime/world'
import { GROUND_TAG, NOT_GROUND_TAG } from './tools'

interface Surface { mesh: AbstractMesh; minX: number; maxX: number; minZ: number; maxZ: number }
/** Whether an entity may carry a street. */
export function canBeGround({ components: c, tags }: EntityDef): boolean {
  if (tags?.includes(GROUND_TAG)) return true
  return !!c.mesh && !c.streets && c.mesh.kind !== 'building' && c.mesh.kind !== 'car' && !tags?.includes(NOT_GROUND_TAG) && c.physics?.body !== 'dynamic' && c.physics?.body !== 'kinematic' && !c.physics?.trigger
}
export class GroundFinder {
  private surfaces: Surface[] | null = null
  private readonly ray = new Ray(Vector3.Zero(), Vector3.Down(), 1e5)
  constructor(private readonly world: World) {}
  /** Something has changed; look again the next time. */
  forget(): void { this.surfaces = null }

  private find(): Surface[] {
    const all = [...this.world.entities.values()].filter(e => e.node.isEnabled(true) && canBeGround(e.def)), marked = all.filter(e => e.def.tags?.includes(GROUND_TAG)), out: Surface[] = []
    for (const e of marked.length ? marked : all) for (const mesh of e.meshes) {
      if (!mesh.getTotalVertices()) continue
      mesh.computeWorldMatrix(true)
      const { minimumWorld: a, maximumWorld: b } = mesh.getBoundingInfo().boundingBox, wide = Math.min(b.x - a.x, b.z - a.z)
      // Walls, lamp posts and houses are higher than they are wide; kerbs and rugs are too small.
      if (!marked.length && (wide < 8 || b.y - a.y > wide * 0.5)) continue
      out.push({ mesh, minX: a.x, maxX: b.x, minZ: a.z, maxZ: b.z })
    }
    return out
  }
  /** Height of the ground at a place: with `y`, the highest one up to a little above that; else the highest of all. */
  at(x: number, z: number, y?: number): number | null {
    this.surfaces ??= this.find()
    let best: number | null = null, above: number | null = null
    for (const s of this.surfaces) {
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ || s.mesh.isDisposed()) continue
      this.ray.origin.set(x, 1e4, z)
      let from = 1e4
      // Several layers of one mesh, such as a cave: go on below each hit.
      for (let i = 0; i < 6; i++) {
        this.ray.origin.y = from
        const hit = this.ray.intersectsMesh(s.mesh, false)
        if (!hit.hit || !hit.pickedPoint) break
        const h = hit.pickedPoint.y
        if (y === undefined || h <= y + 3) { if (best === null || h > best) best = h; break }
        if (above === null || h < above) above = h
        from = h - 0.05
      }
    }
    return best ?? above
  }
  /** First ground along a ray from the camera. */
  along(ray: Ray): Vector3 | null {
    this.surfaces ??= this.find()
    let best: Vector3 | null = null, least = Infinity
    for (const s of this.surfaces) {
      if (s.mesh.isDisposed()) continue
      const hit = ray.intersectsMesh(s.mesh, false)
      if (hit.hit && hit.pickedPoint && hit.distance < least) { least = hit.distance; best = hit.pickedPoint }
    }
    return best
  }
}
