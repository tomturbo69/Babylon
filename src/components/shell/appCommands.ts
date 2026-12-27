/** Commands of the shell itself. Panels register their own next to their code. */
import { groundPivot } from '@/viewport/view'
import { reactive } from 'vue'
import { redo as redoText, undo as undoText } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { createEntity, defaultPhysics, defaultGrass, defaultCamera, defaultLight, defaultMaterial } from '@studio/runtime/defaults'
import type { EntityComponents, LightKind, PrimitiveShape, Vec3 } from '@studio/runtime/types'
import { codePathOf, layoutState, PANELS, resetLayout, showPanel, fixedPanelIds } from '@/layout'
import { backend } from '@/lib/backend'
import { mcp } from '@/mcp/state'
import { registerCommand } from '@/stores/commands'
import { flushMaterialAssets } from '@/inspector/materialAsset'
import { bufferOf, isDirty, openFile, saveAll, saveDocument } from '@/stores/documents'
import { project } from '@/stores/project'
import { addEntity, canRedo, canUndo, duplicateEntities, newScene, pause, play, redo, removeEntities, saveAsPrefab, saveScene, sceneState, select, stop, undo, type Tool } from '@/stores/scene'
import { openPanel, toast, ui } from '@/stores/ui'
import { hasUnsaved, leaveProject, pickAndOpenProject, startNewProject } from './lifecycle'
import { pickAndImportTemplate } from './templateImport'

export const shellDialogs = reactive({ open: null as 'shortcuts' | 'about' | null })

const hasProject = (): boolean => project.info !== null
const hasScene = (): boolean => sceneState.doc !== null
const stopped = (): boolean => sceneState.playState === 'stopped'
const editing = (): boolean => hasScene() && stopped()
const scenePanel = (): boolean => ['viewport', 'hierarchy', 'inspector', ''].includes(layoutState.activePanel)
const hasSelection = (): boolean => editing() && scenePanel() && sceneState.selection.length > 0
const activeCode = (): string | null => codePathOf(layoutState.activePanel)
const activeView = (): EditorView | null => { const path = activeCode(); return path ? bufferOf(path)?.view ?? null : null }

export interface SpawnItem { id: string; title: string; icon: string; group: '3D Objects' | 'Lights' | 'Other'; components: () => EntityComponents; position: Vec3; rotation?: Vec3 }
const at = (y: number, x = 0, z = 0): Vec3 => ({ x, y, z })
const shape = (kind: PrimitiveShape, title: string, icon: string, y = 0.5): SpawnItem =>
  ({ id: kind, title, icon: `${icon} text-sky-400`, group: '3D Objects', position: at(y), components: () => ({ mesh: { kind: 'primitive', shape: kind, castShadows: true, receiveShadows: true }, material: defaultMaterial() }) })
const light = (kind: LightKind, title: string, icon: string, position: Vec3, rotation?: Vec3): SpawnItem =>
  ({ id: kind, title, icon, group: 'Lights', position, rotation, components: () => ({ light: defaultLight(kind) }) })
export const SPAWN: SpawnItem[] = [
  shape('box', 'Cube', 'fa-solid fa-cube'), shape('sphere', 'Sphere', 'fa-solid fa-circle'), shape('cylinder', 'Cylinder', 'fa-solid fa-database'),
  shape('cone', 'Cone', 'fa-solid fa-play -rotate-90'), shape('capsule', 'Capsule', 'fa-solid fa-capsules', 1), shape('torus', 'Torus', 'fa-regular fa-circle-dot'),
  shape('plane', 'Plane', 'fa-regular fa-square', 1), shape('ground', 'Ground', 'fa-solid fa-square', 0),
  light('directional', 'Directional Light', 'fa-solid fa-sun text-yellow-300', at(8, 4, -4), { x: 50, y: -35, z: 0 }),
  light('point', 'Point Light', 'fa-solid fa-lightbulb text-amber-400', at(3)),
  light('spot', 'Spot Light', 'fa-solid fa-bullseye text-amber-300', at(5), { x: 90, y: 0, z: 0 }),
  light('hemispheric', 'Hemispheric Light', 'fa-solid fa-cloud-sun text-sky-300', at(5)),
  { id: 'camera', title: 'Camera', icon: 'fa-solid fa-video text-emerald-400', group: 'Other', position: at(2, 0, -8), components: () => ({ camera: { ...defaultCamera(), main: !sceneState.doc?.entities.some(e => e.components.camera?.main) } }) },
  { id: 'grass', title: 'Grass Patch', icon: 'fa-solid fa-seedling text-green-400', group: '3D Objects', position: at(0), components: () => ({ grass: defaultGrass() }) },
  { id: 'building', title: 'Building', icon: 'fa-solid fa-building text-orange-200', group: 'Other', position: at(0), components: () => ({ mesh: { kind: 'building', style: 'deco', width: 16, depth: 14, floors: 4, seed: 1 }, physics: { ...defaultPhysics(), body: 'static', shape: 'box' } }) },
  { id: 'car', title: 'Car', icon: 'fa-solid fa-car text-sky-300', group: 'Other', position: at(0), components: () => ({ mesh: { kind: 'car', body: 'sedan', seed: 1 } }) },
  { id: 'empty', title: 'Empty', icon: 'fa-regular fa-circle text-neutral-300', group: 'Other', position: at(0), components: () => ({}) },
]
function uniqueName(base: string): string {
  const names = new Set(sceneState.doc?.entities.map(e => e.name))
  if (!names.has(base)) return base
  let n = 2
  while (names.has(`${base} ${n}`)) n++
  return `${base} ${n}`
}
function spawn(item: SpawnItem): void {
  const id = addEntity(createEntity({
    name: uniqueName(item.title), components: item.components(),
    transform: { position: item.id === 'grass' ? groundPivot() : { ...item.position }, rotation: { x: 0, y: 0, z: 0, ...item.rotation }, scale: { x: 1, y: 1, z: 1 } },
  }))
  select([id])
}

export function registerAppCommands(): () => void {
  const disposers: (() => void)[] = []
  const add = (...args: Parameters<typeof registerCommand>): void => { disposers.push(registerCommand(...args)) }

  add({ id: 'file.newProject', title: 'New Project…', category: 'File', run: startNewProject })
  add({ id: 'file.openProject', title: 'Open Project…', category: 'File', key: 'Ctrl+O', run: pickAndOpenProject })
  add({ id: 'file.importTemplate', title: 'Import Template Export (.json)…', category: 'File', run: pickAndImportTemplate })
  add({ id: 'file.closeProject', title: 'Close Project', category: 'File', when: hasProject, run: leaveProject })
  add({ id: 'file.newScene', title: 'New Scene', category: 'File', key: 'Ctrl+N', when: hasProject, run: async () => { if (await newScene()) openPanel('viewport') } })
  add({
    id: 'file.save', title: 'Save', category: 'File', key: 'Ctrl+S', when: hasProject,
    run: async () => {
      const path = activeCode()
      if (path) { if (isDirty(path)) await saveDocument(path) } else if (sceneState.playState !== 'stopped') toast('The scene is saved as edited, without play mode changes', 'info')
      if (!path && await saveScene()) toast('Scene saved')
    },
  })
  add({ id: 'file.saveAll', title: 'Save All', category: 'File', key: 'Ctrl+Shift+S', when: hasUnsaved, run: async () => { if (!(await flushMaterialAssets()).length && await saveAll() && (!sceneState.dirty || await saveScene())) toast('All changes saved') } })
  add({ id: 'file.inspectScene', title: 'Open Scene as JSON', category: 'File', when: () => sceneState.path !== null, run: () => openFile(sceneState.path!) })
  add({ id: 'file.reveal', title: 'Show Project in File Manager', category: 'File', when: hasProject, run: () => backend.reveal('Assets') })
  add({ id: 'file.quickOpen', title: 'Go to File…', category: 'File', key: 'Ctrl+P', when: hasProject, run: () => { ui.palette = 'files' } })

  add({ id: 'edit.undo', title: 'Undo', category: 'Edit', key: 'Ctrl+Z', when: () => activeView() !== null || (editing() && canUndo.value), run: () => { const view = activeView(); if (view) undoText(view); else undo() } })
  add({ id: 'edit.redo', title: 'Redo', category: 'Edit', key: ['Ctrl+Y', 'Ctrl+Shift+Z'], when: () => activeView() !== null || (editing() && canRedo.value), run: () => { const view = activeView(); if (view) redoText(view); else redo() } })
  add({ id: 'edit.duplicate', title: 'Duplicate', category: 'Edit', key: 'Ctrl+D', when: hasSelection, run: () => { duplicateEntities([...sceneState.selection]) } })
  add({ id: 'edit.delete', title: 'Delete', category: 'Edit', key: 'Delete', when: hasSelection, run: () => { removeEntities([...sceneState.selection]) } })
  add({ id: 'edit.selectAll', title: 'Select All', category: 'Edit', key: 'Ctrl+A', when: () => editing() && scenePanel(), run: () => { select(sceneState.doc!.entities.map(e => e.id)) } })
  add({ id: 'edit.deselect', title: 'Deselect', category: 'Edit', key: 'Escape', when: hasSelection, run: () => { select([]) } })
  add({ id: 'edit.findInFiles', title: 'Find in Files', category: 'Edit', key: 'Ctrl+Shift+F', when: hasProject, run: () => { openPanel('search') } })
  add({ id: 'edit.commandPalette', title: 'Command Palette…', category: 'Edit', key: ['Ctrl+Shift+P', 'F1'], run: () => { ui.palette = 'commands' } })
  add({ id: 'edit.projectSettings', title: 'Project Settings…', category: 'Edit', key: 'Ctrl+,', when: hasProject, run: () => { openPanel('settings') } })

  for (const item of SPAWN) add({ id: `gameObject.${item.id}`, title: item.title, category: 'GameObject', when: editing, run: () => { spawn(item) } })
  add({ id: 'gameObject.savePrefab', title: 'Save Selection as Prefab', category: 'GameObject', when: () => editing() && sceneState.selection.length > 0, run: () => saveAsPrefab(sceneState.selection[0]!) })

  const tools: [Tool, string, string][] = [['select', 'Select Tool', 'Q'], ['move', 'Move Tool', 'W'], ['rotate', 'Rotate Tool', 'E'], ['scale', 'Scale Tool', 'R']]
  for (const [tool, title, key] of tools) add({ id: `tool.${tool}`, title, category: 'Scene', key, when: () => editing() && scenePanel(), run: () => { sceneState.tool = tool } })
  add({ id: 'scene.toggleSpace', title: 'Toggle Local/World Space', category: 'Scene', key: 'X', when: () => editing() && scenePanel(), run: () => { sceneState.space = sceneState.space === 'local' ? 'world' : 'local' } })
  add({ id: 'scene.toggleSnap', title: 'Toggle Snapping', category: 'Scene', when: hasScene, run: () => { sceneState.snap.enabled = !sceneState.snap.enabled } })
  add({ id: 'scene.toggleGrid', title: 'Toggle Grid', category: 'Scene', key: 'G', when: () => hasScene() && stopped() && scenePanel(), run: () => { sceneState.showGrid = !sceneState.showGrid } })
  add({ id: 'scene.toggleWireframe', title: 'Toggle Wireframe', category: 'Scene', when: hasScene, run: () => { sceneState.wireframe = !sceneState.wireframe } })

  add({ id: 'scene.play', title: 'Play / Stop', category: 'Scene', key: 'F5', when: hasScene, run: async () => { if (stopped()) { await flushMaterialAssets(); await saveAll(); openPanel('viewport'); await play() } else stop() } })
  add({ id: 'scene.pause', title: 'Pause / Resume', category: 'Scene', key: 'F6', when: () => sceneState.playState === 'playing' || sceneState.playState === 'paused', run: pause })
  add({ id: 'scene.stop', title: 'Stop', category: 'Scene', key: 'Shift+F5', when: () => !stopped(), run: stop })

  for (const id of fixedPanelIds) add({ id: `window.${id}`, title: PANELS[id].title, category: 'Window', when: hasProject, run: () => { showPanel(id) } })
  add({ id: 'window.resetLayout', title: 'Reset Layout', category: 'Window', when: hasProject, run: resetLayout })
  add({ id: 'build.open', title: 'Build Game…', category: 'Build', key: 'Ctrl+Shift+B', when: hasProject, run: () => { openPanel('build') } })
  add({ id: 'help.shortcuts', title: 'Keyboard Shortcuts', category: 'Help', run: () => { shellDialogs.open = 'shortcuts' } })
  add({ id: 'help.mcp', title: 'Connect Claude (MCP)…', category: 'Help', run: () => { mcp.dialogOpen = true } })
  add({ id: 'help.babylon', title: 'Babylon.js Documentation', category: 'Help', run: () => backend.openExternal('https://doc.babylonjs.com/') })
  add({ id: 'help.about', title: 'About BabylonUnity Studio', category: 'Help', run: () => { shellDialogs.open = 'about' } })
  return () => { for (const dispose of disposers) dispose() }
}
