import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import type { AnimationGroup } from '@babylonjs/core/Animations/animationGroup'
import type { InstantiatedEntries } from '@babylonjs/core/assetContainer'
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import type { Light } from '@babylonjs/core/Lights/light'
import { PointLight } from '@babylonjs/core/Lights/pointLight'
import { SpotLight } from '@babylonjs/core/Lights/spotLight'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Observer } from '@babylonjs/core/Misc/observable'
import type { Scene } from '@babylonjs/core/scene'
import { GrassPatch } from './grass'
import { ScatterField } from './scatter'
import { defaultMaterial } from './defaults'
import { protectGeometry, type GeometryLibrary } from './geometry'
import type { GroundFinder } from './ground'
import type { LogFn } from './log'
import type { Batcher } from './instancing'
import { getMaterial, InlineMaterial, linearColor, safeSpecular, type MaterialLibrary, type StudioMaterial } from './materials'
import type { ModelLibrary } from './models'
import type { ShadowController } from './shadows'
import { generatedKey, generateParts, type GeneratedPart } from './streets/parts'
import type { CameraComponent, EntityComponents, EntityDef, LightComponent, MaterialDef, MeshComponent, Transform } from './types'

export interface EntityServices {
  scene: Scene; mode: 'edit' | 'play'; geometry: GeometryLibrary; materials: MaterialLibrary; models: ModelLibrary; shadows: ShadowController; batcher: Batcher; log: LogFn; ground: GroundFinder
}
const RAD = Math.PI / 180
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
/** What decides the geometry, as opposed to flags that can be changed on the existing meshes. */
const geometryKey = (c: EntityComponents | undefined) => { const m = c?.mesh; return generatedKey(c) || (m?.kind === 'primitive' ? `primitive:${m.shape}` : m?.kind === 'model' ? `model:${m.src}` : '') }
type AnyMaterial = InlineMaterial | StudioMaterial
/** A mesh the engine generated, with what it needs to get its material. */
export interface LivePart extends GeneratedPart { mesh: Mesh; look: AnyMaterial | null }

/** The live counterpart of an EntityDef. `node` never changes during its lifetime, whatever is edited. */
export class EntityRuntime {
  /** A Mesh even when the entity draws nothing, so that geometry can come and go. */
  readonly node: Mesh
  /** Everything this entity itself draws: the node, or the meshes of its model. */
  meshes: AbstractMesh[] = []
  light: Light | null = null
  camera: TargetCamera | null = null
  animations: AnimationGroup[] = []
  /** Settles when models and materials of the last update are in place. */
  ready: Promise<void> = Promise.resolve()
  /** The meshes of a street network, a building or a built-in car. */
  parts: LivePart[] = []
  private grass: GrassPatch | ScatterField | null = null
  private model: InstantiatedEntries | null = null
  private material: AnyMaterial | null = null
  private meshSequence = 0
  private disposed = false
  private initialized = false

  constructor(public def: EntityDef, private readonly services: EntityServices) {
    this.node = new Mesh(def.name, services.scene)
    this.node.id = def.id
    this.node.metadata = { entityId: def.id }
    protectGeometry(this.node)
  }

  /** Applies only what differs from the current definition. */
  update(next: EntityDef): Promise<void> {
    const prev = this.initialized ? this.def : null
    this.def = next
    this.initialized = true
    const a = prev?.components, b = next.components
    this.node.name = next.name
    if (!prev || prev.enabled !== next.enabled) this.node.setEnabled(next.enabled)
    if (!prev || !same(prev.transform, next.transform)) this.applyTransform(next.transform)
    if (!same(a?.grass, b.grass) && !(b.grass && this.grass?.reconfigure(b.grass))) {
      this.grass?.dispose()
      const { mode, ground, shadows } = this.services
      this.grass = !b.grass ? null : b.grass.areas ? new ScatterField(this.node, b.grass, mode === 'edit', ground, shadows) : new GrassPatch(this.node, b.grass, mode === 'edit', shadows)
    }
    if (!same(a?.light, b.light)) this.applyLight(a?.light, b.light)
    if (!same(a?.camera, b.camera)) this.applyCamera(b.camera)
    const rebuild = !prev || geometryKey(a) !== geometryKey(b)
    if (rebuild) this.ready = this.rebuildMesh(b)
    else {
      const meshChanged = !same(a?.mesh, b.mesh)
      if (meshChanged) this.applyAnimation(b.mesh)
      if (meshChanged || prev.static !== next.static || !same(a?.material, b.material) || !same(a?.streets?.materials, b.streets?.materials)) this.ready = this.applyLook(b)
    }
    return this.ready
  }

  setStatic(value: boolean): void {
    if (value === !!this.def.static) return
    if (value) this.def.static = true; else delete this.def.static
    void this.applyLook(this.def.components)
  }

  applyTransform({ position: p, rotation: r, scale: s }: Transform): void {
    this.node.position.set(p.x, p.y, p.z)
    this.node.rotationQuaternion = null
    this.node.rotation.set(r.x * RAD, r.y * RAD, r.z * RAD)
    this.node.scaling.set(s.x, s.y, s.z)
  }

  /** Forces the model to be cloned again after its file changed. */
  reloadMesh(): Promise<void> { return (this.ready = this.rebuildMesh(this.def.components)) }

  private async rebuildMesh(c: EntityComponents): Promise<void> {
    const sequence = ++this.meshSequence
    const stale = () => this.disposed || sequence !== this.meshSequence
    if (generatedKey(c)) this.replaceParts(generateParts(c))
    else if (c.mesh?.kind === 'model' && c.mesh.src) {
      const { src } = c.mesh
      let model: InstantiatedEntries | null = null
      try { model = await this.services.models.instantiate(src) }
      catch (e) { if (!stale()) this.services.log('error', `Model ${src}: ${(e as Error).message}`, { path: src, entityId: this.def.id }) }
      if (stale()) { model?.dispose(); return }
      // The previous geometry stays visible until the new one is ready.
      this.clearMesh()
      this.model = model ?? this.services.models.placeholder()
      for (const root of this.model.rootNodes) root.parent = this.node
      if (!model) return
      this.meshes = model.rootNodes.flatMap(root => [...(root instanceof Mesh ? [root] : []), ...root.getChildMeshes(false)]).filter(m => m.getTotalVertices() > 0)
      for (const m of this.meshes) if (m instanceof Mesh) protectGeometry(m)
      this.animations = model.animationGroups
    } else {
      this.clearMesh()
      if (c.mesh?.kind === 'primitive') {
        this.services.geometry.apply(c.mesh.shape, this.node)
        this.meshes = [this.node]
      }
    }
    // The definition may have been edited while the model was loading.
    const latest = this.def.components
    if (this.material && latest.mesh?.kind === 'model' && latest.material === undefined) { this.release(this.material); this.material = null }
    this.applyAnimation(latest.mesh)
    await this.applyLook(latest)
  }
  private replaceParts(parts: GeneratedPart[]): void {
    const { scene, geometry, mode } = this.services, old = this.parts
    this.parts = []
    if (old.length) this.meshes = []
    this.clearMesh()
    if (old.length) { if (mode === 'play') this.disposeParts(old); else this.retire(old) }
    this.parts = parts.map(part => {
      const mesh = new Mesh(part.name, scene)
      mesh.parent = this.node
      if (part.vertexAlpha) mesh.hasVertexAlpha = true
      if (part.position) mesh.position.set(...part.position)
      if (part.key) { protectGeometry(mesh); geometry.share(part.key, () => part.shape.vertexData(), mesh) }
      else part.shape.vertexData().applyToMesh(mesh)
      // Without traffic the first phase has green.
      if (part.lamp) mesh.setEnabled(part.lamp.color === (part.lamp.phase === 0 ? 'green' : 'red'))
      return { ...part, mesh, look: null }
    })
    // Lenses of traffic lights are only light, not something to drive into.
    this.meshes = this.parts.filter(p => !p.lamp).map(p => p.mesh)
  }
  /**
   * Parts that were just replaced, for a few frames. They still hold the materials and shaders that the new ones are about to use; without
   * them, dragging a street would load and compile everything again at every step.
   */
  private retired: { parts: LivePart[]; frames: number }[] = []
  private retireObserver: Observer<Scene> | null = null
  private retire(parts: LivePart[]): void {
    for (const p of parts) p.mesh.setEnabled(false)
    this.retired.push({ parts, frames: 3 })
    this.retireObserver ??= this.services.scene.onAfterRenderObservable.add(() => {
      for (const r of this.retired) if (--r.frames <= 0) this.disposeParts(r.parts)
      this.retired = this.retired.filter(r => r.frames > 0)
      if (!this.retired.length) this.endRetirement()
    })
  }
  private endRetirement(): void {
    for (const r of this.retired) this.disposeParts(r.parts)
    this.retired = []
    this.retireObserver?.remove()
    this.retireObserver = null
  }
  private disposeParts(parts: LivePart[]): void {
    for (const p of parts) {
      this.services.batcher.delete(p.mesh)
      p.mesh.dispose(false, false)
      if (p.look) this.release(p.look)
    }
  }
  private clearMesh(): void {
    this.disposeParts(this.parts)
    if (this.parts.length) this.meshes = []
    this.parts = []
    for (const mesh of this.meshes) this.services.batcher.delete(mesh)
    this.meshes = []
    this.animations = []
    this.model?.dispose()
    this.model = null
    this.node.geometry?.releaseForMesh(this.node, true)
    this.node.subMeshes = []
  }
  /** Material and shadow flags of everything the entity draws. */
  private applyLook(c: EntityComponents): Promise<void> {
    if (generatedKey(c)) return this.applyPartLooks(c)
    const { materials, batcher } = this.services
    const previous = this.material
    // A model keeps the materials from its file unless the entity overrides them.
    const wanted = this.meshes.length > 0 && (c.mesh?.kind === 'primitive' || c.material !== undefined)
    if (previous && !wanted && this.model) return this.rebuildMesh(c)
    this.material = !wanted ? null : typeof c.material === 'string' ? materials.asset(c.material) : this.inlineMaterial(c.material ?? defaultMaterial())
    const look = { material: this.material, castShadows: c.mesh?.castShadows ?? true, receiveShadows: c.mesh?.receiveShadows ?? true, static: this.services.mode === 'play' && !!this.def.static, drawDistance: this.services.mode === 'play' ? c.mesh?.drawDistance ?? 0 : 0 }
    for (const m of this.meshes) if (m instanceof Mesh) batcher.set(m, look)
    if (previous && previous !== this.material) this.release(previous)
    return batcher.settle(this.meshes)
  }
  private applyPartLooks(c: EntityComponents): Promise<void> {
    if (this.material) { const old = this.material; this.material = null; this.release(old) }
    const { materials, batcher, mode } = this.services, play = mode === 'play', flags = { receiveShadows: c.mesh?.receiveShadows ?? true, drawDistance: play ? c.mesh?.drawDistance ?? 0 : 0 }
    for (const p of this.parts) {
      const drawDistance = play && p.far ? Math.min(p.far, flags.drawDistance || Infinity) : flags.drawDistance
      const wanted = (p.surface && c.streets?.materials?.[p.surface]) || p.material, before = p.look
      p.look = typeof wanted === 'string' ? materials.asset(wanted) : p.look instanceof InlineMaterial ? p.look : new InlineMaterial(`${this.def.id}:${p.name}`, wanted)
      batcher.set(p.mesh, { ...flags, drawDistance, material: p.look, castShadows: p.castShadows && (c.mesh?.castShadows ?? true), static: play && !!this.def.static && !p.lamp })
      if (before && before !== p.look) this.release(before)
    }
    return batcher.settle(this.parts.map(p => p.mesh))
  }
  /**
   * Gives a model of a car its colour, provided it has a plain white material called "Paint" for that. Cars that differ only in colour are
   * still drawn together. See-through parts stop casting shadows, since each would cost a draw call of its own in every shadow map.
   */
  paint(color: string): Promise<void> {
    const mesh = this.def.components.mesh, paints = new Map<PBRMaterial, InlineMaterial>(), flags = { receiveShadows: mesh?.receiveShadows ?? true, drawDistance: mesh?.drawDistance ?? 0 }, done: Mesh[] = []
    for (const m of this.meshes) {
      const from = getMaterial(m)
      if (!(m instanceof Mesh) || !(from instanceof PBRMaterial)) continue
      if (from.needAlphaBlending()) { this.services.batcher.set(m, { ...flags, material: null, castShadows: false }); done.push(m); continue }
      const { r, g, b } = from.albedoColor
      if (!/^(car ?)?paint/i.test(from.name) || from.albedoTexture || Math.min(r, g, b) < 0.9) continue
      let paint = paints.get(from)
      if (!paint) paints.set(from, paint = new InlineMaterial(`${this.def.id}:paint`, { color, metallic: from.metallic ?? 0, roughness: from.roughness ?? 0.4, clearCoat: from.clearCoat.isEnabled ? from.clearCoat.intensity : 0, clearCoatRoughness: from.clearCoat.roughness, doubleSided: !from.backFaceCulling }))
      this.services.batcher.set(m, { ...flags, material: paint, castShadows: mesh?.castShadows ?? true })
      done.push(m)
    }
    return this.services.batcher.settle(done)
  }
  private inlineMaterial(def: MaterialDef): InlineMaterial {
    const { material } = this
    if (!(material instanceof InlineMaterial)) return new InlineMaterial(`${this.def.id}:material`, def)
    material.update(def)
    return material
  }
  private release(material: AnyMaterial): void {
    const babylon = material instanceof InlineMaterial ? material.own : material
    if (babylon) this.services.materials.releaseIfUnused(babylon)
  }
  private applyAnimation(mesh: MeshComponent | undefined): void {
    if (this.services.mode !== 'play' || mesh?.kind !== 'model') return
    for (const g of this.animations) g.stop()
    if (!mesh.animation) return
    if (!this.playAnimation(mesh.animation, mesh.animationLoop ?? true)) this.services.log('warn', `"${this.def.name}" has no animation named "${mesh.animation}". Available: ${this.animations.map(g => g.name).join(', ') || 'none'}`, { path: mesh.src, entityId: this.def.id })
  }
  playAnimation(name: string, loop = true): AnimationGroup | null {
    const group = this.animations.find(g => g.name === name) ?? null
    group?.start(loop)
    return group
  }

  private applyLight(prev: LightComponent | undefined, next: LightComponent | undefined): void {
    const { scene, shadows } = this.services
    if (this.light && prev?.kind !== next?.kind) {
      if (!(this.light instanceof HemisphericLight)) shadows.removeLight(this.light as DirectionalLight)
      this.light.dispose()
      this.light = null
    }
    if (!next) return
    if (!this.light) {
      const { id, name } = this.def
      const forward = new Vector3(0, 0, 1)
      switch (next.kind) {
        case 'directional': this.light = new DirectionalLight(name, forward, scene); break
        case 'point': this.light = new PointLight(name, Vector3.Zero(), scene); break
        case 'spot': this.light = new SpotLight(name, Vector3.Zero(), forward, Math.PI / 4, 2, scene); break
        case 'hemispheric': this.light = new HemisphericLight(name, Vector3.Up(), scene); break
      }
      this.light.id = `${id}:light`
      this.light.parent = this.node
    }
    const light = this.light
    light.diffuse = linearColor(next.color)
    light.specular = safeSpecular(light.diffuse)
    light.intensity = next.intensity
    if (light instanceof HemisphericLight) { light.groundColor = linearColor(next.groundColor, '#1a1f2e'); return }
    light.range = next.range && next.range > 0 ? next.range : Number.MAX_VALUE
    if (light instanceof SpotLight) { light.angle = Math.min(Math.max(next.angleDeg ?? 45, 1), 170) * RAD; light.innerAngle = light.angle * 0.7 }
    if (light instanceof PointLight || light instanceof SpotLight) { light.shadowMinZ = 0.1; light.shadowMaxZ = next.range && next.range > 0 ? next.range : 100 }
    shadows.setLight(light as DirectionalLight | PointLight | SpotLight, !!next.castShadows)
  }

  private applyCamera(next: CameraComponent | undefined): void {
    if (!next) { this.camera?.dispose(); this.camera = null; return }
    if (!this.camera) {
      this.camera = new TargetCamera(`${this.def.name} camera`, Vector3.Zero(), this.services.scene, false)
      this.camera.id = `${this.def.id}:camera`
      this.camera.parent = this.node
    }
    this.camera.fov = Math.min(Math.max(next.fovDeg, 1), 170) * RAD
    this.camera.minZ = next.near
    this.camera.maxZ = next.far
  }

  /** Child entities must be detached first. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.grass?.dispose()
    this.endRetirement()
    this.clearMesh()
    if (this.material) this.release(this.material)
    this.material = null
    if (this.light) { if (!(this.light instanceof HemisphericLight)) this.services.shadows.removeLight(this.light as DirectionalLight); this.light.dispose(); this.light = null }
    this.camera?.dispose()
    this.camera = null
    this.node.dispose(false, false)
  }
}
