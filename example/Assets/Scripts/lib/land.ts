import type { Point } from './net'

/** Grid of tools/land/design.py: corner, metres between points, points on each side. */
const X0 = -5600, Z0 = -4200, CELL = 10, N = 1241
let heights: Int16Array | null = null, woods: Uint8Array | null = null, crops: Uint8Array | null = null

/** Shape and growth of the country around Bangkok, made by tools/land/build.py. */
export async function loadLand(url: string): Promise<void> {
  if (heights) return
  const data = await (await fetch(url)).arrayBuffer(), n = N * N
  heights = new Int16Array(data, 0, n); woods = new Uint8Array(data, n * 2, n); crops = new Uint8Array(data, n * 3, n)
}
function sample(map: Int16Array | Uint8Array | null, x: number, z: number, outside: number): number {
  const u = (x - X0) / CELL, v = (z - Z0) / CELL, i = Math.floor(u), j = Math.floor(v)
  if (!map || i < 0 || j < 0 || i >= N - 1 || j >= N - 1) return outside
  const f = u - i, g = v - j, k = j * N + i
  return (map[k]! * (1 - f) + map[k + 1]! * f) * (1 - g) + (map[k + N]! * (1 - f) + map[k + N + 1]! * f) * g
}
/** Metres above the streets of Bangkok, about; roads and houses may differ a little. Before the map is there everything is flat. */
export const landHeight = (x: number, z: number): number => heights ? sample(heights, x, z, -11 * 32) / 32 : 0
/** 0 = no trees, 1 = dense jungle. */
export const forest = (x: number, z: number): number => sample(woods, x, z, 0) / 255
/** Whether anything may grow there at all: not on roads, runways and houses. */
export function wild(x: number, z: number): boolean {
  const i = Math.floor((x - X0) / CELL), j = Math.floor((z - Z0) / CELL), k = j * N + i
  return !!woods && i >= 0 && j >= 0 && i < N - 1 && j < N - 1 && !!(woods[k]! && woods[k + 1]! && woods[k + N]! && woods[k + N + 1]!)
}
/** Height of the water of the mountain lake where it is, see LAKE in tools/land/design.py. */
export const lakeAt = (x: number, z: number): number | null => Math.hypot((x + 420) / 640, (z - 4760) / 400) < 1.4 && landHeight(x, z) < 45.2 ? 45.6 : null
export const field = (x: number, z: number): number => sample(crops, x, z, 0) / 255
export const landReady = (): boolean => !!heights
/** The nearest dry ground around a place. */
export function dryLand(p: Point): Point | null {
  if (!heights) return null
  for (let r = 0; r < 3000; r += 10) for (let k = 0, n = Math.max(1, Math.round(r / 6)); k < n; k++) {
    const a = k / n * Math.PI * 2, x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r
    if (landHeight(x, z) > -0.4 && lakeAt(x, z) === null) return { x: x + Math.sin(a) * 3, z: z + Math.cos(a) * 3 }
  }
  return null
}
