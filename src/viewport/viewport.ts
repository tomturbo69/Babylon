/** Connects the scene store to Babylon: the edit world with its camera, gizmos and helpers, and the play world. */
import * as BABYLON from '@babylonjs/core'
import { AssetSource } from '@studio/runtime/assets'
import { World } from '@studio/runtime/world'
import { defaultSettings } from '@studio/runtime/defaults'
import { installHostGlobals } from '@studio/runtime'
import type { EntityDef, EnvironmentDef, SceneDoc, Transform, Vec3 } from '@studio/runtime/types'
import { edit, entity, localTransformUnder, sceneState, select, subtree, topLevel, worldMatrix, type SceneSync } from '@/stores/scene'
import { project } from '@/stores/project'
import { log, reportError, ui } from '@/stores/ui'
import type { FileChange } from '@/lib/backend'
import { Heartbeat } from '@/net/heartbeat'
import { watchSession } from '@/net/panel'
import { gather, type Party } from '@/net/party'
import { DEFAULT_VIEW, EditorCamera, type CameraView } from './editorCamera'
import { createGrid } from './grid'
import type { GroundFinder } from './ground'
import { HelperLayer } from './helpers'
import { activeTool, type ToolView, type ViewportPointer, type ViewportTool, viewportTools } from './tools'
import type { ViewPreset } from './view'

const { Engine, GizmoCoordinatesMode, GizmoManager, Matrix, Quaternion, TransformNode, UtilityLayerRenderer, Vector3 } = BABYLON
type Mesh = BABYLON.Mesh

const PRIMARY = BABYLON.Color3.FromHexString('#ff9f1c')
const SECONDARY = BABYLON.Color3.FromHexString('#c2610c')

/** Everything tied to one edit-mode world; replaced as a whole when a scene is loaded. */
interface EditSession {
  world: World
  camera: EditorCamera
  grid: Mesh
  icons: BABYLON.UtilityLayerRenderer
  overlays: BABYLON.UtilityLayerRenderer[]
  helpers: HelperLayer
  gizmos: BABYLON.GizmoManager
  pivot: BABYLON.TransformNode
  /** Meshes drawing an outline now. */
  outlined: BABYLON.Mesh[]
  /** Stand-ins that draw the outline of a mesh whose geometry is drawn instanced. */
  proxies: Map<BABYLON.AbstractMesh, BABYLON.Mesh>
  proxyMaterial: BABYLON.Material
  /** Selection at the last refresh. */
  chosen: Set<string>
  ground: GroundFinder
  view: ToolView
}
interface Drag { key: string; pivotInverse: BABYLON.Matrix; items: { id: string; world: BABYLON.Matrix; start: Transform }[] }

/** The viewport on screen, if any. */
let current: EditorViewport | null = null
/** A PNG (base64, no `data:` prefix) of the view as it is, at most `maxSize` pixels on its longer side. null: nothing is shown. */
export const captureViewport = (maxSize: number): string | null => current?.capture(maxSize) ?? null

/** The view as tools see it, or null while there is no scene on screen. */
export const toolView = (): ToolView | null => current?.toolView ?? null
/** Mouse input for the active tool without a mouse, for MCP. Coordinates are shares of the view, 0 to 1. */
export const sendViewportInput = (event: SyntheticInput): void => { if (!current) throw new Error('The 3D view is not open'); current.input(event) }
/** Moves the camera of the edit view. */
export const aimViewport = (from: Vec3, at: Vec3): void => { if (!current) throw new Error('The 3D view is not open'); current.aim(from, at) }
/** Calls back when entities in the view have changed, all pending ones at once. */
export function onViewportChanged(fn: (ids: ReadonlySet<string>) => void): () => void { changed.add(fn); return () => changed.delete(fn) }
const changed = new Set<(ids: ReadonlySet<string>) => void>()
export interface SyntheticInput { type: 'down' | 'move' | 'up' | 'click' | 'doubleClick'; x: number; y: number; button?: number; shift?: boolean; ctrl?: boolean; alt?: boolean }

export class EditorViewport implements SceneSync {
  private engine: BABYLON.Engine
  private session: EditSession | null = null
  private playWorld: World | null = null
  private playToken = 0
  /** The other players of the running game, and what else ends with it. */
  private party: Party | null = null
  private unwatch: (() => void) | null = null
  private heart: Heartbeat | null = null
  private loadToken = 0
  private view: CameraView = DEFAULT_VIEW
  private viewRoot = ''
  private drag: Drag | null = null
  private visible = true
  private disposed = false
  private frame = 0
  private failures = 0
  /** Serialises asynchronous world updates, so rapid edits of one entity cannot finish out of order. */
  private queue: Promise<unknown> = Promise.resolve()
  private queued = 0
  /** Entities whose helper icon may be out of date; everything else is left alone by refresh(). */
  private stale = new Set<string>()
  private refreshNeeded = false
  private pending = new Map<string, { def: EntityDef | null }>()

  private listeners = new AbortController()

  constructor(private canvas: HTMLCanvasElement) {
    installHostGlobals(BABYLON)
    const antialias = project.info?.settings.rendering.antialias ?? true
    this.engine = new Engine(canvas, antialias, { stencil: true, powerPreference: 'high-performance', audioEngine: false })
    this.resize()
    // Gizmos react to any button; keep right and middle drags for the camera. Capture runs before Babylon's own listener.
    canvas.addEventListener('pointerdown', e => this.setGizmoPicking(e.button === 0), { capture: true, signal: this.listeners.signal })
    window.addEventListener('pointerup', () => this.setGizmoPicking(true), { signal: this.listeners.signal })
    this.listenForTools(canvas)
    this.engine.runRenderLoop(() => { this.render(); this.heart?.beat() })
    current = this
  }

  // ------------------------------------------------------------ SceneSync
  loadDoc(doc: SceneDoc): Promise<void> {
    const token = ++this.loadToken
    for (const slot of this.pending.values()) slot.def = null
    this.pending.clear()
    return this.enqueue(async () => {
      if (token !== this.loadToken) return
      this.closeSession()
      const world = await this.createWorld('edit')
      if (token !== this.loadToken || this.disposed) { world.dispose(); return }
      this.session = this.openSession(world)
      if (this.playWorld) this.suspend()
      await world.load(doc)
      if (token !== this.loadToken) return
      this.touch(doc.entities.map(e => e.id))
    })
  }
  applyEntity(def: EntityDef): Promise<void> {
    // During a drag several updates can queue up; only the newest one per entity matters.
    // Not across a change of parent: the new parent may itself be moved by an update queued in between.
    const waiting = this.pending.get(def.id)
    if (waiting?.def && waiting.def.parent === def.parent) { waiting.def = def; return Promise.resolve() }
    const slot: { def: EntityDef | null } = { def }
    this.pending.set(def.id, slot)
    return this.enqueue(async () => {
      if (!slot.def) return
      if (this.pending.get(def.id) === slot) this.pending.delete(def.id)
      if (!this.session) return
      await this.session.world.applyEntity(slot.def)
      this.touch([def.id])
    })
  }
  removeEntity(id: string): Promise<void> {
    // Cancel an update still in the queue; a later re-creation must get its own place after this removal.
    const slot = this.pending.get(id)
    if (slot) { slot.def = null; this.pending.delete(id) }
    return this.enqueue(() => {
      this.session?.helpers.remove(id)
      this.session?.world.removeEntity(id)
      this.touch([id])
    })
  }
  setEnvironment(env: EnvironmentDef): Promise<void> {
    return this.enqueue(() => this.session?.world.setEnvironment(env))
  }
  async play(doc: SceneDoc): Promise<void> {
    const token = ++this.playToken
    const cancelled = () => token !== this.playToken || this.disposed
    const check = () => { if (cancelled()) throw new Error('cancelled') }
    const path = sceneState.path, party = await gather()
    let world: World | null = null
    try {
      check()
      this.party = party
      world = await this.createWorld('play', party)
      check()
      await world.load(doc, path ?? undefined)
      check()
      await world.start()
      check()
      this.suspend()
      this.showTool(null)
      this.failures = 0
      this.playWorld = world
      this.unwatch = watchSession(world.net, party.url.replace(/^ws:\/\//, ''))
      // Others play on while this window is covered or shows another panel.
      this.heart = new Heartbeat(() => { if (this.playWorld?.net.online) { this.engine.beginFrame(); this.render(); this.engine.endFrame() } })
      // For automated checks, as in the player of a build.
      Object.assign(globalThis, { __WORLD__: world })
      world.tick()
      void party.invite(world, doc, path, world.assets.url(''), () => world?.paused ?? false)
      // The game holds still until shaders are compiled and scripts have created their first prefabs. Bounded, because
      // a hidden window draws no frames.
      for (const end = Date.now() + 32000; Date.now() < end && !world.warm;) {
        await new Promise(resolve => setTimeout(resolve, 30))
        check()
      }
    } catch (e) {
      world?.dispose()
      if (world && this.playWorld === world) this.stop()
      party.end()
      throw e
    }
    this.canvas.focus()
  }
  pause(paused: boolean): void { if (this.playWorld) this.playWorld.paused = paused; this.party?.pause(paused) }
  stop(): void {
    this.playToken++
    const world = this.playWorld
    this.playWorld = null
    // Still loading: at least the others need not wait.
    if (!world) { this.party?.end(); this.party = null; return }
    this.heart?.dispose()
    this.heart = null
    this.unwatch?.()
    this.unwatch = null
    delete (globalThis as { __WORLD__?: World }).__WORLD__
    try { world.dispose() } finally {
      this.party?.end()
      this.party = null
      if (document.pointerLockElement) document.exitPointerLock()
      this.canvas.style.cursor = ''
      this.session?.world.scene.attachControl()
      this.session?.camera.attach()
      this.refreshNeeded = true
    }
  }
  /** Takes mouse and keyboard away from the edit world, whose camera and gizmos would react to the game's input. */
  private suspend(): void {
    this.session?.camera.detach()
    this.session?.world.scene.detachControl()
  }

  // ------------------------------------------------------------ host events
  // ------------------------------------------------------------ tools
  /** The registered tool now in use, and whether it holds a press. */
  private tool: ViewportTool | null = null
  private holding = false
  private press: { x: number; y: number; button: number } | null = null
  get toolView(): ToolView | null { return this.playWorld ? null : this.session?.view ?? null }

  /** Listens before Babylon and the panel do, so that a tool can keep an event from them. */
  private listenForTools(canvas: HTMLCanvasElement): void {
    const { signal } = this.listeners, options = { capture: true, signal }
    const keep = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation() }
    canvas.addEventListener('pointerdown', e => {
      this.used = false
      if (!this.tool) return
      this.press = { x: e.clientX, y: e.clientY, button: e.button }
      if (!this.tool.pointerDown?.(this.pointer(e))) return
      this.holding = true
      canvas.focus()
      canvas.setPointerCapture(e.pointerId)
      keep(e)
    }, options)
    canvas.addEventListener('pointermove', e => {
      if (!this.tool) return
      this.tool.pointerMove?.(this.pointer(e), this.holding)
      canvas.style.cursor = this.tool.cursor?.() ?? ''
      if (this.holding) keep(e)
    }, options)
    canvas.addEventListener('pointerup', e => {
      const { press, tool } = this
      this.press = null
      if (!tool) return
      if (this.holding) { this.holding = false; tool.pointerUp?.(this.pointer(e)); keep(e); return }
      // The panel's own handler would select; only it knows whether this was a click on empty space.
      if (press && press.button === e.button && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4 && tool.click?.(this.pointer(e))) this.used = e.button === 0
    }, options)
    canvas.addEventListener('pointercancel', e => { if (this.holding) { this.holding = false; this.tool?.pointerUp?.(this.pointer(e)) } }, options)
    canvas.addEventListener('dblclick', e => { if (this.tool?.doubleClick?.(this.pointer(e))) keep(e) }, options)
    window.addEventListener('keydown', e => {
      const at = document.activeElement
      if (!this.tool || (at && at !== document.body && at !== canvas) || ui.dialog || ui.palette || ui.contextMenu) return
      if (this.tool.keyDown?.(e)) keep(e)
    }, options)
  }
  /** Set by a click that the tool has used, until the panel asks. */
  private used = false
  takeUsedClick(): boolean { const { used } = this; this.used = false; return used }
  private pointer(e: { clientX: number; clientY: number; button?: number; shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }): ViewportPointer {
    const s = this.session!, { x, y } = this.local(e.clientX, e.clientY), ray = s.world.scene.createPickingRay(x, y, Matrix.Identity(), s.camera.camera), { origin: o, direction: d } = ray
    const vec = (v: BABYLON.Vector3): Vec3 => ({ x: v.x, y: v.y, z: v.z })
    const atHeight = (h: number): Vec3 | null => { const t = (h - o.y) / d.y; return t > 0 && t < 5000 ? { x: o.x + d.x * t, y: h, z: o.z + d.z * t } : null }
    let ground: Vec3 | null | undefined
    return {
      x, y, button: e.button ?? 0, shift: !!e.shiftKey, ctrl: !!(e.ctrlKey || e.metaKey), alt: !!e.altKey, ray: { origin: vec(o), direction: vec(d) }, atHeight,
      get ground() { if (ground === undefined) { const hit = s.ground.along(ray); ground = hit ? vec(hit) : atHeight(0) } return ground },
      pick: () => this.pick(e.clientX, e.clientY),
    }
  }
  input(event: SyntheticInput): void {
    if (!this.toolView) throw new Error('The 3D view shows no scene that can be edited')
    const { tool } = this, r = this.canvas.getBoundingClientRect(), e = { clientX: r.left + event.x * r.width, clientY: r.top + event.y * r.height, button: event.button ?? 0, shiftKey: event.shift, ctrlKey: event.ctrl, altKey: event.alt }
    const p = this.pointer(e), { type } = event
    if (type === 'move') { tool?.pointerMove?.(p, this.holding); return }
    if (type === 'doubleClick') { tool?.doubleClick?.(p); return }
    if (type === 'down' || type === 'click') { tool?.pointerMove?.(p, false); this.holding = !!tool?.pointerDown?.(p) }
    if (type === 'up' || type === 'click') {
      if (this.holding) { this.holding = false; tool?.pointerUp?.(p) } else if (type === 'click' && !tool?.click?.(p) && p.button === 0) this.click(e.clientX, e.clientY, !!event.ctrl || !!event.shift)
    }
  }
  aim(from: Vec3, at: Vec3): void {
    if (!this.session) throw new Error('The 3D view shows no scene')
    this.session.camera.aim(new Vector3(from.x, from.y, from.z), new Vector3(at.x, at.y, at.z))
  }
  private showTool(next: ViewportTool | null): void {
    if (next === this.tool) return
    if (this.holding) this.holding = false
    try { this.tool?.deactivate?.() } catch (e) { reportError('Leaving a tool', e) }
    this.tool = next
    this.canvas.style.cursor = ''
    if (!next || !this.session) return
    try { next.activate?.(this.session.view) } catch (e) { this.tool = null; reportError(`Starting the ${next.title} tool`, e) }
  }
  private makeToolView(world: World, camera: EditorCamera, overlay: BABYLON.Scene, ground: GroundFinder): ToolView {
    const { canvas } = this, c = camera.camera
    return {
      overlay, scene: world.scene, camera: c,
      project: p => {
        const { clientWidth: w, clientHeight: h } = canvas, v = Vector3.TransformCoordinates(new Vector3(p.x, p.y, p.z), c.getViewMatrix())
        if (v.z <= c.minZ) return null
        const q = Vector3.TransformCoordinates(v, c.getProjectionMatrix())
        return { x: (q.x * 0.5 + 0.5) * w, y: (0.5 - q.y * 0.5) * h }
      },
      pixelSize: p => (2 * Math.tan(c.fov / 2) * Math.max(c.minZ, Vector3.Distance(c.globalPosition, new Vector3(p.x, p.y, p.z)))) / Math.max(1, canvas.clientHeight),
      groundAt: (x, z, y) => ground.at(x, z, y),
    }
  }

  setVisible(visible: boolean): void {
    this.visible = visible
    if (visible) this.resize()
  }
  resize(): void {
    // A panel in the background has no size, but a network game in it goes on.
    if (this.playWorld?.net.online && !this.canvas.clientWidth) return
    const ratio = Math.min(window.devicePixelRatio || 1, project.info?.settings.rendering.maxPixelRatio ?? 2)
    this.engine.setHardwareScalingLevel(1 / ratio)
    this.engine.resize()
    // Camera frustums are drawn with the aspect ratio of the view.
    if (this.session) this.touch(this.session.chosen)
  }
  dispose(): void {
    if (current === this) current = null
    this.disposed = true
    this.listeners.abort()
    this.loadToken++
    this.stop()
    this.closeSession()
    this.engine.dispose()
  }
  filesChanged(changes: FileChange[]): void {
    const paths = new Set(changes.filter(c => !c.isDir).map(c => c.path))
    if (!paths.size) return
    void this.enqueue(async () => {
      for (const path of paths) {
        try { await this.session?.world.invalidateAsset(path) } catch (e) { reportError(`Reloading ${path}`, e) }
      }
      this.touch([])
    })
  }

  // ------------------------------------------------------------ picking and view
  /** Entity under a client position. */
  pick(clientX: number, clientY: number): string | null {
    const s = this.session
    if (!s) return null
    const { x, y } = this.local(clientX, clientY)
    const icon = s.helpers.pick(x, y, s.camera.camera)
    if (icon) return icon
    return this.pickMesh(s, x, y)?.id ?? null
  }
  /** Where something dropped at a client position should go: the surface there, else the ground plane. */
  dropPoint(clientX: number, clientY: number): Vec3 {
    const s = this.session
    if (!s) return { x: 0, y: 0, z: 0 }
    const { x, y } = this.local(clientX, clientY)
    const surface = this.pickMesh(s, x, y)?.point
    if (surface) return { x: surface.x, y: surface.y, z: surface.z }
    const ray = s.world.scene.createPickingRay(x, y, Matrix.Identity(), s.camera.camera)
    const toGround = -ray.origin.y / ray.direction.y
    const distance = toGround > 0 && toGround < 200 ? toGround : 10
    const p = ray.origin.add(ray.direction.scale(distance))
    return { x: p.x, y: Math.abs(p.y) < 1e-4 ? 0 : p.y, z: p.z }
  }
  get gizmoBusy(): boolean { return !!this.drag || !!this.session?.gizmos.isHovered }
  get playing(): boolean { return !!this.playWorld }
  pivotPoint(): Vec3 {
    const t = this.session?.camera.camera.target ?? Vector3.FromArray(this.view.target)
    return { x: t.x, y: t.y, z: t.z }
  }
  preset(p: ViewPreset): void { this.session?.camera.preset(p) }
  /** Queued, so focusing right after opening a scene or adding an object waits until it is there. */
  focusSelection(): void { void this.enqueue(() => this.focusNow()) }
  private focusNow(): void {
    const s = this.session
    if (!s) return
    const ids = sceneState.selection.length ? subtree(sceneState.selection) : (sceneState.doc?.entities.map(e => e.id) ?? [])
    let min: BABYLON.Vector3 | null = null, max: BABYLON.Vector3 | null = null
    const grow = (a: BABYLON.Vector3, b: BABYLON.Vector3) => {
      min = min ? Vector3.Minimize(min, a) : a.clone()
      max = max ? Vector3.Maximize(max, b) : b.clone()
    }
    for (const id of ids) {
      const node = s.world.getNode(id)
      if (!node) continue
      const meshes = this.meshesOf(s, id).filter(m => m.getTotalVertices() > 0)
      for (const m of meshes) {
        m.computeWorldMatrix(true)
        const box = m.getBoundingInfo().boundingBox
        grow(box.minimumWorld, box.maximumWorld)
      }
      if (!meshes.length) { const p = node.getAbsolutePosition(); grow(p.subtractFromFloats(0.5, 0.5, 0.5), p.add(new Vector3(0.5, 0.5, 0.5))) }
    }
    if (min && max) s.camera.focus(Vector3.Center(min, max), Vector3.Distance(min, max) / 2)
  }

  /** Asks for one refresh once all queued updates are done, or with the next frame if they take longer. */
  private touch(ids: Iterable<string>): void {
    for (const id of ids) { this.stale.add(id); this.moved.add(id) }
    this.refreshNeeded = true
  }
  /** Entities changed since the listeners of `onViewportChanged` were last told. */
  private moved = new Set<string>()
  private announce(): void {
    if (!this.moved.size) return
    const ids = this.moved
    this.moved = new Set()
    this.session?.ground.forget()
    for (const fn of changed) { try { fn(ids) } catch (e) { reportError('Viewport', e) } }
  }
  /** Brings gizmo, outline, helpers and display options in line with the store. */
  refresh(): void {
    this.refreshNeeded = false
    const s = this.session
    if (!s) return
    this.announce()
    s.grid.setEnabled(sceneState.showGrid)
    for (const m of s.world.scene.materials) if (m !== s.grid.material && m !== s.proxyMaterial) m.wireframe = sceneState.wireframe

    const chosen = new Set(sceneState.selection)
    for (const id of chosen) if (!s.chosen.has(id)) this.stale.add(id)
    for (const id of s.chosen) if (!chosen.has(id)) this.stale.add(id)
    s.chosen = chosen
    for (const id of this.stale) {
      const def = entity(id)
      if (!def) s.helpers.remove(id)
      else if (s.world.getNode(id)) s.helpers.set(def, chosen.has(id))
    }
    this.stale.clear()

    for (const m of s.outlined.splice(0)) m.renderOutline = false
    const unused = new Set(s.proxies.keys())
    // Backwards, so a mesh inside both the primary and another selection gets the primary colour.
    for (let i = sceneState.selection.length - 1; i >= 0; i--) {
      for (const id of subtree([sceneState.selection[i]!])) {
        // An outline around a whole network of streets says nothing.
        if (entity(id)?.components.streets) continue
        for (const m of this.meshesOf(s, id)) {
          if (m.getTotalVertices() === 0) continue
          const target = this.outlineTarget(s, m)
          if (target !== m) unused.delete(m)
          target.renderOutline = true
          target.outlineColor = i === 0 ? PRIMARY : SECONDARY
          s.outlined.push(target)
        }
      }
    }
    for (const m of unused) { s.proxies.get(m)!.dispose(); s.proxies.delete(m) }

    const { tool, space, snap } = sceneState
    const primary = sceneState.selection[0]
    if (!this.playWorld) this.showTool(activeTool())
    const active = !!primary && tool !== 'select' && !viewportTools.has(tool) && !!entity(primary)
    const g = s.gizmos
    if (active && !this.drag) this.placePivot(s, primary!)
    if (g.positionGizmoEnabled !== (active && tool === 'move')) g.positionGizmoEnabled = active && tool === 'move'
    if (g.rotationGizmoEnabled !== (active && tool === 'rotate')) g.rotationGizmoEnabled = active && tool === 'rotate'
    if (g.scaleGizmoEnabled !== (active && tool === 'scale')) g.scaleGizmoEnabled = active && tool === 'scale'
    this.watchGizmos(s)
    const { positionGizmo, rotationGizmo, scaleGizmo } = g.gizmos
    g.coordinatesMode = space === 'world' && tool !== 'scale' ? GizmoCoordinatesMode.World : GizmoCoordinatesMode.Local
    if (positionGizmo) positionGizmo.snapDistance = snap.enabled ? snap.move : 0
    if (rotationGizmo) rotationGizmo.snapDistance = snap.enabled ? (snap.rotate * Math.PI) / 180 : 0
    if (scaleGizmo) { scaleGizmo.snapDistance = snap.enabled ? snap.scale : 0; scaleGizmo.incrementalSnap = true }
    if (!this.drag) g.attachToNode(active ? s.pivot : null)
  }

  // ------------------------------------------------------------ internals
  private enqueue(task: () => unknown): Promise<void> {
    this.queued++
    const run = this.queue.then(async () => { if (!this.disposed) await task() })
    this.queue = run.catch(() => {}).then(() => { if (--this.queued === 0 && this.refreshNeeded && !this.disposed) this.refresh() })
      .catch(e => reportError('Viewport', e))
    return run
  }
  private setGizmoPicking(enabled: boolean): void {
    if (this.session) for (const layer of this.session.overlays) layer.pickingEnabled = enabled
  }
  private createWorld(mode: 'edit' | 'play', party?: Party): Promise<World> {
    const info = project.info
    return World.create({
      engine: this.engine, canvas: this.canvas, mode,
      assets: new AssetSource(`${info?.assetOrigin ?? ''}asset/${project.rev}/`),
      settings: JSON.parse(JSON.stringify(info?.settings ?? defaultSettings('Untitled'))),
      onLog: (level, message, source) => log(level, message, source),
      launch: party?.launch, program: party?.program,
    })
  }
  private openSession(world: World): EditSession {
    const root = project.info?.root ?? ''
    if (root !== this.viewRoot) { this.viewRoot = root; this.view = DEFAULT_VIEW }
    const scene = world.scene
    const camera = new EditorCamera(scene, this.canvas, this.view)
    scene.activeCamera = camera.camera
    const icons = new UtilityLayerRenderer(scene, false)
    const layer = new UtilityLayerRenderer(scene), depthLayer = new UtilityLayerRenderer(scene)
    depthLayer.utilityLayerScene.autoClearDepthAndStencil = false
    const gizmos = new GizmoManager(scene, 1.6, layer, depthLayer)
    gizmos.usePointerToAttachGizmos = false
    const grid = createGrid(scene)
    const { ground } = world
    const session: EditSession = {
      ground, view: this.makeToolView(world, camera, icons.utilityLayerScene, ground),
      world, camera, grid, icons, overlays: [icons, layer, depthLayer], gizmos, outlined: [], proxies: new Map(), chosen: new Set(),
      proxyMaterial: this.createProxyMaterial(scene),
      helpers: new HelperLayer(icons.utilityLayerScene, id => world.getNode(id)),
      // In the overlay scene, so the project's own scene holds nothing but project content.
      pivot: new TransformNode('__pivot', layer.utilityLayerScene),
    }
    return session
  }
  private closeSession(): void {
    const s = this.session
    if (!s) return
    this.showTool(null)
    this.session = null
    this.drag = null
    this.stale.clear()
    this.view = s.camera.view
    s.gizmos.dispose()
    s.camera.dispose()
    s.overlays.forEach(o => o.dispose())
    s.world.dispose()
  }
  private local(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect()
    return { x: clientX - r.left, y: clientY - r.top }
  }
  private pickMesh(s: EditSession, x: number, y: number): { id: string; point: BABYLON.Vector3 } | null {
    const hit = s.world.scene.pick(x, y, m => m.isEnabled() && m.isVisible && m !== s.grid && !!s.world.entityIdOf(m), false, s.camera.camera)
    const id = hit?.pickedMesh && s.world.entityIdOf(hit.pickedMesh)
    return id && hit?.pickedPoint ? { id, point: hit.pickedPoint } : null
  }
  private createProxyMaterial(scene: BABYLON.Scene): BABYLON.Material {
    const m = new BABYLON.StandardMaterial('__outline', scene)
    m.disableLighting = true
    m.disableColorWrite = true
    m.disableDepthWrite = true
    return m
  }
  /** What to set renderOutline on. Instances and their source are drawn together, so the flag would outline every copy. */
  private outlineTarget(s: EditSession, m: BABYLON.AbstractMesh): BABYLON.Mesh {
    if (m instanceof BABYLON.Mesh && !m.instances.length) return m
    const source = m instanceof BABYLON.InstancedMesh ? m.sourceMesh : m as Mesh
    let proxy = s.proxies.get(m)
    if (proxy && !proxy.isDisposed() && proxy.geometry === source.geometry) return proxy
    proxy?.dispose()
    proxy = new BABYLON.Mesh('__outline', s.world.scene, m)
    source.geometry?.applyToMesh(proxy)
    proxy.material = s.proxyMaterial
    proxy.isPickable = false
    s.proxies.set(m, proxy)
    return proxy
  }
  /** Meshes that belong to the entity itself, not to its child entities. */
  private meshesOf(s: EditSession, id: string): BABYLON.AbstractMesh[] {
    const node = s.world.getNode(id)
    if (!node) return []
    const own = node.getChildMeshes(false, n => s.world.entityIdOf(n) === id && n.name !== '__outline')
    if (node instanceof BABYLON.AbstractMesh) own.push(node)
    return own
  }

  // The gizmo moves a separate pivot. Entities follow through the store, so a drag is an ordinary edit.
  private placePivot(s: EditSession, id: string): void {
    const rotation = new Quaternion()
    worldMatrix(id).decompose(undefined, rotation, s.pivot.position)
    s.pivot.rotationQuaternion = rotation
    s.pivot.scaling.setAll(1)
    s.pivot.computeWorldMatrix(true)
  }
  private watched = new WeakSet<object>()
  private watchGizmos(s: EditSession): void {
    for (const g of [s.gizmos.gizmos.positionGizmo, s.gizmos.gizmos.rotationGizmo, s.gizmos.gizmos.scaleGizmo]) {
      if (!g || this.watched.has(g)) continue
      this.watched.add(g)
      g.onDragStartObservable.add(() => this.beginDrag(s))
      g.onDragObservable.add(() => this.moveDrag(s))
      g.onDragEndObservable.add(() => { this.moveDrag(s); this.drag = null; this.refresh() })
    }
  }
  private beginDrag(s: EditSession): void {
    s.pivot.computeWorldMatrix(true)
    this.drag = {
      key: `gesture:${Date.now()}:${Math.random()}`,
      pivotInverse: s.pivot.getWorldMatrix().clone().invert(),
      items: topLevel(sceneState.selection).map(id => ({ id, world: worldMatrix(id), start: JSON.parse(JSON.stringify(entity(id)!.transform)) as Transform })),
    }
  }
  private moveDrag(s: EditSession): void {
    const drag = this.drag
    if (!drag) return
    const { tool } = sceneState
    const ratio = s.pivot.scaling.clone()
    s.pivot.computeWorldMatrix(true)
    const delta = drag.pivotInverse.multiply(s.pivot.getWorldMatrix())
    const items = drag.items.filter(i => entity(i.id))
    edit(tool === 'move' ? 'Move' : tool === 'rotate' ? 'Rotate' : 'Scale', items.map(i => i.id), () => {
      for (const { id, world, start } of items) {
        const e = entity(id)!
        if (tool === 'scale') {
          const by = (from: number, k: number) => { const n = Math.round(from * k * 1e4) / 1e4; return Math.abs(n) < 1e-3 ? 1e-3 : n }
          e.transform.scale = { x: by(start.scale.x, ratio.x), y: by(start.scale.y, ratio.y), z: by(start.scale.z, ratio.z) }
          continue
        }
        const next = localTransformUnder(world.multiply(delta), e.parent)
        // Only write what the tool changes, so the other values keep their exact numbers.
        e.transform.position = next.position
        if (tool === 'rotate') e.transform.rotation = next.rotation
      }
    }, drag.key)
  }

  private get drawing(): boolean { return this.visible && !document.hidden }
  private render(): void {
    if (!this.drawing && !this.playWorld?.net.online) return
    const world = this.playWorld ?? this.session?.world
    if (!world) return
    try {
      if (this.refreshNeeded) this.refresh()
      if (world === this.session?.world) {
        this.session.camera.update()
        this.session.helpers.update(this.session.camera.camera.globalPosition)
        this.tool?.update?.(this.session.view)
        this.sizeOutlines(this.session)
      }
      world.tick()
      if (++this.frame % 15 === 0) Object.assign(sceneState.stats, world.stats())
      this.failures = 0
    } catch (e) {
      // A broken frame must not end the loop, nor fill the console sixty times a second.
      if (this.failures++ === 0) reportError('Rendering', e)
      if (this.failures > 60 && this.playWorld) { this.failures = 0; this.onPlayFailure() }
    }
  }
  capture(maxSize: number): string | null {
    const world = this.playWorld ?? this.session?.world
    const { width, height } = this.canvas
    if (!world || !this.visible || document.hidden || !width || !height) return null
    // The drawing buffer is only readable until the browser presents it, so draw and copy in one go.
    this.render()
    const scale = Math.min(1, maxSize / Math.max(width, height))
    const copy = document.createElement('canvas')
    copy.width = Math.max(1, Math.round(width * scale)); copy.height = Math.max(1, Math.round(height * scale))
    const context = copy.getContext('2d')!
    context.fillStyle = '#000'
    context.fillRect(0, 0, copy.width, copy.height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(this.canvas, 0, 0, copy.width, copy.height)
    return copy.toDataURL('image/png').slice('data:image/png;base64,'.length)
  }
  /** Keeps outlines about two pixels wide at any distance and scale. */
  private sizeOutlines(s: EditSession): void {
    const camera = s.camera.camera
    const pixel = (2 * Math.tan(camera.fov / 2)) / Math.max(1, this.canvas.clientHeight)
    for (const m of s.outlined) {
      const { centerWorld, radiusWorld } = m.getBoundingInfo().boundingSphere
      const distance = Math.max(camera.minZ, Vector3.Distance(camera.globalPosition, centerWorld) - radiusWorld * 0.5)
      const scale = m.absoluteScaling
      m.outlineWidth = (distance * pixel * 2.5) / Math.max(1e-4, Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z))
    }
  }
  /** Set by the panel; stops play mode when every frame throws. */
  onPlayFailure: () => void = () => {}

  click(clientX: number, clientY: number, additive: boolean): void {
    if (this.takeUsedClick()) return
    const id = this.pick(clientX, clientY)
    if (!additive) return select(id ? [id] : [])
    if (!id) return
    select(sceneState.selection.includes(id) ? sceneState.selection.filter(x => x !== id) : [...sceneState.selection, id])
  }
}
