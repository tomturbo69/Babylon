/**
 * Grass and pebbles over many rectangles, in three levels by distance: under 10 m, under 50 m and beyond.
 * Everything stands on the ground of the scene below or above its rectangle, and nothing grows where there is none.
 * Each level has its own density and simpler shapes. A square is built when the camera first needs it at a level.
 */
import { BoundingInfo } from '@babylonjs/core/Culling/boundingInfo'
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Observer } from '@babylonjs/core/Misc/observable'
import type { Scene } from '@babylonjs/core/scene'
import { defaultLawn, defaultPebbles } from './defaults'
import { pebbleCorners, pebbleMaterial, pebbleTile } from './pebbles'
import { bladeCorners, disposeGrassMaterial, grassMaterials, grassTile, type GrassLevel } from './grass'
import type { GroundFinder } from './ground'
import type { ShadowController } from './shadows'
import { buildingRandom } from './streets/buildings'
import type { GrassArea, GrassPatchDef, ScatterDef } from './types'

/** Metres of the squares that are built and switched as one. */
const CELL = 8
/** Metres along an area that are sown from one seed. */
const PIECE = 4
/** Metres from the camera at which the middle and the far level begin. */
export const LEVELS = [10, 50] as const
/** Metres a square has to be past a boundary before it changes back, so that it does not flicker. */
const SLACK = 1.5
/** Metres the ground may be above or below a rectangle; what is farther belongs to something else, such as the land below a bridge. */
const REACH = 3

type Kind = 'lawn' | 'pebbles'
type Piece = { area: GrassArea; offset: number; width: number; seed: number }
interface Cell { pieces: Piece[]; /** The ground has changed since it was sown. */ stale: Record<Kind, boolean>; x: number; z: number; min: Vector3; max: Vector3; level: Record<Kind, number>; meshes: Record<Kind, (Mesh | null | undefined)[]> }

/** Lower densities keep the first of the same sequence, so nothing jumps when the level changes. */
export function countOf(piece: { width: number; area: { depth: number }; seed: number }, density: number): number {
  return Math.floor(piece.width * piece.area.depth * Math.max(0, density) + buildingRandom(piece.seed ^ 0x5eed)())
}
export const densityAt = (s: ScatterDef, level: number): number => [s.density, s.density10, s.density50][level]!

interface Sheet { positions: number[]; normals: number[]; colors: number[]; indices: number[] }
/** Where something at a place in the space of the field has to stand; null = nowhere. */
export type Seat = (x: number, y: number, z: number) => Vector3 | null
/** Moves a tile made around the origin to its place in a square. Its blades or stones have `corners` each; the middle of the first `base` of them is what goes on the ground. */
export function place(into: Sheet, tile: VertexData, p: Pick<Piece, 'area' | 'offset'>, cx: number, cz: number, corners: number, base: number, seat: Seat): void {
  const yaw = (p.area.yaw * Math.PI) / 180, c = Math.cos(yaw), s = Math.sin(yaw), ox = p.area.x + c * p.offset, oz = p.area.z - s * p.offset
  const q = tile.positions!, n = tile.normals!, colors = tile.colors!, order = tile.indices!, count = q.length / 3 / corners, each = order.length / count
  for (let k = 0; k < count; k++) {
    const first = k * corners
    let mx = 0, mz = 0
    for (let i = first; i < first + base; i++) { mx += q[i * 3]! / base; mz += q[i * 3 + 2]! / base }
    const x = ox + c * mx + s * mz, z = oz - s * mx + c * mz, foot = seat(x, p.area.y, z)
    if (!foot) continue
    const at = into.positions.length / 3 - first, dx = ox + foot.x - x - cx, dz = oz + foot.z - z - cz
    for (let i = first * 3; i < (first + corners) * 3; i += 3) {
      into.positions.push(dx + c * q[i]! + s * q[i + 2]!, foot.y + q[i + 1]!, dz - s * q[i]! + c * q[i + 2]!)
      into.normals.push(c * n[i]! + s * n[i + 2]!, n[i + 1]!, -s * n[i]! + c * n[i + 2]!)
    }
    for (let i = first * 4; i < (first + corners) * 4; i++) into.colors.push(colors[i]!)
    for (let i = k * each; i < (k + 1) * each; i++) into.indices.push(at + order[i]!)
  }
}

export class ScatterField {
  private readonly def: GrassPatchDef
  private readonly settings: Record<Kind, ScatterDef>
  private readonly cells: Cell[] = []
  private readonly still: PBRMaterial
  private readonly moving: PBRMaterial
  private readonly stone: PBRMaterial
  /** The ground and the place of the field that the squares were sown for. */
  private version = -1
  private readonly placed = new Matrix()
  private readonly back = new Matrix()
  private readonly observer: Observer<Scene>

  constructor(private readonly root: Mesh, def: GrassPatchDef, private readonly pickable: boolean, private readonly ground: Pick<GroundFinder, 'at' | 'version'>, private readonly shadows: Pick<ShadowController, 'setFineCaster'>) {
    this.def = { ...def }
    this.settings = { lawn: { ...defaultLawn(), ...def.lawn }, pebbles: { ...defaultPebbles(), ...def.pebbles } }
    const scene = root.getScene()
    // The wind is gone where the middle level begins.
    const { still, moving } = grassMaterials(scene, { ...def, bladeHeight: Math.max(this.settings.lawn.maxSize, 0.03), windDistance: LEVELS[0] })
    this.still = still; this.moving = moving
    this.stone = pebbleMaterial(scene)
    this.sort(def.areas ?? [])
    this.observer = scene.onBeforeActiveMeshesEvaluationObservable.add(() => this.update())
  }
  /** Any change builds anew; squares are only made as they are seen. */
  reconfigure(next: GrassPatchDef): boolean { return JSON.stringify(this.def) === JSON.stringify(next) }

  private sort(areas: readonly GrassArea[]): void {
    const cells = new Map<string, Cell>(), tallest = Math.max(this.settings.lawn.maxSize, this.settings.pebbles.maxSize)
    areas.forEach((area, a) => {
      const n = Math.max(1, Math.ceil(area.width / PIECE)), width = area.width / n, yaw = (area.yaw * Math.PI) / 180
      for (let i = 0; i < n; i++) {
        const offset = (i + 0.5) * width - area.width / 2, x = area.x + Math.cos(yaw) * offset, z = area.z - Math.sin(yaw) * offset
        const col = Math.floor(x / CELL), row = Math.floor(z / CELL), key = `${col}:${row}`, reach = Math.hypot(width, area.depth) / 2
        let cell = cells.get(key)
        if (!cell) cells.set(key, cell = { pieces: [], stale: { lawn: false, pebbles: false }, x: (col + 0.5) * CELL, z: (row + 0.5) * CELL, min: new Vector3(Infinity, Infinity, Infinity), max: new Vector3(-Infinity, -Infinity, -Infinity), level: { lawn: -1, pebbles: -1 }, meshes: { lawn: [], pebbles: [] } })
        cell.pieces.push({ area, offset, width, seed: (this.def.seed | 0) ^ Math.imul(a * 64 + i + 1, 73856093) })
        cell.min.minimizeInPlaceFromFloats(x - reach, area.y, z - reach); cell.max.maximizeInPlaceFromFloats(x + reach, area.y + tallest * 1.3, z + reach)
      }
    })
    this.cells.push(...cells.values())
  }
  private mesh(name: string, material: PBRMaterial, from: Sheet, x: number, z: number): Mesh {
    const mesh = new Mesh(name, this.root.getScene()), data = new VertexData()
    data.positions = from.positions; data.normals = from.normals; data.colors = from.colors; data.indices = from.indices
    data.applyToMesh(mesh)
    mesh.parent = this.root; mesh.position.set(x, 0, z); mesh.isPickable = this.pickable; mesh.metadata = { entityId: this.root.metadata.entityId }
    mesh.receiveShadows = true; mesh.material = material
    // Room for the tips that the wind bends.
    const box = mesh.getBoundingInfo().boundingBox, pad = new Vector3(this.settings.lawn.maxSize, 0, this.settings.lawn.maxSize)
    mesh.setBoundingInfo(new BoundingInfo(box.minimum.subtract(pad), box.maximum.add(pad)))
    return mesh
  }
  private readonly seat: Seat = (x, y, z) => {
    const p = Vector3.TransformCoordinatesFromFloatsToRef(x, y, z, this.placed, new Vector3()), height = this.ground.at(p.x, p.z, p.y)
    if (height === null || Math.abs(height - p.y) > REACH) return null
    p.y = height
    return Vector3.TransformCoordinatesToRef(p, this.back, p)
  }
  /** Whether there is ground at the middle or a corner; saves making blades that would all be dropped. */
  private grounded({ area, offset, width }: Piece): boolean {
    const yaw = (area.yaw * Math.PI) / 180, c = Math.cos(yaw), s = Math.sin(yaw), w = width / 2, d = area.depth / 2
    return [[0, 0], [-w, -d], [w, -d], [w, d], [-w, d]].some(([u, v]) => this.seat(area.x + c * (offset + u!) + s * v!, area.y, area.z - s * (offset + u!) + c * v!))
  }
  /** Null when there is nothing to sow at this level. */
  private build(cell: Cell, kind: Kind, level: number): Mesh | null {
    const s = this.settings[kind], density = densityAt(s, level), into: Sheet = { positions: [], normals: [], colors: [], indices: [] }
    const min = Math.max(0.005, Math.min(s.minSize, s.maxSize)), max = Math.max(min, s.maxSize)
    for (const p of cell.pieces) {
      const count = countOf(p, density)
      if (!count || !this.grounded(p)) continue
      const tile = kind === 'lawn'
        ? grassTile(p.width, p.area.depth, count, this.def, p.seed, { min, max, level: level as GrassLevel })
        : pebbleTile(p.width, p.area.depth, count, min, max, level, p.seed ^ 0x57013)
      const corners = kind === 'lawn' ? bladeCorners(level) : pebbleCorners(level)
      place(into, tile, p, cell.x, cell.z, corners, kind === 'lawn' ? 2 : corners, this.seat)
    }
    if (!into.indices.length) return null
    const mesh = this.mesh(kind === 'lawn' ? 'Grass blades' : 'Pebbles', kind === 'lawn' ? this.still : this.stone, into, cell.x, cell.z)
    // Beyond the middle level no shadow of theirs would be seen.
    if (level < 2) this.shadows.setFineCaster(mesh, true)
    return mesh
  }
  private clear(meshes: (Mesh | null | undefined)[]): void {
    for (const m of meshes) if (m) { this.shadows.setFineCaster(m, false); m.dispose() }
    meshes.length = 0
  }

  private update(): void {
    const eye = this.root.getScene().activeCamera?.globalPosition
    if (!eye || !this.root.isEnabled()) return
    const world = this.root.computeWorldMatrix()
    if (this.ground.version !== this.version || !world.equals(this.placed)) {
      this.version = this.ground.version
      this.placed.copyFrom(world); world.invertToRef(this.back)
      // What is there stays until it is sown anew.
      for (const cell of this.cells) for (const kind of ['lawn', 'pebbles'] as const) cell.stale[kind] = cell.meshes[kind].length > 0
    }
    /** Squares built in one frame, nearest levels first by the order of the passes. */
    let budget = 4
    for (const cell of this.cells) {
      const min = Vector3.TransformCoordinates(cell.min, world), max = Vector3.TransformCoordinates(cell.max, world)
      const distance = Math.hypot(...(['x', 'y', 'z'] as const).map(k => Math.max(0, Math.min(min[k], max[k]) - eye[k], eye[k] - Math.max(min[k], max[k]))))
      for (const kind of ['lawn', 'pebbles'] as const) {
        const hide = this.settings[kind].hideAt, meshes = cell.meshes[kind], shown = cell.level[kind]
        let wanted = distance >= hide ? -1 : distance < LEVELS[0] ? 0 : distance < LEVELS[1] ? 1 : 2
        // Stay a little longer at the finer level than the boundary says.
        if (shown >= 0 && wanted > shown && distance < LEVELS[shown]! + SLACK) wanted = shown
        if (distance > hide + 20) this.clear(meshes)
        if (wanted >= 0 && (meshes[wanted] === undefined || cell.stale[kind]) && budget > 0) {
          budget--
          const made = this.build(cell, kind, wanted)
          if (cell.stale[kind]) { this.clear(meshes); cell.stale[kind] = false }
          meshes[wanted] = made
        }
        // Until the wanted one is built, what was there stays.
        if (wanted < 0 || meshes[wanted] !== undefined) cell.level[kind] = wanted
        const level = cell.level[kind]
        meshes.forEach((m, i) => { if (m) m.isVisible = i === level })
        const mesh = level >= 0 ? meshes[level] : null
        if (mesh && kind === 'lawn') {
          const material = level === 0 && this.def.windStrength > 0 ? this.moving : this.still
          if (mesh.material !== material) mesh.material = material
        }
      }
    }
  }
  dispose(): void {
    this.root.getScene().onBeforeActiveMeshesEvaluationObservable.remove(this.observer)
    for (const cell of this.cells) for (const meshes of Object.values(cell.meshes)) this.clear(meshes)
    this.still.dispose(); disposeGrassMaterial(this.moving); this.stone.dispose()
  }
}
