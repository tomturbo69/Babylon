/** The MCP tools that need the editor's state. Contract: "MCP server" in docs/ARCHITECTURE.md. None of them opens a dialog. */
import { toRaw, watch } from 'vue'
import { createEntity, defaultMaterial } from '@studio/runtime/defaults'
import type { EntityDef } from '@studio/runtime/types'
import { flushMaterialAssets, unsavedMaterials } from '@/inspector/materialAsset'
import { backend, errorMessage, type AssetType } from '@/lib/backend'
import { documents, saveAll } from '@/stores/documents'
import { project, refresh } from '@/stores/project'
import {
  addEntity, canRedo, canUndo, closeScene, duplicateEntities, edit, editEnvironment, entity, instantiatePrefab, openScene, pause, play, redo, redoLabel,
  removeEntities, reparent, saveScene, sceneState, select, stop, subtree, undo, undoLabel,
} from '@/stores/scene'
import { nextDialog, openPanel, ui, type LogEntry, type LogLevel } from '@/stores/ui'
import { streetTools } from '@/streets/mcp'
import { captureViewport } from '@/viewport/viewport'
import * as check from './validate'
import { fail, MissingFile, ToolError, type Args } from './validate'

export { ToolError }
export interface ImageResult { image: string; text?: string }
type Handler = (args: Args) => unknown

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

// ---------------------------------------------------------------- preconditions
function scene() {
  return sceneState.doc ?? fail('No scene is open. Open one with open_scene; list_files with type "scene" shows what exists.')
}
/** The scene, once it may be changed. */
function editable() {
  const doc = scene()
  if (sceneState.playState !== 'stopped') fail('The game is running, and the scene cannot be changed meanwhile. Stop it first with set_play_state { "state": "stopped" }.')
  return doc
}
function known(id: unknown, what = 'id'): EntityDef {
  return entity(check.string(id, what)) ?? fail(`There is no entity with id ${JSON.stringify(id)} in the open scene. get_scene lists the ids.`)
}
function ids(value: unknown): string[] {
  const all = check.strings(value, 'ids')
  if (!all.length) fail('ids must name at least one entity.')
  for (const id of all) known(id, 'ids')
  return [...new Set(all)]
}
/** The exact spelling of a project file of one of `types`. */
const file: check.FileCheck = (path, what, types: AssetType[]) => {
  const found = project.files.find(f => f.path === path) ?? project.files.find(f => f.path.toLowerCase() === path.toLowerCase())
  if (!found) throw new MissingFile(`${what}: there is no file ${JSON.stringify(path)} in the project. Paths look like "Assets/Models/ship.glb"; list_files shows what exists.`)
  if (!types.includes(found.assetType)) return fail(`${what}: ${found.path} is a ${found.assetType} file, but a ${types.join(' or ')} file is needed.`)
  return found.path
}
/** Error lines logged since `after`, newest last. Store functions report failures there instead of throwing. */
function errorsSince(after: number): string {
  return ui.logs.filter(l => l.id > after && l.level === 'error').slice(-5).map(l => l.message).join('\n')
}
const lastLogId = (): number => ui.logs.at(-1)?.id ?? 0

/**
 * Runs `run`, answering "no" to any dialog it opens: a tool call has nobody to ask. Returns what was declined.
 * A dialog that is already open belongs to the user and hides later ones, so nothing that might ask runs behind it.
 */
async function unattended<T>(run: () => Promise<T>): Promise<{ value: T; declined: string[] }> {
  if (ui.dialog) fail('A dialog is open in the editor and waits for the user. Ask them to answer it, then try again.')
  const declined: string[] = []
  const off = watch(() => ui.dialog, request => {
    if (!request) return
    declined.push(`${request.options.title}: ${request.options.message ?? ''}`.trim())
    if (request.kind === 'confirm') request.resolve(false); else if (request.kind === 'prompt') request.resolve(null); else request.resolve('cancel')
    nextDialog()
  }, { flush: 'sync' })
  try { return { value: await run(), declined } } finally { off() }
}

// ---------------------------------------------------------------- tools
const getEditorState: Handler = () => ({
  project: project.info ? { root: project.info.root, name: project.info.settings.name } : null,
  scene: sceneState.doc ? { path: sceneState.path, name: sceneState.doc.name, dirty: sceneState.dirty, entityCount: sceneState.doc.entities.length } : null,
  playState: sceneState.playState,
  selection: [...sceneState.selection],
  unsavedFiles: [...[...documents.values()].filter(d => d.dirty).map(d => d.path), ...unsavedMaterials()],
  stats: { ...sceneState.stats },
})

const getScene: Handler = args => {
  check.only(args, 'arguments', ['detail'])
  const detail = args.detail === undefined ? 'tree' : check.oneOf(args.detail, 'detail', ['tree', 'full'] as const)
  const doc = scene()
  if (detail === 'full') return plain(toRaw(doc))
  return {
    path: sceneState.path, environment: plain(doc.environment),
    entities: doc.entities.map(e => ({ id: e.id, name: e.name, parent: e.parent, enabled: e.enabled, components: Object.keys(e.components).filter(k => e.components[k as check.ComponentKey] !== undefined) })),
  }
}

const getEntities: Handler = args => {
  check.only(args, 'arguments', ['ids'])
  scene()
  return ids(args.ids).map(id => plain(entity(id)!))
}

/** Makes `id` the only main camera, as the inspector does. */
function claimMain(id: string): void {
  const others = sceneState.doc!.entities.filter(e => e.id !== id && e.components.camera?.main)
  if (!others.length) return
  edit('Set main camera', others.map(e => e.id), () => { for (const e of others) e.components.camera!.main = false })
}

const createEntityTool: Handler = args => {
  check.only(args, 'arguments', ['name', 'parent', 'transform', 'components', 'tags', 'enabled', 'static'])
  editable()
  const name = check.string(args.name, 'name').trim()
  const parent = args.parent === undefined || args.parent === null ? null : known(args.parent, 'parent').id
  const made = args.components === undefined ? {} : check.components(args.components, file)
  const components: EntityDef['components'] = {}
  for (const key of check.COMPONENTS) if (made[key] != null) (components as Record<string, unknown>)[key] = made[key]
  // As in the GameObject menu: a mesh without a material would be drawn without one.
  if (components.mesh?.kind === 'primitive' && components.material === undefined) components.material = defaultMaterial()
  const def = createEntity({
    name, parent, components,
    ...(args.static === undefined ? {} : { static: check.boolean(args.static, 'static') }),
    ...(args.tags === undefined ? {} : { tags: check.strings(args.tags, 'tags') }),
    ...(args.enabled === undefined ? {} : { enabled: check.boolean(args.enabled, 'enabled') }),
  })
  if (args.transform !== undefined) def.transform = check.transform(args.transform, def.transform)
  let id = ''
  edit(`Create ${name}`, [def.id], () => {
    id = addEntity(def)
    if (components.camera?.main) claimMain(id)
  })
  return plain(entity(id)!)
}

const updateEntity: Handler = args => {
  check.only(args, 'arguments', ['id', 'name', 'enabled', 'static', 'tags', 'parent', 'transform', 'components'])
  editable()
  const target = known(args.id)
  const id = target.id
  const name = args.name === undefined ? undefined : check.string(args.name, 'name').trim()
  const enabled = args.enabled === undefined ? undefined : check.boolean(args.enabled, 'enabled')
  const fixed = args.static === undefined ? undefined : check.boolean(args.static, 'static')
  const tags = args.tags === undefined ? undefined : check.strings(args.tags, 'tags')
  let parent: string | null | undefined
  if (args.parent !== undefined) {
    parent = args.parent === null ? null : known(args.parent, 'parent').id
    if (parent === id) fail('An entity cannot be its own parent.')
    if (parent && subtree([id]).includes(parent)) fail(`${entity(parent)!.name} is a descendant of ${target.name}, so it cannot become its parent.`)
  }
  if (args.transform !== undefined) check.transform(args.transform, target.transform)
  const changes = args.components === undefined ? {} : check.components(args.components, file)

  edit(`Update ${target.name}`, [id], () => {
    // Keeps the place in the world; a transform given with it is then local to the new parent.
    if (parent !== undefined && parent !== entity(id)!.parent) reparent([id], parent)
    const e = entity(id)!
    if (name !== undefined) e.name = name
    if (enabled !== undefined) e.enabled = enabled
    if (fixed !== undefined) { if (fixed) e.static = true; else delete e.static }
    if (tags !== undefined) { if (tags.length) e.tags = tags; else delete e.tags }
    if (args.transform !== undefined) e.transform = check.transform(args.transform, e.transform)
    for (const key of check.COMPONENTS) {
      const value = changes[key]
      if (value === undefined) continue
      if (value === null) delete e.components[key]; else (e.components as Record<string, unknown>)[key] = value
    }
    if (changes.camera?.main) claimMain(id)
  })
  return plain(entity(id)!)
}

const deleteEntities: Handler = args => {
  check.only(args, 'arguments', ['ids'])
  editable()
  const removed = subtree(ids(args.ids))
  removeEntities(removed)
  return { removed }
}

const duplicateEntitiesTool: Handler = args => {
  check.only(args, 'arguments', ['ids'])
  editable()
  return { ids: duplicateEntities(ids(args.ids)) }
}

const instantiatePrefabTool: Handler = async args => {
  check.only(args, 'arguments', ['path', 'position'])
  editable()
  const path = file(check.string(args.path, 'path'), 'path', ['prefab'])
  const position = args.position === undefined ? undefined : check.vec3(args.position, 'position')
  const before = lastLogId()
  const id = await instantiatePrefab(path, position)
  return id ? { id } : fail(errorsSince(before) || `${path} could not be added to the scene.`)
}

const setEnvironment: Handler = args => {
  const doc = editable()
  const next = check.environment(args, plain(doc.environment), file)
  editEnvironment('Change environment', () => { doc.environment = next })
  return plain(doc.environment)
}

const selectEntities: Handler = args => {
  check.only(args, 'arguments', ['ids'])
  scene()
  const all = check.strings(args.ids, 'ids')
  for (const id of all) known(id, 'ids')
  select(all)
  return {}
}

const openSceneTool: Handler = async args => {
  check.only(args, 'arguments', ['path', 'discardChanges'])
  if (!project.info) fail('No project is open in the editor. Ask the user to open one.')
  if (sceneState.playState !== 'stopped') fail('The game is running. Stop it first with set_play_state { "state": "stopped" }.')
  const path = file(check.string(args.path, 'path'), 'path', ['scene'])
  const discard = args.discardChanges === undefined ? false : check.boolean(args.discardChanges, 'discardChanges')
  if (sceneState.dirty) {
    if (!discard) fail(`${sceneState.doc?.name ?? 'The open scene'} has unsaved changes. Call save_all first, or pass "discardChanges": true to lose them.`)
    // Make sure the other scene can be read before giving up this one.
    let content = ''
    try { content = (await backend.readText(path)).content } catch (e) { fail(`${path} could not be read: ${errorMessage(e)}`) }
    try {
      const doc = JSON.parse(content) as { formatVersion?: unknown; entities?: unknown }
      if (doc.formatVersion !== 1 || !Array.isArray(doc.entities)) throw new Error('it is not a scene file of a supported version')
    } catch (e) { fail(`${path} could not be opened: ${errorMessage(e)}. The open scene was left as it is.`) }
    closeScene()
  }
  const before = lastLogId()
  const { value: opened } = await unattended(() => openScene(path))
  return opened ? { path } : fail(errorsSince(before) || `${path} could not be opened.`)
}

const saveAllTool: Handler = async () => {
  if (!project.info) fail('No project is open in the editor.')
  if (sceneState.doc && !sceneState.path && sceneState.dirty) fail('The open scene has never been saved and needs a name. Ask the user to save it once with File > Save; after that save_all works.')
  const before = lastLogId()
  const { value: saved, declined } = await unattended(async () => {
    const materials = await flushMaterialAssets()
    const texts = await saveAll()
    return !materials.length && texts && (!sceneState.dirty || await saveScene())
  })
  if (saved) return { saved: true }
  const reasons = [errorsSince(before), ...declined.map(d => `Needs the user's decision: ${d}`)].filter(Boolean).join('\n')
  return fail(`Not everything was saved. ${reasons || 'get_editor_state lists what is still unsaved.'}`)
}

const undoTool: Handler = () => {
  editable()
  if (!canUndo.value) fail('There is nothing to undo.')
  const label = undoLabel.value
  undo()
  return { label }
}
const redoTool: Handler = () => {
  editable()
  if (!canRedo.value) fail('There is nothing to redo.')
  const label = redoLabel.value
  redo()
  return { label }
}

/** The viewport registers itself when its panel has mounted, which takes a moment after the panel is opened. */
const PLAY_ATTEMPTS = 8
const setPlayState: Handler = async args => {
  check.only(args, 'arguments', ['state'])
  const state = check.oneOf(args.state, 'state', ['playing', 'paused', 'stopped'] as const)
  scene()
  if (state === 'stopped') { stop(); return { playState: sceneState.playState } }
  if (state === 'paused') {
    if (sceneState.playState === 'stopped') fail('The game is not running, so it cannot be paused. Start it with set_play_state { "state": "playing" }.')
    for (let i = 0; sceneState.playState === 'starting' && i < 200; i++) await sleep(50)
    if (sceneState.playState === 'playing') pause()
    return sceneState.playState === 'paused' ? { playState: 'paused' } : fail('The game stopped before it could be paused.')
  }
  if (sceneState.playState === 'paused') pause()
  const before = lastLogId()
  if (sceneState.playState === 'stopped') {
    const { declined } = await unattended(async () => {
      // The same steps as the Play command.
      await flushMaterialAssets()
      await saveAll()
      openPanel('viewport')
      for (let attempt = 0; attempt < PLAY_ATTEMPTS; attempt++) {
        await play()
        if (sceneState.playState !== 'stopped' || errorsSince(before)) break
        await sleep(250)
      }
    })
    if (declined.length) stop()
  }
  for (let i = 0; sceneState.playState === 'starting' && i < 600; i++) await sleep(50)
  if (sceneState.playState === 'playing') {
    // A script that fails to load is left out while the others run, so the start itself succeeds.
    const errors = errorsSince(before)
    return errors ? { playState: 'playing', errors } : { playState: 'playing' }
  }
  return fail(`The game did not start. ${errorsSince(before) || 'The viewport panel may be closed; ask the user to open it (Window > Scene).'}`)
}

const LEVELS: readonly LogLevel[] = ['info', 'warn', 'error', 'action']
const getConsole: Handler = args => {
  check.only(args, 'arguments', ['limit', 'levels', 'afterId'])
  const limit = args.limit === undefined ? 100 : check.integer(args.limit, 'limit', 1, 1000)
  const levels = args.levels === undefined ? LEVELS : (Array.isArray(args.levels) ? args.levels : fail('levels must be an array.')).map((l, i) => check.oneOf(l, `levels[${i}]`, LEVELS))
  const afterId = args.afterId === undefined ? 0 : check.integer(args.afterId, 'afterId', 0, Number.MAX_SAFE_INTEGER)
  return ui.logs.filter(l => l.id > afterId && levels.includes(l.level)).slice(-limit).map((l): LogEntry => plain(l))
}

const screenshot: Handler = async args => {
  check.only(args, 'arguments', ['maxSize'])
  const maxSize = args.maxSize === undefined ? 1024 : check.integer(args.maxSize, 'maxSize', 16, 4096)
  scene()
  let image: string | null
  try { image = captureViewport(maxSize) } catch (e) { return fail(`The viewport could not be captured: ${errorMessage(e)}`) }
  if (!image) return fail('The viewport panel is closed or hidden behind another tab, so there is nothing to capture. Ask the user to show it (Window > Scene).')
  return { image, text: `Viewport in ${sceneState.playState === 'stopped' ? 'edit' : 'play'} mode` } satisfies ImageResult
}

export const tools: Readonly<Record<string, Handler>> = {
  get_editor_state: getEditorState, get_scene: getScene, get_entities: getEntities,
  create_entity: createEntityTool, update_entity: updateEntity, delete_entities: deleteEntities, duplicate_entities: duplicateEntitiesTool,
  instantiate_prefab: instantiatePrefabTool, set_environment: setEnvironment, select_entities: selectEntities,
  open_scene: openSceneTool, save_all: saveAllTool, undo: undoTool, redo: redoTool,
  set_play_state: setPlayState, get_console: getConsole, screenshot,
  ...streetTools,
}

/** Runs one tool. Throws ToolError for what the caller can fix, anything else for a fault in the editor. */
export async function runTool(name: string, args: unknown): Promise<unknown> {
  const handler = Object.hasOwn(tools, name) ? tools[name]! : fail(`The editor has no tool named ${JSON.stringify(name)}.`)
  const checked = args === undefined || args === null ? {} : check.object(args, 'The arguments')
  // The list follows the disk with a delay, and a file written a moment ago is often used right away. Tools look files up
  // before they change anything, so running one again is safe.
  for (let attempt = 0; ; attempt++) {
    try { return await handler(checked) } catch (e) {
      if (!(e instanceof MissingFile) || attempt === 2) throw e
      if (attempt) await sleep(150)
      await refresh()
    }
  }
}
