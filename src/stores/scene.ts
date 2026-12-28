/** The open scene document: selection, undo history, saving and play state. Entities change only through `edit`. */
import { computed, reactive, toRaw } from 'vue'
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { completeEntity, completeEnvironment, createEntity, defaultCamera, defaultEnvironment, defaultLight, defaultMaterial, newId } from '@studio/runtime/defaults'
import type { EntityDef, EnvironmentDef, PrefabDoc, SceneDoc, Transform, Vec3 } from '@studio/runtime/types'
import { backend, type BackendError } from '@/lib/backend'
import { catchUp, onFilesChanged, project } from '@/stores/project'
import { confirmDialog, log, promptDialog, reportError, toast } from '@/stores/ui'

export type PlayState = 'stopped' | 'starting' | 'playing' | 'paused'
export type TransformTool = 'select' | 'move' | 'rotate' | 'scale'
/** One of the editor's own, or the id of a tool registered in viewport/tools.ts. */
export type Tool = TransformTool | (string & {})
export interface SceneStats { fps: number; drawCalls: number; meshes: number; triangles: number }
/** Implemented by the viewport. Calls arrive in order; parents are always applied before their children. */
export interface SceneSync {
  loadDoc(doc: SceneDoc): void | Promise<void>
  applyEntity(def: EntityDef): void | Promise<void>
  removeEntity(id: string): void | Promise<void>
  setEnvironment(env: EnvironmentDef): void | Promise<void>
  play(doc: SceneDoc): Promise<void>
  pause(paused: boolean): void
  stop(): void
}

export const sceneState = reactive({
  path: null as string | null,
  doc: null as SceneDoc | null,
  selection: [] as string[],
  dirty: false,
  playState: 'stopped' as PlayState,
  tool: 'move' as Tool,
  space: 'local' as 'local' | 'world',
  snap: { enabled: false, move: 0.5, rotate: 15, scale: 0.1 },
  showGrid: true,
  wireframe: false,
  stats: { fps: 0, drawCalls: 0, meshes: 0, triangles: 0 } as SceneStats,
})

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

// ---------------------------------------------------------------- lookups
const index = computed(() => new Map((sceneState.doc?.entities ?? []).map(e => [e.id, e])))
/** Children by parent id ('' for roots), in document order. */
export const childIndex = computed(() => {
  const map = new Map<string, EntityDef[]>()
  for (const e of sceneState.doc?.entities ?? []) {
    const key = e.parent ?? ''
    const list = map.get(key)
    if (list) list.push(e); else map.set(key, [e])
  }
  return map
})
export const entity = (id: string): EntityDef | undefined => index.value.get(id)
export const selected = computed<EntityDef | null>(() => entity(sceneState.selection[0] ?? '') ?? null)

/** `ids` and all their descendants, parents first. */
export function subtree(ids: string[]): string[] {
  const out = new Set<string>()
  const visit = (id: string) => {
    if (out.has(id) || !index.value.has(id)) return
    out.add(id)
    for (const child of childIndex.value.get(id) ?? []) visit(child.id)
  }
  topLevel(ids).forEach(visit)
  return [...out]
}
/** `ids` without those that have an ancestor also in `ids`. */
export function topLevel(ids: string[]): string[] {
  const set = new Set(ids)
  return [...set].filter(id => {
    for (let p = entity(id)?.parent; p; p = entity(p)?.parent) if (set.has(p)) return false
    return index.value.has(id)
  })
}
function depth(id: string): number {
  let n = 0
  for (let p = entity(id)?.parent; p; p = entity(p)?.parent) n++
  return n
}

export function select(ids: string[]): void {
  const next = [...new Set(ids)].filter(id => index.value.has(id))
  const now = sceneState.selection
  if (next.length !== now.length || next.some((id, i) => id !== now[i])) sceneState.selection = next
}

// ---------------------------------------------------------------- viewport sync
let sync: SceneSync | null = null
/** Reports a failed viewport update without letting it break the edit that caused it. */
function push(run: (s: SceneSync) => void | Promise<void>): void {
  if (!sync) return
  try {
    void Promise.resolve(run(sync)).catch(e => reportError('Viewport', e))
  } catch (e) { reportError('Viewport', e) }
}
export function registerSceneSync(next: SceneSync): () => void {
  sync = next
  if (sceneState.doc) push(s => s.loadDoc(clone(sceneState.doc!)))
  return () => { if (sync === next) { stop(); sync = null } }
}

// ---------------------------------------------------------------- history
/** JSON per entity id; null = did not exist. */
type Snapshot = Map<string, string | null>
interface Step {
  /** Identifies the document state that exists after this step. */
  state: number
  label: string; key?: string; time: number
  before: Snapshot; after: Snapshot
  orderBefore?: string[]; orderAfter?: string[]
  envBefore?: string; envAfter?: string
}
const HISTORY_LIMIT = 200
const COALESCE_MS = 1000
let stateCounter = 1
const history = reactive({ steps: [] as Step[], position: 0, baseState: 0, savedState: 0 as number | null })
let recording: { before: Snapshot } | null = null

const currentState = () => (history.position ? history.steps[history.position - 1]!.state : history.baseState)
export const canUndo = computed(() => history.position > 0)
export const canRedo = computed(() => history.position < history.steps.length)
export const undoLabel = computed(() => (canUndo.value ? history.steps[history.position - 1]!.label : ''))
export const redoLabel = computed(() => (canRedo.value ? history.steps[history.position]!.label : ''))
const updateDirty = () => { sceneState.dirty = !!sceneState.doc && currentState() !== history.savedState }

function resetHistory(saved: boolean): void {
  history.steps = []; history.position = 0
  history.baseState = stateCounter++
  history.savedState = saved ? history.baseState : null
  updateDirty()
}
const order = () => sceneState.doc!.entities.map(e => e.id)
const snapshotOf = (id: string) => { const e = entity(id); return e ? JSON.stringify(toRaw(e)) : null }

function record(step: Step): void {
  const last = history.steps[history.position - 1]
  history.steps.splice(history.position)
  if (step.key && last?.key === step.key && (step.key.startsWith('gesture:') || step.time - last.time < COALESCE_MS) && last.state !== history.savedState) {
    for (const [id, json] of step.before) if (!last.before.has(id)) last.before.set(id, json)
    for (const [id, json] of step.after) last.after.set(id, json)
    last.orderBefore ??= step.orderBefore
    last.orderAfter = step.orderAfter ?? last.orderAfter
    last.envBefore ??= step.envBefore
    last.envAfter = step.envAfter ?? last.envAfter
    last.time = step.time
    last.state = step.state
  } else {
    history.steps.push(step)
    if (history.steps.length > HISTORY_LIMIT) history.baseState = history.steps.shift()!.state
    history.position = history.steps.length
  }
  updateDirty()
}

/** Replaces entities by snapshot and restores document order. */
function restore(snapshot: Snapshot, ids: string[] | undefined): void {
  const doc = sceneState.doc!
  const map = new Map(doc.entities.map(e => [e.id, e]))
  for (const [id, json] of snapshot) {
    if (json) map.set(id, JSON.parse(json) as EntityDef)
    else map.delete(id)
  }
  doc.entities = (ids ?? order()).flatMap(id => map.get(id) ?? [])
}
function syncEntities(ids: Iterable<string>): void {
  const present: string[] = [], gone: string[] = []
  for (const id of ids) (index.value.has(id) ? present : gone).push(id)
  present.sort((a, b) => depth(a) - depth(b))
  for (const id of present) { const def = clone(toRaw(entity(id)!)); push(s => s.applyEntity(def)) }
  // Snapshots list parents first, so reversed removal goes leaf to root.
  for (const id of gone.reverse()) push(s => s.removeEntity(id))
}

/**
 * The only way to mutate entities. `ids` must name every entity `fn` changes, creates or removes.
 * Calls with the same `coalesceKey` in quick succession become one undo step; keys starting with 'gesture:' have no time
 * limit, so give each drag its own. Nested calls join the outer one.
 */
export function edit(label: string, ids: string[], fn: () => void, coalesceKey?: string): void {
  if (!sceneState.doc) return
  if (recording) {
    for (const id of ids) if (!recording.before.has(id)) recording.before.set(id, snapshotOf(id))
    fn()
    return
  }
  const before: Snapshot = new Map(ids.map(id => [id, snapshotOf(id)]))
  const orderBefore = order()
  recording = { before }
  try { fn() } catch (e) {
    restore(before, orderBefore)
    throw e
  } finally { recording = null }

  const after: Snapshot = new Map()
  for (const [id, old] of before) {
    const now = snapshotOf(id)
    if (now === old) before.delete(id); else after.set(id, now)
  }
  const orderAfter = order()
  const reordered = orderAfter.length !== orderBefore.length || orderAfter.some((id, i) => id !== orderBefore[i])
  if (!after.size && !reordered) return
  record({ state: stateCounter++, label, key: coalesceKey, time: Date.now(), before, after, ...(reordered ? { orderBefore, orderAfter } : {}) })
  syncEntities(after.keys())
  select(sceneState.selection)
}

/**
 * Updates values that follow from the rest of the scene, such as measured ground heights. They are no step of their own in the history,
 * and leave the scene as saved or unsaved as it was.
 */
export function updateDerived(id: string, fn: (e: EntityDef) => boolean): void {
  const e = entity(id)
  if (!e || recording || !fn(e)) return
  syncEntities([id])
}
export function editEnvironment(label: string, fn: () => void, coalesceKey?: string): void {
  const doc = sceneState.doc
  if (!doc) return
  const envBefore = JSON.stringify(doc.environment)
  try { fn() } catch (e) { doc.environment = JSON.parse(envBefore) as EnvironmentDef; throw e }
  const envAfter = JSON.stringify(doc.environment)
  if (envAfter === envBefore) return
  record({ state: stateCounter++, label, key: coalesceKey, time: Date.now(), before: new Map(), after: new Map(), envBefore, envAfter })
  push(s => s.setEnvironment(JSON.parse(envAfter) as EnvironmentDef))
}

function travel(step: Step, back: boolean): void {
  const snapshot = back ? step.before : step.after
  restore(snapshot, back ? step.orderBefore : step.orderAfter)
  syncEntities(snapshot.keys())
  const env = back ? step.envBefore : step.envAfter
  if (env) {
    sceneState.doc!.environment = JSON.parse(env) as EnvironmentDef
    push(s => s.setEnvironment(JSON.parse(env) as EnvironmentDef))
  }
  const alive = [...snapshot].filter(([, json]) => json).map(([id]) => id)
  if (alive.length) select(topLevel(alive)); else select(sceneState.selection)
  updateDirty()
}
export function undo(): void {
  if (!canUndo.value) return
  travel(history.steps[--history.position]!, true)
}
export function redo(): void {
  if (!canRedo.value) return
  travel(history.steps[history.position++]!, false)
}

// ---------------------------------------------------------------- transforms
const RAD = Math.PI / 180
const tidy = (n: number) => { const r = Math.round(n * 1e5) / 1e5; return Object.is(r, -0) ? 0 : r }
const tidyVec = (v: { x: number; y: number; z: number }): Vec3 => ({ x: tidy(v.x), y: tidy(v.y), z: tidy(v.z) })

export function localMatrix(t: Transform): Matrix {
  return Matrix.Compose(
    new Vector3(t.scale.x, t.scale.y, t.scale.z),
    Quaternion.RotationYawPitchRoll(t.rotation.y * RAD, t.rotation.x * RAD, t.rotation.z * RAD),
    new Vector3(t.position.x, t.position.y, t.position.z),
  )
}
export function worldMatrix(id: string | null): Matrix {
  let m = Matrix.Identity()
  for (let e = id ? entity(id) : undefined; e; e = e.parent ? entity(e.parent) : undefined) m = m.multiply(localMatrix(e.transform))
  return m
}
export function transformFromMatrix(m: Matrix): Transform {
  const scale = new Vector3(), rotation = new Quaternion(), position = new Vector3()
  m.decompose(scale, rotation, position)
  const euler = rotation.toEulerAngles()
  return { position: tidyVec(position), rotation: tidyVec(euler.scale(1 / RAD)), scale: tidyVec(scale) }
}
/** The local transform that puts something with world matrix `world` under `parent`. */
export function localTransformUnder(world: Matrix, parent: string | null): Transform {
  if (!parent) return transformFromMatrix(world)
  const inverse = worldMatrix(parent)
  if (Math.abs(inverse.determinant()) < 1e-12) return transformFromMatrix(world)
  inverse.invert()
  return transformFromMatrix(world.multiply(inverse))
}

// ---------------------------------------------------------------- entity operations
function uniqueName(name: string, taken = new Set(sceneState.doc?.entities.map(e => e.name))): string {
  if (!taken.has(name)) return name
  const stem = name.replace(/ \(\d+\)$/, '')
  let n = 1
  while (taken.has(`${stem} (${n})`)) n++
  return `${stem} (${n})`
}
export function addEntity(def: EntityDef): string {
  const doc = sceneState.doc
  if (!doc) return def.id
  const copy = clone(def)
  if (index.value.has(copy.id)) copy.id = newId()
  if (copy.parent && !index.value.has(copy.parent)) copy.parent = null
  copy.name = uniqueName(copy.name)
  edit(`Create ${copy.name}`, [copy.id], () => { doc.entities.push(copy) })
  select([copy.id])
  return copy.id
}
export function removeEntities(ids: string[]): void {
  const doc = sceneState.doc
  const all = subtree(ids)
  if (!doc || !all.length) return
  const roots = topLevel(ids)
  const gone = new Set(all)
  edit(roots.length === 1 ? `Delete ${entity(roots[0]!)!.name}` : `Delete ${roots.length} objects`, all, () => {
    doc.entities = doc.entities.filter(e => !gone.has(e.id))
  })
}
/** Copies `defs` with fresh ids. References to parents outside the set are kept. */
function remap(defs: EntityDef[]): EntityDef[] {
  const ids = new Map(defs.map(e => [e.id, newId()]))
  return defs.map(e => {
    const copy = clone(e)
    copy.id = ids.get(e.id)!
    copy.parent = e.parent ? ids.get(e.parent) ?? e.parent : null
    return copy
  })
}
export function duplicateEntities(ids: string[]): string[] {
  const doc = sceneState.doc
  const roots = topLevel(ids)
  if (!doc || !roots.length) return []
  const taken = new Set(doc.entities.map(e => e.name))
  const created: EntityDef[] = []
  const rootIds: string[] = []
  for (const root of roots) {
    const copies = remap(subtree([root]).map(id => toRaw(entity(id)!)))
    copies[0]!.name = uniqueName(copies[0]!.name, taken)
    taken.add(copies[0]!.name)
    rootIds.push(copies[0]!.id)
    // Only one main camera makes sense.
    for (const c of copies) if (c.components.camera) c.components.camera.main = false
    created.push(...copies)
  }
  edit(roots.length === 1 ? `Duplicate ${entity(roots[0]!)!.name}` : `Duplicate ${roots.length} objects`, created.map(e => e.id), () => { doc.entities.push(...created) })
  select(rootIds)
  return rootIds
}
/** Moves entities under `parent` (null = root), before sibling `beforeId` if given, keeping their world transforms. */
export function reparent(ids: string[], parent: string | null, beforeId?: string): void {
  const doc = sceneState.doc
  if (!doc) return
  const banned = new Set(subtree(ids))
  if (parent && (banned.has(parent) || !index.value.has(parent))) return
  const moving = topLevel(ids).filter(id => id !== beforeId)
  if (!moving.length) return
  const label = moving.length === 1 ? `Move ${entity(moving[0]!)!.name}` : `Move ${moving.length} objects`
  edit(label, moving, () => {
    const defs = moving.map(id => entity(id)!)
    for (const e of defs) {
      if (e.parent === parent) continue
      const world = worldMatrix(e.id)
      e.transform = localTransformUnder(world, parent)
      e.parent = parent
    }
    const set = new Set(moving)
    const rest = doc.entities.filter(e => !set.has(e.id))
    const at = beforeId ? rest.findIndex(e => e.id === beforeId) : -1
    rest.splice(at < 0 ? rest.length : at, 0, ...defs)
    doc.entities = rest
  })
}

export async function instantiatePrefab(path: string, position?: Vec3): Promise<string | null> {
  try {
    const { content } = await backend.readText(path)
    const prefab = JSON.parse(content) as PrefabDoc
    if (!Array.isArray(prefab.entities) || !prefab.entities.length) throw new Error('the prefab has no entities')
    const doc = sceneState.doc
    if (!doc) return null
    const defs = remap(normalise(prefab.entities))
    const root = defs[0]!
    root.parent = null
    root.name = uniqueName(prefab.name || root.name)
    if (position) root.transform.position = tidyVec(position)
    edit(`Add ${root.name}`, defs.map(e => e.id), () => { doc.entities.push(...defs) })
    select([root.id])
    return root.id
  } catch (e) {
    reportError(`Prefab ${path}`, e)
    return null
  }
}
export async function saveAsPrefab(id: string): Promise<string | null> {
  const root = entity(id)
  if (!root) return null
  const entities = subtree([id]).map(x => clone(toRaw(entity(x)!)))
  entities[0]!.parent = null
  entities[0]!.transform.position = { x: 0, y: 0, z: 0 }
  const prefab: PrefabDoc = { formatVersion: 1, name: root.name, entities }
  const wanted = `Assets/Prefabs/${root.name.replace(/[^\p{L}\p{N}_-]+/gu, '') || 'Prefab'}.prefab.json`
  const path = existing(wanted) ?? wanted
  const content = JSON.stringify(prefab, null, 2) + '\n'
  const mayReplace = () => confirmDialog({ title: 'Replace prefab?', message: `${path} already exists.`, confirmLabel: 'Replace', danger: true })
  try {
    if (existing(path)) {
      if (!(await mayReplace())) return null
      await backend.writeText(path, content)
    } else {
      try { await backend.writeText(path, content, '') } catch (e) {
        if (!isConflict(e)) throw e
        if (!(await mayReplace())) return null
        await backend.writeText(path, content)
      }
    }
    toast(`Saved ${path}`)
    return path
  } catch (e) {
    reportError(`Saving ${path}`, e)
    return null
  }
}

// ---------------------------------------------------------------- files
/** Hash of the scene file as last read or written. '' = there is no such file, so saving must not replace one. */
let diskHash = ''
let changedWhileSaving = false
/** Set while the open scene's file is gone from disk: what to go back to if the same file reappears. */
let gone: { hash: string; savedState: number | null } | null = null
const isConflict = (e: unknown) => (e as Partial<BackendError> | null)?.code === 'conflict'
/** The project's own spelling of `path`, if it exists. Windows and macOS treat names differing only in case as one file. */
const existing = (path: string) => project.files.find(f => f.path.toLowerCase() === path.toLowerCase())?.path
let openToken = 0

/** Repairs what hand-edited or merged files get wrong, so the rest of the editor can rely on the structure. */
function normalise(list: EntityDef[]): EntityDef[] {
  const out = list.map(e => completeEntity({ ...clone(e), id: e.id || newId() }))
  const seen = new Set<string>()
  for (const e of out) {
    if (seen.has(e.id)) e.id = newId()
    seen.add(e.id)
  }
  const byId = new Map(out.map(e => [e.id, e]))
  for (const e of out) {
    if (e.parent && !byId.has(e.parent)) e.parent = null
    const chain = new Set([e.id])
    for (let p = e.parent; p; p = byId.get(p)?.parent ?? null) {
      if (chain.has(p)) { e.parent = null; break }
      chain.add(p)
    }
  }
  return out
}
function parseScene(content: string): SceneDoc {
  const raw = JSON.parse(content) as Partial<SceneDoc>
  if (raw.formatVersion !== 1 || !Array.isArray(raw.entities)) throw new Error('this is not a scene file of a supported version')
  return { formatVersion: 1, name: raw.name ?? 'Scene', environment: completeEnvironment(raw.environment), entities: normalise(raw.entities) }
}
async function mayDiscard(): Promise<boolean> {
  return !sceneState.dirty || confirmDialog({ title: 'Discard scene changes?', message: `${sceneState.doc?.name ?? 'The scene'} has unsaved changes.`, confirmLabel: 'Discard', danger: true })
}
function install(doc: SceneDoc | null, path: string | null, hash: string, saved: boolean): void {
  stop()
  sceneState.selection = []
  sceneState.doc = doc
  sceneState.path = path
  diskHash = hash
  gone = null
  resetHistory(saved)
  if (doc) push(s => s.loadDoc(clone(doc)))
}
export async function openScene(path: string): Promise<boolean> {
  if (!(await mayDiscard())) return false
  const token = ++openToken
  let agreed = currentState()
  try {
    const { content, hash } = await backend.readText(path)
    const doc = parseScene(content)
    // Edits made since the user agreed to discard need their own answer.
    while (token === openToken && currentState() !== agreed) {
      agreed = currentState()
      if (!(await mayDiscard())) return false
    }
    if (token !== openToken) return false
    install(doc, path, hash, true)
    return true
  } catch (e) {
    reportError(`Opening ${path}`, e)
    return false
  }
}
/** Drops the scene without asking; for closing a project. */
export function closeScene(): void { openToken++; install(null, null, '', true) }

export async function newScene(): Promise<boolean> {
  if (!(await mayDiscard())) return false
  openToken++
  const at = (x: number, y: number, z: number, rx = 0, ry = 0): Transform => ({ position: { x, y, z }, rotation: { x: rx, y: ry, z: 0 }, scale: { x: 1, y: 1, z: 1 } })
  const ground = createEntity({ name: 'Ground', transform: { ...at(0, 0, 0), scale: { x: 5, y: 1, z: 5 } }, components: { mesh: { kind: 'primitive', shape: 'ground', receiveShadows: true }, material: { ...defaultMaterial(), color: '#64748b', roughness: 0.9, metallic: 0 } } })
  install({
    formatVersion: 1, name: 'New Scene', environment: defaultEnvironment(),
    entities: [
      createEntity({ name: 'Main Camera', transform: at(0, 4, -10, 15), components: { camera: { ...defaultCamera(), main: true } } }),
      createEntity({ name: 'Sun', transform: at(6, 10, -6, 50, -35), components: { light: defaultLight('directional') } }),
      ground,
    ],
  }, null, '', false)
  return true
}

let saving: Promise<boolean> | null = null
export function saveScene(): Promise<boolean> {
  // A save already under way may predate the latest edit, so save again after it.
  if (saving) return saving.then(ok => (ok && sceneState.dirty ? saveScene() : ok))
  return (saving = doSave().finally(() => {
    saving = null
    if (changedWhileSaving && sceneState.path) void reload(sceneState.path)
    changedWhileSaving = false
  }))
}
async function doSave(): Promise<boolean> {
  const doc = sceneState.doc
  if (!doc) return false
  let path = sceneState.path
  let hash = diskHash
  let name = doc.name
  if (!path) {
    const answer = await promptDialog({
      title: 'Save scene', message: 'Name of the new scene in Assets/Scenes', value: doc.name,
      validate: v => (!/^[^\\/:*?"<>|]+$/.test(v.trim()) ? 'Enter a valid file name'
        : existing(`Assets/Scenes/${v.trim()}.scene.json`) ? 'That scene already exists' : null),
    })
    if (!answer || sceneState.doc !== doc) return false
    name = answer.trim()
    path = `Assets/Scenes/${name}.scene.json`
    hash = ''
  }
  const state = currentState()
  const content = JSON.stringify({ ...doc, name }, null, 2) + '\n'
  try {
    let result: { hash: string }
    try { result = await backend.writeText(path, content, hash) } catch (e) {
      if (!isConflict(e)) throw e
      if (!(await confirmDialog({
        ...(hash ? { title: 'Scene changed on disk', message: `${path} was changed by another program. Overwrite it with your version?` }
          : { title: 'File already exists', message: `There is already a file named ${path}. Overwrite it with this scene?` }),
        confirmLabel: 'Overwrite', danger: true,
      }))) return false
      path = existing(path) ?? path
      result = await backend.writeText(path, content)
    }
    if (sceneState.doc !== doc) return true
    doc.name = name
    sceneState.path = path
    diskHash = result.hash
    gone = null
    history.savedState = state
    updateDirty()
    log('info', `Saved ${path}`)
    return true
  } catch (e) {
    reportError(`Saving ${path}`, e)
    return false
  }
}

/** Call after the open scene file, or a folder containing it, is renamed. */
export function sceneRenamed(from: string, to: string): void {
  const path = sceneState.path
  if (path === from) sceneState.path = to
  else if (path?.startsWith(from + '/')) sceneState.path = to + path.slice(from.length)
}

onFilesChanged(changes => {
  const path = sceneState.path
  if (!path) return
  // Our own write or somebody else's: only the hash tells, once the save has finished.
  if (saving) { changedWhileSaving ||= changes.some(c => c.path === path); return }
  if (changes.some(c => c.path === path && c.kind !== 'removed')) void reload(path)
  else if (changes.some(c => c.kind === 'removed' && (c.path === path || path.startsWith(c.path + '/')))) void checkGone(path)
})
async function reload(path: string): Promise<void> {
  try {
    const { content, hash } = await backend.readText(path)
    // Nothing below waits, so an edit cannot slip in between looking at `dirty` and replacing the document.
    if (sceneState.path !== path) return
    if (saving) { changedWhileSaving = true; return }
    if (gone?.hash === hash) {
      diskHash = hash; history.savedState = gone.savedState; gone = null
      updateDirty()
    }
    if (hash === diskHash) return
    if (sceneState.dirty) { toast(`${path} changed on disk. Saving will ask before overwriting it.`, 'warn'); return }
    install(parseScene(content), path, hash, true)
    log('info', `Reloaded ${path}, which changed on disk`)
  } catch (e) {
    // Gone again already; its removal is reported by its own event.
    if ((e as Partial<BackendError> | null)?.code !== 'not_found') reportError(`Reloading ${path}`, e)
  }
}
/** Renames update `path` shortly after the event, and some programs save by deleting and re-creating: look again first. */
const GONE_DELAY_MS = 600
async function checkGone(path: string): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, GONE_DELAY_MS))
  try { await backend.readText(path); return } catch (e) { if ((e as Partial<BackendError> | null)?.code !== 'not_found') return }
  if (sceneState.path !== path || saving || gone) return
  gone = { hash: diskHash, savedState: history.savedState }
  diskHash = ''
  history.savedState = null
  updateDirty()
  toast(`${path} was deleted or moved outside the editor. Save the scene to write it again.`, 'warn')
}

// ---------------------------------------------------------------- play mode
let playToken = 0
/** Resolve false, after telling the user why, to keep Play from starting. */
const playChecks = new Set<() => Promise<boolean>>()
export function beforePlay(check: () => Promise<boolean>): () => void {
  playChecks.add(check)
  return () => { playChecks.delete(check) }
}
export async function play(): Promise<void> {
  if (sceneState.playState === 'paused') return pause()
  if (sceneState.playState !== 'stopped' || !sceneState.doc) return
  if (!sync) { toast('Open the viewport to play', 'warn'); return }
  const token = ++playToken
  sceneState.playState = 'starting'
  try {
    for (const check of playChecks) {
      const ok = await check()
      if (token !== playToken) return
      if (!ok) return stop()
    }
    await catchUp()
    if (token !== playToken) return
    await sync.play(clone(toRaw(sceneState.doc)))
    if (token === playToken) sceneState.playState = 'playing'
  } catch (e) {
    if (token !== playToken) return
    reportError('Play mode', e)
    stop()
  }
}
/** Toggles between playing and paused. */
export function pause(): void {
  if (sceneState.playState !== 'playing' && sceneState.playState !== 'paused') return
  const paused = sceneState.playState === 'playing'
  sceneState.playState = paused ? 'paused' : 'playing'
  sync?.pause(paused)
}
export function stop(): void {
  if (sceneState.playState === 'stopped') return
  playToken++
  sceneState.playState = 'stopped'
  try { sync?.stop() } catch (e) { reportError('Stopping play mode', e) }
}
