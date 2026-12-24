/**
 * The street grid. Scripts and tools/build-world.mjs both read this file, so the scene and the AI always agree.
 * Roads run along x = roadLine(i) and z = roadLine(i); block (i, j) lies between roads i and i + 1.
 */
export const BLOCKS = 7
export const PITCH = 90
export const ROAD = 16
export const HALF = (BLOCKS * PITCH) / 2
/** Edge of the island. Beyond it is the sea. */
export const LAND = HALF + 50
export const CURB = 0.15
/** Distance of the two lanes on each side from the centre line. */
export const LANES = [2.2, 5.8] as const
/** Half size of the square people walk around each block. */
export const WALK = PITCH / 2 - ROAD / 2 - 1.8

/** Height of the sea. */
export const SEA = -1.3
/** The airport island in the west: w along x, l along z. `runway` is the x of its centre line. */
export const AIRFIELD = { x: -LAND - 115, z: 0, w: 230, l: 680, runway: -LAND - 165 } as const

/** Floodlight masts on the apron and in the fort. Airfield.pbr.glsl has the same list. */
export const FLOODS = [[-408, -94], [-408, -44], [-408, 44], [-408, 94], [-432, 247], [-404, 247], [-462, 212], [-374, 212]] as const
/** Lamps at the marina, also in Street.pbr.glsl. */
export const PIER_LAMPS = [[-8, -LAND + 5], [8, -LAND + 5]] as const

export const roadLine = (i: number): number => i * PITCH - HALF
export const blockCenter = (i: number): number => roadLine(i) + PITCH / 2

export type BlockKind = 'docks' | 'beach' | 'park' | 'downtown' | 'suburb' | 'midtown' | 'hospital' | 'police' | 'bank' | 'guns' | 'garage'
const SPECIAL: Record<string, BlockKind> = { '1,2': 'hospital', '5,3': 'police', '2,4': 'bank', '4,1': 'guns', '5,1': 'garage' }
export function blockKind(i: number, j: number): BlockKind {
  const special = SPECIAL[`${i},${j}`]
  if (special) return special
  if (i === 6) return 'docks'
  if (j === 0) return 'beach'
  if (i === 3 && (j === 3 || j === 1)) return 'park'
  if (i >= 2 && i <= 4 && j >= 2 && j <= 4) return 'downtown'
  if (i === 0 || j === 6) return 'suburb'
  return 'midtown'
}

export interface Place { name: string; x: number; z: number; /** Minimap letter and colour. */ icon: string; color: string }
const at = (i: number, j: number, dx: number, dz: number) => ({ x: blockCenter(i) + dx, z: blockCenter(j) + dz })
/** dx/dz put each place on the pavement in front of its building. */
export const PLACES = {
  start: { name: 'Ocean Drive', ...at(3, 1, 0, -35), icon: '', color: '#ffffff' },
  hospital: { name: 'Hospital', ...at(1, 2, 0, -34), icon: 'H', color: '#ff5d73' },
  police: { name: 'Police station', ...at(5, 3, 0, -34), icon: 'P', color: '#5aa9ff' },
  bank: { name: 'Bay National Bank', ...at(2, 4, 0, -34), icon: '$', color: '#7dff8a' },
  guns: { name: 'Gun shop', ...at(4, 1, 0, -34), icon: 'G', color: '#ffd166' },
  garage: { name: 'Respray garage', ...at(5, 1, 34.5, 0), icon: 'R', color: '#c792ff' },
  club: { name: 'Moonlight Club', ...at(2, 1, 0, -34), icon: 'C', color: '#ff8fd0' },
  airport: { name: 'Airport', x: AIRFIELD.x + 85, z: 0, icon: 'A', color: '#9fd8ff' },
  base: { name: 'Fort Neon', x: AIRFIELD.x + 60, z: 235, icon: 'M', color: '#b6c27a' },
  marina: { name: 'Marina', x: 0, z: -LAND + 6, icon: 'B', color: '#7fe3d6' },
  docks: { name: 'Docks', ...at(6, 5, 0, 0), icon: '', color: '#ffffff' },
} satisfies Record<string, Place>
