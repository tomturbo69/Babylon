/** What the main window and the windows of further players tell each other. Loaded by both, so it must not import the stores. */
import type { NetLaunch, ProjectSettings, SceneDoc } from '@studio/runtime'
import { toolOfLabel } from '@/windows/panels'

/** A player's number if this is the label of a player's window. The windows count as tool windows, which gives them the same few permissions. */
export const playerOfLabel = (label: string): number | null => { const n = /^player-([1-9]\d?)$/.exec(toolOfLabel(label) ?? '')?.[1]; return n ? Number(n) : null }
export const playerLabel = (player: number): string => `tool-player-${player}`
export const playerName = (player: number): string => `Player ${player}`

/** Delay and variation in seconds, loss from 0 to 1, as in `world.net.simulate`. */
export interface BadConnection { latency: number; jitter: number; loss: number }
/** Everything a further player needs: the game as it is played in the main window, saved or not. */
export interface PlayerStart {
  doc: SceneDoc; path: string | null; settings: ProjectSettings; /** Base address of the assets. */ assets: string
  launch: NetLaunch; simulate: BadConnection; paused: boolean
}
export interface PlayerLog { player: number; level: 'info' | 'warn' | 'error'; message: string; source?: { path?: string; entityId?: string } }
export const PLAYER_EVENTS = {
  /** From a player's window. */ hello: 'player:hello', log: 'player:log', stop: 'player:stop',
  /** To one. */ start: 'player:start', simulate: 'player:simulate', pause: 'player:pause',
} as const
