import { TransformNode, Vector3, type InstancedMesh } from '@babylonjs/core'
import type { Figure } from './riders'
import { G } from './state'
import { RAIL } from './town'
import { cast, pick, rand } from './util'

/** The floor of platforms and cars above the rails, and a seat above the floor. */
const FLOOR = 1.05, BENCH = 0.52
/** From how far away people in trains and on platforms are drawn, in metres. */
const IN_TRAIN = 110, ON_PLATFORM = 130
/** Along the platform from the middle of the station: benches, which stand 7.6 m from the middle of the viaduct. */
const BENCHES = [-52, -8, 8, 48]

interface Halt { x: number; z: number; group: TransformNode | null; people: { mesh: InstancedMesh; phase: number }[] }
/** All trains share the platforms; the first one looks after them. */
export class Commuters {
  private halts: Halt[] | null = null
  private aboard: TransformNode[] = []
  private time = 0

  update(cars: readonly TransformNode[], keeper: boolean, distance: number, eye: Vector3 | undefined): void {
    const figures = (G.traffic?.figures ?? []).filter(f => !f.cop)
    if (!figures.length || !eye) return
    if (distance < IN_TRAIN && !this.aboard.length) this.fill(cars, figures)
    const near = distance < IN_TRAIN + 10
    for (const n of this.aboard) if (n.isEnabled(false) !== near) n.setEnabled(near)
    if (!keeper) return
    this.time += cars[0]!.getEngine().getDeltaTime() / 1000
    this.halts ??= RAIL.stops.map(s => { const { x, z } = along(s.at); return { x, z, group: null, people: [] } })
    this.halts.forEach((h, k) => {
      const on = Math.hypot(eye.x - h.x, eye.z - h.z) < ON_PLATFORM
      if (on && !h.group) this.gather(h, RAIL.stops[k]!.at, figures, cars[0]!)
      if (!h.group) return
      if (h.group.isEnabled(false) !== on) h.group.setEnabled(on)
      if (!on) return
      // Nobody stands perfectly still. From afar it does not show.
      for (const { mesh, phase } of h.people) if (Vector3.DistanceSquared(mesh.position, eye) < 900) { mesh.rotation.z = Math.sin(this.time * 0.9 + phase) * 0.012; mesh.rotation.x = Math.sin(this.time * 0.63 + phase * 2) * 0.009 }
    })
  }

  private fill(cars: readonly TransformNode[], figures: readonly Figure[]): void {
    for (const car of cars) {
      const group = new TransformNode('passengers', car.getScene())
      group.parent = car
      this.aboard.push(group)
      // Clear of the doors and of the place where the hero stands.
      for (const z of [-8.6, -6.6, -4.2, -2, 2.2, 4.4, 6.4]) if (Math.random() < 0.75) this.person(figures, group, rand(-0.75, 0.75), FLOOR, z + rand(-0.4, 0.4), rand(-Math.PI, Math.PI))
    }
  }

  private gather(h: Halt, at: number, figures: readonly Figure[], node: TransformNode): void {
    h.group = new TransformNode('waiting', node.getScene())
    const from = new Vector3(), to = new Vector3(), y = RAIL.height + FLOOR
    for (const side of [-1, 1]) {
      const add = (s: number, off: number, seated: boolean) => {
        const { x, z, yaw } = along(s), px = x + Math.cos(yaw) * off * side, pz = z - Math.sin(yaw) * off * side
        if (!seated) {
          // Not over the stairs.
          const hit = cast(node.getScene(), from.set(px, y + 1.4, pz), to.set(px, y - 1, pz))
          if (!hit || Math.abs(hit.point.y - y) > 0.12) return
        }
        const mesh = this.person(figures, h.group!, px, seated ? y + BENCH : y, pz, yaw - side * Math.PI / 2 + (seated ? 0 : rand(-0.7, 0.7)), seated)
        if (mesh && !seated) h.people.push({ mesh, phase: rand(0, 6) })
      }
      for (const b of BENCHES) for (const o of [-0.6, 0.45]) if (Math.random() < 0.6) add(at + b + o, 7.45, true)
      for (let s = -40; s <= 40; s += 7) if (Math.random() < 0.8) { const w = s + rand(-2, 2), off = rand(4.9, 6.6); add(at + w, off, false); if (Math.random() < 0.35) add(at + w + 0.8, off + rand(-0.2, 0.2), false) }
    }
  }

  private person(figures: readonly Figure[], parent: TransformNode, x: number, y: number, z: number, yaw: number, seated = false): InstancedMesh | null {
    const f = pick(figures), mesh = (seated ? f.seat(true)?.mesh : f.upright())?.createInstance('commuter')
    if (!mesh) return null
    mesh.isPickable = false
    mesh.parent = parent
    mesh.position.set(x, y, z)
    mesh.rotation.set(0, yaw, 0)
    return mesh
  }
}

const { line } = RAIL
/** A point on the middle of the viaduct and where it leads. */
function along(s: number): { x: number; z: number; yaw: number } {
  let k = 0, d = 0
  for (; k < line.length - 4; k += 2) { const l = Math.hypot(line[k + 2]! - line[k]!, line[k + 3]! - line[k + 1]!); if (d + l >= s) break; d += l }
  const dx = line[k + 2]! - line[k]!, dz = line[k + 3]! - line[k + 1]!, l = Math.hypot(dx, dz), f = (s - d) / l
  return { x: line[k]! + dx * f, z: line[k + 1]! + dz * f, yaw: Math.atan2(dx, dz) }
}
