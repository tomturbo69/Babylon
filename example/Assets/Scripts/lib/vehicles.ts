import type { VoiceName } from './engine'

export type Mode = 'car' | 'tank' | 'heli' | 'plane' | 'boat'
/** How somebody sits on a motorbike. Points are in its own axes, for the right-hand side. */
export interface Saddle {
  /** Wrists and ankles. */
  bars: readonly [x: number, y: number, z: number]; pegs: readonly [x: number, y: number, z: number]
  /** How far the back leans forward, in radians. */
  lean: number
  /** Where the handlebar turns: z of the steering head. */
  head: number
}
export interface Spec {
  title: string
  mode: Mode
  /** Full-throttle acceleration in m/s² and top speed in m/s. */
  power: number; top: number
  /** Tyre friction. */
  grip: number
  health: number; size: readonly [width: number, height: number, length: number]; colors: readonly string[]
  /** Hips of the driver. */
  seat: readonly [x: number, y: number, z: number]
  /** How far behind the driver the back seat is, for those that have one with windows. */
  rear?: number
  /** Where the body touches the ground when the model has no wheels: x and z of four springs, front first. */
  feet?: readonly (readonly [x: number, z: number])[]
  /** Height of the centre of mass. */
  balance?: number
  /** Metres between the camera and the vehicle. */
  view?: number
  /** Fixed gun and rockets. */
  armed?: boolean
  /** Two wheels: leans into bends, and whoever rides it can be thrown off. */
  bike?: Saddle
  /** Engine and gearbox by ear. Speeds at the red line as shares of the top speed. */
  voice?: VoiceName; gears?: readonly number[]
}
const PAINTS = ['#7d1a1c', '#1f3f66', '#d9d4c5', '#1b1d20', '#2f5a4a', '#a8783a', '#8a929b', '#5b3a2a', '#4f7f8c', '#b9a27c', '#54606a'] as const
const PASTEL = ['#e8e4da', '#7fb8b4', '#d98a86', '#e3c98f', '#1b1d20', '#7a1d22', '#3f6f8f'] as const
const FIVE = [0.24, 0.41, 0.6, 0.8, 1.02] as const
const car = { mode: 'car' as const, power: 7, top: 38, grip: 1.25, health: 700, colors: PAINTS }
const bike = { mode: 'car' as const, health: 320, balance: 0.5, view: 4.4 }
export const SPECS = {
  Sedan: { ...car, title: 'Regent', size: [1.92, 1.42, 5.3], seat: [-0.38, 0.5, -0.06], rear: 0.92 },
  Taxi: { ...car, title: 'Neon Cab', size: [1.92, 1.42, 5.3], colors: ['#e0a410'], seat: [-0.38, 0.5, -0.06], rear: 0.92 },
  Police: { ...car, title: 'Police cruiser', power: 10.5, top: 48, grip: 1.5, health: 900, size: [1.92, 1.42, 5.4], colors: ['#111317'], seat: [-0.38, 0.44, -0.06] },
  Limo: { ...car, title: 'Regent Executive', power: 6, top: 36, size: [1.92, 1.42, 6.1], colors: ['#0e0f11', '#e9e6dc'], seat: [-0.38, 0.5, -0.06], rear: 1.3, view: 8.5 },
  Coupe: { ...car, title: 'Calypso', power: 8.5, top: 43, size: [1.86, 1.38, 5.1], colors: PASTEL, seat: [-0.37, 0.46, -0.12] },
  Stiletto: { ...car, title: 'Stiletto', voice: 'twelve', gears: FIVE, power: 14.5, top: 66, grip: 1.8, health: 600, size: [1.98, 1.1, 4.3], colors: ['#f0eee6', '#b3151b', '#141518', '#e2b007'], seat: [-0.37, 0.24, -0.16] },
  Spider: { ...car, title: 'Corsa Spider', voice: 'twelve', gears: FIVE, power: 13, top: 60, grip: 1.65, health: 600, size: [1.84, 1.15, 4.5], colors: ['#101114', '#f0eee6', '#a5161a'], seat: [-0.36, 0.36, -0.2] },
  Muscle: { ...car, title: 'Bandera', voice: 'muscle', gears: [0.32, 0.52, 0.76, 1.02], power: 11.5, top: 54, grip: 1.4, size: [1.9, 1.28, 4.8], colors: ['#101114', '#8c1c1a', '#c9a227', '#2a4a7a'], seat: [-0.36, 0.38, -0.2] },
  Hatch: { ...car, title: 'Pepito', voice: 'four', gears: [0.27, 0.47, 0.72, 1.02], power: 7, top: 35, health: 560, size: [1.66, 1.42, 3.9], colors: PASTEL, seat: [-0.34, 0.5, -0.32] },
  Suv: { ...car, title: 'Grand Safari', power: 7.5, top: 37, health: 950, size: [1.96, 1.8, 4.9], seat: [-0.4, 0.78, -0.38], rear: 0.9 },
  Pickup: { ...car, title: 'Ranchero', power: 8, top: 38, grip: 1.15, health: 950, size: [1.96, 1.75, 5.3], seat: [-0.4, 0.78, -0.38] },
  Van: { ...car, title: 'Cargo van', power: 6, top: 32, grip: 1.1, health: 1000, size: [2.0, 2.0, 5.1], colors: ['#e6e3d8', '#b8a983', '#5f7886', '#7a4a32'], seat: [-0.44, 0.84, 0.66] },
  Ambulance: { ...car, title: 'Ambulance', power: 8, top: 42, health: 1000, size: [2.0, 2.1, 5.1], colors: ['#f0eee8'], seat: [-0.44, 0.84, 0.66] },
  Swatvan: { ...car, title: 'S.W.A.T. van', power: 8.5, top: 42, health: 2200, size: [2.0, 2.1, 5.1], colors: ['#12151b'], seat: [-0.44, 0.84, 0.66] },
  Superbike: { ...bike, title: 'Kestrel 900', voice: 'bikeFour', gears: [0.3, 0.45, 0.61, 0.8, 1.02], power: 15, top: 68, grip: 1.55, size: [0.72, 1.2, 2.1], colors: ['#a5161a', '#e9e6dc', '#14284f', '#141518'], seat: [0, 0.9, -0.4], bike: { bars: [0.27, 0.93, 0.33], pegs: [0.17, 0.46, -0.37], lean: 0.85, head: 0.46 } },
  Chopper: { ...bike, title: 'Nomad', voice: 'twin', gears: [0.34, 0.56, 0.8, 1.04], power: 9.5, top: 47, grip: 1.3, size: [0.84, 1.3, 2.6], colors: ['#101a3c', '#141518', '#6e1418', '#3d2460'], seat: [0, 0.79, -0.36], bike: { bars: [0.35, 1.28, 0.12], pegs: [0.23, 0.36, 0.42], lean: -0.05, head: 0.46 }, view: 5 },
  Enduro: { ...bike, title: 'Baja 250', voice: 'single', gears: [0.26, 0.42, 0.6, 0.8, 1.04], power: 10, top: 37, grip: 1.45, health: 300, size: [0.84, 1.25, 2.1], colors: ['#d9a514', '#e9e6dc', '#b8281c'], seat: [0, 0.98, -0.32], bike: { bars: [0.35, 1.17, 0.2], pegs: [0.17, 0.44, -0.2], lean: 0.22, head: 0.4 } },
  // Bangkok: the wheel is on the right.
  ThaiTaxi: { ...car, title: 'Taxi-Meter', voice: 'four', gears: [0.27, 0.47, 0.72, 1.02], power: 6.2, top: 38, health: 650, size: [1.78, 1.475, 4.62], seat: [0.375, 0.43, -0.1], rear: 0.85, colors: ['#e0157c', '#e0157c', '#e0157c', '#e2580f', '#1c56b0', '#b3182a'] },
  ThaiTaxiDuo: { ...car, title: 'Taxi-Meter', voice: 'four', gears: [0.27, 0.47, 0.72, 1.02], power: 6.2, top: 38, health: 650, size: [1.78, 1.475, 4.62], seat: [0.375, 0.43, -0.1], rear: 0.85, colors: ['#0b7a35'] },
  Altis: { ...car, title: 'Sathorn 1.8', voice: 'four', gears: [0.27, 0.47, 0.72, 1.02], power: 6.8, top: 42, health: 650, size: [1.78, 1.475, 4.62], seat: [0.375, 0.43, -0.1], rear: 0.85, colors: ['#eceae4', '#eceae4', '#b4b8bc', '#15171a', '#4c5157', '#5c1219'] },
  ThaiPickup: { ...car, title: 'Isan 4x4', voice: 'diesel', gears: [0.24, 0.42, 0.66, 1.02], power: 6.5, top: 40, grip: 1.15, health: 950, size: [1.86, 1.81, 5.33], seat: [0.39, 0.8, 0.1], rear: 0.62, colors: ['#eceae4', '#b4b8bc', '#15171a', '#4c5157', '#5c1219', '#a5461a'] },
  ThaiSuv: { ...car, title: 'Isan Wagon', voice: 'diesel', gears: [0.24, 0.42, 0.66, 1.02], power: 6.8, top: 41, grip: 1.15, health: 950, size: [1.86, 1.84, 4.6], seat: [0.39, 0.8, -0.165], rear: 0.72, colors: ['#eceae4', '#eceae4', '#15171a', '#b4b8bc', '#4c3a2c'] },
  TukTuk: { mode: 'car', title: 'Tuk-tuk', voice: 'twin', gears: [0.3, 0.5, 0.75, 1.04], power: 5.5, top: 21, grip: 1.05, health: 380, size: [1.45, 1.9, 2.9], colors: ['#12449a', '#12449a', '#0f6b3a', '#a5161a', '#e0a410'], seat: [0, 0.74, 0.12], rear: 1, view: 5.6 },
  WinBike: { ...bike, title: 'Win 110', voice: 'single', gears: [0.3, 0.52, 0.78, 1.04], power: 7, top: 30, grip: 1.3, health: 280, size: [0.7, 1.15, 1.9], colors: ['#a5121c', '#15356e', '#17191c', '#1d6b3f'], seat: [0, 0.76, -0.18], bike: { bars: [0.31, 0.98, 0.26], pegs: [0.17, 0.36, 0.02], lean: 0.12, head: 0.395 } },
  DeliveryBike: { ...bike, title: 'Pinto Go scooter', voice: 'single', gears: [1.05], power: 6.5, top: 28, grip: 1.3, health: 280, size: [0.74, 1.38, 1.95], colors: ['#d9dadb', '#17191c', '#a5121c', '#2b4c7a'], seat: [0, 0.79, -0.12], bike: { bars: [0.32, 1.02, 0.27], pegs: [0.14, 0.34, 0.28], lean: 0.04, head: 0.435 } },
  CityBus: { mode: 'car', title: 'City bus 76', voice: 'diesel', gears: [0.2, 0.36, 0.6, 1.02], power: 2.6, top: 22, grip: 1.2, health: 2600, size: [2.5, 3.07, 11.5], colors: ['#a8141a'], seat: [0.62, 1.56, 4.32], view: 14 },
  ThaiPolice: { ...car, title: 'Bangkok police', voice: 'four', gears: [0.27, 0.47, 0.72, 1.02], power: 10, top: 47, grip: 1.45, health: 900, size: [1.78, 1.475, 4.62], seat: [0.375, 0.43, -0.1], rear: 0.85, colors: ['#e4e5e4'] },
  Tank: { title: 'M-60 battle tank', voice: 'diesel', gears: [0.25, 0.5, 1.05], mode: 'tank', power: 5, top: 15, grip: 1.6, health: 9000, size: [3.5, 2.4, 6.7], colors: ['#ffffff'], seat: [0, 0.6, 0], feet: [[-1.4, 2.3], [1.4, 2.3], [-1.4, -2.3], [1.4, -2.3]], balance: 0.6, view: 10.5 },
  Helicopter: { title: 'Neon Air helicopter', mode: 'heli', power: 8, top: 48, grip: 1.2, health: 900, size: [2.3, 2.6, 6.5], colors: ['#e9e7de'], seat: [-0.3, 1.1, 0.72], balance: 1, view: 12, armed: true },
  PoliceHeli: { title: 'Police helicopter', mode: 'heli', power: 8, top: 50, grip: 1.2, health: 900, size: [2.3, 2.6, 6.5], colors: ['#16243f'], seat: [-0.3, 1.1, 0.72], balance: 1, view: 12, armed: true },
  Skyhopper: { title: 'Skyhopper', mode: 'plane', power: 7.5, top: 62, grip: 0.9, health: 700, size: [1.3, 2.2, 7], colors: ['#f0eee6', '#e9d9b0', '#a9c9d2'], seat: [-0.26, 1.36, 0.33], feet: [[-0.3, 1.95], [0.3, 1.95], [-1.2, -0.18], [1.2, -0.18]], balance: 1, view: 13, armed: true },
  Caribe: { title: 'Caribe twin', mode: 'plane', power: 8.5, top: 82, grip: 0.9, health: 1300, size: [1.8, 2.6, 11], colors: ['#f2f0ea'], seat: [-0.32, 1.63, 3.03], feet: [[-0.4, 4], [0.4, 4], [-2.45, 0.1], [2.45, 0.1]], balance: 1.2, view: 21 },
  Speedboat: { title: 'Scarlet', voice: 'muscle', gears: [1.1], mode: 'boat', power: 9, top: 40, grip: 1, health: 700, size: [2.4, 1.1, 9.4], colors: ['#f0eee6', '#7fb8b4', '#d98a86'], seat: [0.42, 1.06, -1.5], balance: 0.3, view: 11 },
} satisfies Record<string, Spec>
export type Kind = keyof typeof SPECS
export const specOf = (kind: string): Spec => (SPECS as Record<string, Spec>)[kind] ?? SPECS.Sedan
export const vehicleFile = (kind: string): string => 'Assets/Prefabs/Vehicles/' + kind + '.prefab.json' // The export takes along every folder it finds written out.
