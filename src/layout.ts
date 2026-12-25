/** Dock layout: which panels exist, where they open, and persistence. */
import { reactive } from 'vue'
import type { AddPanelOptions, DockviewApi, IDockviewPanel } from 'dockview-vue'
import { log, registerPanelOpener, type PanelId } from '@/stores/ui'
import { toolPanels } from '@/windows/panels'
import { editorTools } from '@/windows/registry'

const STORAGE_KEY = 'studio.layout'
const LAYOUT_VERSION = 1
const CODE = 'code:', TOOL = 'tool:'

export const PANELS: Record<PanelId, { title: string; icon: string }> = {
  viewport: { title: 'Scene', icon: 'fa-solid fa-cube text-sky-400' },
  hierarchy: { title: 'Hierarchy', icon: 'fa-solid fa-sitemap text-sky-400' },
  inspector: { title: 'Inspector', icon: 'fa-solid fa-sliders text-sky-400' },
  project: { title: 'Project', icon: 'fa-solid fa-folder-open text-amber-400' },
  console: { title: 'Console', icon: 'fa-solid fa-terminal text-sky-400' },
  problems: { title: 'Problems', icon: 'fa-solid fa-triangle-exclamation text-amber-400' },
  search: { title: 'Search', icon: 'fa-solid fa-magnifying-glass text-neutral-300' },
  assistant: { title: 'AI Assistant', icon: 'fa-solid fa-wand-magic-sparkles text-purple-400' },
  build: { title: 'Build', icon: 'fa-solid fa-hammer text-emerald-400' },
  settings: { title: 'Project Settings', icon: 'fa-solid fa-gear text-neutral-300' },
}
const panelIds = Object.keys(PANELS) as PanelId[]
const isPanelId = (id: string): id is PanelId => id in PANELS

export const layoutState = reactive({ activePanel: '' as string, openPanels: [] as string[] })
let dock: DockviewApi | null = null

/** Path of a code panel id, or null for the fixed panels. */
export const codePathOf = (panelId: string): string | null => panelId.startsWith(CODE) ? panelId.slice(CODE.length) : null

/** Id of the tool (windows/registry.ts) whose panel this is, or null. */
export const toolIdOf = (panelId: string): string | null => panelId.startsWith(TOOL) ? panelId.slice(TOOL.length) : null

type Position = AddPanelOptions['position']
/** Preferred neighbours for reopening a closed panel; first one that is open wins. */
const HOMES: Record<PanelId, { ids: string[]; edge: 'left' | 'right' | 'above' | 'below'; size?: number }> = {
  viewport: { ids: [], edge: 'above' },
  hierarchy: { ids: [], edge: 'left', size: 240 },
  inspector: { ids: ['assistant'], edge: 'right', size: 320 },
  assistant: { ids: ['inspector'], edge: 'right', size: 320 },
  project: { ids: ['console', 'problems', 'search', 'build'], edge: 'below', size: 250 },
  console: { ids: ['project', 'problems', 'search', 'build'], edge: 'below', size: 250 },
  problems: { ids: ['project', 'console', 'search', 'build'], edge: 'below', size: 250 },
  search: { ids: ['project', 'console', 'problems', 'build'], edge: 'below', size: 250 },
  build: { ids: ['project', 'console', 'problems', 'search'], edge: 'below', size: 250 },
  settings: { ids: ['viewport'], edge: 'right' },
}

function addFixedPanel(api: DockviewApi, id: PanelId, inactive = false): IDockviewPanel {
  const home = HOMES[id]
  const sibling = home.ids.find(other => api.getPanel(other))
  const viewport = id !== 'viewport' && api.getPanel('viewport')
  let position: Position
  if (sibling) position = { referencePanel: sibling, direction: 'within' }
  else if (viewport) position = { referencePanel: 'viewport', direction: home.edge }
  else if (api.panels.length) position = { direction: home.edge }
  const horizontal = home.edge === 'left' || home.edge === 'right'
  return api.addPanel({
    id, component: id, title: PANELS[id].title, inactive, position,
    // The viewport keeps its WebGL context, and stateful panels their scroll position, while hidden.
    renderer: 'always',
    ...(sibling || !home.size ? {} : horizontal ? { initialWidth: home.size } : { initialHeight: home.size }),
  })
}

function buildDefault(api: DockviewApi): void {
  api.clear()
  addFixedPanel(api, 'viewport')
  // Side panels first so they take the full height; the bottom group sits under the viewport.
  addFixedPanel(api, 'hierarchy', true)
  addFixedPanel(api, 'inspector', true)
  addFixedPanel(api, 'assistant', true)
  addFixedPanel(api, 'project', true)
  for (const id of ['console', 'problems', 'search', 'build'] as const) addFixedPanel(api, id, true)
  for (const id of ['inspector', 'project', 'viewport']) api.getPanel(id)?.api.setActive()
}

function restore(api: DockviewApi): boolean {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (!saved || saved.version !== LAYOUT_VERSION) return false
    // Panels from a newer or older editor would have no component to render.
    const ids = Object.keys(saved.layout?.panels ?? {})
    if (!ids.includes('viewport') || ids.some(id => !isPanelId(id) && codePathOf(id) === null && !toolPanels[toolIdOf(id) ?? ''])) return false
    api.fromJSON(saved.layout)
    // Open files belong to a session, not to the layout.
    for (const panel of [...api.panels]) if (codePathOf(panel.id) !== null) api.removePanel(panel)
    return api.getPanel('viewport') !== undefined
  } catch (e) {
    log('warn', `Saved layout could not be restored; using the default. (${String(e)})`)
    return false
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined
function save(): void {
  clearTimeout(saveTimer)
  saveTimer = undefined
  if (!dock?.getPanel('viewport')) return
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: LAYOUT_VERSION, layout: dock.toJSON() })) } catch { /* storage full or disabled: layout just is not remembered */ }
}

/** Called when the dockview component is ready. Returns a disposer. */
export function attachDock(api: DockviewApi): () => void {
  dock = api
  const sync = (): void => {
    layoutState.openPanels = api.panels.map(p => p.id)
    layoutState.activePanel = api.activePanel?.id ?? ''
  }
  if (!restore(api)) buildDefault(api)
  sync()
  const subscriptions = [
    api.onDidLayoutChange(() => { clearTimeout(saveTimer); saveTimer = setTimeout(save, 400) }),
    api.onDidActivePanelChange(sync), api.onDidAddPanel(sync), api.onDidRemovePanel(sync),
  ]
  window.addEventListener('pagehide', save)
  return () => {
    save()
    window.removeEventListener('pagehide', save)
    for (const s of subscriptions) s.dispose()
    dock = null
    layoutState.openPanels = []
    layoutState.activePanel = ''
  }
}

export function resetLayout(): void {
  if (!dock) return
  const viewport = dock.getPanel('viewport')
  // Move everything else around the live viewport instead of recreating it (keeps its WebGL context) and keep open files.
  if (!viewport) { buildDefault(dock); return }
  const code = dock.panels.filter(p => codePathOf(p.id) !== null)
  for (const panel of [...dock.panels]) if (panel !== viewport && !code.includes(panel)) dock.removePanel(panel)
  if (viewport.api.isMaximized()) viewport.api.exitMaximized()
  if (viewport.api.location.type !== 'grid') viewport.api.moveTo({ group: dock.addGroup() })
  for (const panel of code) if (panel.group !== viewport.group) panel.api.moveTo({ group: viewport.group })
  for (const id of ['hierarchy', 'inspector', 'assistant', 'project', 'console', 'problems', 'search', 'build'] as const) addFixedPanel(dock, id, true)
  for (const id of ['inspector', 'project', 'viewport']) dock.getPanel(id)?.api.setActive()
}

export function showPanel(id: PanelId): void {
  if (!dock) return
  (dock.getPanel(id) ?? addFixedPanel(dock, id)).api.setActive()
}
registerPanelOpener(showPanel)

/** Opens the panel of a tool beside the inspector. */
export function showToolPanel(tool: string): void {
  if (!dock) return
  const id = TOOL + tool, open = dock.getPanel(id)
  if (open) { open.api.setActive(); return }
  const beside = ['inspector', 'assistant'].find(other => dock!.getPanel(other))
  dock.addPanel({ id, component: 'tool', title: editorTools.get(tool)?.title ?? tool, renderer: 'always', ...(beside ? { position: { referencePanel: beside, direction: 'within' } } : { position: { direction: 'right' }, initialWidth: 340 }) })
}

export function showCodePanel(path: string): void {
  if (!dock) return
  const id = CODE + path
  const existing = dock.getPanel(id)
  if (existing) { existing.api.setActive(); return }
  const neighbour = dock.panels.find(p => codePathOf(p.id) !== null)?.id ?? (dock.getPanel('viewport') ? 'viewport' : undefined)
  dock.addPanel({
    id, component: 'code', title: path.split('/').pop() ?? path, params: { path }, renderer: 'always',
    position: neighbour ? { referencePanel: neighbour, direction: 'within' } : undefined,
  })
}
/** Removes the panel without asking about unsaved changes. */
export function closeCodePanel(path: string): void {
  const panel = dock?.getPanel(CODE + path)
  if (panel) dock?.removePanel(panel)
}
export function closePanel(id: string): void {
  const panel = dock?.getPanel(id)
  if (panel) dock?.removePanel(panel)
}
export const fixedPanelIds = panelIds
