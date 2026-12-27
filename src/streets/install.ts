/** Adds everything about streets to the editor. */
import { registerViewportTool } from '@/viewport/tools'
import { defineEditorTool } from '@/windows/registry'
import { areaTool } from './areas'
import { streetPanel } from './panel'
import { watchGround } from './state'
import { streetsTool } from './tool'

export function installStreets(): () => void {
  const off = [registerViewportTool(areaTool), registerViewportTool(streetsTool), defineEditorTool(streetPanel), watchGround()]
  return () => { for (const fn of off) fn() }
}
