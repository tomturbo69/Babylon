/** The main window's side of the tool windows: opens them, sends them state and does what they ask for. */
import { watch } from 'vue'
import { isTauri } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import { showToolPanel } from '@/layout'
import { backend, errorMessage } from '@/lib/backend'
import { project } from '@/stores/project'
import { reportError } from '@/stores/ui'
import { EVENTS, LABEL, type ToolRequest, type ToolState } from './panels'
import { editorTools, runToolAction, setToolOpeners, snapshot } from './registry'

export async function startToolWindows(): Promise<() => void> {
  /** Windows that said hello, with what keeps them up to date. */
  const open = new Map<string, () => void>()
  const send = (id: string): void => {
    const tool = editorTools.get(id)
    if (!tool) return
    let state: unknown = null
    try { state = snapshot(tool.state()) } catch (e) { reportError(tool.title, e) }
    const message: ToolState = { id, title: tool.title, state, project: project.info?.settings.name ?? null }
    // The window may just have been closed.
    emitTo(LABEL + id, EVENTS.state, message).catch(() => { open.get(id)?.(); open.delete(id) })
  }
  const connect = (id: string): void => {
    open.get(id)?.()
    let queued = false
    const stop = watch(() => { const tool = editorTools.get(id); return [tool && JSON.stringify(tool.state()), project.info?.settings.name] }, () => {
      if (queued) return
      queued = true
      requestAnimationFrame(() => { queued = false; send(id) })
    })
    open.set(id, stop)
    send(id)
  }
  setToolOpeners({
    dock: showToolPanel,
    window: async tool => {
      if (!isTauri()) { showToolPanel(tool.id); return }
      await backend.openToolWindow(tool.id, tool.title, tool.width ?? 380, tool.height ?? 760)
    },
  })
  const off = isTauri() ? await Promise.all([
    listen<string>(EVENTS.hello, e => connect(e.payload)),
    listen<ToolRequest>(EVENTS.run, async ({ payload: { id, action, args } }) => {
      try { await runToolAction(id, action, args) } catch (e) { reportError(editorTools.get(id)?.title ?? id, e); void emitTo(LABEL + id, EVENTS.error, errorMessage(e)).catch(() => {}) }
    }),
  ]) : []
  return () => { for (const fn of off) fn(); for (const stop of open.values()) stop(); setToolOpeners(null) }
}
