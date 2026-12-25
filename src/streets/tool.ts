/** Draws and edits streets with the mouse. Registered as a viewport tool, so it is also an example of one. */
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder'
import { CreateLineSystem } from '@babylonjs/core/Meshes/Builders/linesBuilder'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color'
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { layStreets, sectionOf } from '@studio/runtime/streets/layout'
import { type Flat, handlesOf } from '@studio/runtime/streets/path'
import type { StreetCurve, StreetsComponent, StreetSegment, Vec3 } from '@studio/runtime/types'
import { sceneState, select, worldMatrix } from '@/stores/scene'
import { reportError } from '@/stores/ui'
import type { ToolView, ViewportPointer, ViewportTool } from '@/viewport/tools'
import { addNode, addSegment, alignOpposite, armsOf, connect, connectionAt, CURVES, followGround, joinCrossings, LIFT, mergeNodes, moveNode, nodeOf, removeNode, removeSegments, segmentOf, setCurve, setHandle, splitSegment } from './ops'
import { editStreets, layoutOf, probeFor, streetsOf, streetTool as state, toLocal } from './state'

const BLUE = '#38bdf8', WHITE = '#f5f5f5', ORANGE = '#ff9f1c', GREEN = '#4ade80', PALE = '#94a3b8'
/** Pixels around a handle that still grab it. */
const GRAB = 13
type Grip = { kind: 'node'; id: string } | { kind: 'handle'; id: string; index: number }
interface Drag { grip: Grip; key: string; start: Vec3; y: number; /** Height above the ground when it began. */ gap: number; moved: boolean }
/** The street being drawn: where the next piece starts, and the direction it comes from. */
interface Pen { node: string; heading: Flat | null }
type Line = { points: Vec3[]; color: string; alpha?: number }

const newKey = (): string => `gesture:${Date.now()}:${Math.random()}`
const meters = (n: number): string => `${n.toFixed(1)} m`

class StreetTool implements ViewportTool {
  readonly id = 'streets'
  readonly title = 'Streets'
  readonly icon = 'fa-solid fa-road'
  readonly key = 'T'
  private view: ToolView | null = null
  private pen: Pen | null = null
  /** The piece placed by the press that is still held: moving the mouse bends it. */
  private bending: { segment: string; key: string; at: Vec3; from: Flat } | null = null
  private drag: Drag | null = null
  private hover: Vec3 | null = null
  private over: Grip | null = null
  private drawn = ''
  private meshes: Mesh[] = []
  private dots: { mesh: Mesh; at: Vec3; size: number }[] = []
  private readonly materials = new Map<string, StandardMaterial>()

  hint(): string {
    if (state.status) return state.status
    return state.mode === 'draw'
      ? 'Click: place points · Press and drag: bend · 1/2/3: straight, curve, bezier · Page Up/Down: height · Esc or right click: finish · Tab: edit'
      : 'Drag points and handles · Shift+drag: height · Double click: add a point · 1/2/3: kind of curve · Delete · Tab: draw'
  }
  cursor(): string { return this.drag || this.over ? 'grab' : state.mode === 'draw' ? 'crosshair' : '' }
  activate(view: ToolView): void { this.view = view; this.drawn = '' }
  deactivate(): void { this.finish(); this.drag = this.bending = this.over = null; this.hover = null; this.erase(); this.erase(); for (const m of this.materials.values()) m.dispose(); this.materials.clear(); this.view = null; state.status = '' }

  // ------------------------------------------------------------ places
  private get id0(): string | null { return streetsOf()?.id ?? null }
  private local(p: Vec3): Vec3 { return this.id0 ? toLocal(this.id0, p) : p }
  private matrix(): Matrix { return this.id0 ? worldMatrix(this.id0) : Matrix.Identity() }
  /** Where a click would put a point: on the ground plus the chosen height, or on what is already there. */
  private target(p: ViewportPointer): { at: Vec3; joins: 'node' | 'segment' | null } | null {
    const def = streetsOf()?.def, plane = this.pen && def ? nodeOf(def, this.pen.node) : null
    let at = p.ground
    if (state.height && at) {
      // The pointer is on the level at which the street will be, so that a bridge goes where one points.
      const level = p.atHeight(at.y + state.height)
      if (level) at = { ...level, y: (this.view?.groundAt(level.x, level.z) ?? at.y) + state.height }
    }
    if (!at) return null
    at = { x: at.x, y: at.y + LIFT, z: at.z }
    if (sceneState.snap.enabled && !p.alt) { const m = sceneState.snap.move || 1; at.x = Math.round(at.x / m) * m; at.z = Math.round(at.z / m) * m }
    if (!def || p.alt) return { at, joins: null }
    // What the eye sees below the pointer counts, whatever its height.
    const l = this.local(at), reach = Math.max(3, this.view!.pixelSize(at) * 14), node = this.nodeAt(p)
    if (node && node !== plane?.id) return { at: this.world(nodeOf(def, node)!.position), joins: 'node' }
    const c = connectionAt(def, l, reach, new Set(plane ? [plane.id] : []), layoutOf(def))
    if (!c) return { at, joins: null }
    if ('node' in c) return { at: this.world(nodeOf(def, c.node)!.position), joins: 'node' }
    const lay = layoutOf(def).segments.get(c.segment)!, q = lay.path.at(c.s)
    return { at: this.world({ x: q.x, y: c.y, z: q.z }), joins: 'segment' }
  }
  private world(p: Vec3): Vec3 { const v = Vector3.TransformCoordinates(new Vector3(p.x, p.y, p.z), this.matrix()); return { x: v.x, y: v.y, z: v.z } }
  private near(p: ViewportPointer, at: Vec3): number { const q = this.view?.project(this.world(at)); return q ? Math.hypot(q.x - p.x, q.y - p.y) : Infinity }
  private nodeAt(p: ViewportPointer): string | null {
    let best: string | null = null, least = GRAB
    for (const n of streetsOf()?.def.nodes ?? []) { const d = this.near(p, n.position); if (d < least) { least = d; best = n.id } }
    return best
  }
  private handles(def: StreetsComponent, s: StreetSegment): Vec3[] {
    const a = nodeOf(def, s.from)!.position, b = nodeOf(def, s.to)!.position, h = handlesOf(s, a, b)
    return h.map((q, i) => ({ x: q.x, z: q.z, y: h.length === 1 ? (a.y + b.y) / 2 : i ? b.y : a.y }))
  }
  private gripAt(p: ViewportPointer): Grip | null {
    const def = streetsOf()?.def
    if (!def) return null
    const s = state.segment ? segmentOf(def, state.segment) : undefined
    if (s) { const i = this.handles(def, s).findIndex(h => this.near(p, h) < GRAB); if (i >= 0) return { kind: 'handle', id: s.id, index: i } }
    const id = this.nodeAt(p)
    return id ? { kind: 'node', id } : null
  }
  /** The street below the pointer, where its surface is. */
  private segmentAt(p: ViewportPointer): { id: string; s: number } | null {
    const found = streetsOf()
    if (!found) return null
    let best: { id: string; s: number } | null = null, least = Infinity
    for (const l of layoutOf(found.def).segments.values()) {
      const heights = [nodeOf(found.def, l.segment.from)!, nodeOf(found.def, l.segment.to)!].map(n => this.world(n.position).y)
      // The surface may slope, so the height is found in a few steps.
      let y = (heights[0]! + heights[1]!) / 2, s = 0, distance = Infinity, at: Vec3 | null = null
      for (let i = 0; i < 5; i++) { at = p.atHeight(y); if (!at) break; const q = this.local(at), n = l.path.nearest(q.x, q.z); s = n.s; distance = n.distance; y = this.world({ x: q.x, y: l.sweep.at(s - l.cut[0]).y, z: q.z }).y }
      if (!at || distance > Math.max(l.section.right, -l.section.left) + l.section.walk) continue
      const d = Math.hypot(at.x - p.ray.origin.x, at.y - p.ray.origin.y, at.z - p.ray.origin.z)
      if (d < least) { least = d; best = { id: l.segment.id, s } }
    }
    return best
  }

  // ------------------------------------------------------------ mouse
  pointerDown(p: ViewportPointer): boolean {
    if (p.button !== 0) return false
    return this.guard(() => (state.mode === 'draw' ? this.place(p) : this.grab(p))) ?? true
  }
  pointerMove(p: ViewportPointer, pressed: boolean): void {
    this.guard(() => {
      if (this.drag) this.pull(p)
      else if (this.bending && pressed) this.bend(p)
      else if (state.mode === 'draw') { const t = this.target(p); this.hover = t?.at ?? null; this.describe(t) }
      else { this.over = this.gripAt(p); state.status = '' }
      this.drawn = ''
    })
  }
  pointerUp(): void {
    this.guard(() => {
      this.bending = null
      const { drag } = this
      this.drag = null
      if (drag?.moved && drag.grip.kind === 'node') this.drop(drag.grip.id, drag.key)
      state.status = ''
    })
  }
  click(p: ViewportPointer): boolean {
    if (p.button === 2) { this.finish(); return true }
    return state.mode === 'draw'
  }
  doubleClick(p: ViewportPointer): boolean {
    if (state.mode === 'draw') { this.finish(); return true }
    const hit = this.gripAt(p) ? null : this.segmentAt(p)
    if (!hit) return false
    this.guard(() => { state.node = editStreets('Add point to street', def => splitSegment(def, hit.id, hit.s, layStreets(def).segments.get(hit.id)!.sweep.at(hit.s - layStreets(def).segments.get(hit.id)!.cut[0]).y)); state.segment = null })
    return true
  }
  keyDown(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey) { if (e.key.toLowerCase() === 'z') this.pen = null; return false }
    const kind = CURVES.find(c => c.key === e.key)
    if (kind) { this.chooseCurve(kind.id); return true }
    switch (e.key) {
      case 'Tab': this.finish(); state.mode = state.mode === 'draw' ? 'edit' : 'draw'; return true
      case 'Escape': case 'Enter':
        if (this.pen) { this.finish(); return true }
        if (state.node || state.segment) { state.node = state.segment = null; this.drawn = ''; return true }
        return false
      case 'PageUp': this.raise(e.shiftKey ? 0.25 : 1); return true
      case 'PageDown': this.raise(e.shiftKey ? -0.25 : -1); return true
      case 'Delete': case 'Backspace': return this.guard(() => this.remove()) ?? true
    }
    return false
  }
  chooseCurve(curve: StreetCurve): void {
    state.curve = curve
    const { segment } = state
    if (state.mode === 'edit' && segment) this.guard(() => editStreets('Change kind of curve', def => setCurve(def, segment, curve)))
    this.drawn = ''
  }
  /** Lifts what is selected; while drawing, what comes next. */
  raise(by: number): void {
    const { node, segment } = state
    if (state.mode === 'draw' || (!node && !segment)) { state.height = Math.max(-50, Math.min(200, Math.round((state.height + by) * 100) / 100)); return }
    this.guard(() => editStreets('Change height of street', def => {
      const s = segment ? segmentOf(def, segment) : undefined
      for (const id of node ? [node] : s ? [s.from, s.to] : []) { const n = nodeOf(def, id)!; moveNode(def, id, { ...n.position, y: n.position.y + by }) }
    }, { key: `street.height:${node ?? segment}` }))
    this.drawn = ''
  }
  remove(): boolean {
    const { node, segment } = state
    if (!node && !segment) return false
    editStreets('Delete street', def => { if (node) removeNode(def, node); else removeSegments(def, [segment!]) })
    state.node = state.segment = null
    this.drawn = ''
    return true
  }
  finish(): void {
    const pen = this.pen
    this.pen = null; this.bending = null; this.drawn = ''
    // A single point is no street.
    const found = pen && streetsOf()
    if (found && nodeOf(found.def, pen.node) && !armsOf(found.def, pen.node).length) editStreets('Draw street', def => { def.nodes = def.nodes.filter(n => n.id !== pen.node) }, { key: this.penKey })
  }
  private penKey = ''

  // ------------------------------------------------------------ drawing
  private place(p: ViewportPointer): boolean {
    const t = this.target(p)
    if (!t) return true
    const { at, joins } = t, pen = this.pen && nodeOf(streetsOf()?.def ?? ({ nodes: [] } as unknown as StreetsComponent), this.pen.node) ? this.pen : null
    if (!pen) {
      // The first point belongs to the same step as the first piece.
      this.penKey = newKey()
      const node = editStreets('Draw street', (def, id) => { const l = toLocalSafe(id, at); return joins ? connect(def, l, 6) : addNode(def, l) }, { key: this.penKey })
      this.pen = { node, heading: this.headingFrom(node) }
      return true
    }
    const key = armsOf(streetsOf()!.def, pen.node).length ? newKey() : this.penKey
    let segment: string | null = null, end = ''
    editStreets('Draw street', (def, id) => {
      const l = toLocalSafe(id, at)
      end = joins ? connect(def, l, 6) : addNode(def, l)
      segment = addSegment(def, pen.node, end, state.curve, state.style, this.naturalHandles(nodeOf(def, pen.node)!.position, nodeOf(def, end)!.position, pen.heading))
      if (segment && end !== pen.node) {
        const known = new Set(def.segments.map(s => s.id)), probe = state.height ? null : probeFor(streetsOf(id) ? id : null)
        joinCrossings(def, [segment])
        if (probe) followGround(def, [segment, ...def.segments.filter(s => !known.has(s.id)).map(s => s.id)], probe)
      }
    }, { key })
    const def = streetsOf()!.def, last = def.segments.find(s => s.to === end && !joins) ?? null
    this.pen = joins || !segment ? null : { node: end, heading: this.headingFrom(end) }
    if (last && state.curve !== 'line' && this.pen) this.bending = { segment: last.id, key, at, from: { x: at.x, z: at.z } }
    this.hover = null
    return true
  }
  /** Direction in which a street that ends here would run on. */
  private headingFrom(node: string): Flat | null {
    const def = streetsOf()?.def, arms = def ? armsOf(def, node) : []
    if (!def || arms.length !== 1) return null
    const l = layoutOf(def).segments.get(arms[0]!.id)
    if (!l) return null
    const out = arms[0]!.to === node, q = l.path.at(out ? l.path.length : 0)
    return out ? { x: q.tx, z: q.tz } : { x: -q.tx, z: -q.tz }
  }
  /** Bends that lead on from where the street came from. */
  private naturalHandles(a: Flat, b: Flat, heading: Flat | null): Flat[] | undefined {
    const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz)
    if (state.curve === 'line' || d < 0.1) return undefined
    const along = heading ? dx * heading.x + dz * heading.z : 0
    if (state.curve === 'curve') {
      if (!heading || along < d * 0.15) return [{ x: a.x + dx / 2, z: a.z + dz / 2 }]
      const k = (d * d) / (2 * along)
      return [{ x: a.x + heading.x * k, z: a.z + heading.z * k }]
    }
    const h = heading ?? { x: dx / d, z: dz / d }
    return [{ x: a.x + (h.x * d) / 3, z: a.z + (h.z * d) / 3 }, { x: b.x - dx / 3, z: b.z - dz / 3 }]
  }
  private bend(p: ViewportPointer): void {
    const { bending } = this, at = bending && p.atHeight(bending.at.y)
    if (!bending || !at || Math.hypot(at.x - bending.from.x, at.z - bending.from.z) < this.view!.pixelSize(at) * 5) return
    editStreets('Draw street', (def, id) => {
      const s = segmentOf(def, bending.segment)
      if (!s) return
      const q = toLocal(id, at), end = nodeOf(def, s.to)!.position
      // A curve bends towards the mouse; a bezier is pulled out of its end, as in drawing programs.
      setHandle(def, s.id, s.curve === 'curve' ? 0 : 1, s.curve === 'curve' ? q : { x: 2 * end.x - q.x, z: 2 * end.z - q.z })
    }, { key: bending.key })
    if (this.pen) this.pen.heading = this.headingFrom(this.pen.node)
  }
  private describe(t: ReturnType<StreetTool['target']>): void {
    const def = streetsOf()?.def, from = this.pen && def ? nodeOf(def, this.pen.node) : null
    if (!t) { state.status = ''; return }
    const ground = this.view?.groundAt(t.at.x, t.at.z, t.at.y) ?? null, gap = ground === null ? null : t.at.y - ground - LIFT, bits: string[] = []
    if (from) { const a = this.world(from.position), d = Math.hypot(t.at.x - a.x, t.at.z - a.z); bits.push(meters(d)); if (d > 1 && Math.abs(t.at.y - a.y) > 0.05) bits.push(`${(((t.at.y - a.y) / d) * 100).toFixed(1)} % grade`) }
    if (gap !== null && Math.abs(gap) > 0.05) bits.push(`${meters(gap)} above ground${gap > (def?.bridge.clearance ?? 2.5) ? ' (bridge)' : ''}`)
    if (t.joins) bits.push(t.joins === 'node' ? 'connects' : 'makes a junction')
    state.status = this.pen || bits.length ? `${bits.join(' · ')}${bits.length ? ' · ' : ''}${this.pen ? 'Click: next point · Esc: finish' : 'Click: start here'}` : ''
  }

  // ------------------------------------------------------------ editing
  private grab(p: ViewportPointer): boolean {
    const grip = this.gripAt(p), found = streetsOf()
    if (!grip || !found) {
      const hit = this.segmentAt(p)
      if (!hit) { state.node = state.segment = null; this.drawn = ''; return false }
      state.segment = hit.id; state.node = null; this.drawn = ''
      if (found) select([found.id])
      return true
    }
    const at = grip.kind === 'node' ? nodeOf(found.def, grip.id)!.position : this.handles(found.def, segmentOf(found.def, grip.id)!)[grip.index]!, world = this.world(at)
    if (grip.kind === 'node') { state.node = grip.id; state.segment = null }
    const ground = this.view?.groundAt(world.x, world.z, world.y) ?? null
    this.drag = { grip, key: newKey(), start: { x: p.x, y: p.y, z: 0 }, y: world.y, gap: ground === null ? NaN : world.y - ground, moved: false }
    this.drawn = ''
    return true
  }
  private pull(p: ViewportPointer): void {
    const drag = this.drag!, { grip } = drag, found = streetsOf()
    if (!found || (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < 3)) return
    drag.moved = true
    if (grip.kind === 'handle') {
      const at = p.atHeight(drag.y)
      if (at) editStreets('Bend street', (def, id) => { setHandle(def, grip.id, grip.index, toLocal(id, at)); if (!p.alt) alignOpposite(def, grip.id, grip.index) }, { key: drag.key })
      return
    }
    const now = this.world(nodeOf(found.def, grip.id)!.position)
    let to: Vec3 | null
    if (p.shift) {
      const by = (drag.start.y - p.y) * this.view!.pixelSize(now)
      to = { ...now, y: drag.y + by }
      const ground = this.view!.groundAt(now.x, now.z, to.y)
      // Settles on the ground when it comes close.
      if (ground !== null && Math.abs(to.y - ground - LIFT) < 0.3) to.y = ground + LIFT
    } else {
      to = p.atHeight(drag.y)
      if (to && sceneState.snap.enabled && !p.alt) { const m = sceneState.snap.move || 1; to.x = Math.round(to.x / m) * m; to.z = Math.round(to.z / m) * m }
      // Keeps its height above the ground, not above zero.
      const ground = to && !Number.isNaN(drag.gap) ? this.view!.groundAt(to.x, to.z) : null
      if (to && ground !== null) to.y = ground + drag.gap
    }
    if (!to) return
    const at = to
    editStreets('Move street point', (def, id) => moveNode(def, grip.id, toLocal(id, at)), { key: drag.key })
    const ground = this.view!.groundAt(at.x, at.z, at.y)
    state.status = ground === null ? '' : `${meters(at.y - ground - LIFT)} above ground${at.y - ground > found.def.bridge.clearance ? ' · bridge' : ''}`
  }
  /** Let go on another point or street, it connects; streets it now crosses become junctions. */
  private drop(id: string, key: string): void {
    editStreets('Move street point', def => {
      const n = nodeOf(def, id)!, arms = armsOf(def, id), c = connectionAt(def, n.position, 5, new Set([id, ...arms.map(s => s.id)]))
      let node = id
      if (c && !('node' in c && arms.some(s => s.from === c.node || s.to === c.node))) { node = 'node' in c ? c.node : splitSegment(def, c.segment, c.s, c.y); mergeNodes(def, id, node) }
      joinCrossings(def, armsOf(def, node).map(s => s.id))
      state.node = node
    }, { key })
  }
  private guard<T>(fn: () => T): T | undefined {
    try { return fn() } catch (e) { this.pen = null; this.drag = this.bending = null; reportError('Streets', e); return undefined }
  }

  // ------------------------------------------------------------ what one sees
  update(view: ToolView): void {
    const def = streetsOf()?.def, key = JSON.stringify([state.mode, state.node, state.segment, this.hover, this.over, this.pen, def && [def.nodes, def.segments, def.laneWidth], this.id0 && this.matrix().asArray(), state.curve, state.style])
    if (key !== this.drawn) { this.drawn = key; this.erase(); this.draw(view, def ?? null) }
    for (const d of this.dots) d.mesh.scaling.setAll(view.pixelSize(d.at) * d.size)
  }
  /** The set before is kept, hidden, until the new one has been drawn: with its last mesh a shader goes, and would be compiled again for every move of the mouse. */
  private before: Mesh[] = []
  private erase(): void { for (const m of this.before) m.dispose(); for (const m of this.meshes) m.setEnabled(false); this.before = this.meshes; this.meshes = []; this.dots = [] }
  private dot(view: ToolView, at: Vec3, color: string, size: number): void {
    const mesh = CreateDisc('__street', { radius: 1, tessellation: 20 }, view.overlay)
    let m = this.materials.get(color)
    if (!m) { m = new StandardMaterial('__street', view.overlay); m.disableLighting = true; m.emissiveColor = Color3.FromHexString(color); m.backFaceCulling = false; this.materials.set(color, m) }
    mesh.material = m
    mesh.billboardMode = Mesh.BILLBOARDMODE_ALL
    mesh.isPickable = false
    mesh.position.set(at.x, at.y, at.z)
    this.meshes.push(mesh); this.dots.push({ mesh, at, size })
  }
  private lines(view: ToolView, list: Line[]): void {
    if (!list.length) return
    const c = (l: Line) => { const k = Color3.FromHexString(l.color); return l.points.map(() => new Color4(k.r, k.g, k.b, l.alpha ?? 1)) }
    const mesh = CreateLineSystem('__street', { lines: list.map(l => l.points.map(p => new Vector3(p.x, p.y, p.z))), colors: list.map(c), useVertexAlpha: true }, view.overlay)
    mesh.isPickable = false
    this.meshes.push(mesh)
  }
  private draw(view: ToolView, def: StreetsComponent | null): void {
    const lines: Line[] = []
    if (def) {
      for (const l of layoutOf(def).segments.values()) {
        const chosen = l.segment.id === state.segment, n = Math.max(1, Math.ceil(l.sweep.length / 4)), side = (x: number) => Array.from({ length: n + 1 }, (_, i) => { const f = l.sweep.at((l.sweep.length * i) / n); return this.world({ x: f.x + f.rx * x, y: f.y + 0.2, z: f.z + f.rz * x }) })
        lines.push({ points: side(0), color: chosen ? ORANGE : BLUE, alpha: chosen ? 1 : 0.7 })
        if (chosen) for (const x of [l.section.left - l.section.walk, l.section.right + l.section.walk]) lines.push({ points: side(x), color: ORANGE })
      }
      const s = state.mode === 'edit' && state.segment ? segmentOf(def, state.segment) : undefined
      if (s) this.handles(def, s).forEach((h, i, all) => {
        const p = this.world(h), ends = all.length === 1 ? [s.from, s.to] : [i ? s.to : s.from]
        for (const id of ends) lines.push({ points: [this.world(nodeOf(def, id)!.position), p], color: PALE })
        this.dot(view, p, this.over?.kind === 'handle' && this.over.index === i ? WHITE : GREEN, 6)
      })
      for (const n of def.nodes) {
        const p = this.world(n.position), chosen = n.id === state.node || n.id === this.pen?.node, ground = n.ground === undefined ? null : this.world({ ...n.position, y: n.ground }).y
        if (ground !== null && p.y - ground > 1) lines.push({ points: [p, { ...p, y: ground }], color: PALE, alpha: 0.8 })
        this.dot(view, p, chosen ? ORANGE : this.over?.kind === 'node' && this.over.id === n.id ? WHITE : BLUE, chosen ? 7 : 5)
      }
    }
    if (state.mode === 'draw' && this.hover) {
      this.dot(view, this.hover, GREEN, 6)
      const from = this.pen && def ? nodeOf(def, this.pen.node)?.position : null
      if (from && def) {
        const to = this.local(this.hover), h = this.naturalHandles(from, to, this.pen!.heading), ghost: StreetsComponent = { ...def, nodes: [{ id: 'a', position: from }, { id: 'b', position: to }], segments: [{ id: 's', from: 'a', to: 'b', curve: state.curve, ...(h ? { handles: h } : {}), ...state.style }] }
        const l = layStreets(ghost).segments.get('s'), c = sectionOf(ghost.segments[0]!, def.laneWidth)
        if (l) {
          const n = Math.max(1, Math.ceil(l.sweep.length / 3)), row = (x: number) => Array.from({ length: n + 1 }, (_, i) => { const f = l.sweep.at((l.sweep.length * i) / n); return this.world({ x: f.x + f.rx * x, y: f.y + 0.1, z: f.z + f.rz * x }) })
          for (const x of [c.left - c.walk, 0, c.right + c.walk]) lines.push({ points: row(x), color: GREEN })
        }
      }
      const ground = view.groundAt(this.hover.x, this.hover.z, this.hover.y)
      if (ground !== null && this.hover.y - ground > 0.5) lines.push({ points: [this.hover, { ...this.hover, y: ground }], color: GREEN })
    }
    this.lines(view, lines)
  }
}
/** Inside `editStreets` the entity may be so new that it is not known by its id yet; then it stands at the origin. */
const toLocalSafe = (id: string, p: Vec3): Vec3 => (streetsOf(id) ? toLocal(id, p) : p)
export const streetsTool = new StreetTool()
