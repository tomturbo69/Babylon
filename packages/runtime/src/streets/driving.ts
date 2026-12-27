/** Brings a street network to life while playing: cars that drive on it as entities, and working traffic lights. */
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import { newId } from '../defaults'
import type { EntityRuntime, LivePart } from '../entity'
import type { CarMesh, EntityDef } from '../types'
import type { World } from '../world'
import { CAR_COLORS } from './car'
import { type LanePoint, StreetGraph } from './lanes'
import { type StreetCar, type StreetObstacle, StreetTraffic } from './traffic'

/** What the runner needs from the session that owns it. */
export interface StreetHost {
  readonly world: World
  instantiate(path: string): Promise<{ id: string }>
  setEnabled(id: string, enabled: boolean): void
  warn(message: string, entityId: string): void
}
interface Wheel { node: TransformNode; rest: Quaternion; /** Spins the other way round in models that are mirrored. */ sign: number; /** The same for steering, which happens above the wheel. */ flip: number; radius: number; steers: boolean }
/** One car on the streets. */
export interface StreetVehicle { /** Its entity. */ readonly id: string; readonly car: StreetCar }
interface Vehicle extends StreetVehicle { node: TransformNode; wheels: Wheel[]; turned: number; steer: number; shown: boolean }
interface Thing { rt: EntityRuntime; radius: number; /** Offsets along its own forward axis. */ along: number[]; seen: Vector3 }

/** Metres from the camera from which a car may appear in plain view. */
const FAR = 150
export const TRAFFIC_TAG = 'traffic-car'

export class StreetRunner {
  /** The lanes and junctions, in world space. */
  readonly graph: StreetGraph
  /** The simulation. Games can add cars of their own to it, or ask it for a way. */
  readonly traffic: StreetTraffic
  private readonly cars: Vehicle[] = []
  private readonly lamps: LivePart[]
  private things: Thing[] = []
  private refresh = 0
  private next = 0
  private disposed = false
  private readonly pose: LanePoint = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }

  constructor(private readonly host: StreetHost, readonly entity: EntityRuntime) {
    const matrix = entity.node.computeWorldMatrix(true)
    this.graph = new StreetGraph(entity.def.components.streets!, p => { const v = Vector3.TransformCoordinates(new Vector3(...p), matrix); return [v.x, v.y, v.z] })
    this.traffic = new StreetTraffic(this.graph)
    this.lamps = entity.parts.filter(p => p.lamp)
    this.showLights()
  }
  get vehicles(): readonly StreetVehicle[] { return this.cars }

  /** Creates the cars. Those with the same model are loaded together. */
  async start(): Promise<void> {
    const { traffic: def } = this.entity.def.components.streets!, room = Math.floor(this.graph.lanes.reduce((n, l) => n + l.length, 0) / 22), count = Math.min(Math.max(0, Math.round(def.count)), room, 200)
    const models = def.cars.filter(c => typeof c === 'string' && c)
    await Promise.all(Array.from({ length: count }, (_, i) => this.add(models.length ? models[i % models.length]! : null, i)))
  }
  private async add(entry: string | null, index: number): Promise<void> {
    const { world } = this.host, id = newId(), painted = /(.*\.(?:glb|gltf))(#[0-9a-f]{6})$/i.exec(entry ?? '')
    const source = painted?.[1] ?? entry, color = painted?.[2] ?? CAR_COLORS[(index * 7 + 3) % CAR_COLORS.length]!
    let entityId = id
    try {
      if (source && !/\.(glb|gltf)$/i.test(source)) entityId = (await this.host.instantiate(source)).id
      else {
        const body = (['sedan', 'coupe', 'wagon', 'sedan', 'van'] as const)[index % 5]!, mesh: EntityDef['components']['mesh'] = source ? { kind: 'model', src: source, drawDistance: 400 } : { kind: 'car', body, color, drawDistance: 400 } satisfies CarMesh
        await world.applyEntity({
          id, name: 'Traffic Car', parent: null, enabled: true, tags: [TRAFFIC_TAG], transform: { position: { x: 0, y: -500, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
          components: { mesh, physics: { body: 'kinematic', shape: 'box', mass: 1200, friction: 0.5, restitution: 0.1 } },
        })
      }
    } catch (e) { this.host.warn(`Traffic: ${source} cannot be used: ${e instanceof Error ? e.message : String(e)}`, this.entity.def.id); return }
    const rt = world.entities.get(entityId)
    if (!rt) return
    if (source && entityId === id) await rt.paint(color)
    if (this.disposed) { world.removeEntity(entityId); return }
    const { min, max } = rt.node.getHierarchyBoundingVectors(true), length = Math.min(14, Math.max(2, max.z - min.z)), width = Math.min(3, Math.max(1, max.x - min.x))
    const car = this.traffic.spawn({ length, width, ...this.around(true) })
    if (!car) { world.removeEntity(entityId); return }
    const vehicle: Vehicle = { id: entityId, car, node: rt.node, wheels: this.findWheels(rt), turned: Math.random() * 6, steer: 0, shown: true }
    this.cars.push(vehicle)
    this.put(vehicle, 0)
  }
  private findWheels(rt: EntityRuntime): Wheel[] {
    const { node } = rt, all = node.getChildTransformNodes(false).filter(n => /wheel/i.test(n.name) && !/steering/i.test(n.name)), inverse = Matrix.Invert(node.computeWorldMatrix(true)), out: Wheel[] = []
    for (const n of all) {
      // Rims and tyres below a wheel turn with it.
      if (all.some(other => other !== n && n.isDescendantOf(other))) continue
      const local = n.computeWorldMatrix(true).multiply(inverse), middle = local.getTranslation(), side = Vector3.TransformNormal(Vector3.Right(), local)
      // Without its own middle a wheel would fly around the origin of the car.
      if (middle.length() < 0.2 || Math.abs(side.x) < Math.abs(side.y) + Math.abs(side.z)) continue
      n.rotationQuaternion ??= Quaternion.FromEulerVector(n.rotation)
      out.push({ node: n, rest: n.rotationQuaternion.clone(), sign: Math.sign(side.x) * Math.sign(local.determinant()), flip: Math.sign((n.parent as TransformNode).getWorldMatrix().determinant()) || 1, radius: middle.y > 0.12 && middle.y < 1 ? middle.y : 0.33, steers: middle.z > 0 })
    }
    return out
  }

  /** Where cars may appear: anywhere at the start, later only where nobody sees it happen. */
  private around(first: boolean): Parameters<StreetTraffic['place']>[1] {
    const camera = this.host.world.scene.activeCamera, radius = this.entity.def.components.streets!.traffic.radius
    if (!camera || !(radius > 0)) return {}
    const eye = camera.globalPosition, ahead = camera.getForwardRay(1).direction, l = Math.hypot(ahead.x, ahead.z) || 1
    return {
      near: eye, most: radius, least: first ? 12 : Math.min(50, radius * 0.4),
      ...(first ? {} : { hidden: (x: number, z: number) => { const dx = x - eye.x, dz = z - eye.z, d = Math.hypot(dx, dz); return d > FAR || (dx * ahead.x + dz * ahead.z) / (l * d) < 0.35 } }),
    }
  }

  update(dt: number): void {
    if (this.disposed || dt <= 0) return
    this.watch(dt)
    this.traffic.step(dt)
    this.showLights()
    for (const v of this.cars) if (!v.car.driven) this.put(v, dt)
    // One at a time is enough: cars that left the neighbourhood come back somewhere else.
    const v = this.cars[this.next++ % Math.max(1, this.cars.length)]
    if (v && !v.car.driven) this.recycle(v)
  }
  private recycle(v: Vehicle): void {
    const { near, most } = this.around(false)!, { x, z } = v.node.position
    if (v.shown && !v.car.done && !(near && most && Math.hypot(x - near.x, z - near.z) > most * 1.2)) return
    // Its body must not sweep across the map.
    if (v.shown) { this.host.setEnabled(v.id, false); v.shown = false }
    if (!this.traffic.place(v.car, this.around(false))) { v.car.done = true; return }
    this.put(v, 0)
    this.host.setEnabled(v.id, true)
    v.shown = true
  }
  private put(v: Vehicle, dt: number): void {
    const p = v.car.pose(this.pose), { node } = v
    node.position.set(p.x, p.y, p.z)
    Quaternion.RotationYawPitchRollToRef(p.yaw, p.pitch, 0, node.rotationQuaternion ??= new Quaternion())
    if (!v.wheels.length) return
    v.turned += v.car.v * dt
    const ahead = v.car.aim(v.car.length * 0.75), bend = Math.atan2(ahead.x - p.x, ahead.z - p.z) - p.yaw, want = Math.max(-0.55, Math.min(0.55, Math.atan2(Math.sin(bend), Math.cos(bend)) * 1.3))
    v.steer += (want - v.steer) * Math.min(1, dt * 6)
    for (const w of v.wheels) {
      const spin = Quaternion.RotationAxis(Vector3.Right(), ((v.turned / w.radius) % (Math.PI * 2)) * w.sign)
      const turn = w.steers ? Quaternion.RotationAxis(Vector3.Up(), v.steer * w.flip) : Quaternion.Identity()
      turn.multiplyToRef(w.rest, w.node.rotationQuaternion!)
      w.node.rotationQuaternion!.multiplyInPlace(spin)
    }
  }
  private showLights(): void {
    const { time } = this.traffic
    for (const { mesh, lamp } of this.lamps) { const lit = this.graph.signal(lamp!.node, lamp!.phase, time) === lamp!.color; if (mesh.isEnabled(false) !== lit) mesh.setEnabled(lit) }
  }

  /** Everything with a body that moves and is not one of these cars: people, the player, other vehicles. */
  private watch(dt: number): void {
    const { world } = this.host
    if ((this.refresh -= dt) <= 0) {
      this.refresh = 0.5
      const own = new Set(this.cars.map(v => v.id)), known = new Map(this.things.map(t => [t.rt, t]))
      this.things = []
      for (const rt of world.entities.values()) {
        const { physics } = rt.def.components
        if (!physics || physics.body === 'static' || physics.trigger || own.has(rt.def.id) || rt.def.tags?.includes(TRAFFIC_TAG) || !rt.node.isEnabled(true)) continue
        this.things.push(known.get(rt) ?? this.thing(rt))
      }
    }
    const camera = world.scene.activeCamera?.globalPosition, reach = (this.entity.def.components.streets!.traffic.radius || 1000) * 1.3, out: StreetObstacle[] = []
    for (const t of this.things) {
      if (t.rt.node.isDisposed()) continue
      const m = t.rt.node.getWorldMatrix().m, x = m[12]!, y = m[13]!, z = m[14]!
      if (camera && Math.hypot(x - camera.x, z - camera.z) > reach) continue
      const vx = (x - t.seen.x) / dt, vz = (z - t.seen.z) / dt
      t.seen.set(x, y, z)
      for (const a of t.along) out.push({ x: x + m[8]! * a, y, z: z + m[10]! * a, radius: t.radius, ...(Math.hypot(vx, vz) < 70 ? { vx, vz } : {}) })
    }
    this.traffic.obstacles = out
  }
  private thing(rt: EntityRuntime): Thing {
    let hx = 0.4, hz = 0.4
    if (rt.meshes.length) {
      const inverse = Matrix.Invert(rt.node.computeWorldMatrix(true))
      hx = hz = 0.2
      for (const m of rt.meshes) for (const c of m.getBoundingInfo().boundingBox.vectorsWorld) { const p = Vector3.TransformCoordinates(c, inverse); hx = Math.max(hx, Math.abs(p.x)); hz = Math.max(hz, Math.abs(p.z)) }
    }
    const radius = Math.min(3, hx), rest = hz - radius, n = rest > 0.3 ? Math.ceil(rest / Math.max(radius, 0.5)) : 0
    return { rt, radius, along: n ? Array.from({ length: 2 * n + 1 }, (_, i) => ((i - n) / n) * rest) : [0], seen: rt.node.getAbsolutePosition().clone() }
  }

  /** Forgets a car whose entity is gone. */
  entityRemoved(id: string): void {
    const i = this.cars.findIndex(v => v.id === id)
    if (i >= 0) this.traffic.remove(this.cars.splice(i, 1)[0]!.car)
  }
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const { id } of this.cars.splice(0)) this.host.world.removeEntity(id)
  }
}
