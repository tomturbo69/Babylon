import { Matrix, Mesh, Quaternion, Vector3, VertexData } from '@babylonjs/core'
import { Behaviour } from '@studio/runtime'
import { BLOCKS, CURB, HALF, PITCH, blockCenter, blockKind } from './lib/layout'
import { G } from './lib/state'
import { cast } from './lib/util'

/** Cells of the field in metres, how many lie to each side of the camera, and tufts in each square metre. */
const CELL = 4, REACH = 5, DENSE = 7
const SIDE = REACH * 2 + 1, PER_CELL = CELL * CELL * DENSE, BLADES = 9
/** Cells planted per frame. Each takes 16 raycasts. */
const HASTE = 6
const GONE = new Float32Array(PER_CELL * 16)
const from = new Vector3(), to = new Vector3(), at = new Vector3(), size = new Vector3(), q = new Quaternion(), m = new Matrix()

/** The same numbers at every visit, so that a lawn looks the same when the hero comes back. */
function dice(seed: number): () => number {
  let s = seed | 0
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

/** Plants real blades of grass on the lawns around the camera. One mesh, drawn many times in one call. */
export default class Lawn extends Behaviour {
  private field: Mesh | null = null
  private readonly buffer = new Float32Array(SIDE * SIDE * PER_CELL * 16)
  /** Which cell each part of the buffer holds. A cell always goes to the same part. */
  private readonly held = new Array<string>(SIDE * SIDE).fill('')
  private readonly empty = new Array<boolean>(SIDE * SIDE).fill(true)

  onStart() {
    const own = this.entity.meshes[0]
    if (!own?.material) return
    own.isVisible = false
    const field = new Mesh('Grass', this.scene)
    this.tuft().applyToMesh(field)
    field.material = own.material
    field.material.backFaceCulling = false
    field.receiveShadows = true
    field.isPickable = false
    field.alwaysSelectAsActiveMesh = true
    field.thinInstanceSetBuffer('matrix', this.buffer, 16, false)
    this.field = field
  }
  onDestroy() { this.field?.dispose() }

  private tuft(): VertexData {
    const roll = dice(7), data = new VertexData(), p: number[] = [], n: number[] = [], uv: number[] = [], index: number[] = []
    for (let i = 0; i < BLADES; i++) {
      const a = roll() * Math.PI * 2, r = Math.sqrt(roll()) * 0.24, x = Math.cos(a) * r, z = Math.sin(a) * r
      const face = roll() * Math.PI, w = 0.005 + roll() * 0.004, h = 0.06 + roll() * 0.07, lean = 0.01 + roll() * 0.05, own = roll()
      const cx = Math.cos(face), cz = Math.sin(face), k = p.length / 3
      for (const [side, up] of [[-1, 0], [1, 0], [-0.75, 0.55], [0.75, 0.55], [0, 1]] as const) {
        p.push(x + cx * w * side - cz * lean * up * up, h * up, z + cz * w * side + cx * lean * up * up)
        n.push(-cz, 0.3, cx)
        uv.push(own, up)
      }
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2, k + 2, k + 3, k + 4)
    }
    data.positions = p; data.normals = n; data.uvs = uv; data.indices = index
    return data
  }

  onLateUpdate() {
    const { field } = this, eye = G.camera?.node.position
    if (!field || !eye) return
    const near = eye.y < 30 && Math.abs(eye.x) < HALF + 20 && Math.abs(eye.z) < HALF + 20
    field.setEnabled(near)
    if (!near) return
    const ci = Math.floor(eye.x / CELL), cj = Math.floor(eye.z / CELL)
    let left = HASTE
    for (let ring = 0; ring <= REACH && left > 0; ring++) for (let i = -ring; i <= ring && left > 0; i++) for (let j = -ring; j <= ring && left > 0; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue
      const a = ci + i, b = cj + j, slot = ((a % SIDE) + SIDE) % SIDE * SIDE + ((b % SIDE) + SIDE) % SIDE, key = `${a},${b}`
      if (this.held[slot] === key) continue
      this.held[slot] = key
      const planted = this.plant(a, b, slot)
      if (planted) left--
      if (!planted && this.empty[slot]) continue
      if (!planted) this.buffer.set(GONE, slot * PER_CELL * 16)
      this.empty[slot] = !planted
      field.thinInstancePartialBufferUpdate('matrix', PER_CELL, slot * PER_CELL)
    }
  }

  /** Whether a lawn can be here at all. Walls, trees and benches are found by rays. */
  private lawn(x: number, z: number): boolean {
    const i = Math.floor((x + HALF) / PITCH), j = Math.floor((z + HALF) / PITCH)
    if (i < 0 || j < 0 || i >= BLOCKS || j >= BLOCKS) return false
    const dx = Math.abs(x - blockCenter(i)), dz = Math.abs(z - blockCenter(j))
    if (Math.max(dx, dz) > 32.9) return false
    const kind = blockKind(i, j)
    if (kind === 'park') return Math.hypot(dx, dz) > 6.8
    if (kind === 'suburb') return !(Math.abs(dx - 17) < 0.85 && dz > 24) && !(Math.abs(dx - 8.4) < 1.68 && dz > 11.9)
    return kind === 'beach'
  }

  private plant(a: number, b: number, slot: number): boolean {
    const x0 = a * CELL, z0 = b * CELL
    if (![0, CELL].some(x => [0, CELL].some(z => this.lawn(x0 + x, z0 + z)))) return false
    const roll = dice(a * 73856093 ^ b * 19349663)
    let k = slot * PER_CELL
    for (let i = 0; i < CELL; i++) for (let j = 0; j < CELL; j++) {
      const hit = cast(this.scene, from.set(x0 + i + 0.5, CURB + 3, z0 + j + 0.5), to.set(x0 + i + 0.5, CURB - 0.5, z0 + j + 0.5))
      const free = !!hit && Math.abs(hit.point.y - CURB) < 0.03
      for (let n = 0; n < DENSE; n++, k++) {
        const x = x0 + i + roll(), z = z0 + j + roll(), turn = roll() * Math.PI * 2, tall = 0.7 + roll() * 0.7
        if (!free || !this.lawn(x, z)) { this.buffer.fill(0, k * 16, k * 16 + 16); continue }
        Matrix.ComposeToRef(size.set(1, tall, 1), Quaternion.RotationYawPitchRollToRef(turn, 0, 0, q), at.set(x, CURB, z), m)
        m.copyToArray(this.buffer, k * 16)
      }
    }
    return true
  }
}
