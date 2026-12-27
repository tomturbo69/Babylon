import '@babylonjs/core/Culling/ray'
import '@babylonjs/core/Engines/Extensions/engine.renderTarget'
import '@babylonjs/core/Materials/standardMaterial'
import type { Material } from '@babylonjs/core/Materials/material'
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import { TargetCamera } from '@babylonjs/core/Cameras/targetCamera'
import { SceneInstrumentation } from '@babylonjs/core/Instrumentation/sceneInstrumentation'
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { Node } from '@babylonjs/core/node'
import type { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Scene } from '@babylonjs/core/scene'
import type { AirSettings } from './air'
import type { AssetSource } from './assets'
import { DetailLibrary, type DetailMaps, type DetailRule } from './details'
import { completeEntity, completeNetworkSettings, defaultEnvironment, defaultPostFx } from './defaults'
import { copyMaterialsQuietly, markMaterialsAtOnce, speedUpDrawing } from './drawcost'
import { EntityRuntime, type EntityServices } from './entity'
import { EnvironmentController } from './environment'
import { GeometryLibrary } from './geometry'
import { canBeGround, GroundFinder } from './ground'
import { Batcher } from './instancing'
import type { LogFn, LogLevel, LogSource } from './log'
import type { Grade } from './lut'
import { LampField } from './lamplight'
import { MaterialLibrary } from './materials'
import { ModelLibrary } from './models'
import type { NetProgram } from './net/launch'
import { NetSession, type NetLaunch } from './net/session'
import type { PlaySession } from './play'
import type { StreetRunner } from './streets/driving'
import { PostFxController } from './postfx'
import { Pacer } from './pacer'
import { ShadowController } from './shadows'
import type { EntityDef, EnvironmentDef, PostFx, ProjectSettings, SceneDoc } from './types'

export interface WorldOptions {
  engine: AbstractEngine; canvas: HTMLCanvasElement; assets: AssetSource; mode: 'edit' | 'play'; settings: ProjectSettings
  onLog?(level: LogLevel, message: string, source?: LogSource): void
  /** Connects as soon as the first scene runs, see NetSession. */
  launch?: NetLaunch | null
  /** Opens servers on this computer, where that is possible. */
  program?: NetProgram | null
}
export interface WorldStats { fps: number; drawCalls: number; meshes: number; triangles: number }

/** Definitions can be Vue proxies, which structuredClone rejects. They are plain JSON by contract. */
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const MAX_FRAME = 0.1
/** A .gltf refers to buffers and images beside or below it; those are not tracked individually. */
const dependsOn = (model: string, path: string) =>
  model === path || (/\.gltf$/i.test(model) && /\.(bin|png|jpe?g|webp)$/i.test(path) && path.startsWith(model.slice(0, model.lastIndexOf('/') + 1)))

/** Everything bound to one Babylon scene. */
interface Stage {
  scene: Scene; materials: MaterialLibrary; models: ModelLibrary; details: DetailLibrary; shadows: ShadowController; lamps: LampField; batcher: Batcher
  environment: EnvironmentController; postFx: PostFxController; instrumentation: SceneInstrumentation; services: EntityServices
}

/** A running scene: owns every Babylon object made from a SceneDoc. The editor viewport and shipped games both use it. */
export class World {
  readonly assets: AssetSource
  readonly entities = new Map<string, EntityRuntime>()
  /** The connection to other players. It outlives a change of scene. */
  readonly net: NetSession
  /** Project path of the running scene, as far as it is known. */
  scenePath: string
  /** Heights of the ground. Measured once the scene is loaded: what moves or appears during play does not count. */
  readonly ground = new GroundFinder(this)
  private stage: Stage
  /** Ids of the entities below each entity, including ones whose parent has not arrived yet. */
  private readonly children = new Map<string, Set<string>>()
  private readonly log: LogFn
  private session: PlaySession | null = null
  private drawn = 0
  private fallbackCamera: TargetCamera | null = null
  private cameraFx: { fx: PostFx; key: string } | null = null
  private loadSequence = 0
  private clock = 0
  private readonly pacer = new Pacer()
  private isPaused = false
  private disposed = false
  private readonly reported = new Set<string>()
  private loading = 0

  static async create(options: WorldOptions): Promise<World> {
    const world = new World(options)
    await world.stage.environment.apply(defaultEnvironment())
    return world
  }

  private constructor(readonly options: WorldOptions) {
    this.assets = options.assets
    this.log = (level, message, source) => (options.onLog ? options.onLog(level, message, source) : console[level](message))
    this.stage = this.createStage()
    const { settings } = options, world = this
    this.scenePath = settings.startScene
    this.net = new NetSession({
      app: settings.name, version: settings.version, settings: completeNetworkSettings(settings.network), get scenePath() { return world.scenePath },
      openScene: path => { if (this.session) this.session.switchTo(path); else this.wantedScene = path }, log: (level, message, source) => this.log(level, message, source),
    })
    this.net.camera = () => this.scene.activeCamera?.globalPosition ?? null
    this.net.launch = options.launch ?? null
    this.net.program = options.program ?? null
  }

  /** The Babylon scene. Loading another scene while playing replaces it, so do not keep a reference across that. */
  get scene(): Scene { return this.stage.scene }

  private createStage(): Stage {
    const { engine, assets, mode } = this.options, { log } = this
    speedUpDrawing()
    // The map lets Babylon find the meshes of a material without asking every mesh.
    const scene = new Scene(engine, { useMaterialMeshMap: true })
    scene.skipPointerMovePicking = true
    markMaterialsAtOnce(scene)
    copyMaterialsQuietly()
    // The null engine used by tests and headless checks has no render targets.
    const gpu = !!(engine as { _gl?: unknown })._gl
    // Before the first material, which has to know of the lamps from its beginning.
    const shadows = new ShadowController(gpu, log, mode === 'play'), lamps = new LampField(scene, shadows, gpu)
    const materials = new MaterialLibrary(scene, assets, log, () => this.clock)
    const details = new DetailLibrary(scene, assets, log), models = new ModelLibrary(scene, assets, details)
    const batcher = new Batcher(scene, mode, materials, shadows)
    return {
      scene, materials, models, details, shadows, lamps, batcher,
      environment: new EnvironmentController(scene, assets, gpu, log),
      postFx: new PostFxController(scene, assets, gpu, () => this.clock, log),
      instrumentation: new SceneInstrumentation(scene),
      services: { scene, mode, geometry: new GeometryLibrary(scene), materials, models, shadows, batcher, log, ground: this.ground },
    }
  }
  private disposeStage({ scene, materials, models, details, shadows, lamps, batcher, environment, postFx, instrumentation }: Stage): void {
    postFx.dispose()
    environment.dispose()
    batcher.dispose()
    lamps.dispose()
    shadows.dispose()
    materials.dispose()
    models.dispose()
    details.dispose()
    instrumentation.dispose()
    scene.dispose()
  }

  /** Replaces the whole scene. Resolves when models and materials are in place; asset failures are logged, not thrown. */
  async load(input: SceneDoc, path?: string): Promise<void> {
    if (path) this.scenePath = path
    const doc = copy(input)
    const sequence = ++this.loadSequence
    const played = this.session !== null
    this.session?.dispose()
    this.session = null
    this.clear()
    this.reported.clear()
    if (played) {
      // Scripts may have left meshes, observers, textures or changed settings behind; only a new scene is certain to have none.
      this.disposeStage(this.stage)
      this.stage = this.createStage()
      this.share = 1
    }
    const { scene, environment, models } = this.stage
    // Every new material and light would otherwise make Babylon visit all meshes again.
    this.loading++
    scene.blockMaterialDirtyMechanism = true
    try {
      // Parents may come after their children; applyEntity links both ways.
      await Promise.all([environment.apply(doc.environment ?? {}), ...(doc.entities ?? []).map(e => this.applyEntity(e))])
    } finally { if (--this.loading === 0 && !this.disposed) this.scene.blockMaterialDirtyMechanism = false }
    if (sequence !== this.loadSequence) return
    await this.whenReady()
    if (sequence === this.loadSequence) models.releaseUnused()
  }

  /** Creates the entity, or changes only what differs. Safe to call again before an earlier call has finished. */
  async applyEntity(input: EntityDef): Promise<void> {
    if (this.disposed) return
    const def = completeEntity(copy(input))
    if (this.formsCycle(def)) {
      this.log('error', `"${def.name}" cannot be a child of its own descendant; it was placed at the root.`, { entityId: def.id })
      def.parent = null
    }
    let entity = this.entities.get(def.id)
    const created = !entity
    if (!entity) { entity = new EntityRuntime(def, this.stage.services); this.entities.set(def.id, entity) }
    const parentChanged = created || entity.def.parent !== def.parent
    if (parentChanged) { this.unlinkChild(entity.def); this.linkChild(def) }
    const done = entity.update(def)
    if (parentChanged) entity.node.parent = def.parent === null ? null : this.entities.get(def.parent)?.node ?? null
    if (created) for (const id of this.children.get(def.id) ?? []) { const child = this.entities.get(id); if (child) child.node.parent = entity.node }
    this.cameraFx = null
    await done
    if (!this.session && canBeGround(def)) this.ground.forget()
    if (created && this.session && this.entities.get(def.id) === entity) this.session.entityAdded(def.id)
  }

  /** Removes the entity and everything below it. */
  removeEntity(id: string): void {
    const entity = this.entities.get(id)
    if (!entity) return
    for (const child of [...(this.children.get(id) ?? [])]) this.removeEntity(child)
    this.unlinkChild(entity.def)
    this.session?.entityRemoved(id)
    this.entities.delete(id)
    const wasActive = entity.camera !== null && this.scene.activeCamera === entity.camera
    entity.dispose()
    if (!this.session) this.ground.forget()
    this.cameraFx = null
    if (wasActive) { this.scene.activeCamera = null; if (this.session) this.activateMainCamera() }
  }

  private linkChild({ id, parent }: EntityDef): void {
    if (parent === null) return
    const siblings = this.children.get(parent)
    if (siblings) siblings.add(id); else this.children.set(parent, new Set([id]))
  }
  private unlinkChild({ id, parent }: EntityDef): void {
    if (parent === null) return
    const siblings = this.children.get(parent)
    if (siblings?.delete(id) && !siblings.size) this.children.delete(parent)
  }

  setEnvironment(environment: EnvironmentDef): Promise<void> { return this.stage.environment.apply(copy(environment ?? {})) }

  /** Loads an environment texture before it is needed. `setEnvironment` with the same `iblTexture` then takes effect without a pause. */
  prepareEnvironment(iblTexture: string): Promise<BaseTexture | null> { return this.stage.environment.prepare(iblTexture) }

  /**
   * How much is drawn while playing, from 0.1 to 1. Less shortens draw distances and the reach of the sun's shadows, and below 0.75 leaves
   * out ambient occlusion, sun shafts, volumetric fog and clouds. For a graphics setting of the game.
   */
  get detail(): number { return this.share }
  set detail(value: number) {
    const share = Math.min(1, Math.max(0.1, value))
    if (!(share !== this.share)) return
    this.share = share
    this.applyDetail()
  }
  /**
   * How much further than their draw distance things are drawn, from 0.1 to 10. Shadows stay as they are. For open worlds: 1 in the streets,
   * where houses hide what lies behind, and more for the view from a mountain or an aeroplane.
   */
  get sight(): number { return this.sightShare }
  set sight(value: number) {
    const share = Math.min(10, Math.max(0.1, value))
    if (!(share !== this.sightShare)) return
    this.sightShare = share
    this.applyDetail()
  }
  private share = 1
  private sightShare = 1
  private applyDetail(): void { this.stage.batcher.reach = this.share * this.sightShare; this.stage.shadows.setReach(this.share) }

  getNode(id: string): TransformNode | undefined { return this.entities.get(id)?.node }
  /** The entity a Babylon node belongs to, e.g. a mesh deep inside a model. */
  entityIdOf(node: Node | null): string | null {
    for (let n = node; n; n = n.parent) {
      const id = (n.metadata as { entityId?: string } | null)?.entityId
      if (id && this.entities.get(id)?.node === n) return id
    }
    return null
  }

  /** Reloads a changed file everywhere it is used. */
  async invalidateAsset(path: string): Promise<void> {
    this.assets.invalidate(path)
    const users = [...this.entities.values()].filter(({ def: { components: { mesh } } }) => mesh?.kind === 'model' && dependsOn(mesh.src, path))
    const { models, materials, environment } = this.stage
    models.drop(path)
    for (const { def: { components: { mesh } } } of users) {
      if (mesh?.kind !== 'model' || mesh.src === path) continue
      this.assets.invalidate(mesh.src)
      models.drop(mesh.src)
    }
    await Promise.all([materials.invalidate(path), environment.invalidate(path), ...users.map(e => e.reloadMesh())])
  }

  /** Enters play: switches to the main camera and starts physics, scripts and audio. Only valid for mode 'play'. */
  async start(): Promise<void> {
    if (this.options.mode !== 'play') throw new Error("World.start() needs a world created with mode 'play'")
    if (this.session || this.disposed) return
    this.activateMainCamera()
    const sequence = this.loadSequence
    const { PlaySession } = await import('./play')
    // As in load(): what scripts create at the start would otherwise make Babylon visit all meshes again and again.
    this.hold(true)
    const session = await PlaySession.start(this)
    if (this.disposed || this.session || sequence !== this.loadSequence) { session.dispose(); if (!this.disposed) this.hold(false); return }
    this.session = session
    // The host has moved on while this scene was being loaded.
    if (this.wantedScene) { session.switchTo(this.wantedScene); this.wantedScene = '' }
    this.drawn = performance.now()
    session.setPaused(this.isPaused)
    const { launch } = this.net
    // A script that connects by itself has already taken over what the start asked for.
    if (!launch || this.net.launched || this.net.busy) return
    const { role, ...rest } = launch
    // A game that cannot connect still runs; its scripts hear of it through `net.on('failed')`.
    // Not awaited: answers only arrive while the game runs.
    const done = role === 'client' ? this.net.join(rest) : this.net.host({ ...rest, dedicated: role === 'server' })
    void done.catch(e => { if (this.disposed) return; this.log('error', `Not connected: ${e instanceof Error ? e.message : String(e)}`); this.net.startFailed(e) })
  }

  private wantedScene = ''

  private held = false
  private hold(on: boolean): void { this.held = on; this.scene.blockMaterialDirtyMechanism = on }

  get paused(): boolean { return this.isPaused }
  set paused(value: boolean) {
    this.isPaused = value
    this.session?.setPaused(value)
  }

  /** Running street networks: their lanes, lights and traffic. Empty until play has started. */
  get streets(): StreetRunner[] { return [...(this.session?.streets.values() ?? [])] }

  /** Advances the game and renders one frame. Call from the engine's render loop. */
  tick(): void {
    if (this.disposed) return
    const dt = this.pacer.next(Math.min(this.options.engine.getDeltaTime() / 1000, MAX_FRAME))
    const filling = this.session?.filling ?? false
    if (this.held && !filling) this.hold(false)
    this.stage.batcher.pace = filling ? 'wait' : this.warm ? 'spare' : 'hurry'
    // Whatever goes wrong in a script or observer, the next frame gets its chance.
    try {
      this.net.update()
      if (this.isPaused) this.session?.input.endFrame() // what was pressed meanwhile must not reach the game later
      else this.session?.update(dt)
      // Even a paused game has to answer.
      this.net.flush()
    } catch (e) { this.report(e) }
    // A script may have loaded another scene or disposed the world.
    if (this.disposed) return
    const { scene, postFx } = this.stage
    const speed = this.isPaused ? 0 : Math.max(0, this.session?.time.scale ?? 1)
    this.clock += dt * speed
    scene.animationTimeScale = speed
    // Time spent with animations switched off (while shaders compile) must not be caught up afterwards.
    if (!scene.animationsEnabled) (scene as { _animationTimeLast?: number })._animationTimeLast = 0
    if (!scene.activeCamera) return
    // Frames would only slow the scripts down; one now and then shows that something happens.
    if (filling && performance.now() - this.drawn < 2000) return
    try {
      this.cameraFx ??= this.findPostFx()
      const { fx, key } = this.cameraFx, plain = this.share < 0.75
      postFx.update(scene.activeCamera, plain ? { ...fx, ssao: false, sunShafts: 0, volumetricFog: 0, clouds: 0 } : fx, plain ? `${key}|plain` : key)
      this.stage.lamps.update()
      scene.render()
    } catch (e) { this.report(e) }
    if (filling) this.drawn = performance.now()
  }
  /** Logs an error once, not on every frame it happens in. */
  private report(error: unknown): void {
    const message = error instanceof Error ? error.message || error.name : String(error)
    const key = `${message}\n${error instanceof Error ? error.stack?.split('\n').slice(0, 3).join() : ''}`
    if (this.reported.has(key) || this.reported.size > 100) return
    this.reported.add(key)
    const path = /(Assets\/[^?#()\n]+?\.[jt]s)(?:\.js)?(?:\?[^\s:)]*)?:(\d+)/.exec(error instanceof Error ? error.stack ?? '' : '')
    this.log('error', `${path ? `${path[1]}:${path[2]}: ` : ''}${message} (while drawing a frame)`, path ? { path: path[1]! } : undefined)
  }

  stats(): WorldStats {
    return {
      fps: Math.round(this.options.engine.getFps()),
      drawCalls: this.stage.instrumentation.drawCallsCounter.current,
      meshes: this.stage.batcher.countVisible(this.scene.getActiveMeshes()),
      triangles: Math.floor(this.scene.getActiveIndices() / 3),
    }
  }
  /** The active camera's post-processing chain, for scripts. */
  get pipeline(): DefaultRenderingPipeline | null { return this.stage.postFx.renderingPipeline }
  /** Street lamps and other lights that never move, hundreds if need be. The nearest cast shadows. */
  get lamps(): LampField { return this.stage.lamps }
  /** Details of the volumetric fog and the clouds that the camera's `volumetricFog` and `clouds` switch on. May change in every frame. */
  get air(): AirSettings { return this.stage.postFx.air }
  /**
   * Gives the materials of models the scans of real surfaces: relief with displacement, roughness, ambient occlusion and metal, without the
   * models needing texture coordinates. `rule` is asked for every material of every model, those that are there and those that come later.
   */
  useSurfaces(maps: Record<string, DetailMaps>, rule: DetailRule): Promise<void> { return this.stage.details.use(maps, rule) }
  /** Asks the rule given to `useSurfaces` for materials that a script has made; `model` is what the rule gets as the name of the model. */
  dressMaterials(materials: readonly Material[], model: string): void { this.stage.details.dress(materials, model) }
  /** Mixes colour tables, for instance those for noon, evening and night, in place of the camera's own; null gives that back. */
  setGrade(grades: Grade[] | null): void { this.stage.postFx.grades = grades }

  /** False while the game still holds its first frame back, see PlaySession. */
  get warm(): boolean { return this.session?.warm ?? true }
  /** Small things are still being merged. Never where nothing is drawn, as on a server. */
  get merging(): boolean { return !this.scene.customRenderFunction && this.stage.batcher.merging }

  /** Resolves when nothing is loading any more. */
  async whenReady(): Promise<void> {
    for (;;) {
      const pending = [...this.entities.values()].map(e => e.ready)
      await Promise.all(pending)
      const now = [...this.entities.values()].map(e => e.ready)
      if (now.length === pending.length && now.every((p, i) => p === pending[i])) return
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.loadSequence++
    this.net.dispose()
    this.session?.dispose()
    this.session = null
    this.clear()
    this.disposed = true
    this.disposeStage(this.stage)
  }

  private clear(): void {
    for (const id of [...this.entities.keys()]) this.removeEntity(id)
    this.fallbackCamera?.dispose()
    this.fallbackCamera = null
    this.cameraFx = null
  }
  private formsCycle(def: EntityDef): boolean {
    const seen = new Set<string>()
    for (let id = def.parent; id !== null; id = this.entities.get(id)?.def.parent ?? null) {
      if (id === def.id || seen.has(id)) return true
      seen.add(id)
    }
    return false
  }
  private mainCamera(): EntityRuntime | undefined {
    const cameras = [...this.entities.values()].filter(e => e.camera && e.node.isEnabled(true))
    return cameras.find(e => e.def.components.camera?.main) ?? cameras[0]
  }
  private activateMainCamera(): void {
    let camera = this.mainCamera()?.camera ?? null
    if (!camera) {
      this.log('warn', 'The scene has no enabled camera; using a default view.')
      this.fallbackCamera ??= new TargetCamera('__fallback', new Vector3(0, 3, -10), this.scene, false)
      this.fallbackCamera.setTarget(Vector3.Zero())
      camera = this.fallbackCamera
    }
    this.scene.activeCamera = camera
  }
  /** Settings of the active camera, or of the main one when the editor looks through its own. */
  private findPostFx(): { fx: PostFx; key: string } {
    const active = [...this.entities.values()].find(e => e.camera && e.camera === this.scene.activeCamera) ?? this.mainCamera()
    const fx = { ...defaultPostFx(), ...active?.def.components.camera?.postFx }
    return { fx, key: JSON.stringify(fx) }
  }
}
