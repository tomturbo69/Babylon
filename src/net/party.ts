/** Playing a network game with several players on this computer: the relay they meet on, and the windows of the others. */
import { reactive, watch } from 'vue'
import { emitTo, listen } from '@tauri-apps/api/event'
import type { NetLaunch, NetProgram, SceneDoc, World } from '@studio/runtime'
import { backend } from '@/lib/backend'
import { project } from '@/stores/project'
import { log, reportError } from '@/stores/ui'
import { PLAYER_EVENTS, playerLabel, playerName, type BadConnection, type PlayerLog, type PlayerStart } from './share'

export const MOST_PLAYERS = 4
/** `host`: the main window plays and decides. `server`: it only decides, like a dedicated server, and everyone plays in a window of their own. */
export type MainRole = 'host' | 'server'
const KEY = 'studio.players'

export function readChoice(text: string | null): { players: number; role: MainRole } {
  let saved = null as { players?: unknown; role?: unknown } | null
  try { saved = JSON.parse(text ?? 'null') as { players?: unknown; role?: unknown } | null } catch { /* not ours */ }
  const players = Number(saved?.players)
  return { players: Number.isInteger(players) && players >= 1 && players <= MOST_PLAYERS ? players : 1, role: saved?.role === 'server' ? 'server' : 'host' }
}
const stored = (): string | null => { try { return localStorage.getItem(KEY) } catch { return null } }
/** How the next game is played. Remembered. */
export const party = reactive(readChoice(stored()))
watch(party, () => { try { localStorage.setItem(KEY, JSON.stringify(party)) } catch { /* storage full or disabled: it just is not remembered */ } })
/** The bad connection every player of a test has. */
export const simulate = reactive<BadConnection>({ latency: 0, jitter: 0, loss: 0 })

/** Numbers of the players who get a window of their own. */
export const guestsOf = (players: number, role: MainRole): number[] => Array.from({ length: role === 'server' ? players : players - 1 }, (_, i) => i + (role === 'server' ? 1 : 2))

/** Opening and closing happen strictly one after the other, or stopping one game could close what the next one has just opened. */
let turn: Promise<unknown> = Promise.resolve()
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const run = turn.then(fn)
  turn = run.catch(() => {})
  return run
}

/** What a game that is about to start has around it. */
export class Party {
  readonly launch: NetLaunch | null = null
  readonly program: NetProgram
  private ended = false
  private opened = false
  private start: PlayerStart | null = null
  private readonly waiting = new Set<number>()

  /** @param url The relay on which everyone meets. Empty: one player, who may still open a server by script. */
  constructor(readonly url: string, readonly guests: readonly number[], role: MainRole) {
    if (url) {
      // A password, because web pages can reach servers on this computer as well.
      const common = { url, room: 'EDITOR', password: crypto.randomUUID() }
      this.launch = role === 'server' ? { ...common, role: 'server', topology: 'server' } : { ...common, role: 'host', info: { name: playerName(1) } }
      this.opened = true
      const addresses = [url.replace(/^ws:\/\//, '')]
      this.program = { openServer: async () => ({ url, addresses }), closeServer: () => {} }
      return
    }
    this.program = {
      openServer: port => inTurn(async () => { this.opened = true; return backend.openNetServer(port) }),
      closeServer: () => { void this.close() },
    }
  }
  private close(): Promise<void> { return inTurn(() => this.shut()) }
  private async shut(): Promise<void> {
    if (!this.opened) return
    this.opened = false
    try { await backend.closeNetServer() } catch (e) { reportError('Closing the game server', e) }
  }
  private async clear(): Promise<void> {
    if (this.guests.length) try { await backend.closePlayerWindows() } catch (e) { reportError('Closing the windows of the players', e) }
    await this.shut()
  }
  /** Lets the others in, once the game in the main window runs and has opened its room. */
  async invite(world: World, doc: SceneDoc, path: string | null, assets: string, paused: () => boolean): Promise<void> {
    if (!this.guests.length || !this.launch) return
    for (const end = Date.now() + 15000; !world.net.online; await new Promise(resolve => setTimeout(resolve, 30))) {
      if (this.ended) return
      if (Date.now() > end) { reportError('Playing with several players', new Error('The game in the main window has not opened a room')); return }
    }
    if (this.ended) return
    const { url, room, password } = this.launch
    this.start = { doc, path, assets, settings: JSON.parse(JSON.stringify(project.info!.settings)), launch: { role: 'client', url, room, password }, simulate: { ...simulate }, paused: paused() }
    for (const player of this.waiting) this.send(player)
  }
  /** A window is ready, for the first time or because it was loaded again. */
  hello(player: number): void {
    if (this.ended || !this.guests.includes(player)) return
    this.waiting.add(player)
    this.send(player)
  }
  private send(player: number): void {
    const { start } = this
    if (start) this.tell(player, PLAYER_EVENTS.start, { ...start, launch: { ...start.launch, info: { name: playerName(player) } } } satisfies PlayerStart)
  }
  // The window may just have been closed, which is no fault.
  private tell(player: number, event: string, payload: unknown): void { void emitTo(playerLabel(player), event, payload).catch(() => {}) }
  pause(paused: boolean): void {
    if (this.start) this.start.paused = paused
    for (const player of this.guests) this.tell(player, PLAYER_EVENTS.pause, paused)
  }
  simulate(connection: BadConnection): void {
    if (this.start) this.start.simulate = connection
    for (const player of this.guests) this.tell(player, PLAYER_EVENTS.simulate, connection)
  }
  end(): void { if (this.over()) void inTurn(() => this.clear()) }
  /** The same for whoever has the turn. */
  async endNow(): Promise<void> { if (this.over()) await this.clear() }
  private over(): boolean {
    if (this.ended) return false
    this.ended = true
    if (current === this) current = null
    return true
  }
}
let current: Party | null = null, round = 0

/** Prepares the next game as chosen in `party`: the relay, and the windows, which take a moment to load. */
export function gather(): Promise<Party> {
  const { players, role } = party, guests = guestsOf(players, role), mine = ++round
  // A game that was stopped while it was still loading has not said goodbye yet. Later it would take the windows of this one with it.
  current?.end()
  if (!guests.length) return Promise.resolve(current = new Party('', [], role))
  return inTurn(async () => {
    const { url } = await backend.openNetServer(0), next = new Party(url, guests, role)
    // Stopped and started again meanwhile.
    if (mine !== round) { await next.endNow(); return next }
    current = next
    try {
      for (const [index, player] of guests.entries()) await backend.openPlayerWindow(player, index, guests.length, `${playerName(player)} - ${project.info?.settings.name ?? 'Game'}`)
    } catch (e) { next.end(); throw e }
    return next
  })
}

/** Listens to the windows of the players. */
export async function startParties(stop: () => void): Promise<() => void> {
  const off = await Promise.all([
    listen<number>(PLAYER_EVENTS.hello, e => current?.hello(e.payload)),
    listen<PlayerLog>(PLAYER_EVENTS.log, ({ payload: { player, level, message, source } }) => { if (current?.guests.includes(player)) log(level, `${playerName(player)}: ${message}`, source) }),
    listen(PLAYER_EVENTS.stop, stop),
  ])
  const unwatch = watch(simulate, () => current?.simulate({ ...simulate }))
  return () => { for (const fn of off) fn(); unwatch(); current?.end() }
}
