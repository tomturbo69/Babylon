import type { StaticSound } from '@babylonjs/core/AudioV2/abstractAudio/staticSound'
import type { TargetCamera } from '@babylonjs/core/Cameras/targetCamera'
import type { Light } from '@babylonjs/core/Lights/light'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { PhysicsBody } from '@babylonjs/core/Physics/v2/physicsBody'
import type { Scene } from '@babylonjs/core/scene'
import type { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { PlaySoundOptions } from './audio'
import type { Input } from './input'
import type { CollisionInfo } from './physics'
import type { EntityDef, Vec3 } from './types'
import type { NetObject } from './net/object'
import type { NetSession } from './net/session'
import type { World } from './world'

/** Game clock. All values are in seconds. */
export interface Time {
  /** Seconds since the last frame, after `scale`. */
  readonly delta: number
  /** Length of one physics step. */
  readonly fixedDelta: number
  /** Scaled seconds since the scene started. */
  readonly elapsed: number
  /** Frames since the scene started. */
  readonly frame: number
  /** 1 = normal speed, 0.5 = slow motion, 0 = frozen. */
  scale: number
}

export interface EntityRaycastHit { entity: Entity; point: Vector3; normal: Vector3; distance: number }

/**
 * What a coroutine may yield: seconds to wait, nothing (next frame), a predicate to wait for, a promise, or another coroutine.
 */
export type CoroutineYield = number | void | null | (() => boolean) | PromiseLike<unknown> | Coroutine
export type Coroutine = Generator<CoroutineYield, void, unknown>

/** @internal Implemented by PlaySession. */
export interface ScriptHost {
  readonly world: World
  readonly input: Input
  readonly time: Time
  entity(id: string): Entity | null
  entities(): Iterable<Entity>
  behaviours(id: string): readonly Behaviour[]
  body(id: string): PhysicsBody | null
  sound(id: string): StaticSound | null
  setEnabled(id: string, enabled: boolean): void
  instantiate(path: string, position?: Vec3): Promise<Entity>
  destroy(id: string): void
  loadScene(path: string): void
  raycast(from: Vector3, to: Vector3): EntityRaycastHit | null
  playSound(path: string, options?: PlaySoundOptions): Promise<StaticSound | null>
  log(level: 'info' | 'warn' | 'error', message: string, owner: Behaviour): void
  onCleanup(owner: Behaviour, fn: () => void): void
  startCoroutine(owner: Behaviour, routine: Coroutine): () => void
}

/** A live object in the running scene. */
export class Entity {
  /** @internal */
  constructor(private readonly host: ScriptHost, readonly id: string, readonly def: EntityDef, readonly node: TransformNode) {}
  /** The next scene may contain an entity with the same id. */
  private get runtime() {
    const rt = this.host.world.entities.get(this.id)
    return rt?.node === this.node ? rt : undefined
  }
  get name(): string { return this.def.name }
  get tags(): readonly string[] { return this.def.tags ?? [] }
  hasTag(tag: string): boolean { return this.tags.includes(tag) }
  /** Local position. Setting it on a simulated body teleports the body. */
  get position(): Vector3 { return this.node.position }
  get meshes(): readonly AbstractMesh[] { return this.runtime?.meshes ?? [] }
  get light(): Light | null { return this.runtime?.light ?? null }
  get camera(): TargetCamera | null { return this.runtime?.camera ?? null }
  get body(): PhysicsBody | null { return this.host.body(this.id) }
  /** The sound of the entity's audio component. */
  get sound(): StaticSound | null { return this.host.sound(this.id) }
  get parent(): Entity | null { return this.def.parent ? this.host.entity(this.def.parent) : null }
  get children(): Entity[] { return [...this.host.entities()].filter(e => e.def.parent === this.id) }
  get destroyed(): boolean { return this.node.isDisposed() }
  /** Disabled entities are hidden and their scripts and physics stop. */
  get enabled(): boolean { return this.node.isEnabled(false) }
  set enabled(value: boolean) { this.host.setEnabled(this.id, value) }
  /**
   * Whether the engine may assume that neither the entity nor anything above it moves, which makes scenery much cheaper to draw.
   * Set it to false before moving a static entity, and back to true once it has come to rest.
   */
  get static(): boolean { return !!this.def.static }
  set static(value: boolean) { this.runtime?.setStatic(value) }
  /** What the entity is in a network game. Null without a network component. */
  get net(): NetObject | null { return this.host.world.net.ofEntity(this.id) }
  /** Whether this player controls it. Always true when playing alone, and for things that are not networked. */
  get isMine(): boolean { return this.net?.isMine ?? true }
  /** First attached script of the given class. */
  get<T extends Behaviour>(type: abstract new () => T): T | null {
    return (this.host.behaviours(this.id).find(b => b instanceof type) as T | undefined) ?? null
  }
  destroy(): void { this.host.destroy(this.id) }
}

let creating: { host: ScriptHost; entity: Entity } | null = null
/** @internal Makes `entity`, `input` etc. available already in field initialisers. */
export function constructBehaviour<T extends Behaviour>(type: new () => T, host: ScriptHost, entity: Entity): T {
  const outer = creating
  creating = { host, entity }
  try { return new type() } finally { creating = outer }
}

/**
 * Base class for scripts. Default-export a subclass and attach the file to an entity.
 * Public fields with literal values appear in the Inspector.
 */
export abstract class Behaviour {
  /** The entity this script is attached to. */
  readonly entity: Entity
  private readonly _host: ScriptHost

  constructor() {
    if (!creating) throw new Error('Behaviours are created by the engine: attach the script to an entity instead of using `new`')
    this.entity = creating.entity
    this._host = creating.host
  }

  get world(): World { return this._host.world }
  get scene(): Scene { return this._host.world.scene }
  /** The connection to other players. */
  get net(): NetSession { return this._host.world.net }
  get input(): Input { return this._host.input }
  get time(): Time { return this._host.time }
  get node(): TransformNode { return this.entity.node }
  /** Physics body, or null without a physics component. */
  get body(): PhysicsBody | null { return this.entity.body }
  get light(): Light | null { return this.entity.light }
  /** This entity's camera component, or null. */
  get camera(): TargetCamera | null { return this.entity.camera }

  /** Once, before the first update, after every entity of the scene exists. */
  onStart?(): void | Promise<void>
  /** Every frame. `dt` is in seconds. */
  onUpdate?(dt: number): void
  /** Every physics step, at a constant rate. Apply forces here. */
  onFixedUpdate?(dt: number): void
  /** Every frame after all `onUpdate` calls. Good for cameras that follow something. */
  onLateUpdate?(dt: number): void
  onCollisionEnter?(other: Entity, info: CollisionInfo): void
  onCollisionExit?(other: Entity): void
  onTriggerEnter?(other: Entity): void
  onTriggerExit?(other: Entity): void
  onDestroy?(): void

  // --- Network games. All of this needs a network component on the entity. ---
  // static synced: NetFields = { health: 'u8' }     public fields that everyone sees
  // static rpcs: Record<string, NetRpc> = { hit: 'owner' }     methods that can be called with `rpc`, and where they run
  // static input: NetFields = { x: 'signed' }     what onNetInput returns
  /** A field in `static synced` has been changed by another player. */
  onSynced?(field: string): void
  /** The entity belongs to somebody else now, see `entity.isMine`. */
  onOwnerChanged?(): void
  /** Another player wants to control the entity. Asked on the server or, among equals, at the owner. Default: yes. */
  onOwnershipRequest?(player: number): boolean
  /** With `predict`: what the player wants right now. Called before every physics step for whoever controls the entity. */
  onNetInput?(): Record<string, unknown>
  /** With `predict`: moves the entity by one step. Runs at the player at once and on the server, so it must depend on nothing but the input and the entity. */
  onNetStep?(input: any, dt: number): void
  /** Runs a method of this script where `static rpcs` says: on the server, at the owner, or everywhere. Arguments must be plain values. */
  rpc(method: string, ...args: unknown[]): void {
    const object = this.entity.net
    if (object) object.call(method, ...args)
    else (this as unknown as Record<string, ((...a: unknown[]) => void) | undefined>)[method]?.(...args)
  }

  /** Writes to the editor Console (or the browser console in a build). */
  log(...values: unknown[]): void { this._host.log('info', values.map(show).join(' '), this) }
  warn(...values: unknown[]): void { this._host.log('warn', values.map(show).join(' '), this) }
  /** Creates a copy of a prefab. Resolves with its root once it is in the scene. */
  instantiate(prefabPath: string, position?: Vec3): Promise<Entity> { return this._host.instantiate(prefabPath, position) }
  /** Removes an entity and its children; this one by default. */
  destroy(entity: Entity = this.entity): void { this._host.destroy(entity.id) }
  find(name: string): Entity | null { for (const e of this._host.entities()) if (e.name === name) return e; return null }
  findByTag(tag: string): Entity[] { return [...this._host.entities()].filter(e => e.hasTag(tag)) }
  /** Replaces the running scene at the end of this frame. */
  loadScene(path: string): void { this._host.loadScene(path) }
  /** First physics body between two world points. */
  raycast(from: Vector3, to: Vector3): EntityRaycastHit | null { return this._host.raycast(from, to) }
  playSound(path: string, options?: PlaySoundOptions): Promise<StaticSound | null> { return this._host.playSound(path, options) }
  /** Runs when this script is destroyed or play stops. */
  onCleanup(fn: () => void): void { this._host.onCleanup(this, fn) }
  /** Runs a generator over several frames; returns a function that stops it. */
  startCoroutine(routine: Coroutine): () => void { return this._host.startCoroutine(this, routine) }
}

/** @internal */
export function show(v: unknown): string {
  if (typeof v === 'string') return v
  if (v instanceof Error) return v.message
  if (typeof v !== 'object' || v === null) return String(v)
  if (Object.hasOwn(v, 'toString') || (v.toString !== Object.prototype.toString && !Array.isArray(v))) return String(v)
  try { return JSON.stringify(v) } catch { return String(v) }
}
