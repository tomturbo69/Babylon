import '@babylonjs/core/Meshes/thinInstanceMesh'
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer'
import { Material } from '@babylonjs/core/Materials/material'
import type { Plane } from '@babylonjs/core/Maths/math.plane'
import type { Matrix } from '@babylonjs/core/Maths/math.vector'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import { Geometry } from '@babylonjs/core/Meshes/geometry'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { SubMesh } from '@babylonjs/core/Meshes/subMesh'
import type { Scene } from '@babylonjs/core/scene'
import { Bundles, type Bundleable, type Part } from './bundles'
import { getMaterial, linearColor, setMaterial, type InlineMaterial, type MaterialLibrary, type StudioMaterial } from './materials'
import type { ShadowController } from './shadows'

/** What a mesh is drawn with. Without a material the mesh keeps the one from its model file. */
export interface MeshLook { material: InlineMaterial | StudioMaterial | null; castShadows: boolean; receiveShadows: boolean; /** The mesh will not move any more. */ static?: boolean; /** Metres beyond which it is not drawn; 0 = always drawn. */ drawDistance?: number }

/** Metres. Static meshes share a batch only within such a square, so that most of a large scene can be culled. */
const CELL = 160
/** Things that vanish in the distance get cells of half that distance, so that few of them are drawn in vain. */
const MIN_CELL = 50
/** More meshes than this are looked at in turns while they rest. */
const MANY = 1000, TURNS = 4
/** The same for static meshes in their final batch, and for the batches, in a really large scene. */
const REST_TURNS = 12
/** In a town of tens of thousands of meshes no more than this many of each are looked at in one frame. */
const REST_SHARE = 800
/** Metres. What moves out of view and farther away than this is only followed in every few frames: just its shadow could be seen. */
const BEHIND = 60, BEHIND_TURNS = 4
/** The same for meshes without geometry, which hardly ever get one. */
const HOLLOW_TURNS = 16
/** Relative; below it the axes count as perpendicular. */
const SHEAR = 1e-4
const COLOR = VertexBuffer.ColorInstanceKind

interface MeshObservers { _onBeforeRenderObservable?: Observers; _onBeforeBindObservable?: Observers; _onBeforeDrawObservable?: Observers; _onAfterRenderObservable?: Observers }
interface Observers { hasObservers(): boolean }

interface Item {
  readonly mesh: Mesh
  look: MeshLook
  group: Group | null
  /** Where the mesh is drawn; null = by itself. */
  batch: Batch | null
  /** What keeps drawing the mesh until `batch` (or its own material) has compiled, so that nothing flickers. */
  previous: Batch | 'self' | null
  hidden: boolean
  geometry: Geometry | null
  sideOrientation: number | null
  /** Decides which cameras and lights see the mesh. */
  layerMask: number
  matrixVersion: number
  mirrored: boolean
  sheared: boolean
  material: Material | null
  /** Where it was last seen, and how far it reaches from there. */
  x: number; y: number; z: number; reach: number
}
interface Group { readonly key: string; readonly members: Set<Item>; batch: Batch | null }

const inlineOf = (item: Item): InlineMaterial | null => (item.look.material && 'key' in item.look.material ? item.look.material : null)

function inView({ min, max }: { min: Vector3; max: Vector3 }, planes: readonly Plane[]): boolean {
  for (const { normal: n, d } of planes) {
    if (n.x * (n.x > 0 ? max.x : min.x) + n.y * (n.y > 0 ? max.y : min.y) + n.z * (n.z > 0 ? max.z : min.z) + d < 0) return false
  }
  return true
}
/** Whether a ball lies completely outside. */
function outside(x: number, y: number, z: number, radius: number, planes: readonly Plane[]): boolean {
  for (const { normal: n, d } of planes) if (n.x * x + n.y * y + n.z * z + d < -radius) return true
  return false
}

/** Visits a part of a collection at a time, and all of it over and over again. Things may come and go meanwhile. */
class Round<T> {
  private at: Iterator<T> | null = null
  constructor(private readonly all: { readonly size: number; values(): Iterator<T> }) {}
  /** Visits about one in `turns`; with 1, everything. */
  visit(turns: number, each: (item: T) => void): void {
    if (turns === 1) this.at = null
    for (let left = turns === 1 ? Infinity : Math.ceil(this.all.size / turns); left > 0; left--) {
      const { value, done } = (this.at ??= this.all.values()).next()
      if (done) { this.at = null; return }
      each(value)
    }
  }
}

/** Draws many meshes with one call. The meshes stay in the scene for scripts, picking and physics; only their drawing moves here. */
class Batch implements Bundleable {
  readonly mesh: Mesh
  readonly items: Item[] = []
  /** Beyond the draw distance of its members. */
  far = false
  /** World bounds of all members. */
  readonly min = new Vector3()
  readonly max = new Vector3()
  readonly drawDistance: number
  readonly castShadows: boolean
  readonly receiveShadows: boolean
  version = 0
  private readonly index = new Map<Item, number>()
  private matrices = new Float32Array(0)
  private colors: Float32Array | null
  private moved = false
  private recolored = false

  constructor(readonly group: Group, source: Item, readonly material: StudioMaterial | null, private readonly mirrored: boolean, tinted: boolean, private readonly shadows: ShadowController, private readonly changed: Set<Batch>, private readonly touched: (batch: Batch) => void) {
    const { mesh: from, look } = source
    this.drawDistance = look.drawDistance ?? 0
    this.castShadows = look.castShadows
    this.receiveShadows = look.receiveShadows
    const scene = from.getScene()
    const mesh = (this.mesh = new Mesh('__batch', scene))
    mesh.doNotSyncBoundingInfo = true
    mesh.isPickable = false
    mesh.doNotSerialize = true
    shareGeometry(from.geometry!, mesh)
    mesh.sideOrientation = from.sideOrientation
    mesh.layerMask = from.layerMask
    mesh.receiveShadows = look.receiveShadows
    // The sign of the batch's own matrix decides which side of a triangle is the front.
    if (mirrored) mesh.scaling.x = -1
    mesh.freezeWorldMatrix()
    mesh.isVisible = false
    if (material) material.assign(mesh); else setMaterial(mesh, getMaterial(from))
    this.colors = tinted ? new Float32Array(0) : null
    shadows.setCaster(mesh, look.castShadows)
    this.refresh()
  }

  /** Refreshed at every sync. */
  blends = false
  shared: Material | null = null
  /** Textures or shader have never been there yet; drawing now would show the plain surface. */
  waiting = true
  /** Members with an outline, which is drawn for each of them. */
  readonly outlined: Mesh[] = []
  refresh(): void {
    this.shared = getMaterial(this.mesh)
    this.blends = !!this.shared?.needAlphaBlending()
    this.waiting = this.material?.loaded === false
  }

  add(item: Item): void {
    if (this.index.has(item)) return
    const i = this.items.length
    if ((i + 1) * 16 > this.matrices.length) this.grow(Math.max(32, i * 2))
    this.items.push(item)
    this.index.set(item, i)
    this.write(i, item.mesh.getWorldMatrix())
    if (this.colors) this.tint(item)
    this.resize()
  }
  remove(item: Item): void {
    const i = this.index.get(item)
    if (i === undefined) return
    const last = this.items.pop()!
    this.index.delete(item)
    if (last !== item) {
      const n = this.items.length
      this.items[i] = last
      this.index.set(last, i)
      this.matrices.copyWithin(i * 16, n * 16, n * 16 + 16)
      this.colors?.copyWithin(i * 4, n * 4, n * 4 + 4)
    }
    this.moved = this.recolored = true
    this.touch()
    this.resize()
  }
  move(item: Item): void { const i = this.index.get(item); if (i !== undefined) this.write(i, item.mesh.getWorldMatrix()) }
  tint(item: Item): void {
    const i = this.index.get(item), inline = inlineOf(item)
    if (i === undefined || !this.colors || !inline) return
    const c = linearColor(inline.def.color)
    this.colors.set([c.r, c.g, c.b, 1], i * 4)
    this.recolored = true
    this.touch()
  }

  /** Something about it is different now. */
  touch(): void { this.version++; this.changed.add(this); this.touched(this) }
  isAtRest(): boolean {
    return !this.waiting && !this.blends && !this.changed.has(this) && this.items.length > 0 && this.items.every(i => i.look.static && !i.previous && !i.hidden && i.batch === this && !i.mesh.renderOutline)
  }
  parts(): Part[] {
    return this.items.map(item => { const inline = this.colors && inlineOf(item); return { mesh: item.mesh, world: item.mesh.getWorldMatrix(), color: inline ? linearColor(inline.def.color) : null } })
  }

  private write(i: number, world: Matrix): void {
    this.matrices.set(world.m, i * 16)
    if (this.mirrored) for (let k = i * 16; k < i * 16 + 16; k += 4) this.matrices[k]! *= -1
    this.moved = true
    this.touch()
  }
  private grow(capacity: number): void {
    const matrices = new Float32Array(capacity * 16)
    matrices.set(this.matrices)
    this.matrices = matrices
    this.mesh.thinInstanceSetBuffer('matrix', matrices, 16, false)
    if (!this.colors) return
    const colors = new Float32Array(capacity * 4)
    colors.set(this.colors)
    this.colors = colors
    this.mesh.thinInstanceSetBuffer(COLOR, colors, 4, false)
  }
  private resize(): void {
    this.mesh.thinInstanceCount = this.items.length
    // Without instances Babylon would draw the mesh itself.
    this.mesh.isVisible = this.items.length > 0 && !this.far
  }
  /** Leaves the batch out while the nearest side of its bounding box is too far from the camera. True when that has changed. */
  cull(eye: Vector3 | undefined, reach: number): boolean {
    if (!this.drawDistance || !eye || !this.items.length) return false
    const { min: a, max: b } = this
    const x = Math.max(a.x - eye.x, 0, eye.x - b.x), y = Math.max(a.y - eye.y, 0, eye.y - b.y), z = Math.max(a.z - eye.z, 0, eye.z - b.z)
    const far = x * x + y * y + z * z > (this.drawDistance * reach) ** 2
    if (far === this.far) return false
    this.far = far
    this.mesh.isVisible = !far
    return true
  }

  /** Whether any of it may be in view. Far cheaper than what Babylon does with a mesh before it finds out. */
  inView(planes: readonly Plane[]): boolean { return inView(this, planes) }

  upload(roughly = false): void {
    if (!this.items.length) return
    if (this.recolored && this.colors) this.mesh.thinInstanceBufferUpdated(COLOR)
    this.recolored = false
    if (!this.moved) return
    this.moved = false
    this.mesh.thinInstanceBufferUpdated('matrix')
    this.min.setAll(Infinity); this.max.setAll(-Infinity)
    for (const item of this.items) {
      const { mesh } = item
      if (roughly && !item.look.static && item.reach) {
        // Roughly is enough for what moves, and costs far less than having Babylon turn every box.
        const { x, y, z, reach } = item, { min, max } = this
        if (x - reach < min.x) min.x = x - reach; if (y - reach < min.y) min.y = y - reach; if (z - reach < min.z) min.z = z - reach
        if (x + reach > max.x) max.x = x + reach; if (y + reach > max.y) max.y = y + reach; if (z + reach > max.z) max.z = z + reach
        continue
      }
      const { minimumWorld, maximumWorld } = mesh.getBoundingInfo().boundingBox
      this.min.minimizeInPlace(minimumWorld); this.max.maximizeInPlace(maximumWorld)
    }
    const min = this.min.clone(), max = this.max.clone()
    if (this.mirrored) { const x = min.x; min.x = -max.x; max.x = -x }
    this.mesh.buildBoundingInfo(min, max, this.mesh.getWorldMatrix())
  }

  isReady(): boolean { return this.material?.settled !== false && this.mesh.isReady(true) }
  dispose(): void {
    this.changed.delete(this)
    this.shadows.setCaster(this.mesh, false)
    if (this.material) this.material.unassign(this.mesh)
    this.mesh.dispose(false, false)
  }
}

/** Sorted by shader and material, so that the graphics card has to change either as seldom as possible. */
function inOrder<T>(list: T[], meshOf: (item: T) => AbstractMesh): T[] {
  const keys = new Map(list.map(item => {
    const mesh = meshOf(item)
    return [item, (mesh.subMeshes?.[0]?.effect?.uniqueId ?? 0) * 1e6 + (getMaterial(mesh as Mesh)?.uniqueId ?? 0)] as const
  }))
  return list.sort((a, b) => keys.get(a)! - keys.get(b)!)
}

/** Same GPU buffers, but its own Geometry: instance buffers are stored there and must not reach other users of the shape. */
function shareGeometry(from: Geometry, mesh: Mesh): void {
  const scene = mesh.getScene()
  const geometry = new Geometry(`${from.id}:batch`, scene)
  for (const kind of from.getVerticesDataKinds()) {
    const b = from.getVertexBuffer(kind)!
    if (b.getIsInstanced()) continue
    geometry.setVerticesBuffer(new VertexBuffer(scene.getEngine(), b._buffer, kind, {
      stride: b.byteStride, offset: b.byteOffset, useBytes: true, size: b.getSize(), type: b.type, normalized: b.normalized,
    }), from.getTotalVertices())
  }
  geometry.setIndices(from.getIndices()!, from.getTotalVertices())
  geometry.applyToMesh(mesh)
}

/**
 * Draws meshes with the same geometry, material and shadow flags together.
 *
 * Meshes are re-examined every frame, so anything that needs a mesh of its own (a replaced material, fading, observers) just works:
 * the mesh leaves its batch while that lasts. A script that reads `mesh.material` of an inline material gets a private copy, which the
 * entity then keeps, because scripts change materials in place. What Babylon itself reads, for example to pick, changes nothing.
 */
export class Batcher {
  private readonly items = new Map<AbstractMesh, Item>()
  // Every object looked at costs time, because by the next frame the processor has forgotten it. So what rests is kept apart.
  private readonly awake = new Set<Item>()
  /** Static and in their final batch: they only matter again when they are hidden or get another look. */
  private readonly resting = new Set<Item>()
  /** Batches whose members have moved or changed. */
  private readonly changed = new Set<Batch>()
  /** Batches within their draw distance. */
  private near: Batch[] = []
  private nearDirty = true
  private readonly groups = new Map<string, Group>()
  /** Meshes something else draws. */
  private readonly batched = new Set<AbstractMesh>()
  private readonly users = new Map<InlineMaterial, Set<Item>>()
  private readonly candidates: { data: AbstractMesh[]; length: number } = { data: [], length: 0 }
  private candidatesDirty = true
  /** Meshes that are not batches. */
  private loners: AbstractMesh[] = []
  /** Meshes without anything to draw, such as the root of every model file. Babylon need not see them until that changes. */
  private hollow: AbstractMesh[] = []
  private readonly byMesh = new Map<AbstractMesh, Batch>()
  private readonly restingRound = new Round(this.resting)
  private readonly batchRound = new Round(this.byMesh)
  /** Batches whose surface has not loaded yet, and those with outlined members. */
  private readonly waiting = new Set<Batch>()
  private readonly outlined = new Set<Batch>()
  private readonly bundles: Bundles
  private readonly stale = new Set<Group>()
  private flushing: Promise<void> | null = null
  /** Set while Babylon itself inspects meshes; then reading a material must not detach it. */
  private inspecting = false
  private readonly subMeshMaterial: SubMesh['getMaterial']
  private disposed = false
  private turn = 0
  private share = 1

  constructor(private readonly scene: Scene, private readonly mode: 'edit' | 'play', private readonly materials: MaterialLibrary, private readonly shadows: ShadowController) {
    this.bundles = new Bundles(scene, shadows)
    // Batches and bundles have lists of their own.
    const changed = (mesh: AbstractMesh) => { if (mesh.name !== '__batch' && mesh.name !== '__bundle') this.candidatesDirty = true }
    scene.onNewMeshAddedObservable.add(changed)
    scene.onMeshRemovedObservable.add(changed)
    scene.onBeforeActiveMeshesEvaluationObservable.add(() => this.sync())
    scene.getActiveMeshCandidates = () => this.listCandidates()
    const isReady = scene.isReady.bind(scene)
    scene.isReady = checkRenderTargets => this.inspect(() => isReady(checkRenderTargets))
    const batcher = this
    // Babylon draws, picks and collides through sub-meshes; scripts read mesh.material.
    this.subMeshMaterial = function (this: SubMesh, orDefault, passId) {
      const outer = batcher.inspecting
      batcher.inspecting = true
      try { return SubMesh.prototype.getMaterial.call(this, orDefault, passId) } finally { batcher.inspecting = outer }
    }
    const OUTLINE_STEP = 1
    const stages = scene as unknown as { _afterRenderingMeshStage: { registerStep(index: number, component: unknown, action: (mesh: Mesh) => void): void } }
    stages._afterRenderingMeshStage.registerStep(OUTLINE_STEP, this, mesh => this.drawOutlines(mesh))
  }
  private inspect<T>(read: () => T): T {
    const outer = this.inspecting
    this.inspecting = true
    try { return read() } finally { this.inspecting = outer }
  }

  /** Multiplies every draw distance. */
  get reach(): number { return this.share }
  set reach(value: number) { this.share = this.bundles.reach = value }
  /** How small things are merged. At the end of loading it happens in large steps, so that the game runs smoothly from its first moment. */
  set pace(value: Bundles['pace']) { this.bundles.pace = value }
  get merging(): boolean { return this.bundles.busy }
  /** Meshes drawn by a batch and the batches doing it. */
  get counts(): { meshes: number; batches: number } {
    let batches = 0
    for (const g of this.groups.values()) if (g.batch) batches++
    return { meshes: this.batched.size, batches }
  }
  /** Entity meshes drawn in the last frame, counting every member of a visible batch. */
  countVisible(active: { data: AbstractMesh[]; length: number }): number {
    let n = active.length
    for (let i = 0; i < active.length; i++) { 
      const batch = this.byMesh.get(active.data[i]!)
      if (batch) n += batch.items.length - 1
      else for (const b of this.bundles.drawnBy(active.data[i]!)) n += (b as Batch).items.length
    }
    return n
  }

  /** Takes over material and shadow flags of the mesh, or updates them. Call `settle` to wait for the result. */
  set(mesh: Mesh, look: MeshLook): void {
    let item = this.items.get(mesh)
    if (!item) {
      item = { mesh, look, group: null, batch: null, previous: null, hidden: false, geometry: null, sideOrientation: null, layerMask: mesh.layerMask, matrixVersion: -1, mirrored: false, sheared: false, material: null, x: 0, y: 0, z: 0, reach: 0 }
      this.items.set(mesh, item)
      this.candidatesDirty = true
    }
    const before = item.look
    item.look = look
    this.wake(item)
    mesh.receiveShadows = look.receiveShadows
    if (before.material !== look.material && before.material) {
      this.uncover(item)
      if ('key' in before.material) { this.users.get(before.material)?.delete(item); before.material.own?.unassign(mesh) }
      else before.material.unassign(mesh)
    }
    if (look.material && 'key' in look.material) this.track(look.material, item)
    else look.material?.assign(mesh)
    if (!item.batch) this.drawAlone(item, this.canShare(item))
    this.regroup(item)
  }
  private wake(item: Item): void { this.resting.delete(item); this.awake.add(item) }
  /** Lets go of a mesh, before its geometry or the mesh itself is disposed. */
  delete(mesh: AbstractMesh): void {
    const item = this.items.get(mesh)
    if (!item) return
    this.items.delete(mesh)
    this.uncover(item)
    delete (mesh as { isReady?: unknown }).isReady
    this.leaveGroup(item)
    this.drop(item, 'previous'); this.drop(item, 'batch')
    this.showOriginal(item)
    this.awake.delete(item); this.resting.delete(item)
    this.shadows.setCaster(mesh, false)
    const { material } = item.look
    if (material && 'key' in material) {
      material.own?.unassign(mesh)
      const users = this.users.get(material)
      if (users?.delete(item) && !users.size) this.users.delete(material)
    } else material?.unassign(mesh)
  }
  private track(material: InlineMaterial, item: Item): void {
    const users = this.users.get(material)
    if (users) users.add(item); else this.users.set(material, new Set([item]))
  }
  /** Resolves when the mesh's material has everything it needs. */
  async settle(meshes: readonly AbstractMesh[]): Promise<void> {
    // Everything registered in the same turn is grouped together.
    await (this.flushing ??= Promise.resolve().then(() => { this.flushing = null; this.sync() }))
    const pending = new Set<Promise<void>>()
    for (const m of meshes) {
      const item = this.items.get(m)
      if (!item) continue
      const { material } = item.look
      const used = item.batch ? item.batch.material : material && 'key' in material ? material.own : material
      if (used) pending.add(used.ready)
    }
    await Promise.all(pending)
  }

  /** Brings every batch in line with the meshes it draws. */
  sync(): void {
    if (this.disposed) return
    // In a large scene meshes take turns, so a change made to one behind the engine's back shows a few frames later.
    const turns = this.items.size > MANY ? TURNS : 1, turn = this.turn++ % turns
    const eye = this.scene.activeCamera?.globalPosition, large = this.items.size > MANY * 4
    const rests = (count: number) => large ? Math.max(REST_TURNS, Math.ceil(count / REST_SHARE)) : turns
    for (const batch of this.outlined) batch.outlined.length = 0
    this.outlined.clear()
    for (const batch of this.waiting) { batch.refresh(); if (!batch.waiting) { this.waiting.delete(batch); this.candidatesDirty = true } }
    this.batchRound.visit(rests(this.byMesh.size), batch => {
      batch.refresh()
      if (batch.waiting && !this.waiting.has(batch)) { this.waiting.add(batch); this.candidatesDirty = true }
      if (!this.changed.has(batch) && batch.cull(eye, this.share)) this.nearDirty = true
    })
    const lit = this.selectivelyLit()
    this.restingRound.visit(rests(this.resting.size), item => {
      const { mesh, batch } = item
      if (batch && item.group === batch.group && mesh.isEnabled() && mesh.isVisible && mesh.visibility === 1 && !mesh.renderOutline && mesh.layerMask === item.layerMask && getMaterial(mesh) === item.material && !lit?.has(mesh)) return
      this.wake(item)
    })
    const planes = this.mode === 'play' && eye && !this.scene.skipFrustumClipping ? this.scene.frustumPlanes : undefined
    let n = 0, h = 0
    for (const item of this.awake) {
      const { mesh } = item
      // Pools of things that wait for their turn are large. They appear a few frames later at most.
      if (item.hidden && !item.previous && h++ % turns !== turn) continue
      const hidden = !mesh.isEnabled() || !mesh.isVisible || mesh.visibility === 0
      // Whatever has changed in the meantime is found when it appears again.
      if (hidden && item.hidden && !item.previous) continue
      if (item.sheared) {
        const world = mesh.computeWorldMatrix()
        if (world.updateFlag !== item.matrixVersion) { item.matrixVersion = world.updateFlag; this.inspectMatrix(item, world) }
      }
      // What stands by itself for good need not be asked every frame whether it could join others.
      if ((!item.batch && !(item.look.static && item.geometry)) || item.hidden || n++ % (turns * 2) === this.turn % (turns * 2)) {
        const eligible = this.canShare(item) && !lit?.has(mesh)
        if (eligible !== (item.group !== null) || mesh.geometry !== item.geometry || mesh.sideOrientation !== item.sideOrientation || mesh.layerMask !== item.layerMask) {
          item.geometry = mesh.geometry
          item.sideOrientation = mesh.sideOrientation
          item.layerMask = mesh.layerMask
          this.regroup(item, eligible)
        }
      }
      if (!item.group && !item.previous) continue
      if (hidden) {
        if (!item.hidden) { item.hidden = true; item.batch?.remove(item); this.drop(item, 'previous') }
        continue
      }
      if (planes && item.batch && !item.previous && !item.hidden && item.matrixVersion >= 0 && (mesh.uniqueId + this.turn) % BEHIND_TURNS
        && (item.x - eye!.x) ** 2 + (item.z - eye!.z) ** 2 > BEHIND ** 2 && outside(item.x, item.y, item.z, 12, planes)) continue
      // A matrix computed earlier in the same frame may predate the parent; that matters only the first time.
      const world = mesh.computeWorldMatrix(item.matrixVersion < 0)
      if (world.updateFlag !== item.matrixVersion) {
        item.matrixVersion = world.updateFlag
        // A static mesh learns its cell only now, because its parents may have been added after it.
        if ((this.inspectMatrix(item, world) || item.look.static) && item.group) this.regroup(item)
        item.x = world.m[12]!; item.y = world.m[13]!; item.z = world.m[14]!
        item.batch?.move(item)
        if (item.previous !== 'self') item.previous?.move(item)
      }
      if (item.hidden) { item.hidden = false; item.batch?.add(item) }
      else if (item.look.static && item.batch && !item.previous && !mesh.renderOutline) { this.awake.delete(item); this.resting.add(item); item.material = getMaterial(mesh) }
      if (mesh.renderOutline && item.batch && item.previous !== 'self') { this.bundles.release(item.batch); item.batch.outlined.push(mesh); this.outlined.add(item.batch) }
    }
    for (const group of this.stale) this.fill(group)
    this.stale.clear()
    for (const item of this.awake) {
      if (!item.previous) continue
      const ready = item.batch ? item.batch.isReady() : inlineOf(item)?.own?.settled !== false && this.inspect(() => item.mesh.isReady(true))
      if (ready) this.drop(item, 'previous')
    }
    for (const batch of this.changed) { batch.upload(turns > 1 && this.mode === 'play'); if (batch.cull(eye, this.share)) this.nearDirty = true }
    this.changed.clear()
    // In the editor anything may change at any time.
    if (this.mode === 'play') this.bundles.update(this.byMesh.values(), eye)
    if (this.bundles.dirty) { this.bundles.dirty = false; this.nearDirty = true }
  }

  dispose(): void {
    this.disposed = true
    this.bundles.clear()
    for (const mesh of [...this.items.keys()]) this.delete(mesh)
  }

  /** Meshes for which Babylon has to make its own decisions stay out of batches. */
  private canShare(item: Item): boolean {
    const { mesh, look, sheared } = item
    const o = (mesh as unknown as { _internalMeshDataInfo: MeshObservers })._internalMeshDataInfo
    return !sheared && !!mesh.geometry && mesh.subMeshes?.length === 1 && (mesh.visibility === 1 || mesh.visibility === 0)
      && mesh.applyFog && !mesh.ignoreCameraMaxZ && mesh.overrideRenderingFillMode === null && !mesh.renderOverlay && !mesh.showBoundingBox && !mesh.edgesRenderer
      && !mesh.skeleton && !mesh.morphTargetManager && !mesh.actionManager
      && mesh.renderingGroupId === 0 && mesh.receiveShadows === look.receiveShadows
      && !mesh.isUnIndexed && !mesh.hasVertexAlpha && mesh.useVertexColors
      && !mesh.hasLODLevels && !mesh.hasInstances && !mesh.hasThinInstances && !mesh.isAnInstance
      && !o._onBeforeRenderObservable?.hasObservers() && !o._onBeforeBindObservable?.hasObservers()
      && !o._onBeforeDrawObservable?.hasObservers() && !o._onAfterRenderObservable?.hasObservers()
      && this.materialCanShare(item)
  }
  private materialCanShare({ mesh, look: { material }, batch }: Item): boolean {
    if (material && 'key' in material) {
      // A surface shader may turn out to write alpha once it has loaded.
      if (batch?.blends && batch.group.key.endsWith(`|${material.key}`)) material.blends = true
      return !material.locked && !material.blends && material.key !== null
    }
    const current = getMaterial(mesh)
    if (batch) return current === batch.shared && !batch.blends
    const expected = material ? material.pbr : current
    return !!expected && current === expected && !expected.needAlphaBlending() && expected.getClassName() !== 'MultiMaterial'
  }

  /** Lights restricted to certain meshes: those meshes cannot be lit together with others. */
  private selectivelyLit(): Set<AbstractMesh> | null {
    let set: Set<AbstractMesh> | null = null
    for (const light of this.scene.lights) for (const list of [light.includedOnlyMeshes, light.excludedMeshes]) {
      if (list?.length) for (const m of list) (set ??= new Set()).add(m)
    }
    return set
  }

  /** True when the mesh now belongs elsewhere. */
  private inspectMatrix(item: Item, { m }: Matrix): boolean {
    const a = m[0]!, b = m[1]!, c = m[2]!, d = m[4]!, e = m[5]!, f = m[6]!, g = m[8]!, h = m[9]!, i = m[10]!
    const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
    const mirrored = det === 0 ? item.mirrored : det < 0
    const x = a * a + b * b + c * c, y = d * d + e * e + f * f, z = g * g + h * h + i * i
    const xy = a * d + b * e + c * f, xz = a * g + b * h + c * i, yz = d * g + e * h + f * i
    // Instanced normals are only right for perpendicular axes.
    const limit = SHEAR * SHEAR
    const { center, radius } = item.mesh.getRawBoundingInfo().boundingSphere
    item.reach = (center.length() + radius) * Math.sqrt(Math.max(x, y, z))
    item.sheared = xy * xy > limit * x * y || xz * xz > limit * x * z || yz * yz > limit * y * z
    const changed = mirrored !== item.mirrored || item.sheared
    item.mirrored = mirrored
    return changed
  }

  private keyOf(item: Item): string {
    const { mesh, look } = item, inline = inlineOf(item)
    const material = inline ? inline.key : (look.material as StudioMaterial | null)?.id ?? `file:${getMaterial(mesh)!.uniqueId}`
    const { m } = mesh.getWorldMatrix(), size = look.drawDistance ? Math.min(CELL, Math.max(MIN_CELL, look.drawDistance / 2)) : CELL, cell = look.static ? `${Math.floor(m[12]! / size)},${Math.floor(m[14]! / size)}` : ''
    return `${mesh.geometry!.uniqueId}|${cell}|${+look.castShadows}${+look.receiveShadows}${+item.mirrored}|${mesh.sideOrientation ?? ''}|${mesh.layerMask}|${look.drawDistance ?? 0}|${material}`
  }
  private regroup(item: Item, eligible = this.canShare(item)): void {
    const key = eligible ? this.keyOf(item) : ''
    if (item.group?.key === key) { item.batch?.tint(item); return }
    this.leaveGroup(item)
    if (!eligible) {
      if (item.batch) this.leaveBatch(item)
      // A script may have given it another material.
      else if (!getMaterial(item.mesh)) this.drawAlone(item)
      return
    }
    let group = this.groups.get(key)
    if (!group) this.groups.set(key, group = { key, members: new Set(), batch: null })
    group.members.add(item)
    item.group = group
    this.stale.add(group)
  }
  private leaveGroup(item: Item): void {
    const { group } = item
    if (!group) return
    group.members.delete(item)
    item.group = null
    this.free(group)
  }
  private free(group: Group): void {
    if (group.members.size || group.batch?.items.length) return
    if (this.groups.get(group.key) === group) this.groups.delete(group.key)
    this.stale.delete(group)
    const { batch } = group
    group.batch = null
    if (!batch) return
    this.byMesh.delete(batch.mesh)
    this.waiting.delete(batch); this.outlined.delete(batch)
    this.nearDirty = true
    this.bundles.release(batch, true)
    batch.dispose()
    if (batch.material) this.materials.releaseIfUnused(batch.material)
  }

  private fill(group: Group): void {
    if (!group.members.size) return
    const first = group.members.values().next().value!
    const inline = inlineOf(first)
    // Only a batch knows its distance, so what vanishes in the distance gets one even when it is the only one of its kind.
    // Something static that exists once gets a batch too, because bundles are made of batches.
    if (!group.batch && group.members.size < 2 && !first.look.drawDistance && !first.look.static) {
      if (first.batch) this.leaveBatch(first); else this.drawAlone(first)
      return
    }
    if (!group.batch) {
      const material = inline ? this.materials.createInline('batch', inline.tinted ? { ...inline.def, color: '#ffffff' } : inline.def) : (first.look.material as StudioMaterial | null)
      group.batch = new Batch(group, first, material, first.mirrored, !!inline?.tinted, this.shadows, this.changed, b => this.bundles.release(b))
      this.nearDirty = true
      this.byMesh.set(group.batch.mesh, group.batch)
      if (group.batch.waiting) this.waiting.add(group.batch)
    }
    for (const item of group.members) if (item.batch !== group.batch) this.join(item, group.batch)
  }

  private join(item: Item, batch: Batch): void {
    this.wake(item)
    const { mesh } = item
    if (item.batch) this.retain(item)
    else if (!item.previous && !item.hidden && mesh.subMeshes?.[0]?.effect?.isReady()) item.previous = 'self'
    item.batch = batch
    if (!item.hidden) batch.add(item)
    if (item.previous !== 'self') this.hideOriginal(item)
  }
  /** From here on only the batch draws the mesh. */
  private hideOriginal(item: Item): void {
    const { mesh } = item
    this.shadows.setCaster(mesh, false)
    this.batched.add(mesh)
    this.candidatesDirty = true
    inlineOf(item)?.own?.unassign(mesh)
    // Its own shader is not needed, so nothing has to wait for it.
    Object.defineProperty(mesh, 'isReady', { configurable: true, value: () => true })
    this.cover(item)
  }
  private showOriginal({ mesh }: Item): void { if (this.batched.delete(mesh)) this.candidatesDirty = true }

  private leaveBatch(item: Item): void {
    this.wake(item)
    this.retain(item)
    if (item.previous === 'self') item.previous = null
    delete (item.mesh as { isReady?: unknown }).isReady
    this.drawAlone(item)
    // Otherwise the old batch goes on until this mesh has its textures and shader.
    if (!item.previous) this.showOriginal(item)
  }
  /** Keeps whatever is visible now until the replacement is ready. */
  private retain(item: Item): void {
    if (item.previous) this.drop(item, 'batch')
    else { item.previous = item.hidden ? null : item.batch; if (item.previous) item.batch = null; else this.drop(item, 'batch') }
  }
  private drop(item: Item, slot: 'batch' | 'previous'): void {
    const batch = item[slot]
    if (!batch) return
    item[slot] = null
    if (batch === 'self') { if (item.batch && this.items.get(item.mesh) === item) this.hideOriginal(item); return }
    if (slot === 'previous' && !item.batch) this.showOriginal(item)
    if (item.batch === batch || item.previous === batch) return
    batch.remove(item)
    this.free(batch.group)
  }
  /** `defer`: a new mesh usually joins a batch at the next sync, and then never needs a material of its own. */
  private drawAlone(item: Item, defer = false): void {
    const { mesh, look } = item, inline = inlineOf(item)
    this.shadows.setCaster(mesh, look.castShadows)
    if (!inline) return
    if (!defer || inline.own) this.materials.ownCopy(inline).assign(mesh)
    if (inline.locked) this.uncover(item); else this.cover(item)
  }
  /** Outlines of batch members, as the inside of an enlarged mesh. Far cheaper than taking them out of the batch. */
  private drawOutlines(mesh: Mesh): void {
    const batch = this.byMesh.get(mesh)
    if (!batch?.outlined.length) return
    const renderer = this.scene.getOutlineRenderer?.()
    if (!renderer?.enabled) return
    const engine = this.scene.getEngine(), planes = this.scene.frustumPlanes
    const reverse = (mesh as unknown as { _effectiveSideOrientation: number })._effectiveSideOrientation === Material.ClockWiseSideOrientation
    engine.setState(true, 0, false, reverse, false)
    engine.setDepthWrite(true)
    for (const m of batch.outlined) {
      const sub = m.subMeshes?.[0]
      if (sub && m.isInFrustum(planes)) renderer.render(sub, { renderSelf: { [sub._id]: true }, visibleInstances: {} } as never)
    }
  }

  /** Watches the mesh for scripts that read its material. */
  private cover(item: Item): void {
    const { mesh } = item, inline = inlineOf(item)
    if (!inline) return
    for (const sub of mesh.subMeshes ?? []) sub.getMaterial = this.subMeshMaterial
    if (Object.hasOwn(mesh, 'material')) return
    Object.defineProperty(mesh, 'material', {
      configurable: true,
      get: () => { if (!this.inspecting) this.claim(inline); return getMaterial(mesh) ?? item.batch?.shared ?? null },
      set: (value: Material | null) => { this.claim(inline); setMaterial(mesh, value) },
    })
  }
  private claim(inline: InlineMaterial): void {
    // In the editor nothing keeps the material, so the mesh may go back to its batch.
    if (this.mode === 'play') inline.locked = true
    for (const item of this.users.get(inline) ?? []) {
      this.leaveGroup(item)
      if (item.batch) this.leaveBatch(item); else this.drawAlone(item)
    }
  }
  private uncover({ mesh }: Item): void {
    if (!Object.hasOwn(mesh, 'material')) return
    delete (mesh as { material?: unknown }).material
    for (const sub of mesh.subMeshes ?? []) delete (sub as { getMaterial?: unknown }).getMaterial
  }

  private isAway(m: AbstractMesh, planes: readonly Plane[]): boolean {
    // Asking Babylon for the bounds would bring the place of the mesh up to date, and that is what takes long. So it is done now and then.
    if (!((m.uniqueId + this.turn) % BEHIND_TURNS)) return false
    const item = this.items.get(m)
    // What scripts make may come and go within a moment, but an instance stands for something that is often there.
    if (!item && !m.isAnInstance) return false
    if (item?.look.static) return !m.getRawBoundingInfo().isInFrustum(planes as Plane[])
    const { centerWorld: c, radiusWorld } = m.getRawBoundingInfo().boundingSphere
    return outside(c.x, c.y, c.z, radiusWorld + 4, planes)
  }
  private listCandidates(): { data: AbstractMesh[]; length: number } {
    // A large scene has thousands of them, so they take turns as well.
    const step = this.hollow.length > MANY ? HOLLOW_TURNS : 1
    for (let i = this.turn % step; i < this.hollow.length && !this.candidatesDirty; i += step) if (this.hollow[i]!.subMeshes?.length) this.candidatesDirty = true
    if (this.candidatesDirty) {
      this.candidatesDirty = false
      const loners: AbstractMesh[] = this.loners = [], hollow: AbstractMesh[] = this.hollow = []
      for (const m of this.scene.meshes) {
        if (this.batched.has(m) || this.byMesh.has(m) || m.name === '__bundle') continue
        // Clones and lines have sub-meshes of their own; an instance or a mesh with triggers has to be evaluated in any case.
        if (m.subMeshes?.length || m.isAnInstance || m.actionManager) loners.push(m); else hollow.push(m)
      }
      inOrder(loners, m => m)
      this.candidates.data = loners.slice()
    }
    const { data } = this.candidates, planes = this.scene.skipFrustumClipping ? [] : this.scene.frustumPlanes ?? []
    if (this.nearDirty) { this.nearDirty = false; this.near = inOrder([...this.byMesh.values()].filter(batch => !batch.far && !this.bundles.draws(batch)), batch => batch.mesh) }
    // Babylon would examine each of these thoroughly before it notices that there is nothing to draw.
    let n = 0
    for (const m of this.loners) {
      if (this.mode === 'play' && (!m.isEnabled() || !m.isVisible || (planes.length && !m.alwaysSelectAsActiveMesh && !m.infiniteDistance && this.isAway(m, planes)))) continue
      data[n++] = m
    }
    for (const batch of this.near) if (!batch.waiting && batch.items.length && batch.inView(planes)) data[n++] = batch.mesh
    for (const bundle of this.bundles.near()) if (inView(bundle, planes)) data[n++] = bundle.mesh
    this.candidates.length = data.length = n
    return this.candidates
  }
}
