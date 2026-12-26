import { EngineStore, type Scene, type Vector3 } from '@babylonjs/core'
import { MAP } from './bangkok-map'
import { BKK } from './bangkok-places'
import { COUNTRY } from './country-map'
import { dryLand, landHeight, landReady } from './land'
import { RAIL } from './bangkok-rail'
import { WINS } from './bangkok-wins'
import * as miami from './layout'
import type { Place } from './layout'
import { Net, Walks, dense, type Point, type Spot3, type Street } from './net'
import { CAST, THAI, type Part } from './people'

export type PlaceId = keyof typeof miami.PLACES
export interface LampSpot { x: number; y: number; z: number; flood?: boolean }
/** Everything scripts have to know about the town they run in. */
export interface Town {
  /** True in Bangkok, false in Neon Bay. */
  bangkok: boolean
  places: Record<PlaceId, Place>
  net: Net; walks: Walks
  airfield: { x: number; z: number; w: number; l: number; runway: number }
  /** What the shaders of the airfield were made for; it stands so far away from there. */
  shift: number
  /** Metres from the middle of the street where cars stand at the kerb; null where they may not. */
  kerb(s: Street, bike: boolean): number | null
  /** Streets here have so many moving cars, parked ones and people. */
  crowd: { cars: number; parked: number; people: number }
  cars: readonly string[]; standing: readonly string[]; police: string; taxis: readonly string[]
  cast: Record<Part, readonly string[]>
  /** Who drives motorcycle taxis. */
  winners: readonly string[]
  /** Vehicles at the kerb where the game begins: kind, x, z and direction. */
  starters: readonly (readonly [string, number, number, number])[]
  /** Where motorcycle taxis wait: x, z and direction in degrees. */
  wins: readonly (readonly [number, number, number])[]
  lampsNear(at: Point): readonly LampSpot[]
  inCity(p: Point): boolean
  onLand(p: Point): boolean
  /** The nearest dry place for someone who fell into the water. */
  ashore(p: Point): Point
  /** Map of the whole town: middle and width in metres. */
  view: { x: number; z: number; w: number }
  /** Whether grass grows here. */
  lawn(x: number, z: number): boolean
  goods: readonly (readonly [goods: string, x: number, z: number])[]
  tapes: readonly (readonly [x: number, z: number, roof?: 1])[]
}

const cells = (list: readonly LampSpot[], size: number) => {
  const map = new Map<string, LampSpot[]>()
  for (const l of list) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const key = `${Math.floor(l.x / size) + a},${Math.floor(l.z / size) + b}`, c = map.get(key); if (c) c.push(l); else map.set(key, [l]) }
  return (p: Point): readonly LampSpot[] => map.get(`${Math.floor(p.x / size)},${Math.floor(p.z / size)}`) ?? []
}

function neonBay(): Town {
  const { BLOCKS, ROAD, HALF, LAND, AIRFIELD, PLACES, WALK, CURB, FLOODS, PIER_LAMPS, roadLine, blockCenter, blockKind } = miami, n = BLOCKS + 1
  const nodes: (Spot3 & { signal?: number })[] = [], streets: Street[] = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) nodes.push({ x: roadLine(i), y: 0, z: roadLine(j), signal: i * n + j })
  const street = { lanes: 1, width: ROAD, kind: 2, offsets: [miami.LANES[0]] }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { if (i < BLOCKS) streets.push({ ...street, a: i * n + j, b: (i + 1) * n + j }); if (j < BLOCKS) streets.push({ ...street, a: i * n + j, b: i * n + j + 1 }) }
  // The bridge to the airport island, from the road in the west.
  const at = roadLine(1) + (-180 - roadLine(1)), low = Math.floor((-180 + HALF) / 90), gate = nodes.length
  nodes.push({ x: -HALF, y: 0, z: at }, { x: AIRFIELD.x + AIRFIELD.w / 2 - 8, y: 0, z: at })
  streets.push({ ...street, a: low, b: gate, quiet: true }, { ...street, a: gate, b: low + 1, quiet: true }, { ...street, a: gate, b: gate + 1, quiet: true })
  const walks = [], lamps: LampSpot[] = [...FLOODS.map(([x, z]) => ({ x, y: 13.6, z, flood: true })), ...PIER_LAMPS.map(([x, z]) => ({ x, y: 6.1, z }))]
  for (let i = 0; i < BLOCKS; i++) for (let j = 0; j < BLOCKS; j++) {
    const x = blockCenter(i), z = blockCenter(j)
    walks.push({ closed: true, at: dense([x - WALK, z - WALK, x + WALK, z - WALK, x + WALK, z + WALK, x - WALK, z + WALK], true) })
    for (const a of [38.4, -38.4]) for (const b of [20, -20]) lamps.push({ x: x + a, y: CURB + 6.1, z: z + b }, { x: x + b, y: CURB + 6.1, z: z + a })
  }
  const P = PLACES
  return {
    bangkok: false, places: PLACES, net: new Net(nodes, streets, 1), walks: new Walks(walks), airfield: AIRFIELD, shift: 0, kerb: s => s.quiet ? null : miami.LANES[1] + 0.75,
    crowd: { cars: 20, parked: 16, people: 34 }, police: 'Police', taxis: ['Taxi'], cast: CAST, wins: [], winners: [], starters: (['Superbike', 'Chopper', 'Enduro'] as const).map((k, n) => [k, PLACES.start.x + 4.4 + n * 1.7, PLACES.start.z - 4.3, 2.55]),
    cars: ['Sedan', 'Taxi', 'Superbike', 'Hatch', 'Suv', 'Chopper', 'Muscle', 'Pickup', 'Sedan', 'Coupe', 'Enduro', 'Van', 'Limo', 'Spider', 'Ambulance', 'Taxi'],
    standing: ['Coupe', 'Stiletto', 'Chopper', 'Hatch', 'Muscle', 'Superbike', 'Spider', 'Pickup', 'Sedan', 'Enduro', 'Suv'],
    lampsNear: cells(lamps, 64),
    inCity: p => Math.abs(p.x) < HALF + 8 && Math.abs(p.z) < HALF + 8,
    onLand: p => (Math.abs(p.x) < LAND && Math.abs(p.z) < LAND) || (Math.abs(p.x - AIRFIELD.x) < AIRFIELD.w / 2 && Math.abs(p.z) < AIRFIELD.l / 2),
    ashore: p => { const c = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)), A = AIRFIELD; return { x: p.x < A.x + A.w / 2 + 25 ? c(p.x, A.x - A.w / 2 + 8, A.x + A.w / 2) : c(p.x, -318, 318), z: c(p.z, -318, 318) } },
    view: { x: -125, z: 0, w: 1010 },
    lawn: (x, z) => {
      const i = Math.floor((x + HALF) / miami.PITCH), j = Math.floor((z + HALF) / miami.PITCH)
      if (i < 0 || j < 0 || i >= BLOCKS || j >= BLOCKS) return false
      const dx = Math.abs(x - blockCenter(i)), dz = Math.abs(z - blockCenter(j)), kind = blockKind(i, j)
      if (Math.max(dx, dz) > 32.9) return false
      if (kind === 'park') return Math.hypot(dx, dz) > 6.8
      if (kind === 'suburb') return !(Math.abs(dx - 17) < 0.85 && dz > 24) && !(Math.abs(dx - 8.4) < 1.68 && dz > 11.9)
      return kind === 'beach'
    },
    goods: [['health', P.hospital.x + 4, P.hospital.z], ['armor', P.police.x + 5, P.police.z], ['pistol', P.start.x - 5, P.start.z], ['smg', P.docks.x - 34, P.docks.z], ['shotgun', P.start.x + 34, P.start.z + 96], ['rifle', P.docks.x, P.docks.z - 90],
      ['magnum', P.police.x + 12, P.police.z], ['sniper', P.airport.x + 6, 40], ['grenade', P.base.x, P.base.z - 12], ['c4', P.docks.x + 20, P.docks.z - 180], ['molotov', P.marina.x + 14, P.marina.z + 20], ['launcher', 0, P.start.z + 226], ['health', -270, 270], ['armor', 90, 270], ['health', 34, -270], ['armor', -180, -124]],
    tapes: [
      // Gardens
      [-270, -180], [-270, 0], [-270, 180], [-90, 270], [0, 270], [180, 270],
      // Parks, alleys and the spaces between the towers
      [12, -12], [-14, -170], [-180, 90], [-180, 180], [90, 180], [180, 90], [180, -90], [-90, 0], [90, 0], [0, 90],
      // The shore, the jetties and the corners of the island
      [24, -LAND - 31], [-255, -HALF - 40], [LAND - 5, -LAND + 5], [LAND - 5, LAND - 5], [-LAND + 6, LAND - 5],
      // Docks
      [270, 90], [270, -180],
      // Airfield and fort
      [AIRFIELD.x + 88, -70], [AIRFIELD.runway, -325], [AIRFIELD.x + 62, 268],
      // Only from the air
      [AIRFIELD.x + 92, 24, 1], [-73, 17, 1], [107, -73, 1], [17, 107, 1],
    ],
  }
}

/** Edges of the map of Bangkok, see tools/bangkok/plan.py. */
export const EDGE = { x0: -2050, z0: -930, x1: 1990, z1: 1090 } as const
/** Whether a place lies inside a ring of x, z, x, z ... */
export function within(x: number, z: number, ring: readonly number[]): boolean {
  let odd = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) { const zi = ring[i + 1]!, zj = ring[j + 1]!; if (zi > z !== zj > z && x < (ring[j]! - ring[i]!) * (z - zi) / (zj - zi) + ring[i]!) odd = !odd }
  return odd
}
function bangkok(): Town {
  const nodes: (Spot3 & { signal?: number })[] = [], streets: Street[] = [], { AIRFIELD } = miami, shift = BKK.shift
  for (let k = 0; k < MAP.nodes.length; k += 3) nodes.push({ x: MAP.nodes[k]!, y: MAP.nodes[k + 1]!, z: MAP.nodes[k + 2]!, signal: MAP.signals[k / 3]! })
  for (const [a, b, lanes, one, kind, width, name, ...m] of MAP.edges as [number, number, number, number, number, number, number, ...number[]][]) {
    const mid: Spot3[] = []
    for (let k = 0; k < m.length; k += 3) mid.push({ x: m[k]!, y: m[k + 1]!, z: m[k + 2]! })
    const offsets = MAP.offsets[streets.length]
    streets.push({ a, b, mid, lanes: offsets?.length ?? lanes, one: !!one, kind, width, name: MAP.names[name]!, offsets })
  }
  // The country around: gates of the town are numbered -1, -2 ...
  const base = nodes.length, corner = (k: number) => k < 0 ? -1 - k : base + k
  for (let k = 0; k < COUNTRY.nodes.length; k += 3) nodes.push({ x: COUNTRY.nodes[k]!, y: COUNTRY.nodes[k + 1]!, z: COUNTRY.nodes[k + 2]! })
  for (const [a, b, lanes, one, kind, width, name, ...m] of COUNTRY.edges as [number, number, number, number, number, number, number, ...number[]][]) {
    const mid: Spot3[] = []
    for (let k = 0; k < m.length; k += 3) mid.push({ x: m[k]!, y: m[k + 1]!, z: m[k + 2]! })
    streets.push({ a: corner(a), b: corner(b), mid, lanes, one: !!one, kind, width, name: COUNTRY.names[name]! })
  }
  const lamps: LampSpot[] = []
  for (let k = 0; k < MAP.lamps.length; k += 3) { const t = MAP.lamps[k + 2]! * Math.PI / 180; lamps.push({ x: MAP.lamps[k]! + Math.sin(t) * 2, y: 6.2, z: MAP.lamps[k + 1]! + Math.cos(t) * 2 }) }
  for (let k = 0; k < COUNTRY.lamps.length; k += 3) lamps.push({ x: COUNTRY.lamps[k]!, y: COUNTRY.lamps[k + 1]!, z: COUNTRY.lamps[k + 2]! })
  for (const [x, z] of miami.FLOODS) lamps.push({ x: x + shift, y: 13.6, z, flood: true })
  const airfield = { ...AIRFIELD, x: AIRFIELD.x + shift, runway: AIRFIELD.runway + shift }, onField = (p: Point) => Math.abs(p.x - airfield.x) < airfield.w / 2 && Math.abs(p.z) < airfield.l / 2
  const inCity = (p: Point) => p.x > EDGE.x0 && p.x < EDGE.x1 && p.z > EDGE.z0 && p.z < EDGE.z1
  const places = {} as Record<PlaceId, Place>
  for (const [id, p] of Object.entries(BKK.places)) places[id as PlaceId] = p
  const dry = (p: Point) => !BKK.river.some(r => within(p.x, p.z, r))
  return {
    bangkok: true, places, net: new Net(nodes, streets, -1), walks: new Walks([...MAP.paths, ...COUNTRY.paths].map(([closed, ...at]) => ({ closed: !!closed, at: dense(at, !!closed) }))), airfield, shift,
    // Side streets are too narrow for that, big ones have a lane for it.
    kerb: (s, bike) => bike ? (s.kind < 5 ? s.width / 2 + 0.7 : null) : s.kind < 5 && s.lanes > 2 ? s.width / 2 - 1.3 : null,
    crowd: { cars: 30, parked: 16, people: 46 }, police: 'ThaiPolice', taxis: ['ThaiTaxi', 'ThaiTaxiDuo', 'TukTuk'], cast: THAI, wins: WINS, winners: THAI.win, starters: BKK.kerbs,
    cars: ['ThaiTaxi', 'WinBike', 'ThaiTaxiDuo', 'Altis', 'WinBike', 'TukTuk', 'ThaiPickup', 'ThaiTaxi', 'DeliveryBike', 'ThaiSuv', 'ThaiTaxiDuo', 'WinBike', 'CityBus', 'ThaiTaxi', 'TukTuk', 'Altis', 'WinBike', 'ThaiTaxi', 'DeliveryBike', 'ThaiPickup', 'ThaiTaxiDuo', 'Altis', 'WinBike', 'ThaiSuv', 'ThaiTaxi', 'TukTuk', 'CityBus', 'WinBike', 'Van', 'ThaiTaxiDuo'],
    standing: ['WinBike', 'ThaiTaxi', 'TukTuk', 'WinBike', 'DeliveryBike', 'Altis', 'WinBike', 'ThaiPickup', 'DeliveryBike', 'TukTuk', 'Superbike', 'ThaiSuv', 'WinBike', 'Enduro', 'ThaiTaxiDuo', 'WinBike'],
    lampsNear: cells(lamps, 64), inCity, onLand: p => onField(p) || (inCity(p) || !landReady() ? dry(p) : landHeight(p.x, p.z) > -1.2),
    ashore: p => { const land = inCity(p) ? null : dryLand(p); if (land) return land; let best: Point = places.start, least = Infinity; for (const l of MAP.paths) for (let k = 1; k < l.length; k += 2) { const d = Math.hypot(l[k]! - p.x, l[k + 1]! - p.z); if (d < least) { least = d; best = { x: l[k]!, z: l[k + 1]! } } } return best },
    view: { x: 600, z: 2000, w: 12600 }, lawn: (x, z) => BKK.green.some(g => within(x, z, g)), goods: BKK.goods, tapes: BKK.tapes,
  }
}
export { RAIL, MAP, BKK, COUNTRY }

let made: { scene: Scene | null; town: Town } | null = null
/** The town of the scene that runs. Bangkok is told by the entity of that name. */
export function town(): Town {
  const scene = EngineStore.LastCreatedScene
  if (made?.scene === scene) return made!.town
  return (made = { scene, town: scene?.transformNodes.some(n => n.name === 'Bangkok') || scene?.meshes.some(m => m.name === 'Bangkok') ? bangkok() : neonBay() }).town
}
export const inCity = (p: Vector3): boolean => town().inCity(p)
export const onLand = (p: Vector3): boolean => town().onLand(p)
