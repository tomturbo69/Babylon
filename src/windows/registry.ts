/**
 * Extra panels that can be docked in the editor or opened as a window of their own, for example on a second screen.
 *
 * A panel is one Vue component with the props `state` and `run`. It never touches the scene itself: `state` is plain data made by the main
 * window, and `run(action, args)` asks the main window to do something. That is why the same component works in both places.
 */
import type { Component } from 'vue'
import type { ToolWindowId } from './panels'
import { registerCommand } from '@/stores/commands'
import { shallowReactive } from 'vue'

export interface EditorTool<S = unknown> {
  id: ToolWindowId | (string & {})
  title: string
  icon: string
  /** Size of its own window in pixels. */
  width?: number
  height?: number
  /** Plain JSON. Reactive: whenever something it reads changes, the panel gets the new value. */
  state(): S
  /** What the panel may ask for. */
  actions: Record<string, (args: never) => unknown>
}
/** Props of every panel component. */
export interface ToolPanelProps<S> { state: S; run: (action: string, args?: unknown) => void }
export type ToolPanel = Component

export const editorTools = shallowReactive(new Map<string, EditorTool>())
let openers: { dock(id: string): void; window(tool: EditorTool): Promise<void> } | null = null
export const setToolOpeners = (next: typeof openers): void => { openers = next }

export function defineEditorTool<S>(tool: EditorTool<S>): () => void {
  if (!/^[a-z][a-z0-9-]*$/.test(tool.id)) throw new Error(`"${tool.id}" cannot be the id of a tool: only small letters, digits and "-"`)
  editorTools.set(tool.id, tool as EditorTool)
  const off = [
    registerCommand({ id: `panel.${tool.id}`, title: tool.title, category: 'Tools', run: () => openTool(tool.id, false) }),
    registerCommand({ id: `panelWindow.${tool.id}`, title: `${tool.title} in Own Window`, category: 'Tools', run: () => openTool(tool.id, true) }),
  ]
  return () => { off.forEach(fn => fn()); if (editorTools.get(tool.id) === (tool as EditorTool)) editorTools.delete(tool.id) }
}
export async function openTool(id: string, ownWindow: boolean): Promise<void> {
  const tool = editorTools.get(id)
  if (!tool) throw new Error(`There is no tool "${id}". Available: ${[...editorTools.keys()].join(', ')}`)
  if (!openers) throw new Error('Open a project first')
  if (ownWindow) await openers.window(tool); else openers.dock(id)
}
export async function runToolAction(id: string, action: string, args: unknown): Promise<unknown> {
  const fn = editorTools.get(id)?.actions[action]
  if (!fn) throw new Error(`The tool "${id}" has no action "${action}"`)
  return fn(args as never)
}
export const snapshot = <T>(value: T): T => JSON.parse(JSON.stringify(value ?? null)) as T
