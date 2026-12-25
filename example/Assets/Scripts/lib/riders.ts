import type { AbstractMesh, Mesh } from '@babylonjs/core'
import { VertexBuffer } from '@babylonjs/core'
import type { Segments } from './body'
import { Wounds, nearest } from './wounds'
import type { Spec } from './vehicles'
import type Npc from '../Npc'
import type Vehicle from '../Vehicle'

/** Pictures of the fall, from sitting to lifeless. */
const FRAMES = [0.2, 0.5, 0.82, 1.06, 1] as const, PACE = 0.085
interface Seat { mesh: Mesh; body: Segments }
/** One of the people as they sit in cars: still figures that all cars share, at the wheel and beside it. */
export class Figure {
  private readonly alive: (Seat | null)[]
  private readonly falls: Mesh[][] = [[], []]
  constructor(readonly look: string, readonly cop: boolean, private readonly model: Npc) { this.alive = [model.statue(false), model.statue(true)] }
  seat(ride: boolean): Seat | null { return this.alive[ride ? 1 : 0] ?? null }
  /** Astride a kind of motorbike. Null while the model has something better to do. */
  astride(kind: string, spec: Spec): Seat | null {
    let s = this.saddles.get(kind) ?? null
    if (!s && !this.model.helpless && (s = this.model.statue(false, 0, spec.bike, spec.seat))) this.saddles.set(kind, s)
    return s
  }
  private readonly saddles = new Map<string, Seat>()
  /** On their feet, waiting for something. Null while the model has something better to do. */
  upright(): Mesh | null { return this.standing ??= this.model.helpless ? null : this.model.statue(false, 0, undefined, undefined, true)?.mesh ?? null }
  private standing: Mesh | null = null
  /** Makes one more picture of the fall. False when all are there. */
  prepare(): boolean {
    for (const ride of [false, true]) {
      const list = this.falls[ride ? 1 : 0]!
      if (list.length === FRAMES.length) continue
      // Whoever lies in the street cannot model.
      if (this.model.helpless) return true
      const s = this.model.statue(ride, FRAMES[list.length]!)
      if (s) list.push(s.mesh)
      return !!s
    }
    return false
  }
  fall(ride: boolean): readonly Mesh[] { return this.falls[ride ? 1 : 0]! }
}

/** Somebody in a car. */
export class Rider {
  health: number
  dead = false
  readonly body: Segments
  mesh: AbstractMesh
  private readonly ride: boolean
  private readonly source: Seat
  private own: Mesh | null = null
  private wounds: Wounds | null = null
  private readonly holes: { wound: number; vertex: number }[] = []
  private time = 0
  private frame = -1
  constructor(readonly figure: Figure, private readonly car: Vehicle, readonly seat: readonly [number, number, number], readonly driver: boolean) {
    this.ride = !driver
    const s = this.source = (car.spec.bike ? figure.astride(car.kind, car.spec) : figure.seat(this.ride))!
    this.health = figure.cop ? 100 : 60
    this.body = s.body
    this.mesh = this.sitDown(s.mesh.createInstance('rider'))
  }
  private sitDown<T extends AbstractMesh>(m: T): T {
    m.isPickable = false
    m.parent = this.car.frame
    m.position.set(...this.seat)
    return m
  }
  /** Opens a wound at a point in the axes of the seat. */
  wound(at: { x: number; y: number; z: number }, size: number): void {
    if (!this.own) {
      // From now on this one looks like nobody else.
      const source = this.source.mesh
      this.own = this.sitDown(source.clone('rider', null, true))
      this.own.isVisible = true
      this.own.receiveShadows = this.mesh.receiveShadows
      this.wounds = new Wounds([])
      this.wounds.wear(this.own)
      this.mesh.dispose()
      this.mesh = this.own
    }
    const points = this.own.getVerticesData(VertexBuffer.PositionKind)!, vertex = nearest(points, at), wound = this.wounds!.open(points, vertex, size)
    this.holes.push({ wound, vertex })
  }
  die(): void { this.dead = true; this.time = 0 }
  /** `lean` tips the body sideways in bends, `nod` forward under the brakes. */
  update(dt: number, lean: number, nod: number): void {
    this.mesh.rotation.z = lean * (this.dead ? 1.6 : 1)
    this.mesh.rotation.x = nod
    this.wounds?.soak(dt)
    const fall = this.car.spec.bike ? [] : this.figure.fall(this.ride)
    if (!this.dead || !this.own || !fall.length || this.frame >= fall.length - 1) return
    this.time += dt
    const k = Math.min(fall.length - 1, Math.floor(this.time / PACE))
    if (k === this.frame) return
    this.frame = k
    fall[k]!.geometry!.applyToMesh(this.own)
    const points = this.own.getVerticesData(VertexBuffer.PositionKind)!
    for (const h of this.holes) this.wounds!.move(h.wound, points, h.vertex)
  }
  dispose(): void { this.mesh.dispose() }
}
