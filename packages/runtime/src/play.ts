import type { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { Camera } from '@babylonjs/core/Cameras/camera'
import type { StaticSound } from '@babylonjs/core/AudioV2/abstractAudio/staticSound'
import type { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody'
import { AudioWorld, type PlaySoundOptions } from './audio'
import { Entity, type Behaviour, type Coroutine, type EntityRaycastHit, type ScriptHost, type Time } from './behaviour'
import { newId } from './defaults'
import { studioHost } from './globals'
import { Input } from './input'
import type { NetStage } from './net/session'
import type { NetPose } from './net/wire'
import { loadHavok, PhysicsWorld, type CollisionInfo, type PhysicsEntity } from './physics'
import { applyProps, Coroutines, createInstance, describeError, loadScript, ScriptLoadError, type ScriptModule } from './scripts'
import { StreetRunner } from './streets/driving'
import type { EntityDef, PrefabDoc, SceneDoc, Vec3 } from './types'
import type { World } from './world'

type Hook = 'onStart' | 'onUpdate' | 'onFixedUpdate' | 'onLateUpdate' | 'onCollisionEnter' | 'onCollisionExit' | 'onTriggerEnter' | 'onTriggerExit' | 'onDestroy'
interface Instance { path: string; entityId: string; behaviour: Behaviour; started: boolean; failed: Set<Hook>; cleanups: (() => void)[]; /** Contacts whose enter event it received. */ touching: Set<string> }

/** A game that is not ready this many milliseconds after its last prefab was created starts anyway, and in any case after the second number. */
const WARM_UP_LIMIT = 8000, WARM_UP_MOST = 30000
/** Milliseconds the game waits for small things to be merged once everything else is ready. */
const MERGE_LIMIT = 4000
/** Without a new prefab for this long, scripts have probably created what they need at the start. */
const QUIET = 250

/** Everything that exists only while playing: scripts, physics, input and audio. One session per running scene. */
export class PlaySession implements ScriptHost, NetStage {
  readonly input: Input
  readonly time: Time & { delta: number; elapsed: number; frame: number }
  private readonly audio: AudioWorld
  private physics: PhysicsWorld | null = null
  private physicsStart: Promise<void> | null = null
  private listener: Camera | null
  private readonly wrappers = new Map<string, Entity>()
  private readonly byEntity = new Map<string, Instance[]>()
  private readonly byBehaviour = new Map<Behaviour, Instance>()
  private instances: Instance[] = []
  private readonly modules = new Map<string, Promise<ScriptModule>>()
  private readonly coroutines = new Coroutines((owner, e) => this.report(this.byBehaviour.get(owner), 'coroutine', e))
  /** Entities added since the last flush, and those of a prefab still being created. */
  private readonly added = new Set<string>()
  private readonly held = new Set<string>()
  private readonly doomed = new Set<string>()
  /** Traffic of every street network in the scene, by entity. */
  readonly streets = new Map<string, StreetRunner>()
  private nextScene: string | null = null
  private activating: Promise<void> | null = null
  private paused = false
  private disposed = false
  /** While set, frames render but the game does not advance, so nothing happens before shaders make it visible. */
  private warmUp: { deadline: number; latest: number; frame: number; ready?: number } | null
  /** Prefabs being created right now, and when the last one was finished. */
  private creating = 0
  private created = -Infinity

  private constructor(readonly world: World) {
    this.input = new Input(world.options.canvas)
    this.listener = world.scene.activeCamera
    this.audio = new AudioWorld(path => world.assets.url(path), this.listener)
    this.time = { delta: 0, fixedDelta: world.options.settings.physics.fixedTimeStep || 1 / 60, elapsed: 0, frame: 0, scale: 1 }
    const now = performance.now()
    this.warmUp = { deadline: now + WARM_UP_LIMIT, latest: now + WARM_UP_MOST, frame: world.scene.getFrameId() }
    world.scene.animationsEnabled = false
  }

  static async start(world: World): Promise<PlaySession> {
    const session = new PlaySession(world), ids = [...world.entities.keys()]
    world.net.enter(session, ids)
    await session.activate(ids)
    if (!session.disposed) world.net.entered()
    return session
  }

  update(dt: number): void {
    if (this.disposed) return
    if (this.paused) this.setPaused(false)
    if (this.warmUp) {
      if (!this.isWarm(this.warmUp)) { this.input.endFrame(); return }
      this.warmUp = null
      this.world.scene.animationsEnabled = true
    }
    const time = this.time
    time.delta = dt * Math.max(0, time.scale)
    time.elapsed += time.delta
    time.frame++
    if (this.added.size && !this.activating) {
      const ids = [...this.added]
      this.added.clear()
      this.activating = this.activate(ids).catch(e => this.report(undefined, 'load', e)).finally(() => { this.activating = null })
    }
    this.input.beginFrame()
    this.coroutines.beginFrame()
    this.startPending()
    if (this.physics) this.physics.advance(time.delta, step => { this.world.net.fixed(step); this.each('onFixedUpdate', step) }, () => { this.world.net.stepped(); this.dispatchPhysics() })
    for (const s of this.streets.values()) s.update(time.delta)
    // Exits of bodies that were disabled since the last step.
    this.dispatchPhysics()
    this.each('onUpdate', time.delta)
    this.coroutines.update(time.delta, owner => this.isActive(owner))
    this.each('onLateUpdate', time.delta)
    this.input.endFrame()
    this.destroyDoomed()
    this.followCamera()
    if (this.nextScene) this.switchScene(this.nextScene)
  }

  setPaused(paused: boolean): void {
    this.paused = paused
    void this.audio.setPaused(paused).catch(() => {})
  }

  dispose(): void {
    if (this.disposed) return
    this.world.net.exit(this)
    for (const i of [...this.instances]) this.disposeInstance(i)
    for (const s of this.streets.values()) s.dispose()
    this.streets.clear()
    this.disposed = true
    this.coroutines.stopAll()
    this.instances = []
    this.byEntity.clear(); this.byBehaviour.clear(); this.wrappers.clear(); this.added.clear()
    this.physics?.dispose()
    this.physics = null
    this.audio.dispose()
    this.input.dispose()
  }

  entityAdded(id: string): void { if (!this.held.has(id)) this.added.add(id) }
  entityRemoved(id: string): void {
    this.world.net.entityGone(id)
    this.added.delete(id)
    this.streets.get(id)?.dispose()
    this.streets.delete(id)
    for (const s of this.streets.values()) s.entityRemoved(id)
    this.physics?.remove(id)
    this.dispatchPhysics()
    for (const i of [...(this.byEntity.get(id) ?? [])]) this.disposeInstance(i)
    this.byEntity.delete(id)
    this.audio.removeEntity(id)
    this.wrappers.delete(id)
  }

  // --- ScriptHost ---------------------------------------------------------------------------------------------------
  // Scripts may still be running after an `await` when the world already holds the next scene, often with the same ids.
  entity(id: string): Entity | null {
    return this.wrappers.get(id) ?? (this.doomed.has(id) ? null : this.wrapper(id))
  }
  /** Like `entity`, but still finds one that is being destroyed. */
  private wrapper(id: string): Entity | null {
    const known = this.wrappers.get(id)
    if (known) return known
    const rt = this.disposed ? undefined : this.world.entities.get(id)
    if (!rt) return null
    const wrapper = new Entity(this, id, rt.def, rt.node)
    this.wrappers.set(id, wrapper)
    return wrapper
  }
  *entities(): Iterable<Entity> {
    if (this.disposed) return
    for (const id of [...this.world.entities.keys()]) {
      const e = this.doomed.has(id) ? null : this.entity(id)
      if (e) yield e
    }
  }
  behaviours(id: string): readonly Behaviour[] { return (this.byEntity.get(id) ?? []).map(i => i.behaviour) }
  body(id: string): PhysicsBody | null { return this.physics?.body(id) ?? null }
  sound(id: string): StaticSound | null { return this.audio.sound(id) }

  setEnabled(id: string, enabled: boolean): void {
    const rt = this.disposed ? undefined : this.world.entities.get(id)
    if (!rt || rt.node.isEnabled(false) === enabled) return
    rt.node.setEnabled(enabled)
    // Bodies and sounds must match what is visible.
    const ids = [id, ...this.descendants(id)]
    for (const e of ids) {
      const active = this.world.entities.get(e)?.node.isEnabled(true) ?? false
      if (!active) this.physics?.remove(e)
      this.audio.setEnabled(e, active)
    }
    this.addBodies(ids)
    const owner = this.bodyAbove(rt)
    if (owner) this.reshape(owner)
  }

  /** True once the game runs instead of waiting for shaders and for the prefabs that scripts create at the start. */
  get warm(): boolean { return !this.warmUp }
  /** Scripts are creating prefabs before the game begins. */
  get filling(): boolean { return !!this.warmUp && (this.creating > 0 || performance.now() - this.created < QUIET) }

  /** `prepare` gets the root once its scripts exist, before they start. */
  async instantiate(path: string, position?: Vec3, prepare?: (e: Entity) => void): Promise<Entity> {
    this.creating++
    try { return await this.create(path, position, prepare) } finally { this.creating--; this.created = performance.now() }
  }
  private async create(path: string, position?: Vec3, prepare?: (e: Entity) => void): Promise<Entity> {
    const prefab = structuredClone(await this.world.assets.json<PrefabDoc>(path))
    if (this.disposed) throw new Error(`Play stopped while loading ${path}`)
    const ids = new Map(prefab.entities.map(e => [e.id, newId()]))
    const defs = parentsFirst(prefab.entities).map((e): EntityDef => ({ ...e, id: ids.get(e.id)!, parent: e.parent === null ? null : ids.get(e.parent) ?? null }))
    const root = defs[0]
    if (!root) throw new Error(`${path} contains no entities`)
    if (position) root.transform.position = { x: position.x, y: position.y, z: position.z }
    for (const d of defs) this.held.add(d.id)
    try {
      for (const d of defs) {
        // Other scripts can already find and destroy what exists so far.
        if (d.parent !== null && !this.world.entities.has(d.parent)) continue
        await this.world.applyEntity(d)
        // The world may hold the next scene by now, where the rest of the prefab does not belong.
        if (this.disposed) throw new Error(`Play stopped while loading ${path}`)
      }
      await this.activate(defs.map(d => d.id), prepare)
      const entity = this.entity(root.id)
      if (!entity) throw new Error(`${path} was destroyed while loading`)
      return entity
    } catch (e) {
      for (const d of defs) this.world.removeEntity(d.id)
      throw e
    } finally { for (const d of defs) this.held.delete(d.id) }
  }

  destroy(id: string): void {
    if (this.disposed || !this.world.entities.has(id)) return
    for (const e of [id, ...this.descendants(id)]) this.doomed.add(e)
  }
  loadScene(path: string): void { if (this.world.net.sceneAllowed(path)) { this.nextScene = path; this.own = true } }
  /** @internal Without asking: the host has already decided. */
  switchTo(path: string): void { this.nextScene = path; this.own = false }
  /** Whether a script here has asked for the next scene. */
  private own = false
  private switches = 0
  drive(id: string, remote: boolean, pose: NetPose | null): void { this.physics?.drive(id, remote, pose) }
  motion(id: string, out: NetPose): boolean { return this.physics?.motion(id, out) ?? false }
  rest(): number { return this.physics?.rest ?? 0 }
  teleport(id: string, pose: NetPose, smooth: boolean): void {
    if (this.physics?.teleport(id, pose, smooth)) return
    this.world.entities.get(id)?.node.position.copyFromFloats(pose.x, pose.y, pose.z)
  }

  raycast(from: Vector3, to: Vector3): EntityRaycastHit | null {
    const hit = this.physics?.raycast(from, to)
    const entity = hit && this.entity(hit.entityId)
    return hit && entity ? { entity, point: hit.point, normal: hit.normal, distance: hit.distance } : null
  }
  playSound(path: string, options?: PlaySoundOptions): Promise<StaticSound | null> { return this.audio.play(path, options) }
  log(level: 'info' | 'warn' | 'error', message: string, owner: Behaviour): void {
    const i = this.byBehaviour.get(owner)
    this.emit(level, message, i?.path, i?.entityId ?? owner.entity.id)
  }
  onCleanup(owner: Behaviour, fn: () => void): void { this.byBehaviour.get(owner)?.cleanups.push(fn) }
  startCoroutine(owner: Behaviour, routine: Coroutine): () => void { return this.coroutines.start(owner, routine) }

  /** Post-processing only asks for its shaders once a frame has been drawn, so one must have passed. */
  private isWarm(warmUp: NonNullable<PlaySession['warmUp']>): boolean {
    const { scene } = this.world, now = performance.now(), { deadline, latest } = warmUp
    // The frame that counts comes after the last prefab.
    if (this.filling) warmUp.frame = scene.getFrameId()
    // A material that fails to compile never becomes ready, hence the limit.
    const late = now > latest || (this.creating === 0 && now > Math.max(deadline, this.created + WARM_UP_LIMIT))
    if (!scene.activeCamera || late) return true
    if (!warmUp.ready && scene.getFrameId() > warmUp.frame && scene.isReady()) warmUp.ready = now
    return !!warmUp.ready && (!this.world.merging || now - warmUp.ready > MERGE_LIMIT)
  }

  // --- Internals ----------------------------------------------------------------------------------------------------
  /** Loads what the entities need, then brings up physics, scripts and sound for all of them together. */
  private async activate(ids: string[], prepare?: (e: Entity) => void): Promise<void> {
    const defs = ids.flatMap(id => this.world.entities.get(id)?.def ?? [])
    const paths = new Set(defs.flatMap(d => (d.components.scripts ?? []).filter(s => s.src && s.enabled !== false).map(s => s.src)))
    const loaded = new Map<string, ScriptModule>()
    await Promise.all([
      defs.some(d => d.components.physics) ? this.startPhysics() : null,
      ...[...paths].map(async path => {
        let module = this.modules.get(path)
        if (!module) this.modules.set(path, module = loadScript(this.world.assets, path))
        try { loaded.set(path, await module) } catch (e) {
          this.modules.delete(path)
          this.emit('error', e instanceof ScriptLoadError ? e.message : describeError(e, path), path)
        }
      }),
    ])
    if (this.disposed) return

    this.addBodies(ids)
    this.openStreets(ids)
    const babylon = studioHost()?.babylon ?? {}
    for (const def of defs) {
      const entity = this.entity(def.id)
      if (!entity) continue
      for (const ref of def.components.scripts ?? []) {
        const module = ref.enabled === false ? undefined : loaded.get(ref.src)
        if (!module) continue
        if (module.kind === 'module') { this.emit('warn', `${ref.src} has no default export, so it does nothing on "${def.name}"`, ref.src, def.id); continue }
        try {
          const behaviour = createInstance(module, this, entity, babylon, () => this.world.pipeline)
          const instance: Instance = { path: ref.src, entityId: def.id, behaviour, started: false, failed: new Set(), cleanups: [], touching: new Set() }
          const unknown = module.kind === 'behaviour' ? applyProps(behaviour, ref.props) : []
          if (unknown.length) this.emit('warn', `${ref.src} no longer has the field${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')} set on "${def.name}"`, ref.src, def.id)
          this.instances.push(instance)
          this.byBehaviour.set(behaviour, instance)
          this.byEntity.set(def.id, [...(this.byEntity.get(def.id) ?? []), instance])
        } catch (e) { this.emit('error', describeError(e, ref.src), ref.src, def.id) }
      }
      const { audio } = def.components
      this.audio.setEnabled(def.id, entity.node.isEnabled(true))
      if (audio?.src) this.audio.addEntity(def.id, entity.node, audio).catch(e => this.emit('error', `Sound on "${def.name}": ${describeError(e, audio.src)}`, audio.src, def.id))
    }
    for (const def of defs) { const e = def.components.network && this.entity(def.id); if (e) this.world.net.entityReady(e) }
    const root = prepare && this.entity(ids[0]!)
    if (root) prepare(root)
    this.startPending()
  }

  /** Cars are created in the background, but before the game begins. */
  private openStreets(ids: string[]): void {
    for (const id of ids) {
      const rt = this.world.entities.get(id)
      if (!rt?.def.components.streets || this.streets.has(id)) continue
      const runner = new StreetRunner({ world: this.world, instantiate: path => this.instantiate(path), setEnabled: (e, on) => this.setEnabled(e, on), warn: (message, entity) => this.emit('warn', message, undefined, entity) }, rt)
      this.streets.set(id, runner)
      this.creating++
      void runner.start().catch(e => this.report(undefined, 'traffic', e)).finally(() => { this.creating--; this.created = performance.now() })
    }
  }

  /** Several prefabs may need physics at the same moment; the scene can only have one simulation. */
  private startPhysics(): Promise<void> {
    return this.physicsStart ??= loadHavok().then(havok => {
      if (!this.disposed) this.physics = PhysicsWorld.create(this.world.scene, this.world.options.settings.physics, havok)
    }).catch(e => this.emit('error', `Physics is unavailable: ${describeError(e, 'physics')}`))
  }

  private startPending(): void {
    for (const i of [...this.instances]) {
      if (i.started || !this.isActive(i.behaviour)) continue
      i.started = true
      this.call(i, 'onStart')
    }
  }

  private each(hook: 'onUpdate' | 'onFixedUpdate' | 'onLateUpdate', dt: number): void {
    // Indexed loop: scripts may add or remove instances while running.
    const list = this.instances
    for (let n = 0; n < list.length; n++) {
      const i = list[n]!
      if (i.started && i.behaviour[hook] && this.isActive(i.behaviour)) this.call(i, hook, dt)
    }
  }

  /** One broken script must not stop the others: log, then retire only the hook that threw. */
  private call(i: Instance, hook: Hook, ...args: unknown[]): void {
    const fn = i.behaviour[hook] as ((...a: unknown[]) => unknown) | undefined
    if (!fn || i.failed.has(hook)) return
    // An async hook may fail several times before the first failure is known.
    const retire = (e: unknown) => { if (!i.failed.has(hook)) { i.failed.add(hook); this.report(i, hook, e) } }
    try {
      const result = fn.apply(i.behaviour, args)
      if (result instanceof Promise) result.catch(retire)
    } catch (e) { retire(e) }
  }

  private dispatchPhysics(): void {
    const events = this.physics?.events
    if (!events?.length) return
    for (const e of events.splice(0)) {
      const a = this.wrapper(e.a), b = this.wrapper(e.b)
      if (!a || !b) continue
      if (e.kind === 'collisionEnter') {
        this.notifyEnter(a, 'onCollisionEnter', b, { ...e.info, normal: e.info.normal.negate() })
        this.notifyEnter(b, 'onCollisionEnter', a, e.info)
      } else if (e.kind === 'triggerEnter') {
        this.notifyEnter(a, 'onTriggerEnter', b)
        this.notifyEnter(b, 'onTriggerEnter', a)
      } else {
        const hook = e.kind === 'collisionExit' ? 'onCollisionExit' : 'onTriggerExit'
        this.notifyExit(a, hook, b)
        this.notifyExit(b, hook, a)
      }
    }
  }
  private notifyEnter(target: Entity, hook: 'onCollisionEnter' | 'onTriggerEnter', other: Entity, info?: CollisionInfo): void {
    for (const i of this.byEntity.get(target.id) ?? []) {
      if (!i.started || !this.isActive(i.behaviour)) continue
      i.touching.add(`${hook === 'onCollisionEnter' ? 'onCollisionExit' : 'onTriggerExit'} ${other.id}`)
      this.call(i, hook, other, ...(info ? [info] : []))
    }
  }
  /** Every enter a script received is followed by one exit, even if either side has been disabled meanwhile. */
  private notifyExit(target: Entity, hook: 'onCollisionExit' | 'onTriggerExit', other: Entity): void {
    if (this.doomed.has(target.id)) return
    for (const i of this.byEntity.get(target.id) ?? []) if (i.touching.delete(`${hook} ${other.id}`)) this.call(i, hook, other)
  }

  private isActive(b: Behaviour): boolean { return !b.node.isDisposed() && b.node.isEnabled(true) && !this.doomed.has(b.entity.id) }

  private addBodies(ids: string[]): void {
    for (const id of ids) {
      const rt = this.world.entities.get(id)
      if (rt?.def.components.physics && rt.node.isEnabled(true)) this.withPhysics(rt, p => { p.add(rt, this.compound(id)); if (this.world.net.ofEntity(id)?.remote) p.drive(id, true, null) })
    }
  }
  private withPhysics({ def }: PhysicsEntity, fn: (physics: PhysicsWorld) => void): void {
    try { if (this.physics) fn(this.physics) } catch (e) { this.emit('error', `Physics on "${def.name}": ${e instanceof Error ? e.message : String(e)}`, undefined, def.id) }
  }
  /** Enabled descendants whose meshes belong to this entity's body. */
  private compound(id: string): PhysicsEntity[] {
    const out: PhysicsEntity[] = []
    for (const child of this.world.entities.values()) {
      if (child.def.parent === id && !child.def.components.physics && child.node.isEnabled(false)) out.push(child, ...this.compound(child.def.id))
    }
    return out
  }
  /** The entity whose body includes colliders from `rt` or below. Lights and the like add none, so they leave the body alone. */
  private bodyAbove(rt: PhysicsEntity): PhysicsEntity | null {
    if (rt.def.components.physics || ![rt, ...this.compound(rt.def.id)].some(e => e.meshes.some(m => m.getTotalVertices() > 0))) return null
    for (let e = this.world.entities.get(rt.def.parent ?? ''); e; e = this.world.entities.get(e.def.parent ?? '')) if (e.def.components.physics) return e
    return null
  }
  private reshape(owner: PhysicsEntity): void {
    if (owner.node.isEnabled(true)) this.withPhysics(owner, p => p.reshape(owner, this.compound(owner.def.id)))
  }
  private descendants(id: string): string[] {
    const out: string[] = []
    for (const e of this.world.entities.values()) if (e.def.parent === id) out.push(e.def.id, ...this.descendants(e.def.id))
    return out
  }

  private disposeInstance(i: Instance): void {
    if (!this.byBehaviour.has(i.behaviour)) return
    if (i.started) this.call(i, 'onDestroy')
    this.coroutines.stopAll(i.behaviour)
    for (const fn of i.cleanups.splice(0)) { try { fn() } catch (e) { this.report(i, 'cleanup', e) } }
    this.byBehaviour.delete(i.behaviour)
    this.instances = this.instances.filter(x => x !== i)
  }

  private destroyDoomed(): void {
    // onDestroy and exit events may destroy more.
    while (this.doomed.size) {
      const ids = [...this.doomed]
      const owners = new Set(ids.flatMap(id => { const rt = this.world.entities.get(id); return rt ? this.bodyAbove(rt) ?? [] : [] }))
      for (const id of ids) this.physics?.remove(id)
      this.dispatchPhysics()
      // Children first, so no node outlives its parent.
      for (const id of ids.reverse()) {
        if (this.world.entities.has(id)) { this.entityRemoved(id); this.world.removeEntity(id) }
        this.doomed.delete(id)
      }
      for (const owner of owners) if (this.world.entities.has(owner.def.id)) this.reshape(owner)
    }
  }
  /** Sound is heard from the camera the player looks through. */
  private followCamera(): void {
    const { activeCamera } = this.world.scene
    if (activeCamera === this.listener) return
    this.listener = activeCamera
    void this.audio.setCamera(activeCamera).catch(() => {})
  }

  private switchScene(path: string): void {
    this.nextScene = null
    const { world, own } = this, turn = ++this.switches
    void (async () => {
      const doc = await world.assets.json<SceneDoc>(path)
      // Whoever asked last gets their scene, no matter which file arrives first.
      if (this.disposed || turn !== this.switches || this.nextScene) return
      // The others only follow once it is certain that there is such a scene.
      if (own && !world.net.sceneWanted(path)) return
      this.dispose()
      await world.load(doc, path)
      await world.start()
    })().catch(e => this.emit('error', `Cannot load scene ${path}: ${e instanceof Error ? e.message : String(e)}`, path))
  }

  private report(i: Instance | undefined, where: string, e: unknown): void {
    this.emit('error', `${describeError(e, i?.path ?? 'runtime')} (in ${where})`, i?.path, i?.entityId)
  }
  private emit(level: 'info' | 'warn' | 'error', message: string, path?: string, entityId?: string): void {
    const { onLog } = this.world.options
    if (onLog) onLog(level, message, { ...(path ? { path } : {}), ...(entityId ? { entityId } : {}) })
    else console[level](`[${path ?? 'studio'}] ${message}`)
  }
}

function parentsFirst(entities: EntityDef[]): EntityDef[] {
  const out: EntityDef[] = []
  const visit = (parent: string | null) => { for (const e of entities) if (e.parent === parent) { out.push(e); visit(e.id) } }
  visit(null)
  return out
}
