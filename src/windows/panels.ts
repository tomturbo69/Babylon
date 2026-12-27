/** The component of every tool panel. Loaded by the main window and by the tool windows, so it must not import the stores. */
import type { Component } from 'vue'

const PANELS = {
  streets: () => import('@/streets/StreetsPanel.vue'),
  network: () => import('@/net/NetworkPanel.vue'),
} satisfies Record<string, () => Promise<{ default: Component }>>
export type ToolWindowId = keyof typeof PANELS
export const toolPanels: Record<string, (() => Promise<{ default: Component }>) | undefined> = PANELS
/** Label of the Tauri window of a tool. */
export const LABEL = 'tool-'
export const toolOfLabel = (label: string): string | null => (label.startsWith(LABEL) ? label.slice(LABEL.length) : null)

/** Messages between the windows. */
export interface ToolRequest { id: string; action: string; args: unknown }
export interface ToolState { id: string; title: string; state: unknown; project: string | null }
export const EVENTS = { hello: 'tool-window:hello', run: 'tool-window:run', state: 'tool-window:state', error: 'tool-window:error' } as const
