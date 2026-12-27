import type { HavokPhysicsWithBindings } from '@babylonjs/havok'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { Scene } from '@babylonjs/core/scene'
import type { PhysicsShape } from '@babylonjs/core/Physics/v2/physicsShape'
import type { IBasePhysicsCollisionEvent, IPhysicsCollisionEvent } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin'
import type { PhysicsEngine } from '@babylonjs/core/Physics/v2/physicsEngine'
import '@babylonjs/core/Physics/joinedPhysicsEngineComponent'
import '@babylonjs/core/Physics/v2/physicsEngineComponent'
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { PhysicsEventType, PhysicsMotionType, PhysicsPrestepType } from '@babylonjs/core/Physics/v2/IPhysicsEnginePlugin'
import { HavokPlugin } from '@babylonjs/core/Physics/v2/Plugins/havokPlugin'
import { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody'
import { PhysicsRaycastResult } from '@babylonjs/core/Physics/physicsRaycastResult'
import {
  PhysicsShapeBox, PhysicsShapeCapsule, PhysicsShapeContainer, PhysicsShapeConvexHull, PhysicsShapeCylinder, PhysicsShapeMesh, PhysicsShapeSphere,
} from '@babylonjs/core/Physics/v2/physicsShape'
import havokWasmUrl from '@babylonjs/havok/lib/esm/HavokPhysics.wasm?url'
import type { NetPose } from './net/wire'
import type { EntityDef, PhysicsComponent, ProjectSettings } from './types'

/** Contact data for `onCollisionEnter`. `normal` points away from the entity that receives the event. */
export interface CollisionInfo { point: Vector3; normal: Vector3; impulse: number }
export interface RaycastHit { entityId: string; point: Vector3; normal: Vector3; distance: number }
/** @internal */
export type PhysicsEvent =
  | { kind: 'collisionEnter'; a: string; b: string; info: CollisionInfo }
  | { kind: 'collisionExit' | 'triggerEnter' | 'triggerExit'; a: string; b: string }

/** @internal What physics needs to know about an entity. */
export interface PhysicsEntity { def: EntityDef; node: TransformNode; meshes: AbstractMesh[] }

let havok: Promise<HavokPhysicsWithBindings> | null = null
/** @internal Loads Havok once per page. Tests pass the binary because Node cannot fetch the asset URL. */
export function loadHavok(wasmBinary?: ArrayBuffer): Promise<HavokPhysicsWithBindings> {
  havok ??= import('@babylonjs/havok').then(m => m.default(wasmBinary ? { wasmBinary } : { locateFile: () => havokWasmUrl }))
  havok.catch(() => { havok = null })
  return havok
}

interface BodyRecord {
  id: string; body: PhysicsBody; shapes: PhysicsShape[]; node: TransformNode; dynamic: boolean; def: EntityDef
  prevPos: Vector3; prevRot: Quaternion; curPos: Vector3; curRot: Quaternion
  /** What the node held when we last wrote it; any difference means a script moved it. */
  seenPos: Vector3; seenRot: Quaternion; moved: boolean
  /** Kept here because Havok takes long to answer. */
  motion: PhysicsMotionType
  /** Simulated on another computer; here it follows its node like a kinematic body. */
  remote: boolean
}

/** Contact between two bodies. Havok reports every contact point; scripts hear about the pair. */
interface Contact { kind: 'collision' | 'trigger'; a: string; b: string; points: number; /** Events so far in the current step. */ heard: boolean; info: CollisionInfo | null; /** Whether the last event sent was "enter". */ entered: boolean; /** Lost its last point in the previous step. */ ending: boolean }

/** The world limits a frame to 0.1 s, so this is only reached with a high time scale or a very short step. Time beyond it is dropped. */
const MAX_STEPS_PER_FRAME = 60

/** Fixed-step Havok simulation with interpolated rendering. */
export class PhysicsWorld {
  readonly events: PhysicsEvent[] = []
  private readonly records = new Map<string, BodyRecord>()
  private readonly byBody = new Map<PhysicsBody, string>()
  private readonly engine: PhysicsEngine
  private readonly contacts = new Map<string, Contact>()
  private readonly changed = new Set<Contact>()
  private latest: { collider: PhysicsBody; other: PhysicsBody; kind: Contact['kind']; contact: Contact } | null = null
  /** Static triggers whose surroundings have not been woken yet. */
  private readonly freshTriggers = new Set<BodyRecord>()
  /** World matrices of the bodies' parents, to notice when a parent carries a body along. */
  private readonly parents = new Map<TransformNode, { world: Matrix; moved: boolean }>()
  private accumulator = 0
  /** Seconds that have passed since the latest step. */
  get rest(): number { return this.accumulator }

  private constructor(private readonly scene: Scene, private readonly plugin: HavokPlugin, private readonly step: number) {
    this.engine = scene.getPhysicsEngine() as PhysicsEngine
    // The scene would step with the frame time; we drive fixed steps ourselves.
    scene.physicsEnabled = false
    plugin.onCollisionObservable.add(e => this.onCollision(e))
    plugin.onCollisionEndedObservable.add(e => this.onContact('collision', 0, e))
    plugin.onTriggerCollisionObservable.add(e => {
      if (e.type === PhysicsEventType.TRIGGER_ENTERED) this.onContact('trigger', 1, e)
      else if (e.type === PhysicsEventType.TRIGGER_EXITED) this.onContact('trigger', -1, e)
    })
  }

  static create(scene: Scene, settings: ProjectSettings['physics'], havok: HavokPhysicsWithBindings): PhysicsWorld {
    const plugin = new HavokPlugin(true, havok)
    const g = settings.gravity
    if (!scene.enablePhysics(new Vector3(g.x, g.y, g.z), plugin)) throw new Error('Havok physics could not be started')
    return new PhysicsWorld(scene, plugin, settings.fixedTimeStep > 0 ? settings.fixedTimeStep : 1 / 60)
  }

  body(id: string): PhysicsBody | null { return this.records.get(id)?.body ?? null }

  /** Creates the entity's body. `compound` = descendants without a physics component of their own; their meshes join this body. */
  add(entity: PhysicsEntity, compound: PhysicsEntity[]): void {
    const cfg = entity.def.components.physics
    if (!cfg) return
    this.remove(entity.def.id)
    const { node, def: { id } } = entity
    const built = this.createShapes(entity, compound, cfg)
    if (!built) return
    const motion = cfg.body === 'static' ? PhysicsMotionType.STATIC : cfg.body === 'kinematic' ? PhysicsMotionType.ANIMATED : PhysicsMotionType.DYNAMIC
    const body = new PhysicsBody(node, motion, false, this.scene)
    body.shape = built.shape
    if (cfg.body === 'dynamic') {
      // Havok derives inertia and centre of mass from the shape for this mass.
      body.setMassProperties({ mass: Math.max(cfg.mass, 0.001) })
      body.setLinearDamping(cfg.linearDamping ?? 0)
      body.setAngularDamping(cfg.angularDamping ?? 0.05)
    }
    // Kinematic bodies follow their node with a real velocity, so they push what they touch.
    body.setPrestepType(cfg.body === 'kinematic' ? PhysicsPrestepType.ACTION : PhysicsPrestepType.DISABLED)
    if (cfg.body !== 'dynamic') body.disableSync = true
    body.setCollisionCallbackEnabled(true)
    body.setCollisionEndedCallbackEnabled(true)
    const rot = node.rotationQuaternion ??= Quaternion.FromEulerVector(node.rotation)
    const record: BodyRecord = {
      id, body, shapes: built.all, node, dynamic: cfg.body === 'dynamic', def: entity.def, moved: false, motion, remote: false,
      prevPos: node.position.clone(), prevRot: rot.clone(), curPos: node.position.clone(), curRot: rot.clone(), seenPos: node.position.clone(), seenRot: rot.clone(),
    }
    const setMotionType = body.setMotionType.bind(body)
    body.setMotionType = (type, instance) => { setMotionType(type, instance); record.motion = type }
    this.records.set(id, record)
    this.byBody.set(body, id)
    if (cfg.trigger && motion === PhysicsMotionType.STATIC) this.freshTriggers.add(record)
  }

  /** Rebuilds the collider after parts of it came or went. The body itself stays, with its velocity and mass. */
  reshape(entity: PhysicsEntity, compound: PhysicsEntity[]): void {
    const cfg = entity.def.components.physics, r = this.records.get(entity.def.id)
    if (!cfg || !r) { this.add(entity, compound); return }
    const built = this.createShapes(entity, compound, cfg)
    if (!built) { this.remove(r.id); return }
    const { body } = r, { mass } = body.getMassProperties(), linear = body.getLinearVelocity(), angular = body.getAngularVelocity()
    // Havok's next step never returns if the shape of a body that overlaps a trigger changes while the body is in the world.
    const { _hknp: havok } = this.plugin, data = body._pluginData as { hpBodyId: unknown; worldRegion: { world: unknown }; worldTransformOffset: number }
    havok.HP_World_RemoveBody(data.worldRegion.world, data.hpBodyId)
    try {
      body.shape = built.shape
      if (r.dynamic) body.setMassProperties({ mass })
    } finally {
      havok.HP_World_AddBody(data.worldRegion.world, data.hpBodyId, false)
      data.worldTransformOffset = havok.HP_Body_GetWorldTransformOffset(data.hpBodyId)[1]
    }
    body.setLinearVelocity(linear)
    body.setAngularVelocity(angular)
    for (const s of r.shapes) s.dispose()
    r.shapes = built.all
    if (cfg.trigger && !r.dynamic) this.freshTriggers.add(r)
    // Havok does not report the end of the old shape's contacts, but it does report the new one's in the next step.
    for (const c of this.contacts.values()) if (c.a === r.id || c.b === r.id) { c.points = 0; this.changed.add(c) }
  }

  /** Somebody else simulates the body from now on (`remote`), or this computer does again. Bodies that are not dynamic stay as they are. */
  drive(id: string, remote: boolean, pose: NetPose | null): void {
    const r = this.records.get(id)
    if (!r || r.remote === remote || (remote && !r.dynamic)) return
    r.remote = remote
    r.dynamic = !remote
    const { body } = r
    body.setMotionType(remote ? PhysicsMotionType.ANIMATED : PhysicsMotionType.DYNAMIC)
    body.setPrestepType(remote ? PhysicsPrestepType.ACTION : PhysicsPrestepType.DISABLED)
    body.disableSync = remote
    this.jump(r)
    if (!pose) return
    body.setLinearVelocity(new Vector3(pose.vx, pose.vy, pose.vz))
    body.setAngularVelocity(Vector3.Zero())
  }
  /** Place and speed after the latest step. False if the body is not simulated here. */
  motion(id: string, out: NetPose): boolean {
    const r = this.records.get(id)
    if (!r?.dynamic) return false
    const p = r.moved ? r.node.position : r.curPos, q = r.moved ? r.node.rotationQuaternion! : r.curRot, v = r.body.getLinearVelocity()
    out.x = p.x; out.y = p.y; out.z = p.z; out.qx = q.x; out.qy = q.y; out.qz = q.z; out.qw = q.w; out.vx = v.x; out.vy = v.y; out.vz = v.z
    return true
  }
  /** Puts the body somewhere else. `smooth`: only a small correction, which the picture should not show as a jerk. Returns whether there is one. */
  teleport(id: string, pose: NetPose, smooth: boolean): boolean {
    const r = this.records.get(id)
    if (!r) return false
    const { node } = r, dx = pose.x - r.curPos.x, dy = pose.y - r.curPos.y, dz = pose.z - r.curPos.z
    if (r.dynamic && smooth) {
      node.position.copyFromFloats(pose.x, pose.y, pose.z); node.rotationQuaternion!.copyFromFloats(pose.qx, pose.qy, pose.qz, pose.qw)
      const before = r.prevPos.clone(), turned = r.prevRot.clone()
      this.jump(r)
      r.prevPos.copyFrom(before.addInPlaceFromFloats(dx, dy, dz)); r.prevRot.copyFrom(turned)
      const t = this.accumulator / this.step
      Vector3.LerpToRef(r.prevPos, r.curPos, t, r.seenPos); Quaternion.SlerpToRef(r.prevRot, r.curRot, t, r.seenRot)
      this.place(r, r.seenPos, r.seenRot)
    } else {
      node.position.copyFromFloats(pose.x, pose.y, pose.z); (node.rotationQuaternion ??= new Quaternion()).copyFromFloats(pose.qx, pose.qy, pose.qz, pose.qw)
      this.jump(r)
    }
    if (r.dynamic) r.body.setLinearVelocity(new Vector3(pose.vx, pose.vy, pose.vz))
    return true
  }
  /** The body goes to where its node is, at once and without touching anything on the way. */
  private jump(r: BodyRecord): void {
    const { body, node } = r, before = body.getPrestepType(), q = node.rotationQuaternion ??= Quaternion.FromEulerVector(node.rotation)
    node.computeWorldMatrix(true)
    body.setPrestepType(PhysicsPrestepType.TELEPORT)
    this.plugin.setPhysicsBodyTransformation(body, node)
    body.setPrestepType(before)
    for (const p of [r.prevPos, r.curPos, r.seenPos]) p.copyFrom(node.position)
    for (const o of [r.prevRot, r.curRot, r.seenRot]) o.copyFrom(q)
    r.moved = false
  }

  /** Whatever the body was touching gets its exit event. */
  remove(id: string): void {
    const r = this.records.get(id)
    if (!r) return
    this.records.delete(id)
    this.byBody.delete(r.body)
    this.freshTriggers.delete(r)
    r.body.dispose()
    for (const s of r.shapes) s.dispose()
    for (const [key, c] of this.contacts) {
      if (c.a !== id && c.b !== id) continue
      this.contacts.delete(key)
      this.changed.delete(c)
      if (c.entered) this.events.push({ kind: `${c.kind}Exit`, a: c.a, b: c.b })
    }
  }

  /** Advances by whole fixed steps, then places nodes between the last two steps. */
  advance(dt: number, onFixedStep: (step: number) => void, onStepped: () => void): void {
    this.detectMoves()
    this.accumulator = Math.min(this.accumulator + dt, this.step * MAX_STEPS_PER_FRAME)
    if (this.accumulator >= this.step) {
      for (const r of this.records.values()) if (r.dynamic && !r.moved) this.place(r, r.curPos, r.curRot)
      // What another computer moves gets one new place per frame. Going all the way in the first step would make it hit several times as hard.
      const guests: { r: BodyRecord; to: Vector3; turned: Quaternion }[] = [], steps = Math.floor(this.accumulator / this.step + 1e-9)
      for (const r of this.records.values()) if (r.remote) guests.push({ r, to: r.node.position.clone(), turned: (r.node.rotationQuaternion ??= Quaternion.FromEulerVector(r.node.rotation)).clone() })
      let step = 0
      do {
        const share = Math.min(1, ++step / Math.max(1, steps))
        for (const { r, to, turned } of guests) { Vector3.LerpToRef(r.curPos, to, share, r.node.position); Quaternion.SlerpToRef(r.curRot, turned, share, r.node.rotationQuaternion!) }
        onFixedStep(this.step)
        this.stepOnce()
        this.accumulator -= this.step
        onStepped()
      } while (this.accumulator >= this.step)
      for (const { r, to, turned } of guests) if (r.remote) { this.place(r, to, turned); r.curPos.copyFrom(to); r.curRot.copyFrom(turned) }
    }
    const t = this.accumulator / this.step
    for (const r of this.records.values()) {
      if (!r.dynamic || r.moved) continue
      Vector3.LerpToRef(r.prevPos, r.curPos, t, r.seenPos)
      Quaternion.SlerpToRef(r.prevRot, r.curRot, t, r.seenRot)
      this.place(r, r.seenPos, r.seenRot)
    }
  }

  raycast(from: Vector3, to: Vector3): RaycastHit | null {
    const result = new PhysicsRaycastResult()
    this.engine.raycastToRef(from, to, result)
    const entityId = result.hasHit && result.body ? this.byBody.get(result.body) : undefined
    return entityId === undefined ? null : { entityId, point: result.hitPointWorld.clone(), normal: result.hitNormalWorld.clone(), distance: Vector3.Distance(from, result.hitPointWorld) }
  }

  dispose(): void {
    for (const id of [...this.records.keys()]) this.remove(id)
    this.events.length = 0
    this.parents.clear()
    if (!this.scene.isDisposed) { this.scene.disablePhysicsEngine(); this.scene.physicsEnabled = true }
  }

  private stepOnce(): void {
    this.detectMoves()
    for (const r of this.records.values()) if (r.moved) r.body.setPrestepType(PhysicsPrestepType.TELEPORT)
    this.wakeInsideTriggers()
    this.engine._step(this.step)
    for (const r of this.records.values()) {
      if (r.dynamic) {
        const q = r.node.rotationQuaternion!
        r.prevPos.copyFrom(r.moved ? r.node.position : r.curPos); r.prevRot.copyFrom(r.moved ? q : r.curRot)
        r.curPos.copyFrom(r.node.position); r.curRot.copyFrom(q)
        r.seenPos.copyFrom(r.node.position); r.seenRot.copyFrom(q)
      }
      if (r.moved) { r.body.setPrestepType(PhysicsPrestepType.DISABLED); r.moved = false }
    }
    this.reportContacts()
  }

  /** Havok only notices that a body is inside a new static trigger while the body is awake. */
  private wakeInsideTriggers(): void {
    if (!this.freshTriggers.size) return
    const { _hknp: havok } = this.plugin
    const id = (r: BodyRecord): unknown => (r.body._pluginData as { hpBodyId: unknown }).hpBodyId
    const box = (r: BodyRecord): [number[], number[]] => havok.HP_Shape_GetBoundingBox((r.body.shape as PhysicsShape)._pluginData, havok.HP_Body_GetQTransform(id(r))[1])[1]
    const zones = [...this.freshTriggers].map(box)
    this.freshTriggers.clear()
    for (const r of this.records.values()) {
      if (r.motion === PhysicsMotionType.STATIC) continue
      const [min, max] = box(r)
      if (zones.some(([from, to]) => [0, 1, 2].every(i => min[i]! <= to[i]! && max[i]! >= from[i]!))) havok.HP_Body_SetActivationState(id(r), havok.ActivationState.ACTIVE)
    }
  }

  /** Scripts may move simulated or static bodies, or an object above them; treat that as a teleport. */
  private detectMoves(): void {
    this.parents.forEach(p => { p.moved = false })
    const checked = new Set<TransformNode>()
    for (const r of this.records.values()) {
      if (r.def.static && !r.dynamic && r.motion === PhysicsMotionType.STATIC) continue
      const parent = r.node.parent as TransformNode | null
      // A simulated body is not carried along by its parent.
      const carried = parent !== null && !r.dynamic && this.parentMoved(parent, checked)
      // Kinematic bodies aim for the node's world position, which Babylon would otherwise refresh once per frame, not per step.
      if (r.motion === PhysicsMotionType.ANIMATED) { r.node.computeWorldMatrix(true); continue }
      const q = r.node.rotationQuaternion ??= Quaternion.FromEulerVector(r.node.rotation)
      if (carried || !r.node.position.equals(r.seenPos) || !q.equals(r.seenRot)) {
        r.moved = true
        r.seenPos.copyFrom(r.node.position); r.seenRot.copyFrom(q)
      }
    }
    for (const node of this.parents.keys()) if (!checked.has(node)) this.parents.delete(node)
  }
  /** Checks each parent once per call, since many bodies often share one. */
  private parentMoved(node: TransformNode, checked: Set<TransformNode>): boolean {
    const seen = this.parents.get(node)
    if (checked.has(node)) return seen?.moved ?? false
    checked.add(node)
    // Babylon caches world matrices for a frame, so ancestors have to be refreshed from the top.
    const chain: TransformNode[] = []
    for (let n: TransformNode | null = node; n; n = n.parent as TransformNode | null) chain.unshift(n)
    for (const n of chain) n.computeWorldMatrix(true)
    const world = node.getWorldMatrix()
    if (!seen) { this.parents.set(node, { world: world.clone(), moved: true }); return true }
    seen.moved = !world.equals(seen.world)
    if (seen.moved) seen.world.copyFrom(world)
    return seen.moved
  }
  private place(r: BodyRecord, pos: Vector3, rot: Quaternion): void {
    r.node.position.copyFrom(pos); r.node.rotationQuaternion!.copyFrom(rot)
    r.seenPos.copyFrom(pos); r.seenRot.copyFrom(rot)
  }

  private onCollision(e: IPhysicsCollisionEvent): void {
    if (e.type === PhysicsEventType.COLLISION_CONTINUED) this.onContact('collision', 1, e)
    else if (e.type === PhysicsEventType.COLLISION_STARTED) this.onContact('collision', 1, e, { point: e.point?.clone() ?? Vector3.Zero(), normal: e.normal?.clone() ?? Vector3.Up(), impulse: e.impulse })
  }
  /**
   * Every step Havok lists all contact points of the pairs that are awake, so those are counted afresh each time. Ends cannot be
   * subtracted: a teleport reports one end for all points together. Triggers only have starts and ends, which do match up.
   */
  private onContact(kind: Contact['kind'], change: 1 | 0 | -1, e: IBasePhysicsCollisionEvent, info: CollisionInfo | null = null): void {
    // The points of a pair arrive one after the other.
    const last = this.latest
    if (last && !info && last.collider === e.collider && last.other === e.collidedAgainst && last.kind === kind && last.contact.heard) {
      last.contact.points = Math.max(0, last.contact.points + change)
      return
    }
    const a = this.byBody.get(e.collider), b = this.byBody.get(e.collidedAgainst)
    if (a === undefined || b === undefined) return
    const key = `${kind} ${a < b ? `${a} ${b}` : `${b} ${a}`}`
    let c = this.contacts.get(key)
    if (!c) this.contacts.set(key, c = { kind, a, b, points: 0, heard: false, info: null, entered: false, ending: false })
    if (kind === 'collision' && !c.heard) c.points = 0
    c.heard = true
    this.latest = { collider: e.collider, other: e.collidedAgainst, kind, contact: c }
    c.points = Math.max(0, c.points + change)
    // Of several points, the hardest hit describes the collision.
    if (info && (!c.info || info.impulse > c.info.impulse)) Object.assign(c, { a, b, info })
    this.changed.add(c)
  }
  /** Contact points come and go within a step while bodies keep touching, so compare only the outcome. */
  private reportContacts(): void {
    this.latest = null
    for (const c of this.changed) {
      c.heard = false
      const { kind, a, b, info } = c, touching = c.points > 0
      // A body coming to rest loses all its points for single steps, which is no reason to say it left the ground.
      if (kind === 'collision' && c.entered && !touching && !c.ending) { c.ending = true; continue }
      c.ending = false
      this.changed.delete(c)
      if (touching !== c.entered) {
        c.entered = touching
        if (!touching) this.events.push({ kind: `${kind}Exit`, a, b })
        else if (kind === 'trigger') this.events.push({ kind: 'triggerEnter', a, b })
        else this.events.push({ kind: 'collisionEnter', a, b, info: info! })
      }
      c.info = null
      if (!touching) this.contacts.delete(`${kind} ${a < b ? `${a} ${b}` : `${b} ${a}`}`)
    }
  }

  private createShapes(entity: PhysicsEntity, compound: PhysicsEntity[], cfg: PhysicsComponent): { shape: PhysicsShape; all: PhysicsShape[] } | null {
    entity.node.computeWorldMatrix(true)
    const all: PhysicsShape[] = []
    const shape = this.buildShape(entity, compound, cfg, all)
    if (!shape) return null
    for (const s of all) { s.material = { friction: cfg.friction, restitution: cfg.restitution }; if (cfg.trigger) s.isTrigger = true }
    return { shape, all }
  }
  private buildShape(entity: PhysicsEntity, compound: PhysicsEntity[], cfg: PhysicsComponent, created: PhysicsShape[]): PhysicsShape | null {
    const keep = <T extends PhysicsShape>(s: T): T => { created.push(s); return s }
    // Physics bodies are rigid, so shapes live in the node's space with the scale baked in.
    const scale = new Vector3(), rot = new Quaternion(), pos = new Vector3()
    entity.node.getWorldMatrix().decompose(scale, rot, pos)
    const toBody = Matrix.Compose(Vector3.One(), rot, pos).invert()
    const solid = (m: AbstractMesh) => m.getTotalVertices() > 0
    const own = entity.meshes.filter(solid)

    const leaves: { mesh: AbstractMesh; kind: Exclude<PhysicsComponent['shape'], 'auto'> }[] = []
    if (cfg.shape === 'auto') for (const m of own) leaves.push({ mesh: m, kind: autoShape(entity.def, cfg, m.computeWorldMatrix(true).multiply(toBody)) })
    else if (cfg.shape === 'mesh' || cfg.shape === 'convex') for (const m of own) leaves.push({ mesh: m, kind: cfg.shape })
    for (const child of compound) for (const m of child.meshes.filter(solid)) leaves.push({ mesh: m, kind: autoShape(child.def, cfg, m.computeWorldMatrix(true).multiply(toBody)) })

    const parts: { shape: PhysicsShape; t: Vector3; r: Quaternion }[] = []
    if (cfg.shape !== 'auto' && cfg.shape !== 'mesh' && cfg.shape !== 'convex') {
      // One simple shape around everything the entity itself draws. An entity without meshes gets a unit-sized collider.
      let min = scale.scale(-0.5), max = scale.scale(0.5)
      if (own.length) {
        min = new Vector3(Infinity, Infinity, Infinity); max = min.negate()
        for (const m of own) {
          const toRigid = m.computeWorldMatrix(true).multiply(toBody)
          for (const corner of m.getBoundingInfo().boundingBox.vectors) {
            const p = Vector3.TransformCoordinates(corner, toRigid)
            min.minimizeInPlace(p); max.maximizeInPlace(p)
          }
        }
      }
      parts.push({ shape: keep(this.simpleShape(cfg.shape, min, max)), t: Vector3.Zero(), r: Quaternion.Identity() })
    }
    for (const { mesh, kind } of leaves) {
      const s = new Vector3(), r = new Quaternion(), t = new Vector3()
      mesh.computeWorldMatrix(true).multiply(toBody).decompose(s, r, t)
      const box = mesh.getBoundingInfo().boundingBox
      const shape = kind === 'mesh' ? new PhysicsShapeMesh(mesh as never, this.scene)
        : kind === 'convex' ? new PhysicsShapeConvexHull(mesh as never, this.scene)
        : this.simpleShape(kind, Vector3.Minimize(box.minimum.multiply(s), box.maximum.multiply(s)), Vector3.Maximize(box.minimum.multiply(s), box.maximum.multiply(s)))
      parts.push({ shape: keep(shape), t, r })
    }
    const first = parts[0]
    if (!first) return null
    if (parts.length === 1 && first.t.lengthSquared() < 1e-10 && Math.abs(first.r.w) > 0.999999) return first.shape
    const container = keep(new PhysicsShapeContainer(this.scene))
    for (const p of parts) container.addChild(p.shape, p.t, p.r)
    return container
  }

  private simpleShape(kind: 'box' | 'sphere' | 'capsule' | 'cylinder', min: Vector3, max: Vector3): PhysicsShape {
    const size = max.subtract(min), c = min.add(max).scaleInPlace(0.5)
    if (kind === 'sphere') return new PhysicsShapeSphere(c, Math.max(size.x, size.y, size.z) / 2, this.scene)
    if (kind === 'box') {
      // Flat meshes (planes, ground) would give a degenerate box that things fall through.
      const extents = new Vector3(Math.max(size.x, 0.02), Math.max(size.y, 0.02), Math.max(size.z, 0.02))
      if (size.y < 0.02) c.y = max.y - extents.y / 2
      return new PhysicsShapeBox(c, Quaternion.Identity(), extents, this.scene)
    }
    const radius = Math.max(size.x, size.z) / 2
    const half = kind === 'capsule' ? Math.max(size.y / 2 - radius, 0.001) : size.y / 2
    const a = new Vector3(c.x, c.y - half, c.z), b = new Vector3(c.x, c.y + half, c.z)
    return kind === 'capsule' ? new PhysicsShapeCapsule(a, b, radius, this.scene) : new PhysicsShapeCylinder(a, b, radius, this.scene)
  }
}

/** `toBody` includes the scale of all parents, which decides whether round shapes are still round. */
function autoShape(def: EntityDef, cfg: PhysicsComponent, toBody: Matrix): Exclude<PhysicsComponent['shape'], 'auto'> {
  // Havok cannot simulate moving triangle meshes, and triggers need volume.
  const exact = cfg.body === 'static' && !cfg.trigger ? 'mesh' : 'convex'
  const mesh = def.components.mesh
  if (mesh?.kind !== 'primitive') return exact
  switch (mesh.shape) {
    case 'box': case 'ground': case 'plane': return 'box'
    case 'sphere': case 'capsule': case 'cylinder': {
      const [x, y, z] = [0, 4, 8].map(i => Math.hypot(toBody.m[i]!, toBody.m[i + 1]!, toBody.m[i + 2]!)) as [number, number, number]
      const round = Math.abs(x - z) < 1e-3 * x && (mesh.shape === 'cylinder' || Math.abs(x - y) < 1e-3 * x)
      return round ? mesh.shape : 'convex'
    }
    default: return exact
  }
}
