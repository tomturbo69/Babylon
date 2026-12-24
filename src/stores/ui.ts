/** App-wide UI state: log, toasts, dialogs, context menu, command palette. No project knowledge. */
import { reactive } from 'vue'
import { errorMessage } from '@/lib/backend'

export type PanelId = 'viewport' | 'hierarchy' | 'inspector' | 'project' | 'console' | 'problems' | 'search' | 'assistant' | 'build' | 'settings'
export type LogLevel = 'info' | 'warn' | 'error' | 'action'
export interface LogSource { path?: string; line?: number; column?: number; entityId?: string }
export interface LogEntry { id: number; time: number; level: LogLevel; message: string; source?: LogSource; /** consecutive repeats */ count: number }
export interface Toast { id: number; message: string; level: LogLevel }
export interface ConfirmOptions { title: string; message: string; confirmLabel?: string; danger?: boolean }
export interface PromptOptions { title: string; message?: string; value?: string; confirmLabel?: string; /** Returns an error message, or null when valid. */ validate?: (value: string) => string | null }
export interface MenuItem { label: string; icon?: string; key?: string; danger?: boolean; disabled?: boolean; checked?: boolean; run?: () => void }
export type MenuEntry = MenuItem | { separator: true } | { heading: string }

type DialogRequest =
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (value: boolean) => void }
  | { kind: 'prompt'; options: PromptOptions; resolve: (value: string | null) => void }
  | { kind: 'save'; options: { title: string; message: string }; resolve: (value: SaveChoice) => void }
export type SaveChoice = 'save' | 'discard' | 'cancel'

const MAX_LOGS = 1000

export const ui = reactive({
  /** Oldest first. */
  logs: [] as LogEntry[],
  toasts: [] as Toast[],
  dialog: null as DialogRequest | null,
  contextMenu: null as { x: number; y: number; entries: MenuEntry[] } | null,
  palette: null as 'commands' | 'files' | null,
})

let nextId = 1
const dialogQueue: DialogRequest[] = []

export function log(level: LogLevel, message: string, source?: LogSource): void {
  const last = ui.logs[ui.logs.length - 1]
  if (last && last.level === level && last.message === message && last.source?.path === source?.path && last.source?.entityId === source?.entityId) {
    last.count++
    last.time = Date.now()
    return
  }
  ui.logs.push({ id: nextId++, time: Date.now(), level, message, source, count: 1 })
  if (ui.logs.length > MAX_LOGS) ui.logs.splice(0, ui.logs.length - MAX_LOGS)
}
export function clearLogs(): void { ui.logs.splice(0) }

export function toast(message: string, level: LogLevel = 'info'): void {
  const id = nextId++
  ui.toasts.push({ id, message, level })
  if (ui.toasts.length > 4) ui.toasts.shift()
  setTimeout(() => dismissToast(id), level === 'error' ? 8000 : 3200)
}
export function dismissToast(id: number): void {
  const index = ui.toasts.findIndex(t => t.id === id)
  if (index >= 0) ui.toasts.splice(index, 1)
}

/** Logs and shows a failure. */
export function reportError(context: string, e: unknown): void {
  const message = `${context}: ${errorMessage(e)}`
  console.error(context, e)
  log('error', message)
  toast(message, 'error')
}

function enqueue(request: DialogRequest): void {
  if (ui.dialog) dialogQueue.push(request)
  else ui.dialog = request
}
/** Called by DialogHost once the current dialog has been answered. */
export function nextDialog(): void { ui.dialog = dialogQueue.shift() ?? null }

export const confirmDialog = (options: ConfirmOptions): Promise<boolean> =>
  new Promise(resolve => enqueue({ kind: 'confirm', options, resolve }))
export const promptDialog = (options: PromptOptions): Promise<string | null> =>
  new Promise(resolve => enqueue({ kind: 'prompt', options, resolve }))
/** Save / Don't save / Cancel. */
export const saveChangesDialog = (options: { title: string; message: string }): Promise<SaveChoice> =>
  new Promise(resolve => enqueue({ kind: 'save', options, resolve }))

export function showContextMenu(event: MouseEvent, entries: MenuEntry[]): void {
  event.preventDefault()
  event.stopPropagation()
  ui.contextMenu = { x: event.clientX, y: event.clientY, entries }
}

let panelOpener: (id: PanelId) => void = () => {}
export function registerPanelOpener(fn: (id: PanelId) => void): void { panelOpener = fn }
export function openPanel(id: PanelId): void { panelOpener(id) }
