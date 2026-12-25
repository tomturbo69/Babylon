import { Mesh, Quaternion, Vector3, VertexBuffer, VertexData, type TransformNode } from '@babylonjs/core'
import { enter } from './body'
import { G } from './state'
import type { Rider } from './riders'
import type Vehicle from '../Vehicle'

/** One pane of a kind of car: its triangles in the axes of the car, and which triangles of the mesh they are. */
export interface Pane { points: Float32Array; triangles: number[]; centre: Vector3; size: number; /** Laminated: cracks, but stays. */ tough: boolean }
interface Shell { solid: Float32Array; panes: Pane[] }
/** What a bullet does to a car on its way. Points and normals are in the axes of the car. */
export interface Passage {
  /** Panes it goes through, and sheet metal it pierces before it meets somebody. */
  panes: { pane: number; distance: number; at: Vector3; normal: Vector3 }[]
  holes: { distance: number; at: Vector3; normal: Vector3 }[]
  /** Where it ends: at a person or in the car. Undefined if it only passed through the windows. */
  end: { distance: number; at: Vector3; normal: Vector3; rider?: Rider; hero?: boolean; part?: number; harm: number; /** What is behind the person: blood lands there. */ behind?: { at: Vector3; normal: Vector3; pane?: number } } | null
}

const shells = new Map<string, Shell>()
const from = new Vector3(), way = new Vector3(), turn = new Quaternion(), entry = { distance: 0 }

/** Reads the triangles of a car once per kind. */
function shellOf(car: Vehicle): Shell {
  const known = shells.get(car.kind)
  if (known) return known
  const solid: number[] = [], shell: Shell = { solid: new Float32Array(), panes: [] }, toCar = car.frame.computeWorldMatrix(true).clone().invert(), p = new Vector3()
  for (const m of car.entity.meshes) {
    const name = m.material?.name ?? ''
    if (!(m instanceof Mesh) || !m.getTotalVertices() || !/^(Paint|Parts|Glass)/.test(name) || /Rotor|Prop/.test(m.parent?.name + m.name)) continue
    const at = m.getVerticesData(VertexBuffer.PositionKind)!, index = m.getIndices()!, own = m.computeWorldMatrix(true).multiply(toCar), points = new Float32Array(at.length)
    for (let i = 0; i < at.length; i += 3) { Vector3.TransformCoordinatesFromFloatsToRef(at[i]!, at[i + 1]!, at[i + 2]!, own, p); points[i] = p.x; points[i + 1] = p.y; points[i + 2] = p.z }
    if (!name.startsWith('Glass')) { for (let i = 0; i < index.length; i++) { const k = index[i]! * 3; solid.push(points[k]!, points[k + 1]!, points[k + 2]!) } continue }
    // Triangles that share a corner are one pane.
    const group = new Map<string, number>(), parent: number[] = [], root = (k: number): number => (parent[k] === k ? k : (parent[k] = root(parent[k]!)))
    for (let t = 0; t * 3 < index.length; t++) {
      parent.push(t)
      for (let c = 0; c < 3; c++) { const k = index[t * 3 + c]! * 3, key = [points[k]!, points[k + 1]!, points[k + 2]!].map(v => Math.round(v * 500)).join(), other = group.get(key); if (other === undefined) group.set(key, t); else parent[root(t)] = root(other) }
    }
    const lists = new Map<number, number[]>()
    parent.forEach((_, t) => { const r = root(t); lists.set(r, [...(lists.get(r) ?? []), t]) })
    for (const triangles of lists.values()) {
      const list = triangles.flatMap(t => [0, 1, 2].flatMap(c => { const k = index[t * 3 + c]! * 3; return [points[k]!, points[k + 1]!, points[k + 2]!] })), centre = new Vector3()
      for (let i = 0; i < list.length; i += 3) centre.addInPlaceFromFloats(list[i]!, list[i + 1]!, list[i + 2]!)
      centre.scaleInPlace(3 / list.length)
      const wide = list.reduce((w, v, i) => (i % 3 === 0 ? Math.max(w, Math.abs(v - centre.x)) : w), 0), long = list.reduce((w, v, i) => (i % 3 === 2 ? Math.max(w, Math.abs(v - centre.z)) : w), 0)
      shell.panes.push({ points: new Float32Array(list), triangles, centre, size: Math.max(wide, long), tough: wide > 0.35 && centre.z > car.spec.seat[2] })
    }
  }
  shell.solid = new Float32Array(solid)
  shells.set(car.kind, shell)
  return shell
}

/** Distances along the ray at which it meets triangles, the nearest one first in `out`. Returns the normal of the nearest. */
function meet(list: Float32Array, range: number, all: number[] | null, normal: Vector3): number {
  let best = range
  const ox = from.x, oy = from.y, oz = from.z, dx = way.x, dy = way.y, dz = way.z
  for (let i = 0; i < list.length; i += 9) {
    const ax = list[i]!, ay = list[i + 1]!, az = list[i + 2]!, e1x = list[i + 3]! - ax, e1y = list[i + 4]! - ay, e1z = list[i + 5]! - az, e2x = list[i + 6]! - ax, e2y = list[i + 7]! - ay, e2z = list[i + 8]! - az
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz
    if (det > -1e-9 && det < 1e-9) continue
    const k = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - az, u = (tx * px + ty * py + tz * pz) * k
    if (u < 0 || u > 1) continue
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (dx * qx + dy * qy + dz * qz) * k
    if (v < 0 || u + v > 1) continue
    const t = (e2x * qx + e2y * qy + e2z * qz) * k
    if (t < 0 || t > range) continue
    all?.push(t)
    if (t < best) { best = t; normal.set(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x) }
  }
  if (best < range) { normal.normalize(); if (Vector3.Dot(normal, way) > 0) normal.scaleInPlace(-1) }
  return best
}

/** Follows a bullet through a car. Null if it does not touch it. */
export function pierce(car: Vehicle, start: Vector3, direction: Vector3, range: number): Passage | null {
  const p = car.node.position, reach = car.spec.size[2] / 2 + 1.2, x = p.x - start.x, y = p.y + 0.8 - start.y, z = p.z - start.z, near = x * direction.x + y * direction.y + z * direction.z
  if (near < -reach || near > range + reach || x * x + y * y + z * z - near * near > reach * reach) return null
  const q = car.attitude
  turn.set(-q.x, -q.y, -q.z, q.w)
  start.subtractToRef(car.onFrame(0, 0, 0, relative), from); from.applyRotationQuaternionInPlace(turn)
  way.copyFrom(direction).applyRotationQuaternionInPlace(turn)
  // The part of the ray that can matter.
  const last = Math.min(range, near + reach)
  const shell = shellOf(car), at = (t: number) => from.add(way.scale(t)), out: Passage = { panes: [], holes: [], end: null }

  // Who sits in the way?
  let person = last, rider: Rider | undefined, hero = false, part = -1
  for (const r of car.riders) {
    const [sx, sy, sz] = r.seat
    from.subtractFromFloatsToRef(sx, sy, sz, relative)
    const k = enter(r.body, relative, way, person, entry, 0.015)
    if (k >= 0) { person = entry.distance; rider = r; part = k; hero = false }
  }
  const player = G.player
  if (player?.car === car) { const hit = player.meets(start, direction, person); if (hit) { person = hit.distance; hero = true; rider = undefined; part = -2 } }
  const someone = hero || !!rider

  const solids: number[] = [], normal = new Vector3(), first = meet(shell.solid, last, someone ? solids : null, normal)
  shell.panes.forEach((pane, k) => {
    if (car.broken.has(k)) return
    const n = new Vector3(), t = meet(pane.points, last, null, n)
    if (t < last) out.panes.push({ pane: k, distance: t, at: at(t), normal: n })
  })
  if (someone) {
    // Doors and seats slow a bullet down. Through the engine or the whole length of the car it does not get.
    const before = solids.filter(t => t < person), metal = before.length > 0
    if (!metal || (person - first < 1.5 && before.length < 9)) {
      const beyond = solids.filter(t => t > person + 0.1).sort((a, b) => a - b)[0] ?? Infinity, pane = out.panes.filter(w => w.distance > person + 0.1).sort((a, b) => a.distance - b.distance)[0]
      let behind: NonNullable<Passage['end']>['behind']
      if (pane && pane.distance < beyond) behind = { at: pane.at, normal: pane.normal, pane: pane.pane }
      if (metal) out.holes.push({ distance: first, at: at(first), normal })
      out.end = { distance: person, at: at(person), normal: way.scale(-1), rider, hero, part, harm: metal ? 0.5 : 1, behind }
      out.panes = out.panes.filter(w => w.distance < person)
      return out
    }
  }
  if (first < last) { out.end = { distance: first, at: at(first), normal, harm: 1 }; out.panes = out.panes.filter(w => w.distance < first) }
  return out.end || out.panes.length ? out : null
}
const relative = new Vector3()

export const paneOf = (car: Vehicle, k: number): Pane | undefined => shellOf(car).panes[k]
export const paneCount = (car: Vehicle): number => shellOf(car).panes.length
/** Takes the broken panes out of the glass of one car. All cars of a kind share their mesh, so this one gets its own. */
export function glaze(car: Vehicle, own: Mesh | null): Mesh | null {
  own?.dispose()
  const glass = car.entity.meshes.find((m): m is Mesh => m instanceof Mesh && !!m.material?.name.startsWith('Glass'))
  if (!glass) return null
  glass.setEnabled(!car.broken.size)
  if (!car.broken.size) return null
  const index = glass.getIndices()!, keep: number[] = []
  shellOf(car).panes.forEach((p, k) => { if (!car.broken.has(k)) for (const t of p.triangles) keep.push(index[t * 3]!, index[t * 3 + 1]!, index[t * 3 + 2]!) })
  if (!keep.length) return null
  const mesh = new Mesh('panes', glass.getScene()), data = new VertexData()
  data.positions = glass.getVerticesData(VertexBuffer.PositionKind)!
  data.normals = glass.getVerticesData(VertexBuffer.NormalKind)!
  data.indices = keep
  data.applyToMesh(mesh)
  mesh.material = glass.material
  mesh.parent = glass.parent as TransformNode
  mesh.position.copyFrom(glass.position); mesh.scaling.copyFrom(glass.scaling)
  mesh.rotationQuaternion = (glass.rotationQuaternion ?? Quaternion.FromEulerVector(glass.rotation)).clone()
  mesh.sideOrientation = glass.sideOrientation
  mesh.isPickable = false
  return mesh
}
