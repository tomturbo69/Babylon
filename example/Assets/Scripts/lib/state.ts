import type { TransformNode, Vector3 } from '@babylonjs/core'
import type CameraRig from '../CameraRig'
import type DayNight from '../DayNight'
import type Effects from '../Effects'
import type Explore from '../Explore'
import type Game from '../Game'
import type Hud from '../Hud'
import type Missions from '../Missions'
import type Npc from '../Npc'
import type Online from '../Online'
import type Player from '../Player'
import type Train from '../Train'
import type Traffic from '../Traffic'
import type Vehicle from '../Vehicle'
import type Wanted from '../Wanted'

/** `rival`: another player, on another computer. */
export type Attacker = 'player' | 'npc' | 'world' | 'rival'
/** Anything bullets, cars and explosions can hurt. */
export interface Target {
  readonly node: TransformNode
  readonly bleeds: boolean
  /** Set while another computer decides what becomes of it. */
  readonly puppet?: object | null
  damage(amount: number, by: Attacker, push?: Vector3): void
}

/** Where scripts find each other. Every script registers itself in onStart and leaves in onDestroy. */
export const G = {
  player: null as Player | null,
  camera: null as CameraRig | null,
  effects: null as Effects | null,
  game: null as Game | null,
  hud: null as Hud | null,
  traffic: null as Traffic | null,
  wanted: null as Wanted | null,
  missions: null as Missions | null,
  day: null as DayNight | null,
  explore: null as Explore | null,
  online: null as Online | null,
  trains: new Set<Train>(),
  cars: new Set<Vehicle>(),
  npcs: new Set<Npc>(),
  /** By entity id. */
  targets: new Map<string, Target>(),
  /** Until the first click, the game shows the title and ignores the controls. */
  started: false,
}

/** For the browser console and automated play tests: neonBay.player.give('rifle', 90) */
Object.assign(globalThis, { neonBay: G })
