/** The street network being edited, and what the tool, the panel and MCP share about it. */
import { FURNITURE_TAG, generateFurniture } from './furniture'
import type { FurnitureDef } from '@studio/runtime/types'
import { computed, reactive, toRaw } from 'vue'
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { createEntity, defaultGrass, defaultLawn, defaultPebbles, defaultPhysics, defaultStreets, newId } from '@studio/runtime/defaults'
import { fillGrass } from './grassfill'
import { layStreets, measure, type StreetLayout } from '@studio/runtime/streets/layout'
import type { EntityDef, ScatterDef, StreetCurve, StreetsComponent, Vec3 } from '@studio/runtime/types'
import { edit, entity, sceneState, select, subtree, updateDerived, worldMatrix } from '@/stores/scene'
import { canBeGround } from '@/viewport/ground'
import { onViewportChanged, toolView } from '@/viewport/viewport'
import { GENERATED_TAG, generateBuildings } from './generate'
import { type GroundProbe, measureGround, STYLES, type StreetStyle } from './ops'

export const streetTool = reactive({
  mode: 'draw' as 'draw' | 'edit',
  curve: 'line' as StreetCurve,
  style: { ...STYLES[0]!.style } as Required<StreetStyle>,
  /** Metres above the ground at which new streets are drawn. */
  height: 0,
  node: null as string | null,
  segment: null as string | null,
  /** What the pointer is doing right now, for the hint line. */
  status: '',
})
export const BUILDINGS_GROUP = 'Street Buildings'

/** The network in use: the selected one, else the first of the scene. */
export const streetsEntity = computed<EntityDef | null>(() => {
  const chosen = sceneState.selection.map(id => entity(id)).find(e => e?.components.streets)
  return chosen ?? sceneState.doc?.entities.find(e => e.components.streets) ?? null
})
export const streetsOf = (id?: string): { id: string; def: StreetsComponent } | null => {
  const e = id ? entity(id) : streetsEntity.value
  return e?.components.streets ? { id: e.id, def: e.components.streets } : null
}
/** Layouts are asked for often, by every frame of the tool and by the panel, and only change with the data. */
let laid: { key: string; layout: StreetLayout } | null = null
export function layoutOf(def: StreetsComponent): StreetLayout {
  const key = JSON.stringify([def.nodes, def.segments, def.laneWidth, def.bridge])
  if (laid?.key !== key) laid = { key, layout: layStreets(JSON.parse(JSON.stringify(def)) as StreetsComponent) }
  return laid.layout
}

// ---------------------------------------------------------------- spaces
export const toLocal = (id: string, p: Vec3): Vec3 => { const v = Vector3.TransformCoordinates(new Vector3(p.x, p.y, p.z), Matrix.Invert(worldMatrix(id))); return { x: v.x, y: v.y, z: v.z } }
export const toWorld = (id: string, p: Vec3): Vec3 => { const v = Vector3.TransformCoordinates(new Vector3(p.x, p.y, p.z), worldMatrix(id)); return { x: v.x, y: v.y, z: v.z } }
/** The ground in the space of a network. Null while no scene is on screen; nothing is measured then. */
export function probeFor(id: string | null): GroundProbe | null {
  const view = toolView()
  if (!view) return null
  const m = id ? worldMatrix(id) : Matrix.Identity()
  if (m.isIdentity()) return view.groundAt
  const inverse = Matrix.Invert(m)
  return (x, z, y) => {
    const p = Vector3.TransformCoordinates(new Vector3(x, y ?? 0, z), m), h = view.groundAt(p.x, p.z, y === undefined ? undefined : p.y)
    return h === null ? null : Vector3.TransformCoordinates(new Vector3(p.x, h, p.z), inverse).y
  }
}

// ---------------------------------------------------------------- changes
/** Creates the entity that holds the streets, if there is none. Call it inside `edit`. */
function ensure(): { id: string; make: (() => void) | null } {
  const found = streetsOf()
  if (found) return { id: found.id, make: null }
  const id = newId(), def = createEntity({ id, name: 'Streets', static: true, components: { streets: defaultStreets(), physics: { ...defaultPhysics(), body: 'static' } } })
  return { id, make: () => { sceneState.doc!.entities.push(def) } }
}
/** Changes the network as one step that can be undone, and measures the ground below what is new. */
export function editStreets<T>(label: string, fn: (def: StreetsComponent, id: string) => T, options: { key?: string; id?: string; select?: boolean } = {}): T {
  if (!sceneState.doc) throw new Error('No scene is open')
  if (options.id && !streetsOf(options.id)) throw new Error('This object has no streets')
  const { id, make } = options.id ? { id: options.id, make: null } : ensure()
  let result!: T
  edit(label, [id], () => {
    make?.()
    // By way of the document: the lookup by id only knows new entities once this function is done.
    const e = sceneState.doc!.entities.find(x => x.id === id)!, def = JSON.parse(JSON.stringify(toRaw(e.components.streets!))) as StreetsComponent
    result = fn(def, id)
    const probe = probeFor(id)
    if (probe) measureGround(def, probe, new Set())
    e.components.streets = def
  }, options.key)
  if (options.select !== false && !sceneState.selection.includes(id)) select([id])
  forgetGone()
  return result
}
/** Drops a selection that no longer exists, for example after an undo. */
export function forgetGone(): void {
  const def = streetsOf()?.def
  if (streetTool.node && !def?.nodes.some(n => n.id === streetTool.node)) streetTool.node = null
  if (streetTool.segment && !def?.segments.some(s => s.id === streetTool.segment)) streetTool.segment = null
}

/** The ground below streets follows the terrain without being a change of its own. */
export function remeasure(ids: Iterable<string>): void {
  const all = new Set(ids)
  for (const e of sceneState.doc?.entities ?? []) {
    if (!e.components.streets) continue
    const probe = probeFor(e.id)
    if (!probe) return
    // Measured heights stay right while only the network itself changes: every edit measures what it touches.
    const others = [...all].some(id => id !== e.id && (!entity(id) || canBeGround(entity(id)!)))
    updateDerived(e.id, x => measureGround(x.components.streets!, probe, others ? undefined : new Set()))
  }
}
let timer: ReturnType<typeof setTimeout> | undefined
const waiting = new Set<string>()
export function watchGround(): () => void {
  const off = onViewportChanged(ids => {
    if (!sceneState.doc?.entities.some(e => e.components.streets)) return
    for (const id of ids) waiting.add(id)
    clearTimeout(timer)
    timer = setTimeout(() => { const now = [...waiting]; waiting.clear(); if (sceneState.playState === 'stopped') remeasure(now); forgetGone() }, 150)
  })
  return () => { clearTimeout(timer); off() }
}

// ---------------------------------------------------------------- buildings
const buildingsOf = (group: string): EntityDef[] => (sceneState.doc?.entities ?? []).filter(e => e.parent === group && e.tags?.includes(GENERATED_TAG))
export const buildingsGroup = (): EntityDef | null => sceneState.doc?.entities.find(e => e.name === BUILDINGS_GROUP && !e.components.streets && !e.components.mesh) ?? null
export const GRASS_TAG = 'generated-grass'
export const FURNITURE_GROUP = 'Street Furniture'
export const furnitureGroup = (): EntityDef | null => sceneState.doc?.entities.find(e => e.name === FURNITURE_GROUP && !e.components.streets && !e.components.mesh) ?? null
export const furnitureIn = (group: string): EntityDef[] => (sceneState.doc?.entities ?? []).filter(e => e.parent === group && e.tags?.includes(FURNITURE_TAG))
/** Replaces all generated street furniture in one step. Returns how many things there are now. */
export function placeFurniture(settings: Partial<FurnitureDef> = {}): number {
  const found = streetsOf(), doc = sceneState.doc
  if (!found || !doc) throw new Error('There are no streets yet')
  const known = furnitureGroup(), group = known?.id ?? newId(), old = known ? furnitureIn(known.id).map(e => e.id) : [], gone = new Set(subtree(old))
  const def = JSON.parse(JSON.stringify(toRaw(found.def))) as StreetsComponent
  def.buildings.furniture = { ...def.buildings.furniture, ...settings }
  const made = generateFurniture(def, worldMatrix(found.id)), into = known ? Matrix.Invert(worldMatrix(known.id)) : null
  for (const e of made) {
    e.parent = group
    if (into && !into.isIdentity()) { const p = Vector3.TransformCoordinates(new Vector3(e.transform.position.x, e.transform.position.y, e.transform.position.z), into); e.transform.position = { x: p.x, y: p.y, z: p.z } }
  }
  edit('Generate street furniture', [group, found.id, ...gone, ...made.map(e => e.id)], () => {
    doc.entities = doc.entities.filter(e => !gone.has(e.id))
    if (!known) doc.entities.push(createEntity({ id: group, name: FURNITURE_GROUP, static: true }))
    doc.entities.push(...made)
    doc.entities.find(e => e.id === found.id)!.components.streets!.buildings.furniture = def.buildings.furniture
  })
  return made.length
}
export function clearFurniture(): number {
  const group = furnitureGroup(), doc = sceneState.doc
  if (!group || !doc) return 0
  const made = furnitureIn(group.id).map(e => e.id), gone = new Set(subtree(made))
  if (doc.entities.every(e => e.parent !== group.id || gone.has(e.id))) gone.add(group.id)
  edit('Remove street furniture', [...gone], () => { doc.entities = doc.entities.filter(e => !gone.has(e.id)) })
  return made.length
}
export const scatterOf = (b: StreetsComponent['buildings']) => ({ lawn: { ...defaultLawn(), ...b.lawn }, pebbles: { ...defaultPebbles(), ...b.pebbles } })
const grassEntity = (): EntityDef | null => sceneState.doc?.entities.find(e => e.tags?.includes(GRASS_TAG)) ?? null
/** Replaces the generated buildings, all or those along some streets, in one step. Returns how many there are now. */
export function placeBuildings(options: { segments?: string[]; settings?: Partial<StreetsComponent['buildings']> } = {}): number {
  const found = streetsOf(), doc = sceneState.doc
  if (!found || !doc) throw new Error('There are no streets yet')
  const known = buildingsGroup(), group = known?.id ?? newId(), only = options.segments ? new Set(options.segments) : undefined
  const def = JSON.parse(JSON.stringify(toRaw(found.def))) as StreetsComponent
  Object.assign(def.buildings, options.settings)
  const layout = layoutOf(def), inverse = Matrix.Invert(worldMatrix(found.id))
  /** Generated buildings in front of the chosen streets. */
  const old = known ? buildingsOf(known.id).filter(e => {
    if (!only) return true
    const m = worldMatrix(e.id), p = Vector3.TransformCoordinates(m.getTranslation(), inverse)
    let best = '', least = Infinity
    for (const l of layout.segments.values()) { const d = l.path.nearest(p.x, p.z).distance; if (d < least) { least = d; best = l.segment.id } }
    return only.has(best)
  }) : []
  const gone = new Set(old.map(e => e.id)), stays = doc.entities.filter(e => e.components.mesh?.kind === 'building' && !gone.has(e.id))
  const taken = stays.map(e => { const m = worldMatrix(e.id), p = m.getTranslation(), f = Vector3.TransformNormal(Vector3.Forward(), m), b = e.components.mesh as { width: number; depth: number }; return { x: p.x, z: p.z, yaw: Math.atan2(f.x, f.z), width: b.width, depth: b.depth } })
  const probe = probeFor(null), made = generateBuildings(def, { only, matrix: worldMatrix(found.id), probe: probe ?? undefined, taken })
  const into = known ? Matrix.Invert(worldMatrix(known.id)) : null
  // Where the new ones stand, taken while their places are still in the world.
  const built = made.map(e => { const b = e.components.mesh as { width: number; depth: number }; return { x: e.transform.position.x, z: e.transform.position.z, yaw: (e.transform.rotation.y * Math.PI) / 180, width: b.width, depth: b.depth } })
  for (const e of made) {
    e.parent = group
    if (into && !into.isIdentity()) { const p = Vector3.TransformCoordinates(new Vector3(e.transform.position.x, e.transform.position.y, e.transform.position.z), into); e.transform.position = { x: p.x, y: p.y, z: p.z } }
  }
  // The grass goes up to every building that will stand, so it is sown anew each time. Its settings stay.
  const sown = scatterOf(def.buildings), sowing = def.buildings.grass !== false, lawn = grassEntity(), lawnId = lawn?.id ?? newId()
  const areas = sowing ? fillGrass(def, worldMatrix(found.id), [...taken, ...built]) : []
  edit('Generate buildings', [group, found.id, lawnId, ...subtree([...gone]), ...made.map(e => e.id)], () => {
    const all = new Set(subtree([...gone]))
    doc.entities = doc.entities.filter(e => !all.has(e.id))
    if (!known) doc.entities.push(createEntity({ id: group, name: BUILDINGS_GROUP, static: true }))
    doc.entities.push(...made)
    const old = doc.entities.find(e => e.id === lawnId)
    if (areas.length) {
      if (old) old.components.grass = { ...old.components.grass!, ...sown, areas }
      else doc.entities.push(createEntity({ id: lawnId, name: 'Street Grass', static: true, tags: [GRASS_TAG], components: { grass: { ...defaultGrass(), ...sown, areas } } }))
    } else if (old) doc.entities = doc.entities.filter(e => e.id !== lawnId)
    if (options.settings) Object.assign(doc.entities.find(e => e.id === found.id)!.components.streets!.buildings, options.settings)
  })
  return made.length
}
/** Changes what is sown, here and on the grass that is already there, without generating anew. */
export function setScatter(kind: 'lawn' | 'pebbles', values: Partial<ScatterDef>): void {
  const found = streetsOf()
  if (!found) return
  const lawn = grassEntity()
  edit(kind === 'lawn' ? 'Change grass' : 'Change pebbles', [found.id, ...(lawn ? [lawn.id] : [])], () => {
    const buildings = sceneState.doc!.entities.find(e => e.id === found.id)!.components.streets!.buildings
    buildings[kind] = { ...scatterOf(buildings)[kind], ...values }
    const grass = grassEntity()?.components.grass
    if (grass) grass[kind] = { ...buildings[kind]! }
  }, `streets.scatter:${kind}:${Object.keys(values).join()}`)
}
export function clearBuildings(): number {
  const group = buildingsGroup(), doc = sceneState.doc
  if (!group || !doc) return 0
  const made = buildingsOf(group.id).map(e => e.id), gone = new Set(subtree(made))
  if (doc.entities.every(e => e.parent !== group.id || gone.has(e.id))) gone.add(group.id)
  const lawn = grassEntity()
  if (lawn) gone.add(lawn.id)
  edit('Remove generated buildings', [...gone], () => { doc.entities = doc.entities.filter(e => !gone.has(e.id)) })
  return made.length
}

/** Numbers about one street for the panel and MCP. */
export const facts = (def: StreetsComponent, id: string) => { const m = measure(layoutOf(def), id), r = (v: number) => Math.round(v * 10) / 10; return { length: r(m.length), lowest: r(m.minGap), highest: r(m.maxGap), bridge: r(m.bridge), grade: r(m.grade) } }
