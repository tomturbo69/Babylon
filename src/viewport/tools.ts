/**
 * Tools that take part in what the mouse and keyboard do in the 3D view. The editor's own ones (streets) and extensions register here;
 * a toolbar button, a command and a shortcut come with it.
 */
import { shallowReactive } from 'vue'
import type { Camera } from '@babylonjs/core/Cameras/camera'
import type { Scene } from '@babylonjs/core/scene'
import type { Vec3 } from '@studio/runtime/types'
import { registerCommand } from '@/stores/commands'
import { sceneState } from '@/stores/scene'

export interface ViewportPointer {
  /** Pixels from the top left of the view. */
  x: number; y: number
  /** 0 left, 1 middle, 2 right. */
  button: number
  shift: boolean; ctrl: boolean; alt: boolean
  ray: { origin: Vec3; direction: Vec3 }
  /** The ground below the pointer, whatever stands on it; without any, the level plane at height 0. Null above the horizon. */
  ground: Vec3 | null
  /** Where the pointer meets the level plane at height `y`. */
  atHeight(y: number): Vec3 | null
  /** The entity below the pointer. */
  pick(): string | null
}
/** What a tool can ask of the view it works in. */
export interface ToolView {
  /** For handles and previews. It is drawn over the scene and is not part of it. */
  readonly overlay: Scene
  readonly scene: Scene
  readonly camera: Camera
  /** Position in pixels, or null behind the camera. */
  project(p: Vec3): { x: number; y: number } | null
  /** World size of one pixel at a point. */
  pixelSize(p: Vec3): number
  /** Height of the ground, see `GroundProbe`. */
  groundAt(x: number, z: number, y?: number): number | null
}
export interface ViewportTool {
  id: string
  title: string
  icon: string
  key?: string
  /** One line about what the mouse does now. Shown at the bottom of the view; may read reactive state. */
  hint?(): string
  activate?(view: ToolView): void
  deactivate?(): void
  /** Return true to keep the event: the camera does not turn, and `pointerMove` and `pointerUp` of this press follow. */
  pointerDown?(p: ViewportPointer): boolean | void
  pointerMove?(p: ViewportPointer, pressed: boolean): void
  pointerUp?(p: ViewportPointer): void
  /** A press and release in one place that `pointerDown` did not keep. Return true if it was used; else a left click selects. */
  click?(p: ViewportPointer): boolean | void
  doubleClick?(p: ViewportPointer): boolean | void
  /** Before the editor's shortcuts. Return true if the key was used. */
  keyDown?(e: KeyboardEvent): boolean | void
  /** Every frame, to keep handles at a constant size on screen. */
  update?(view: ToolView): void
  cursor?(): string
}

export const viewportTools = shallowReactive(new Map<string, ViewportTool>())
const BUILT_IN = ['select', 'move', 'rotate', 'scale']
/** Registering an id again replaces the tool. Returns a disposer. */
export function registerViewportTool(tool: ViewportTool): () => void {
  if (BUILT_IN.includes(tool.id)) throw new Error(`"${tool.id}" is one of the editor's own tools`)
  viewportTools.set(tool.id, tool)
  const command = registerCommand({ id: `tool.${tool.id}`, title: `${tool.title} Tool`, category: 'Scene', key: tool.key, when: () => !!sceneState.doc && sceneState.playState === 'stopped', run: () => { sceneState.tool = tool.id } })
  return () => {
    command()
    if (viewportTools.get(tool.id) !== tool) return
    if (sceneState.tool === tool.id) sceneState.tool = 'move'
    viewportTools.delete(tool.id)
  }
}
export const activeTool = (): ViewportTool | null => viewportTools.get(sceneState.tool) ?? null
/** Marks entities as ground, or as anything but, for measuring. */
export const GROUND_TAG = 'ground', NOT_GROUND_TAG = 'not-ground'
