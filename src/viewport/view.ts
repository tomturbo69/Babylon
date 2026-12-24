/** Lets code outside the viewport (menus, creation helpers) reach the live viewport without depending on Babylon. */
import type { Vec3 } from '@studio/runtime/types'

export type ViewPreset = 'persp' | 'top' | 'front' | 'side'
export interface ViewControl { pivot(): Vec3; preset(p: ViewPreset): void; focusSelection(): void }
let control: ViewControl | null = null
export const setViewControl = (c: ViewControl | null): void => { control = c }
export const viewPivot = (): Vec3 => control?.pivot() ?? { x: 0, y: 1, z: 0 }
export const setViewPreset = (p: ViewPreset): void => control?.preset(p)
export const focusSelection = (): void => control?.focusSelection()
