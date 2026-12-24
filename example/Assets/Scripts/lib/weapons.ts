export type WeaponId = 'fists' | 'pistol' | 'smg' | 'shotgun' | 'rifle' | 'launcher'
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
}
const base = { pellets: 1, auto: false, range: 160, twoHanded: false, driveBy: false }
export const WEAPONS: Record<WeaponId, Weapon> = {
  fists: { ...base, id: 'fists', name: 'Fists', damage: 22, delay: 0.42, magazine: 0, reload: 0, spread: 0, range: 1.7, price: 0, pack: 0 },
  pistol: { ...base, id: 'pistol', name: 'Pistol', damage: 26, delay: 0.2, magazine: 15, reload: 1.1, spread: 0.012, price: 200, pack: 60, driveBy: true },
  smg: { ...base, id: 'smg', name: 'SMG', damage: 17, delay: 0.075, magazine: 32, reload: 1.5, spread: 0.03, auto: true, price: 900, pack: 160, driveBy: true },
  shotgun: { ...base, id: 'shotgun', name: 'Shotgun', damage: 15, delay: 0.75, magazine: 8, reload: 2.1, spread: 0.065, pellets: 9, range: 45, twoHanded: true, price: 1200, pack: 32 },
  rifle: { ...base, id: 'rifle', name: 'Assault rifle', damage: 32, delay: 0.105, magazine: 30, reload: 1.8, spread: 0.014, auto: true, range: 240, twoHanded: true, price: 2500, pack: 120 },
  launcher: { ...base, id: 'launcher', name: 'Rocket launcher', damage: 0, delay: 1.2, magazine: 1, reload: 1.9, spread: 0.004, range: 300, twoHanded: true, price: 6000, pack: 5 },
}
export const WEAPON_ORDER: readonly WeaponId[] = ['fists', 'pistol', 'smg', 'shotgun', 'rifle', 'launcher']
