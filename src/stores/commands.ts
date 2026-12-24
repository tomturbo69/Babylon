/** Command registry and keyboard shortcuts. Menus, toolbar and palette all go through here. */
import { shallowReactive } from 'vue'
import { reportError, ui } from './ui'

export interface Command {
  id: string
  title: string
  category?: string
  /** e.g. 'Ctrl+Shift+S', 'F5', 'Delete'. Ctrl means Cmd on macOS. Several alternatives: ['Ctrl+Y', 'Ctrl+Shift+Z']. */
  key?: string | string[]
  /** Unavailable (greyed out, shortcut inert) while this returns false. */
  when?: () => boolean
  /** Whether the shortcut fires while typing in a field or code editor. Default: only keys with no text-editing meaning. */
  inInput?: boolean
  run: () => unknown
}

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
export const commands = shallowReactive(new Map<string, Command>())

/** Registering an existing id replaces it. Returns a disposer. */
export function registerCommand(command: Command): () => void {
  commands.set(command.id, command)
  return () => { if (commands.get(command.id) === command) commands.delete(command.id) }
}
export const isEnabled = (command: Command): boolean => command.when?.() ?? true

export async function runCommand(id: string): Promise<void> {
  const command = commands.get(id)
  if (!command || !isEnabled(command)) return
  try { await command.run() } catch (e) { reportError(command.title.replace(/…$/, ''), e) }
}

export const keysOf = (command: Command): string[] => command.key === undefined ? [] : Array.isArray(command.key) ? command.key : [command.key]
export function keyLabel(command: Command | undefined): string {
  const key = command && keysOf(command)[0]
  if (!key) return ''
  return isMac ? key.replace('Ctrl+', '⌘').replace('Shift+', '⇧').replace('Alt+', '⌥') : key
}

const normalize = (key: string): string => {
  const parts = key.toLowerCase().split('+')
  const main = parts.pop() ?? ''
  return `${parts.includes('ctrl') ? 'c' : ''}${parts.includes('alt') ? 'a' : ''}${parts.includes('shift') ? 's' : ''}:${main}`
}
const chordOf = (e: KeyboardEvent): string => {
  // Letters and digits by physical-independent key; Shift must not change what is matched.
  const main = e.key === ' ' ? 'space' : e.key.toLowerCase()
  return `${(isMac ? e.metaKey : e.ctrlKey) ? 'c' : ''}${e.altKey ? 'a' : ''}${e.shiftKey ? 's' : ''}:${main}`
}
/** Shortcuts that text fields and CodeMirror use themselves. */
const EDITING = new Set(['c:z', 'cs:z', 'c:y', 'c:x', 'c:c', 'c:v', 'c:a', 'c:d', 'c:f', 'c:g', 'c:h', 'c:/', 'c:enter', 'c:backspace', 'c:delete', 'c:[', 'c:]', 'c:home', 'c:end', 'c:arrowleft', 'c:arrowright', 'c:arrowup', 'c:arrowdown'])
const allowedWhileTyping = (chord: string): boolean =>
  /^s?:f\d+$/.test(chord) || (/^(c|a)/.test(chord) && !EDITING.has(chord))

export function isTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target.closest('.cm-editor')) return true
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  return target instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'range', 'color', 'submit'].includes(target.type)
}

/** Runs the matching command. Attach to window in the bubble phase so focused widgets go first. */
export function handleKeydown(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing || ui.dialog || ui.palette || ui.contextMenu) return false
  const chord = chordOf(e)
  const typing = isTextTarget(e.target)
  let known = false
  for (const command of commands.values()) {
    if (!keysOf(command).some(key => normalize(key) === chord)) continue
    if (typing && !(command.inInput ?? allowedWhileTyping(chord))) continue
    known = true
    if (!isEnabled(command)) continue
    e.preventDefault()
    if (!e.repeat || chord === 'c:z' || chord === 'c:y' || chord === 'cs:z') void runCommand(command.id)
    return true
  }
  // A disabled shortcut, or webview reload, must not fall through to the browser and lose work.
  if ((known && chord !== ':delete') || ['c:r', 'cs:r', ':f5', 'c:f5', 'c:p'].includes(chord)) e.preventDefault()
  return false
}
