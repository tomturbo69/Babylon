/** Finds the ground: large, flat things that do not move. Buildings, props, cars and streets do not count. */
import type { Ray } from '@babylonjs/core/Culling/ray'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { EntityDef } from './types'

/** Marks entities as ground, or as anything but, for measuring. */
export const GROUND_TAG = 'ground', NOT_GROUND_TAG = 'not-ground'
/** What the finder needs of a World. */
interface Place { readonly entities: ReadonlyMap<string, { readonly def: EntityDef; readonly node: TransformNode; readonly meshes: readonly AbstractMesh[] }> }

interface Surface { mesh: AbstractMesh; minX: number; maxX: number; minZ: number; maxZ: number; grid: Grid }
/** The triangles of one mesh as seen from above, sorted into cells, so that a height is found without trying them all. */
class Grid {
  private readonly cells = new Map<number, number[]>()
  private readonly corners: Float64Array
  private readonly size: number
  private readonly columns: number
  constructor(mesh: AbstractMesh, private readonly minX: number, maxX: number, private readonly minZ: number, maxZ: number) {
    const positions = mesh.getVerticesData('position') ?? [], indices = mesh.getIndices() ?? [], m = mesh.getWorldMatrix(), count = Math.floor(indices.length / 3), v = new Vector3()
    this.corners = new Float64Array(count * 9)
    for (let i = 0; i < count * 3; i++) { const k = indices[i]! * 3; Vector3.TransformCoordinatesFromFloatsToRef(positions[k]!, positions[k + 1]!, positions[k + 2]!, m, v); this.corners[i * 3] = v.x; this.corners[i * 3 + 1] = v.y; this.corners[i * 3 + 2] = v.z }
    this.size = Math.max(0.5, Math.sqrt(((maxX - minX) * (maxZ - minZ)) / Math.max(1, count)) * 1.5)
    this.columns = Math.ceil((maxX - minX) / this.size) + 2
    const c = this.corners
    for (let t = 0; t < count; t++) {
      const o = t * 9, x0 = this.column(Math.min(c[o]!, c[o + 3]!, c[o + 6]!)), x1 = this.column(Math.max(c[o]!, c[o + 3]!, c[o + 6]!)), z0 = this.row(Math.min(c[o + 2]!, c[o + 5]!, c[o + 8]!)), z1 = this.row(Math.max(c[o + 2]!, c[o + 5]!, c[o + 8]!))
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) { const key = z * this.columns + x, cell = this.cells.get(key); if (cell) cell.push(o); else this.cells.set(key, [o]) }
    }
  }
  private column(x: number): number { return Math.floor((x - this.minX) / this.size) }
  private row(z: number): number { return Math.floor((z - this.minZ) / this.size) }
  /** Heights of all layers at a place. */
  at(x: number, z: number, found: (y: number) => void): void {
    const c = this.corners
    for (const o of this.cells.get(this.row(z) * this.columns + this.column(x)) ?? []) {
      const ax = c[o]!, az = c[o + 2]!, ux = c[o + 3]! - ax, uz = c[o + 5]! - az, vx = c[o + 6]! - ax, vz = c[o + 8]! - az, det = ux * vz - uz * vx
      // Upright triangles have no height here.
      if (Math.abs(det) < 1e-9) continue
      const p = ((x - ax) * vz - (z - az) * vx) / det, q = ((z - az) * ux - (x - ax) * uz) / det
      if (p < -1e-6 || q < -1e-6 || p + q > 1 + 1e-6) continue
      found(c[o + 1]! + (c[o + 4]! - c[o + 1]!) * p + (c[o + 7]! - c[o + 1]!) * q)
    }
  }
}
/** Whether an entity may carry a street or grass. */
export function canBeGround({ components: c, tags }: EntityDef): boolean {
  if (tags?.includes(GROUND_TAG)) return true
  return !!c.mesh && !c.streets && c.mesh.kind !== 'building' && c.mesh.kind !== 'car' && c.mesh.kind !== 'prop' && !tags?.includes(NOT_GROUND_TAG) && c.physics?.body !== 'dynamic' && c.physics?.body !== 'kinematic' && !c.physics?.trigger
}
export class GroundFinder {
  private surfaces: Surface[] | null = null
  private shape = ''
  private changes = 0
  /** Kept as long as a mesh stays as it is: large terrain takes a while to sort. */
  private readonly grids = new WeakMap<AbstractMesh, { key: string; grid: Grid }>()
  constructor(private readonly world: Place) {}
  /** Something has changed; look again the next time. */
  forget(): void { this.surfaces = null }
  /** Another number whenever the ground itself has changed, for what stands on it. */
  get version(): number { this.surfaces ??= this.find(); return this.changes }

  private find(): Surface[] {
    const all = [...this.world.entities.values()].filter(e => e.node.isEnabled(true) && canBeGround(e.def)), marked = all.filter(e => e.def.tags?.includes(GROUND_TAG)), out: Surface[] = []
    let shape = ''
    for (const e of marked.length ? marked : all) for (const mesh of e.meshes) {
      const vertices = mesh.getTotalVertices()
      if (!vertices) continue
      const matrix = mesh.computeWorldMatrix(true), { minimumWorld: a, maximumWorld: b } = mesh.getBoundingInfo().boundingBox, wide = Math.min(b.x - a.x, b.z - a.z)
      // Walls, lamp posts and houses are higher than they are wide; kerbs and rugs are too small.
      if (!marked.length && (wide < 8 || b.y - a.y > wide * 0.5)) continue
      const key = `${mesh.geometry?.uniqueId ?? 0}:${vertices}:${matrix.m.join()}`
      let known = this.grids.get(mesh)
      if (known?.key !== key) { known = { key, grid: new Grid(mesh, a.x, b.x, a.z, b.z) }; this.grids.set(mesh, known) }
      shape += `${mesh.uniqueId}:${key};`
      out.push({ mesh, minX: a.x, maxX: b.x, minZ: a.z, maxZ: b.z, grid: known.grid })
    }
    if (shape !== this.shape) { this.shape = shape; this.changes++ }
    return out
  }
  /** Height of the ground at a place: with `y`, the highest one up to a little above that; else the highest of all. */
  at(x: number, z: number, y?: number): number | null {
    this.surfaces ??= this.find()
    let best: number | null = null, above: number | null = null
    for (const s of this.surfaces) {
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue
      s.grid.at(x, z, h => { if (y === undefined || h <= y + 3) { if (best === null || h > best) best = h } else if (above === null || h < above) above = h })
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
