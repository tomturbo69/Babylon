export type WeaponId = 'fists' | 'pistol' | 'magnum' | 'smg' | 'shotgun' | 'rifle' | 'sniper' | 'launcher' | 'grenade' | 'molotov' | 'c4'
export interface Weapon {
  id: WeaponId; name: string; damage: number
  /** Seconds between shots. */
  delay: number
  magazine: number; reload: number
  /** Half angle of the cone in radians. */
  spread: number
  pellets: number; auto: boolean; range: number; twoHanded: boolean
  /** Shop price, and rounds per purchase or pickup. */
  price: number; pack: number
  /** Can be fired from a car. */
  driveBy: boolean
  /** Field of view in degrees while aiming through a scope. */
  scope?: number
  /** Leaves the hand instead of being fired. */
  thrown?: boolean
}
const base = { pellets: 1, auto: false, range: 160, twoHanded: false, driveBy: false }
const thrown = { ...base, damage: 0, delay: 0.9, magazine: 1, reload: 0.5, spread: 0, thrown: true }
export const WEAPONS: Record<WeaponId, Weapon> = {
  fists: { ...base, id: 'fists', name: 'Fists', damage: 22, delay: 0.42, magazine: 0, reload: 0, spread: 0, range: 1.7, price: 0, pack: 0 },
  pistol: { ...base, id: 'pistol', name: '9 mm pistol', damage: 26, delay: 0.2, magazine: 15, reload: 1.1, spread: 0.012, price: 200, pack: 60, driveBy: true },
  magnum: { ...base, id: 'magnum', name: '.44 revolver', damage: 78, delay: 0.5, magazine: 6, reload: 1.9, spread: 0.008, price: 700, pack: 30, driveBy: true },
  smg: { ...base, id: 'smg', name: 'Machine pistol', damage: 17, delay: 0.075, magazine: 32, reload: 1.5, spread: 0.03, auto: true, price: 900, pack: 160, driveBy: true },
  shotgun: { ...base, id: 'shotgun', name: 'Pump shotgun', damage: 15, delay: 0.75, magazine: 8, reload: 2.1, spread: 0.065, pellets: 9, range: 45, twoHanded: true, price: 1200, pack: 32 },
  rifle: { ...base, id: 'rifle', name: 'Assault rifle', damage: 32, delay: 0.105, magazine: 30, reload: 1.8, spread: 0.014, auto: true, range: 240, twoHanded: true, price: 2500, pack: 120 },
  sniper: { ...base, id: 'sniper', name: 'Hunting rifle', damage: 170, delay: 1.25, magazine: 5, reload: 2.4, spread: 0.0008, range: 600, twoHanded: true, price: 3500, pack: 20, scope: 11 },
  launcher: { ...base, id: 'launcher', name: 'Rocket launcher', damage: 0, delay: 1.2, magazine: 1, reload: 1.9, spread: 0.004, range: 300, twoHanded: true, price: 6000, pack: 5 },
  grenade: { ...thrown, id: 'grenade', name: 'Grenades', price: 400, pack: 5 },
  molotov: { ...thrown, id: 'molotov', name: 'Molotov cocktails', price: 300, pack: 5 },
  c4: { ...thrown, id: 'c4', name: 'Plastic explosive', delay: 0.6, price: 900, pack: 4 },
}
export const WEAPON_ORDER: readonly WeaponId[] = ['fists', 'pistol', 'magnum', 'smg', 'shotgun', 'rifle', 'sniper', 'launcher', 'grenade', 'molotov', 'c4']
/** Keys 1 to 9, then 0 and the key right of it. */
export const WEAPON_KEYS: readonly string[] = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus']
