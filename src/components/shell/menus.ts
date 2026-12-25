import { commands, isEnabled, keyLabel, runCommand } from '@/stores/commands'
import { layoutState } from '@/layout'
import { sceneState } from '@/stores/scene'
import type { MenuEntry } from '@/stores/ui'
import { viewportTools } from '@/viewport/tools'
import { editorTools } from '@/windows/registry'
import { SPAWN } from './appCommands'

const separator: MenuEntry = { separator: true }
/** Menu item for a command: label, shortcut and availability come from the registry. */
export function item(id: string, icon?: string, checked?: boolean): MenuEntry {
  const command = commands.get(id)
  return { label: command?.title ?? id, icon, key: keyLabel(command), checked, disabled: !command || !isEnabled(command), run: () => void runCommand(id) }
}
export function spawnEntries(): MenuEntry[] {
  return (['3D Objects', 'Lights', 'Other'] as const).flatMap(group => [{ heading: group }, ...SPAWN.filter(s => s.group === group).map(s => item(`gameObject.${s.id}`, s.icon))])
}

export const MENUS: { title: string; entries: () => MenuEntry[] }[] = [
  { title: 'File', entries: () => [
    item('file.newProject', 'fa-solid fa-folder-plus'), item('file.openProject', 'fa-solid fa-folder-open text-amber-400'), item('file.importTemplate', 'fa-solid fa-upload text-emerald-400'), separator,
    item('file.newScene', 'fa-solid fa-file'), item('file.quickOpen', 'fa-solid fa-magnifying-glass'), separator,
    item('file.save', 'fa-solid fa-floppy-disk text-sky-400'), item('file.saveAll'), separator,
    item('file.inspectScene', 'fa-solid fa-code text-amber-400'), item('file.reveal', 'fa-solid fa-arrow-up-right-from-square'), separator,
    item('file.closeProject', 'fa-solid fa-xmark'),
  ] },
  { title: 'Edit', entries: () => [
    item('edit.undo', 'fa-solid fa-rotate-left'), item('edit.redo', 'fa-solid fa-rotate-right'), separator,
    item('edit.duplicate', 'fa-regular fa-copy'), item('edit.delete', 'fa-solid fa-trash'), item('edit.selectAll'), item('edit.deselect'), separator,
    item('edit.findInFiles', 'fa-solid fa-magnifying-glass'), item('edit.commandPalette', 'fa-solid fa-terminal'), separator,
    item('edit.projectSettings', 'fa-solid fa-gear'),
  ] },
  { title: 'GameObject', entries: () => [...spawnEntries(), separator, item('gameObject.savePrefab', 'fa-solid fa-box-archive text-sky-400')] },
  { title: 'Tools', entries: () => [
    ...[...viewportTools.values()].map(t => item(`tool.${t.id}`, t.icon, sceneState.tool === t.id)), separator,
    ...[...editorTools.values()].flatMap(t => [item(`panel.${t.id}`, t.icon, layoutState.openPanels.includes(`tool:${t.id}`)), item(`panelWindow.${t.id}`, 'fa-solid fa-up-right-from-square')]),
  ] },
  { title: 'Window', entries: () => [
    ...(['viewport', 'hierarchy', 'inspector', 'project', 'console', 'problems', 'search', 'assistant', 'build', 'settings'] as const).map(id => item(`window.${id}`, undefined, layoutState.openPanels.includes(id))),
    separator, item('window.resetLayout', 'fa-solid fa-table-columns'),
  ] },
  { title: 'Build', entries: () => [
    item('build.open', 'fa-solid fa-hammer text-emerald-400'), separator,
    item('scene.play', sceneState.playState === 'stopped' ? 'fa-solid fa-play text-emerald-400' : 'fa-solid fa-stop text-red-400'), item('scene.pause', 'fa-solid fa-pause'),
  ] },
  { title: 'Help', entries: () => [item('help.shortcuts', 'fa-regular fa-keyboard'), item('help.babylon', 'fa-solid fa-book'), separator, item('help.mcp', 'fa-solid fa-plug text-sky-400'), separator, item('help.about', 'fa-solid fa-circle-info')] },
]
