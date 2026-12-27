/** What the grammars of the buildings share to place things on a facade. */
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { type P3, plus } from './shape'

export type Rgb = readonly [number, number, number]
export const rgb = (hex: string): Rgb => { const c = Color3.FromHexString(hex).toLinearSpace(); return [c.r, c.g, c.b] }
/** One side of the building. Points are given by metres to the right along it, height, and distance in front of it. */
export interface Side { origin: P3; right: P3; out: P3; width: number; front: boolean }
export const on = (s: Side, x: number, y: number, z = 0): P3 => plus(s.origin, [s.right, x], [[0, 1, 0], y], [s.out, z])
