/** Adds everything about network games to the editor. */
import { isTauri } from '@tauri-apps/api/core'
import { stop } from '@/stores/scene'
import { reportError } from '@/stores/ui'
import { defineEditorTool } from '@/windows/registry'
import { networkPanel } from './panel'
import { startParties } from './party'

export function installNetwork(): () => void {
  const off = [defineEditorTool(networkPanel)]
  let gone = false
  if (isTauri()) startParties(stop).then(fn => { if (gone) fn(); else off.push(fn) }, e => reportError('Preparing games with several players', e))
  return () => { gone = true; for (const fn of off.splice(0)) fn() }
}
