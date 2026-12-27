import { Vector3 } from '@babylonjs/core'
import type { NetFields, NetObject, NetRpc } from '@studio/runtime'
import type { Zone } from './body'
import type { BodyHit } from './human'
import { MOVES, type MoveId } from './moves'
import { G } from './state'
import type { Attacker } from './state'
import type { Spec } from './vehicles'
import type Npc from '../Npc'
import type Player from '../Player'
import type Vehicle from '../Vehicle'

/** Somebody else who plays along. */
export interface Rival {
  readonly id: number
  readonly name: string
  readonly color: string
  readonly state: HeroState
  /** Their figure, once its model is there. */
  npc: Npc | null
}

/** What can be true of a person. */
export const P = { aim: 1, air: 2, crouch: 4, hang: 8, dive: 16, fight: 32, block: 64, back: 128, down: 256, floor: 512, lameL: 1024, lameR: 2048, talk: 4096, waits: 8192, away: 16384, pack: 32768, dying: 65536, seated: 131072, cop: 262144, gang: 524288 } as const
/** What can be true of a vehicle. `guest`: a human drives it. `keep`: it must not be taken away. */
export const C = { brake: 1, siren: 2, wrecked: 4, traffic: 8, cop: 16, guest: 32, ground: 64, burning: 128, keep: 256, left: 512, right: 1024, wheelie: 2048 } as const

const MOVE_IDS = Object.keys(MOVES) as MoveId[]
/** A blow in one byte: which one, and a count so that the same one twice is noticed. */
export const packBlow = (id: MoveId, count: number): number => (MOVE_IDS.indexOf(id) + 1) | ((count & 15) << 4)
export const blowOf = (packed: number): MoveId | null => MOVE_IDS[(packed & 15) - 1] ?? null

/** Numbers and points from other computers, which may be anything. */
const num = (v: unknown, most: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-most, Math.min(most, v)) : 0)
export const vec = (v: unknown, most = 1e5): Vector3 => { const p = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>; return new Vector3(num(p.x, most), num(p.y, most), num(p.z, most)) }
const ZONES: readonly Zone[] = ['head', 'chest', 'belly', 'armL', 'armR', 'legL', 'legR']

/** A person as everyone sees them. The one who decides fills it in; the methods run there when somebody else hits them. */
export class PersonState {
  yaw = 0
  pitch = 0
  weapon = 0
  flags = 0
  blow = 0
  health = 0
  who: Npc | Player | null = null
  /** Asked before anything hurts them. */
  allow: () => boolean = () => true

  is(flag: number): boolean { return (this.flags & flag) !== 0 }
  /** Remembers who it was that hurt the hero. `mine`: the player themselves, not their police or anybody else who only lives on their computer. */
  private blame() { const o = G.online; if (o && this.who === G.player) o.blame(o.net.sender) }
  shot(zone: unknown, joint: unknown, at: unknown, point: unknown, way: unknown, damage: unknown, mine: unknown) {
    if (!this.who || !this.allow() || !ZONES.includes(zone as Zone)) return
    if (mine === true) this.blame()
    if (this.who === G.player && G.player.car) { G.player.shotInCar(Math.max(0, num(damage, 400)), 'rival'); return }
    const hit: BodyHit = { zone: zone as Zone, distance: 0, joint: Math.floor(Math.abs(num(joint, 22))), at: vec(at, 300), point: vec(point), depth: 0.2 }
    this.who.shot(hit, vec(way, 1), Math.max(0, num(damage, 400)), 'rival')
  }
  hurt(amount: unknown, push: unknown, mine: unknown) { if (!this.who || !this.allow()) return; if (mine === true) this.blame(); this.who.damage(Math.max(0, num(amount, 2000)), 'rival', push ? vec(push, 3000) : undefined) }
  struck(move: unknown, from: unknown, scale: unknown) {
    const m = MOVES[move as MoveId]
    if (!this.who || !m || !this.allow()) return
    this.blame()
    this.who.struck({ move: m, from: vec(from), scale: Math.max(0, num(scale, 1.5)), by: 'rival' })
  }
}
/** A player's own figure. */
export class HeroState extends PersonState {
  /** Where the camera looks. */
  view = 0
  /** The vehicle as a number everyone knows, and the seat in it. */
  car = 0
  seat = 0
  stars = 0
  kills = 0
  deaths = 0
}
/** A vehicle as everyone sees it. */
export class CarState {
  color = '#ffffff'
  throttle = 0
  steer = 0
  health = 100
  flags = 0
  /** Windows that are gone, one bit each. */
  panes = 0
  /** Who sits in it, see `crewText`. */
  crew = ''
  /** Rotor speed, or where a turret points. */
  extra = 0
  raise = 0
  car: Vehicle | null = null

  is(flag: number): boolean { return (this.flags & flag) !== 0 }
  private blame() { const o = G.online; if (o && this.car && this.car === G.player?.car) o.blame(o.net.sender) }
  hurt(amount: unknown, shove: unknown, mine: unknown) { if (mine === true) this.blame(); if (this.car) this.car.hitter = mine === true ? G.online?.net.sender ?? 0 : 0; this.car?.damage(Math.max(0, num(amount, 6000)), 'rival', shove ? vec(shove, 2e4) : undefined) }
  pane(k: unknown, at: unknown, normal: unknown, way: unknown) { this.car?.hitPane(Math.floor(Math.abs(num(k, 60))), vec(at, 20), vec(normal, 1), vec(way, 1)) }
  rider(k: unknown, part: unknown, at: unknown, damage: unknown) { const r = this.car?.riders[Math.floor(Math.abs(num(k, 8)))]; if (r) this.car!.hitRider(r, Math.floor(Math.abs(num(part, 14))), vec(at, 20), Math.max(0, num(damage, 400)), 'rival') }
}

const person: NetFields = { yaw: { type: 'angle', smooth: true }, pitch: { type: 'angle', smooth: true }, weapon: 'u8', flags: 'u32', blow: 'u8', health: 'u8' }
export const FIELDS: Record<'person' | 'hero' | 'car', NetFields> = {
  person,
  hero: { ...person, view: { type: 'angle', smooth: true }, car: 'u32', seat: 'u8', stars: 'u8', kills: 'u16', deaths: 'u16' },
  car: { color: 'string', throttle: 'signed', steer: { type: 'signed', smooth: true }, health: 'u16', flags: 'u32', panes: 'u32', crew: 'string', extra: { type: 'angle', smooth: true }, raise: { type: 'angle', smooth: true } },
}
export const RPCS: Record<'person' | 'car', Record<string, NetRpc>> = {
  person: { shot: 'owner', hurt: 'owner', struck: 'owner' },
  car: { hurt: 'owner', pane: 'owner', rider: 'owner' },
}

/** The strings of a figure or a vehicle that somebody else moves. */
export class Puppet<S extends PersonState | CarState> {
  /** When it appeared here, in milliseconds. */
  readonly since = performance.now()
  /** The last blow and weapon that have been shown. */
  blow = -1
  weapon = -1
  crew = ''
  fallen = false
  /** When the hero last hurt it, by the clock of the game. */
  blamed = -99
  /** Somebody has been asked for it. */
  asked = false
  constructor(readonly object: NetObject<S>, readonly state: S, readonly rival: Rival | null = null) {}
  /** @param mine Whether it was the player at this computer. */
  tell(mine: boolean, method: string, ...args: unknown[]) { if (mine) G.online?.attacked(this.object); this.object.call(method, ...args) }
}

/** Seats of a vehicle: the driver's first, then beside it, then the back. */
export function seatsOf(spec: Spec): (readonly [number, number, number])[] {
  const { seat: [x, y, z], rear, bike, mode } = spec, all: (readonly [number, number, number])[] = [[x, y, z]]
  if (bike || mode === 'tank') return all
  if (x) all.push([-x, y, z])
  if (rear) for (const side of x ? [-x, x] : [-0.3, 0.3]) all.push([side, y, z - rear])
  return all
}
/** Everyone who sits in a vehicle, in one line: look, whether driving, whether dead, and the seat. */
export const crewText = (car: Vehicle): string => car.riders.map(r => `${r.figure.look},${+r.driver},${+r.dead},${r.seat.map(v => Math.round(v * 1000)).join()}`).join(';')
export const crewOf = (text: string): { look: string; driver: boolean; dead: boolean; seat: [number, number, number] }[] => text.split(';').filter(Boolean).slice(0, 8).map(t => { const [look, driver, dead, x, y, z] = t.split(',') as [string, ...string[]]; return { look, driver: driver === '1', dead: dead === '1', seat: [num(+x!, 5000) / 1000, num(+y!, 5000) / 1000, num(+z!, 9000) / 1000] } })

